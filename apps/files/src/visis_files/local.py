"""FileStore over the mounted NAS datasets (in the service container, or any container
that mounts /mnt/tank/...).

Behaviour that matters on TrueNAS:
  - Every dataset is its own filesystem: rename() across datasets fails with EXDEV, so
    move() falls back to copy + delete (and the copy is itself atomic at the target).
  - Atomic writes: data goes to a hidden temp file in the target directory, is fsynced,
    then renamed into place. Watchers see IN_MOVED_TO with a complete file.
  - CREATE never overwrites, even under a race: commit uses renameat2(RENAME_NOREPLACE),
    falling back to link()+unlink() where the filesystem doesn't support it.
"""
from __future__ import annotations

import ctypes
import dataclasses
import errno
import fnmatch
import hashlib
import os
import posixpath
import secrets
import shutil
import stat as st
from collections.abc import Iterable
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import BinaryIO

from . import errors as E
from .model import Entry, Kind, WriteMode
from .names import TEMP_PREFIX, check_name, check_path, is_hidden, numbered, smb_key
from .store import CHUNK, Data, FileStore, iter_chunks

_ERRNO = {
    errno.ENOENT: E.NotFound, errno.EEXIST: E.AlreadyExists, errno.ENOTEMPTY: E.NotEmpty,
    errno.EISDIR: E.WrongKind, errno.ENOTDIR: E.WrongKind, errno.EACCES: E.AccessDenied,
    errno.EPERM: E.AccessDenied, errno.EROFS: E.AccessDenied, errno.ENAMETOOLONG: E.InvalidPath,
}


@contextmanager
def _os(path: str):
    """Translate OSError into FileStoreError."""
    try:
        yield
    except OSError as e:
        cls = _ERRNO.get(e.errno, E.FileStoreError)
        raise cls(f"{e.strerror or e}: {path}", path) from e


# ---- renameat2(RENAME_NOREPLACE) --------------------------------------------------

_libc = ctypes.CDLL(None, use_errno=True)
_renameat2 = getattr(_libc, "renameat2", None)
_AT_FDCWD, _RENAME_NOREPLACE = -100, 1
_noreplace_ok = _renameat2 is not None


def _rename_noreplace(src: str, dst: str) -> None:
    """rename() that fails with EEXIST instead of replacing dst."""
    global _noreplace_ok
    if _noreplace_ok:
        if _renameat2(_AT_FDCWD, os.fsencode(src), _AT_FDCWD, os.fsencode(dst), _RENAME_NOREPLACE) == 0:
            return
        err = ctypes.get_errno()
        if err not in (errno.EINVAL, errno.ENOSYS, errno.ENOTSUP):
            raise OSError(err, os.strerror(err), dst)
        _noreplace_ok = False          # filesystem can't do it: use the fallback from now on
    if os.path.isdir(src) and not os.path.islink(src):
        if os.path.lexists(dst):       # rename() would replace an empty dir
            raise FileExistsError(errno.EEXIST, "File exists", dst)
        os.rename(src, dst)
    else:
        os.link(src, dst)              # atomic, fails with EEXIST
        os.unlink(src)


def _fsync_dir(path: str) -> None:
    try:
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _temp_name(parent: str, suffix: str = ".part") -> str:
    return posixpath.join(parent, f"{TEMP_PREFIX}{secrets.token_hex(6)}{suffix}")


def _make_entry(path: str, s: os.stat_result) -> Entry:
    is_dir = st.S_ISDIR(s.st_mode)
    return Entry(
        path=path,
        name=posixpath.basename(path) or "/",
        kind=Kind.DIR if is_dir else Kind.FILE,
        size=0 if is_dir else s.st_size,
        mtime=datetime.fromtimestamp(s.st_mtime_ns / 1e9, tz=timezone.utc),
        etag=f"{s.st_ino:x}-{s.st_mtime_ns:x}-{0 if is_dir else s.st_size:x}",
    )


class LocalStore(FileStore):
    """FileStore on a local/mounted filesystem, limited to `roots`.

    roots: directories this store may touch, e.g. ["/mnt/tank/visiokom"]. Anything else
    (including symlinks pointing out of them) raises OutsideRoots.
    """

    def __init__(self, roots: Iterable[str]):
        self.roots = [check_path(r) for r in roots]
        if not self.roots:
            raise ValueError("LocalStore needs at least one root")
        self._real_roots = [os.path.realpath(r) for r in self.roots]

    # ---- path checks -----------------------------------------------------------

    def _check(self, path: str) -> str:
        check_path(path)
        if not any(path == r or path.startswith(r.rstrip("/") + "/") for r in self.roots):
            raise E.OutsideRoots(f"not under {', '.join(self.roots)}: {path}", path)
        real = os.path.realpath(path)
        if not any(real == r or real.startswith(r.rstrip("/") + "/") for r in self._real_roots):
            raise E.OutsideRoots(f"resolves outside the allowed roots (symlink?): {path}", path)
        return path

    def _check_not_root(self, path: str, what: str) -> None:
        if path in self.roots:
            raise E.InvalidPath(f"cannot {what} a root: {path}", path)

    def _root_of(self, path: str) -> str:
        return max((r for r in self.roots if path == r or path.startswith(r.rstrip("/") + "/")), key=len)

    @staticmethod
    def _find_smb_twin(parent: str, name: str) -> str | None:
        """Name of the entry in parent that SMB treats as `name` (exact match first)."""
        if os.path.lexists(posixpath.join(parent, name)):
            return name
        key = smb_key(name)
        try:
            with os.scandir(parent) as it:
                for d in it:
                    if not d.name.startswith(TEMP_PREFIX) and smb_key(d.name) == key:
                        return d.name
        except FileNotFoundError:
            pass
        return None

    def _target(self, path: str, *, parents: bool, taken_ok: bool = False) -> tuple[str, str, bool]:
        """Validate a path we're about to create/replace. Returns (parent, name, exists).
        taken_ok: an SMB twin is fine (mode=rename picks another name anyway)."""
        self._check_not_root(path, "write to")
        parent, name = posixpath.split(path)
        check_name(name, path)
        if parents:
            self._makedirs(parent)
        elif not os.path.isdir(parent):
            raise E.NotFound(f"parent directory does not exist: {parent}", parent)
        twin = self._find_smb_twin(parent, name)
        if twin is not None and twin != name and not taken_ok:
            raise E.NameCollision(f"{name!r} collides with existing {twin!r} on SMB (case/accents)", path)
        return parent, name, (twin is not None) if taken_ok else (twin == name)

    def _makedirs(self, path: str) -> None:
        """mkdir -p, validating and collision-checking every new component."""
        root = self._root_of(path)
        if not os.path.isdir(root):
            raise E.NotFound(f"root does not exist: {root}", root)
        cur = root
        for name in path[len(root):].strip("/").split("/") if path != root else []:
            twin = self._find_smb_twin(cur, name)
            nxt = posixpath.join(cur, name)
            if twin is None:
                check_name(name, nxt)
                with _os(nxt):
                    try:
                        os.mkdir(nxt)
                    except FileExistsError:
                        pass
            elif twin != name:
                raise E.NameCollision(f"{name!r} collides with existing {twin!r} on SMB (case/accents)", nxt)
            if not os.path.isdir(nxt):
                raise E.WrongKind(f"not a directory: {nxt}", nxt)
            cur = nxt

    def _check_etag(self, path: str, if_match: str | None) -> None:
        if if_match is None:
            return
        try:
            current = self.stat(path).etag
        except E.NotFound:
            raise E.PreconditionFailed(f"if_match given but {path} does not exist", path) from None
        if current != if_match:
            raise E.PreconditionFailed(f"{path} changed (etag {current}, expected {if_match})", path)

    # ---- reading ---------------------------------------------------------------

    def stat(self, path: str) -> Entry:
        self._check(path)
        with _os(path):
            return _make_entry(path, os.stat(path))

    def list(self, path: str, *, pattern: str | None = None, recursive: bool = False,
             kind: Kind | None = None, hidden: bool = False) -> list[Entry]:
        self._check(path)
        if not self.stat(path).is_dir:
            raise E.WrongKind(f"not a directory: {path}", path)
        kind = Kind(kind) if kind else None
        pat = smb_key(pattern) if pattern else None
        out, stack = [], [path]
        while stack:
            d = stack.pop()
            try:
                with os.scandir(d) as it:
                    items = list(it)
            except FileNotFoundError:
                continue                # removed while we walked
            except PermissionError as e:
                if d == path:
                    raise E.AccessDenied(f"{e.strerror}: {d}", d) from e
                continue
            for de in items:
                if de.name.startswith(TEMP_PREFIX) or (not hidden and is_hidden(de.name)):
                    continue
                p = posixpath.join(d, de.name)
                try:
                    e = _make_entry(p, de.stat())
                except OSError:
                    continue            # vanished or dangling symlink
                if recursive and e.is_dir and not de.is_symlink():
                    stack.append(p)
                if kind and e.kind is not kind:
                    continue
                if pat and not fnmatch.fnmatchcase(smb_key(de.name), pat):
                    continue
                out.append(e)
        return sorted(out, key=lambda e: e.path)

    def open_read(self, path: str) -> BinaryIO:
        self._check(path)
        with _os(path):
            f = open(path, "rb")
        if st.S_ISDIR(os.fstat(f.fileno()).st_mode):
            f.close()
            raise E.WrongKind(f"is a directory: {path}", path)
        return f

    def local_path(self, path: str) -> str:
        """The real filesystem path (for tools that need one, e.g. Ghostscript)."""
        return self._check(path)

    # ---- writing ---------------------------------------------------------------

    def write(self, path: str, data: Data, *, mode: WriteMode = WriteMode.CREATE,
              if_match: str | None = None, parents: bool = True) -> Entry:
        self._check(path)
        mode = WriteMode(mode)
        rename = mode is WriteMode.RENAME
        if rename and if_match:
            raise E.InvalidPath("if_match makes no sense with mode=rename", path)
        parent, _, exists = self._target(path, parents=parents, taken_ok=rename)
        if exists and not rename and os.path.isdir(path):
            raise E.WrongKind(f"is a directory: {path}", path)
        if mode is WriteMode.CREATE and exists:
            raise E.AlreadyExists(f"already exists: {path}", path)
        if mode is WriteMode.REPLACE and not exists:
            raise E.NotFound(f"does not exist (mode=replace): {path}", path)
        self._check_etag(path, if_match)

        tmp = _temp_name(parent)
        digest = hashlib.sha256()
        try:
            with _os(path):
                fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o666)
                with os.fdopen(fd, "wb") as f:
                    for chunk in iter_chunks(data):
                        f.write(chunk)
                        digest.update(chunk)
                    f.flush()
                    os.fsync(f.fileno())
            path = self._commit(tmp, path, mode, if_match)
        except BaseException:
            try:
                os.unlink(tmp)
            except FileNotFoundError:
                pass
            raise
        _fsync_dir(parent)
        return dataclasses.replace(self.stat(path), sha256=digest.hexdigest())

    def _commit(self, tmp: str, path: str, mode: WriteMode, if_match: str | None) -> str:
        """Rename a finished temp file/dir into place according to mode. Returns the final path."""
        with _os(path):
            if mode is WriteMode.CREATE:
                _rename_noreplace(tmp, path)
                return path
            if mode is WriteMode.RENAME:
                parent, name = posixpath.split(path)
                for n in range(1, 10000):
                    cand = name if n == 1 else numbered(name, n)
                    if self._find_smb_twin(parent, cand) is not None:
                        continue
                    try:
                        _rename_noreplace(tmp, posixpath.join(parent, cand))
                        return posixpath.join(parent, cand)
                    except FileExistsError:
                        continue                   # someone took it just now: next number
                raise E.AlreadyExists(f"no free name for {path}", path)
            if mode is WriteMode.REPLACE and not os.path.lexists(path):
                raise E.NotFound(f"was removed while writing (mode=replace): {path}", path)
            self._check_etag(path, if_match)       # re-check: narrows the race to a few µs
            os.replace(tmp, path)
            return path

    def mkdir(self, path: str, *, parents: bool = True, exist_ok: bool = True) -> Entry:
        self._check(path)
        if os.path.isdir(path) and path in self.roots:
            if not exist_ok:
                raise E.AlreadyExists(f"already exists: {path}", path)
            return self.stat(path)
        parent, name, exists = self._target(path, parents=parents)
        if exists:
            if not os.path.isdir(path):
                raise E.WrongKind(f"exists and is a file: {path}", path)
            if not exist_ok:
                raise E.AlreadyExists(f"already exists: {path}", path)
        else:
            self._makedirs(path)
        return self.stat(path)

    def delete(self, path: str, *, recursive: bool = False, if_match: str | None = None) -> None:
        self._check(path)
        self._check_not_root(path, "delete")
        self._check_etag(path, if_match)
        with _os(path):
            if os.path.isdir(path) and not os.path.islink(path):
                if recursive:
                    shutil.rmtree(path)
                else:
                    os.rmdir(path)
            else:
                os.unlink(path)

    def move(self, src: str, dst: str, *, overwrite: bool = False, parents: bool = True) -> Entry:
        self._check(src)
        self._check(dst)
        self._check_not_root(src, "move")
        if src == dst:
            return self.stat(src)
        if dst.startswith(src + "/"):
            raise E.InvalidPath(f"cannot move a directory into itself: {src} -> {dst}", dst)
        s = self.stat(src)
        sp, sn = posixpath.split(src)
        dp, dn = posixpath.split(dst)
        if sp == dp and smb_key(sn) == smb_key(dn):          # case-only rename of the same entry
            check_name(dn, dst)
            with _os(dst):
                os.rename(src, dst)
            return self.stat(dst)
        _, _, exists = self._target(dst, parents=parents)
        self._check_overwrite(s, dst, exists, overwrite)
        with _os(dst):
            try:
                if exists:
                    os.replace(src, dst)
                else:
                    _rename_noreplace(src, dst)
            except OSError as e:
                if e.errno != errno.EXDEV:
                    raise
                # different datasets: copy (atomically) to the target, then delete the source
                self._copy_into_place(src, dst, s.is_dir, replace=exists)
                if s.is_dir:
                    shutil.rmtree(src)
                else:
                    os.unlink(src)
        _fsync_dir(dp)
        return self.stat(dst)

    def copy(self, src: str, dst: str, *, overwrite: bool = False, parents: bool = True) -> Entry:
        self._check(src)
        self._check(dst)
        if src == dst or dst.startswith(src + "/"):
            raise E.InvalidPath(f"cannot copy onto/into itself: {src} -> {dst}", dst)
        s = self.stat(src)
        _, _, exists = self._target(dst, parents=parents)
        self._check_overwrite(s, dst, exists, overwrite)
        self._copy_into_place(src, dst, s.is_dir, replace=exists)
        return self.stat(dst)

    def _check_overwrite(self, s: Entry, dst: str, exists: bool, overwrite: bool) -> None:
        if not exists:
            return
        if not overwrite:
            raise E.AlreadyExists(f"already exists: {dst}", dst)
        if s.is_dir or os.path.isdir(dst):
            raise E.WrongKind(f"overwrite only replaces a file with a file: {dst}", dst)

    def _copy_into_place(self, src: str, dst: str, is_dir: bool, *, replace: bool) -> None:
        """Build a copy under a temp name next to dst, then rename it into place."""
        parent = posixpath.dirname(dst)
        tmp = _temp_name(parent, ".dir" if is_dir else ".part")
        try:
            with _os(src):
                if is_dir:
                    shutil.copytree(src, tmp, symlinks=True, copy_function=_copy_file)
                else:
                    _copy_file(src, tmp)
            self._commit(tmp, dst, WriteMode.UPSERT if replace else WriteMode.CREATE, None)
        except BaseException:
            if os.path.isdir(tmp):
                shutil.rmtree(tmp, ignore_errors=True)
            elif os.path.lexists(tmp):
                os.unlink(tmp)
            raise


def _copy_file(src: str, dst: str) -> str:
    """Copy content + mtime only. Permissions/ACLs come from the target dataset's inheritance,
    as they would for a file an operator copied there over SMB."""
    with open(src, "rb") as fi, open(dst, "xb") as fo:
        shutil.copyfileobj(fi, fo, CHUNK)
        fo.flush()
        os.fsync(fo.fileno())
    s = os.stat(src)
    os.utime(dst, ns=(s.st_atime_ns, s.st_mtime_ns))
    return dst
