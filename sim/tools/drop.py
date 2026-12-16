#!/usr/bin/env python3
"""Upload files to the simulated NAS over real SMB, like a Windows workstation.

  drop.py [--to SHARE/sub/dir] [--rate KBPS] [--gap SECONDS] SRC [SRC ...]

SRC may be files or directories (copied recursively, relative layout kept).
--rate throttles the write so watchers see a file that is still growing, which is
exactly what happens when someone drags a 2 GB PDF onto the share.
"""
import argparse
import os
import sys
import time
from pathlib import Path

import smbclient

CHUNK = 64 * 1024


def unc(share_path: str) -> str:
    return "\\\\" + os.environ.get("SMB_HOST", "smb") + "\\" + share_path.strip("/").replace("/", "\\")


def put(src: Path, dst: str, rate_kbps: float):
    size = src.stat().st_size
    t0 = time.monotonic()
    with open(src, "rb") as f, smbclient.open_file(dst, mode="wb") as out:
        sent = 0
        while chunk := f.read(CHUNK):
            out.write(chunk)
            out.flush()
            sent += len(chunk)
            if rate_kbps:
                ahead = sent / 1024 / rate_kbps - (time.monotonic() - t0)
                if ahead > 0:
                    time.sleep(ahead)
    print(f"  -> {dst}  ({size:,} B, {time.monotonic() - t0:.1f}s)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--to", default="inbox/operator")
    ap.add_argument("--rate", type=float, default=0, help="KB/s, 0 = full speed")
    ap.add_argument("--gap", type=float, default=0, help="pause between files (s)")
    ap.add_argument("src", nargs="+")
    a = ap.parse_args()

    smbclient.register_session(os.environ.get("SMB_HOST", "smb"),
                               username=os.environ["SMB_USER"], password=os.environ["SMB_PASSWORD"])
    base = a.to.strip("/")
    jobs = []
    for s in map(Path, a.src):
        if s.is_dir():
            jobs += [(p, f"{base}/{s.name}/{p.relative_to(s).as_posix()}")
                     for p in sorted(s.rglob("*")) if p.is_file() and p.name != "manifest.json"]
        elif s.is_file():
            jobs.append((s, f"{base}/{s.name}"))
        else:
            sys.exit(f"not found: {s}")
    for src, rel in jobs:
        parent = unc(rel.rsplit("/", 1)[0])
        smbclient.makedirs(parent, exist_ok=True)
        put(src, unc(rel), a.rate)
        if a.gap:
            time.sleep(a.gap)
    print(f"{len(jobs)} file(s) dropped into \\\\truenas\\{base.replace('/', chr(92))}")


if __name__ == "__main__":
    main()
