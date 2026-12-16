"""Errors raised by every FileStore implementation.

Each error has a stable `code` (sent over HTTP as {"error": code, "message": ...})
and the HTTP `status` the service answers with, so a remote store can raise
exactly the same exception class as a local one.
"""


class FileStoreError(Exception):
    code = "error"
    status = 500

    def __init__(self, message: str, path: str | None = None):
        super().__init__(message)
        self.message = message
        self.path = path


class InvalidPath(FileStoreError):
    """Not an absolute, normalized path, or a name that is not allowed on the NAS."""
    code, status = "invalid_path", 400


class OutsideRoots(FileStoreError):
    """The path is outside the roots this store is allowed to touch."""
    code, status = "outside_roots", 403


class AccessDenied(FileStoreError):
    """The filesystem refused (permissions/ACL)."""
    code, status = "access_denied", 403


class NotFound(FileStoreError):
    code, status = "not_found", 404


class WrongKind(FileStoreError):
    """A file was expected and it is a directory, or the other way round."""
    code, status = "wrong_kind", 409


class AlreadyExists(FileStoreError):
    code, status = "already_exists", 409


class NameCollision(FileStoreError):
    """Another entry has a name that SMB clients treat as the same name
    (differs only in letter case or Unicode normalization)."""
    code, status = "name_collision", 409


class NotEmpty(FileStoreError):
    code, status = "not_empty", 409


class PreconditionFailed(FileStoreError):
    """if_match was given and the entry changed since that etag was read."""
    code, status = "precondition_failed", 412


class TooLarge(FileStoreError):
    """The upload is bigger than allowed (max_bytes of an upload grant / FILES_MAX_UPLOAD)."""
    code, status = "too_large", 413


ERRORS: dict[str, type[FileStoreError]] = {
    cls.code: cls
    for cls in (FileStoreError, InvalidPath, OutsideRoots, AccessDenied, NotFound, WrongKind,
                AlreadyExists, NameCollision, NotEmpty, PreconditionFailed, TooLarge)
}
