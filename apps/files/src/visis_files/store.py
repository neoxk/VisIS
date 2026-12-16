"""The FileStore interface: the only thing other visis code should depend on.

Implementations:
  LocalStore  (visis_files.local)  works on the mounted NAS datasets directly
  HttpStore   (visis_files.http)   talks to the visis-files service over HTTP

A new backend (S3, SFTP, an in-memory fake for tests, ...) subclasses FileStore and
implements the abstract methods; the convenience methods below come for free, and
tests/test_contract.py tells you whether it behaves like the others.

Conventions shared by every implementation:
  - Paths are absolute NAS paths (/mnt/tank/visiokom/jobs/1234/front.pdf), '/'-separated,
    without '.', '..' or trailing slashes. The same path works in the sim and on TrueNAS.
  - Writes are atomic: readers (and hotfolder RIPs) see the old file or the complete new
    one, never a half-written file.
  - Names that SMB would consider equal (case / Unicode normalization) are refused with
    NameCollision instead of silently creating a twin that Windows can't open.
  - Errors are the classes in visis_files.errors, whatever the backend.
"""
from __future__ import annotations

import io
from abc import ABC, abstractmethod
from collections.abc import Iterable, Iterator
from contextlib import AbstractContextManager
from typing import BinaryIO, Union

from .model import Entry, Kind, WriteMode

# What write() accepts: bytes, an open binary file, or an iterable of byte chunks.
Data = Union[bytes, bytearray, memoryview, BinaryIO, Iterable[bytes]]

CHUNK = 1024 * 1024


def iter_chunks(data: Data, chunk_size: int = CHUNK) -> Iterator[bytes]:
    if isinstance(data, (bytes, bytearray, memoryview)):
        yield bytes(data)
    elif hasattr(data, "read"):
        while chunk := data.read(chunk_size):
            yield chunk
    else:
        for chunk in data:
            if chunk:
                yield bytes(chunk)


class FileStore(ABC):
    # ---- primitives every backend implements ---------------------------------

    @abstractmethod
    def stat(self, path: str) -> Entry:
        """Entry for path. NotFound if it doesn't exist."""

    @abstractmethod
    def list(self, path: str, *, pattern: str | None = None, recursive: bool = False,
             kind: Kind | None = None, hidden: bool = False) -> list[Entry]:
        """Entries in directory `path`, sorted by path.

        pattern    shell glob matched against the name, case-insensitive ("*.pdf")
        recursive  include everything below, not just direct children
        kind       only files or only directories
        hidden     include dotfiles and OS junk (Thumbs.db, desktop.ini, ._*, .DS_Store)
        """

    @abstractmethod
    def open_read(self, path: str) -> AbstractContextManager[BinaryIO]:
        """Open a file for streaming reads: `with store.open_read(p) as f: f.read(n)`."""

    @abstractmethod
    def write(self, path: str, data: Data, *, mode: WriteMode = WriteMode.CREATE,
              if_match: str | None = None, parents: bool = True) -> Entry:
        """Atomically write a file and return its new Entry.

        mode      CREATE (default, never overwrites), REPLACE (must exist) or UPSERT
        if_match  etag from an earlier stat/list; PreconditionFailed if the file changed since
        parents   create missing parent directories
        """

    @abstractmethod
    def mkdir(self, path: str, *, parents: bool = True, exist_ok: bool = True) -> Entry:
        ...

    @abstractmethod
    def delete(self, path: str, *, recursive: bool = False, if_match: str | None = None) -> None:
        """Delete a file or directory. A non-empty directory needs recursive=True."""

    @abstractmethod
    def move(self, src: str, dst: str, *, overwrite: bool = False, parents: bool = True) -> Entry:
        """Move/rename a file or directory, also across datasets. Returns the new Entry."""

    @abstractmethod
    def copy(self, src: str, dst: str, *, overwrite: bool = False, parents: bool = True) -> Entry:
        """Copy a file or directory tree. Returns the new Entry."""

    # ---- conveniences built on the primitives --------------------------------

    def exists(self, path: str) -> bool:
        from .errors import NotFound
        try:
            self.stat(path)
            return True
        except NotFound:
            return False

    def files(self, path: str, pattern: str | None = None, *, recursive: bool = False) -> list[Entry]:
        return self.list(path, pattern=pattern, recursive=recursive, kind=Kind.FILE)

    def dirs(self, path: str, pattern: str | None = None, *, recursive: bool = False) -> list[Entry]:
        return self.list(path, pattern=pattern, recursive=recursive, kind=Kind.DIR)

    def read_bytes(self, path: str) -> bytes:
        with self.open_read(path) as f:
            return f.read()

    def read_text(self, path: str, encoding: str = "utf-8") -> str:
        return self.read_bytes(path).decode(encoding)

    def iter_bytes(self, path: str, chunk_size: int = CHUNK) -> Iterator[bytes]:
        with self.open_read(path) as f:
            while chunk := f.read(chunk_size):
                yield chunk

    def replace(self, path: str, data: Data, *, if_match: str | None = None) -> Entry:
        """Atomically replace an existing file (NotFound if there is none)."""
        return self.write(path, data, mode=WriteMode.REPLACE, if_match=if_match)

    def write_text(self, path: str, text: str, *, mode: WriteMode = WriteMode.CREATE,
                   if_match: str | None = None, encoding: str = "utf-8") -> Entry:
        return self.write(path, text.encode(encoding), mode=mode, if_match=if_match)

    def download(self, path: str, local_file: str) -> None:
        """Copy a store file to a local path (e.g. a scratch dir for a preflight tool)."""
        with self.open_read(path) as src, open(local_file, "wb") as dst:
            while chunk := src.read(CHUNK):
                dst.write(chunk)

    def upload(self, local_file: str, path: str, *, mode: WriteMode = WriteMode.CREATE) -> Entry:
        with open(local_file, "rb") as f:
            return self.write(path, f, mode=mode)

    def close(self) -> None:
        pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


class ChunkReader(io.RawIOBase):
    """Adapts an iterator of byte chunks to a readable binary file (used by HttpStore)."""

    def __init__(self, chunks: Iterator[bytes], on_close=None):
        self._chunks = chunks
        self._buf = b""
        self._on_close = on_close

    def readable(self) -> bool:
        return True

    def readinto(self, b) -> int:
        while not self._buf:
            try:
                self._buf = next(self._chunks)
            except StopIteration:
                return 0
        n = min(len(b), len(self._buf))
        b[:n] = self._buf[:n]
        self._buf = self._buf[n:]
        return n

    def close(self) -> None:
        if not self.closed and self._on_close:
            self._on_close()
        super().close()
