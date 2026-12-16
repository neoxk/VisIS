"""visis_files - one interface for working with files on the NAS.

    from visis_files import open_store, WriteMode, NotFound

    fs = open_store()        # from $VISIS_FILES: "http://files:8100" or "/mnt/tank/visiokom"
    fs.write("/mnt/tank/visiokom/jobs/1234/front.pdf", data)       # atomic, never overwrites
    fs.replace("/mnt/tank/visiokom/jobs/1234/front.pdf", fixed)    # atomic replace
    for e in fs.files("/mnt/tank/visiokom/inbox/email", "*.pdf"):
        ...
    fs.move(e.path, "/mnt/tank/visiokom/hotfolders/digital/" + e.name)   # works across datasets
"""
__version__ = "0.1.0"

import os

from .errors import (AccessDenied, AlreadyExists, FileStoreError, InvalidPath, NameCollision,
                     NotEmpty, NotFound, OutsideRoots, PreconditionFailed, WrongKind)
from .model import Entry, Kind, WriteMode
from .store import FileStore


def open_store(spec: str | None = None, token: str | None = None) -> FileStore:
    """Open a store from a spec (default: $VISIS_FILES).

    http(s)://host:port   -> HttpStore (token from arg or $FILES_TOKEN); needs httpx
    /mnt/a,/mnt/b         -> LocalStore with those roots (the container must mount them)
    """
    spec = spec or os.environ.get("VISIS_FILES")
    if not spec:
        raise ValueError("no store spec given and $VISIS_FILES is not set")
    if spec.startswith(("http://", "https://")):
        from .http import HttpStore
        return HttpStore(spec, token or os.environ.get("FILES_TOKEN"))
    from .local import LocalStore
    return LocalStore(r.strip() for r in spec.split(",") if r.strip())


__all__ = ["open_store", "FileStore", "Entry", "Kind", "WriteMode", "FileStoreError", "InvalidPath",
           "OutsideRoots", "AccessDenied", "NotFound", "WrongKind", "AlreadyExists", "NameCollision",
           "NotEmpty", "PreconditionFailed"]
