#!/usr/bin/env python3
"""Verify the simulator reproduces the TrueNAS behaviours the app depends on.

Runs as root in the tools container with the per-dataset mounts applied; drops to
the apps user (568) with setpriv for the checks an app container would do.
"""
import errno
import os
import subprocess
import sys
import time

import smbclient

E = os.environ
APPS = f"{E['APPS_UID']}:{E['APPS_GID']}"
INBOX = "/mnt/tank/visiokom/inbox"
JOBS = "/mnt/tank/visiokom/jobs"
TAG = f"selftest-{int(time.time())}"
results = []


def check(name, ok, detail=""):
    results.append(ok)
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f"  ({detail})" if detail else ""))


def as_apps(*cmd, **kw):
    return subprocess.run(["setpriv", f"--reuid={E['APPS_UID']}", f"--regid={E['APPS_GID']}",
                           "--clear-groups", *cmd], capture_output=True, text=True, **kw)


def main():
    smbclient.register_session("smb", username=E["SMB_USER"], password=E["SMB_PASSWORD"])
    print(f"SMB host smb, user {E['SMB_USER']}; app identity {APPS}")

    # 1. inotify watcher as the apps user, then a slow SMB upload
    watcher = subprocess.Popen(
        ["setpriv", f"--reuid={E['APPS_UID']}", f"--regid={E['APPS_GID']}", "--clear-groups",
         "inotifywait", "-m", "-r", "-e", "create,modify,close_write,moved_to", "--format", "%e %w%f", INBOX],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    time.sleep(1.0)
    name = f"{TAG}.pdf"
    with smbclient.open_file(f"\\\\smb\\inbox\\operator\\{name}", mode="wb") as f:
        for _ in range(8):
            f.write(os.urandom(64 * 1024)); f.flush(); time.sleep(0.15)
    time.sleep(1.0)
    watcher.terminate()
    events = [l for l in watcher.communicate()[0].splitlines() if name in l]
    path = f"{INBOX}/operator/{name}"
    check("inotify sees SMB upload (CREATE ... CLOSE_WRITE)",
          any(e.startswith("CREATE") for e in events) and any("CLOSE_WRITE" in e for e in events),
          f"{len(events)} events, {sum('MODIFY' in e for e in events)} MODIFY while growing")

    # 2. ownership as Samba writes it
    st = os.stat(path)
    check("SMB file owned by operator:share-group",
          (st.st_uid, st.st_gid) == (int(E["SMB_UID"]), int(E["SHARE_GID"])),
          f"uid={st.st_uid} gid={st.st_gid} mode={oct(st.st_mode & 0o7777)}")

    # 3. apps user can read it and rename inside the same dataset
    r = as_apps("sh", "-c", f'cat "{path}" >/dev/null')
    check("apps user can read SMB file (via ACL)", r.returncode == 0, r.stderr.strip())
    moved = f"{INBOX}/web/{name}"
    r = as_apps("mv", "-T", path, moved)
    check("rename within one dataset works", r.returncode == 0, r.stderr.strip())

    # 4. rename across datasets must fail with EXDEV like on ZFS
    code = ("import os,sys\ntry:\n os.rename(sys.argv[1], sys.argv[2]); print('renamed')\n"
            "except OSError as e: print(e.errno)")
    r = as_apps("python3", "-c", code, moved, f"{JOBS}/{name}")
    check("rename across datasets -> EXDEV (copy+delete needed)",
          r.stdout.strip() == str(errno.EXDEV), f"got {r.stdout.strip() or r.stderr.strip()}")

    # 5. files the app creates are usable by operators over SMB
    r = as_apps("sh", "-c", f'umask 002; mkdir -p "{JOBS}/{TAG}" && cp "{moved}" "{JOBS}/{TAG}/prepared.pdf"')
    check("apps user can create folders/files in jobs", r.returncode == 0, r.stderr.strip())
    try:
        data = smbclient.open_file(f"\\\\smb\\jobs\\{TAG}\\prepared.pdf", mode="rb").read()
        check("operator reads app-written file over SMB", len(data) == 8 * 64 * 1024)
        smbclient.remove(f"\\\\smb\\jobs\\{TAG}\\prepared.pdf")
        smbclient.rmdir(f"\\\\smb\\jobs\\{TAG}")
        check("operator can delete app-written file over SMB", True)
    except OSError as e:
        check("operator reads/deletes app-written file over SMB", False, str(e))

    # 6. SMB name handling is case-insensitive like a TrueNAS SMB dataset
    smbclient.open_file(f"\\\\smb\\inbox\\operator\\{TAG}-Case.txt", mode="w").write("A")
    smbclient.open_file(f"\\\\smb\\inbox\\operator\\{TAG}-case.txt", mode="w").write("B")
    hits = [n for n in os.listdir(f"{INBOX}/operator") if n.lower() == f"{TAG}-case.txt"]
    check("SMB treats Foo/foo as the same file", len(hits) == 1, f"on disk: {hits}")

    for p in [moved, *[f"{INBOX}/operator/{h}" for h in hits]]:
        if os.path.exists(p):
            os.remove(p)
    ok = all(results)
    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
