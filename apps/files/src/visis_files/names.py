"""Path and file-name rules for the NAS.

The shared datasets are SMB datasets used from Windows and macOS, so a name has to be
valid for Windows Explorer, and two names that differ only in case or Unicode
normalization (macOS sends NFD "č", Windows NFC "č") are the same file to SMB clients.
"""
import posixpath
import re
import unicodedata

from .errors import InvalidPath

# Prefix of in-flight temp files/dirs. Never listed, never accepted as a name.
TEMP_PREFIX = ".~visis-"

_BAD_CHARS = re.compile(r'[<>:"\\|?*\x00-\x1f]')
_RESERVED = {"con", "prn", "aux", "nul", *(f"com{i}" for i in range(1, 10)), *(f"lpt{i}" for i in range(1, 10))}
_JUNK = {".ds_store", "thumbs.db", "desktop.ini", "ehthumbs.db", ".localized", "icon\r"}


def smb_key(name: str) -> str:
    """Two names with the same key are the same file to an SMB client."""
    return unicodedata.normalize("NFC", name).casefold()


def is_junk(name: str) -> bool:
    """OS clutter: Finder/Explorer metadata and editor lock files."""
    k = name.casefold()
    return k in _JUNK or k.startswith(("._", "~$", ".~lock."))


def is_hidden(name: str) -> bool:
    return name.startswith(".") or is_junk(name)


def check_path(path: str) -> str:
    """Absolute, normalized '/'-path; raises InvalidPath otherwise. Returns it unchanged."""
    if not isinstance(path, str) or not path.startswith("/"):
        raise InvalidPath(f"path must be absolute: {path!r}", path)
    if "\x00" in path:
        raise InvalidPath("path contains NUL", path)
    if path != "/" and (path.endswith("/") or posixpath.normpath(path) != path or path.startswith("//")):
        raise InvalidPath(f"path is not normalized (no '.', '..', '//' or trailing '/'): {path!r}", path)
    if any(part.startswith(TEMP_PREFIX) for part in path.split("/")):
        raise InvalidPath(f"{TEMP_PREFIX}* names are reserved for in-flight writes", path)
    return path


def safe_name(name: str, fallback: str = "file") -> str:
    """Turn an untrusted file name (browser upload, e-mail attachment, web order) into one
    check_name() accepts, keeping it as recognisable as possible."""
    name = unicodedata.normalize("NFC", name.replace("\\", "/").rsplit("/", 1)[-1])
    name = _BAD_CHARS.sub("_", name).strip().rstrip(". ").lstrip(".")  # no hidden/junk-looking names
    if name.split(".")[0].casefold().rstrip() in _RESERVED:
        name = "_" + name
    if not name:
        name = fallback
    stem, dot, ext = name.rpartition(".") if "." in name else (name, "", "")
    while len((stem + dot + ext).encode()) > 255:
        if len(stem) > 1:
            stem = stem[:-1]
        else:
            ext = ext[:-1]
    return (stem + dot + ext).rstrip(". ") or fallback


def numbered(name: str, n: int) -> str:
    """'logo.pdf', 2 -> 'logo (2).pdf'  (what Windows does on 'keep both')."""
    stem, dot, ext = name.rpartition(".") if "." in name.lstrip(".") else (name, "", "")
    return f"{stem} ({n}){dot}{ext}"


def check_name(name: str, path: str | None = None) -> str:
    """A name we may create. Raises InvalidPath with the reason."""
    why = None
    if not name or name in (".", ".."):
        why = "empty name"
    elif m := _BAD_CHARS.search(name):
        why = f"character {m.group()!r} is not allowed on Windows/SMB"
    elif name[-1] in " .":
        why = "name must not end with a space or a dot (Windows drops them)"
    elif name.split(".")[0].casefold().rstrip() in _RESERVED:
        why = "reserved Windows device name"
    elif len(name.encode()) > 255:
        why = "name longer than 255 bytes"
    elif name.startswith(TEMP_PREFIX):
        why = f"{TEMP_PREFIX}* names are reserved"
    if why:
        raise InvalidPath(f"{name!r}: {why}", path)
    return name
