from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime
from enum import Enum


class Kind(str, Enum):
    FILE = "file"
    DIR = "dir"


class WriteMode(str, Enum):
    CREATE = "create"    # fail with AlreadyExists if the file exists
    REPLACE = "replace"  # fail with NotFound if it does not
    UPSERT = "upsert"    # either
    RENAME = "rename"    # never overwrite: if the name is taken, save as "name (2).ext", "name (3).ext", ...


@dataclass(frozen=True)
class Entry:
    """One file or directory, as every store reports it."""
    path: str            # absolute NAS path, e.g. /mnt/tank/visiokom/jobs/1234/front.pdf
    name: str
    kind: Kind
    size: int            # bytes; 0 for directories
    mtime: datetime      # timezone-aware
    etag: str            # changes whenever the content is replaced; pass back as if_match
    sha256: str | None = None   # hex digest; only set on the Entry returned by write()

    @property
    def is_file(self) -> bool:
        return self.kind is Kind.FILE

    @property
    def is_dir(self) -> bool:
        return self.kind is Kind.DIR

    def to_json(self) -> dict:
        d = asdict(self)
        d["kind"] = self.kind.value
        d["mtime"] = self.mtime.isoformat()
        return d

    @classmethod
    def from_json(cls, d: dict) -> Entry:
        return cls(path=d["path"], name=d["name"], kind=Kind(d["kind"]), size=d["size"],
                   mtime=datetime.fromisoformat(d["mtime"]), etag=d["etag"], sha256=d.get("sha256"))
