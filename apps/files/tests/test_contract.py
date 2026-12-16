"""Behaviour every FileStore must have. Runs against LocalStore and against HttpStore
talking to the real FastAPI app, so both backends are held to the same contract.
To check a new backend, add it to the `store` fixture."""
import dataclasses
import hashlib
import io
import os
import unicodedata

import pytest
from fastapi.testclient import TestClient

from visis_files import (AlreadyExists, InvalidPath, Kind, NameCollision, NotEmpty, NotFound,
                         OutsideRoots, PreconditionFailed, WriteMode, WrongKind)
from visis_files.http import HttpStore
from visis_files.local import LocalStore
from visis_files.names import TEMP_PREFIX
from visis_files.server import create_app

TOKEN = "test-token"


@pytest.fixture
def root(tmp_path):
    r = tmp_path / "mnt" / "tank" / "visiokom"
    for d in ("inbox/email", "jobs", "hotfolders/digital"):
        (r / d).mkdir(parents=True)
    return str(r)


@pytest.fixture(params=["local", "http"])
def store(request, root):
    local = LocalStore([root])
    if request.param == "local":
        yield local
    else:
        with TestClient(create_app(local, TOKEN)) as client:
            yield HttpStore(token=TOKEN, client=client)


def leftovers(root):
    return [os.path.join(d, n) for d, ds, fs in os.walk(root) for n in ds + fs if n.startswith(TEMP_PREFIX)]


# ---- write / read ---------------------------------------------------------------

def test_write_read_roundtrip(store, root):
    p = f"{root}/jobs/1234/front.pdf"
    e = store.write(p, b"%PDF-1.7 hello")
    assert (e.path, e.name, e.kind, e.size) == (p, "front.pdf", Kind.FILE, 14)
    assert store.read_bytes(p) == b"%PDF-1.7 hello"
    assert store.stat(p) == dataclasses.replace(e, sha256=None)
    assert e.sha256 == hashlib.sha256(b"%PDF-1.7 hello").hexdigest()
    assert store.exists(p) and not store.exists(f"{root}/jobs/nope.pdf")
    assert leftovers(root) == []


def test_create_never_overwrites(store, root):
    p = f"{root}/jobs/a.pdf"
    store.write(p, b"one")
    with pytest.raises(AlreadyExists):
        store.write(p, b"two")
    assert store.read_bytes(p) == b"one"


def test_replace_and_upsert(store, root):
    p = f"{root}/jobs/a.pdf"
    with pytest.raises(NotFound):
        store.replace(p, b"x")
    e1 = store.write(p, b"one", mode=WriteMode.UPSERT)
    e2 = store.replace(p, b"two!")
    assert e2.etag != e1.etag and e2.size == 4
    e3 = store.write(p, b"three", mode=WriteMode.UPSERT)
    assert store.read_bytes(p) == b"three" and e3.etag != e2.etag


def test_rename_mode_keeps_both(store, root):
    p = f"{root}/jobs/logo.pdf"
    names = [store.write(p, bytes([i]), mode=WriteMode.RENAME).name for i in range(3)]
    assert names == ["logo.pdf", "logo (2).pdf", "logo (3).pdf"]
    assert store.write(f"{root}/jobs/LOGO.PDF", b"x", mode="rename").name == "LOGO (4).PDF"
    assert store.read_bytes(p) == b"\x00"


def test_if_match(store, root):
    p = f"{root}/jobs/a.pdf"
    e = store.write(p, b"one")
    store.replace(p, b"two", if_match=e.etag)
    with pytest.raises(PreconditionFailed):
        store.replace(p, b"three", if_match=e.etag)      # stale etag
    with pytest.raises(PreconditionFailed):
        store.delete(p, if_match=e.etag)
    assert store.read_bytes(p) == b"two"
    store.delete(p, if_match=store.stat(p).etag)
    assert not store.exists(p)


def test_streaming_large_write_and_read(store, root):
    blob = os.urandom(5 * 1024 * 1024 + 123)
    p = f"{root}/jobs/big.tif"
    store.write(p, io.BytesIO(blob))                                         # file object
    store.write(f"{root}/jobs/big2.tif", (blob[i:i + 70000] for i in range(0, len(blob), 70000)))  # generator
    assert store.read_bytes(p) == blob
    assert b"".join(store.iter_bytes(f"{root}/jobs/big2.tif", 99999)) == blob
    with store.open_read(p) as f:
        assert f.read(10) == blob[:10] and f.read(5) == blob[10:15]


def test_failed_write_leaves_nothing(store, root):
    def broken():
        yield b"partial"
        raise RuntimeError("upload died")
    p = f"{root}/jobs/x.pdf"
    with pytest.raises(Exception):
        store.write(p, broken())
    assert not os.path.exists(p) and leftovers(root) == []


def test_parents(store, root):
    with pytest.raises(NotFound):
        store.write(f"{root}/jobs/new/deep/a.pdf", b"x", parents=False)
    store.write(f"{root}/jobs/new/deep/a.pdf", b"x")
    assert store.stat(f"{root}/jobs/new/deep").is_dir


def test_wrong_kind(store, root):
    with pytest.raises(WrongKind):
        store.read_bytes(f"{root}/jobs")
    store.write(f"{root}/jobs/f", b"x")
    with pytest.raises(WrongKind):
        store.list(f"{root}/jobs/f")
    with pytest.raises(WrongKind):
        store.write(f"{root}/jobs/f/child.pdf", b"x")
    with pytest.raises(WrongKind):
        store.write(f"{root}/jobs", b"x", mode=WriteMode.UPSERT)


# ---- names and paths ---------------------------------------------------------------

@pytest.mark.parametrize("bad", ["relative/a.pdf", "{root}/jobs/../inbox/a.pdf", "{root}/jobs/./a.pdf",
                                 "{root}/jobs/", "{root}//jobs/a.pdf", f"{{root}}/jobs/{TEMP_PREFIX}x"])
def test_invalid_paths(store, root, bad):
    with pytest.raises(InvalidPath):
        store.write(bad.format(root=root), b"x")


@pytest.mark.parametrize("name", ["a:b.pdf", "what?.pdf", 'q"uote.pdf', "CON.pdf", "lpt1", "trailing.",
                                  "trailing ", "tab\there.pdf"])
def test_names_windows_cant_open(store, root, name):
    with pytest.raises(InvalidPath):
        store.write(f"{root}/jobs/{name}", b"x")


def test_outside_roots(store, root, tmp_path):
    with pytest.raises(OutsideRoots):
        store.write(str(tmp_path / "elsewhere.pdf"), b"x")
    with pytest.raises(OutsideRoots):
        store.stat("/etc/passwd")
    os.symlink(str(tmp_path), f"{root}/jobs/escape")
    with pytest.raises(OutsideRoots):
        store.write(f"{root}/jobs/escape/evil.pdf", b"x")


def test_case_collision(store, root):
    store.write(f"{root}/jobs/Front.pdf", b"x")
    for twin in ("front.pdf", "FRONT.PDF"):
        with pytest.raises(NameCollision):
            store.write(f"{root}/jobs/{twin}", b"y", mode=WriteMode.UPSERT)
    store.mkdir(f"{root}/jobs/Order 7")
    with pytest.raises(NameCollision):
        store.write(f"{root}/jobs/order 7/a.pdf", b"x")


def test_unicode_normalization_collision(store, root):
    nfd = unicodedata.normalize("NFD", "Čokolada.pdf")       # as macOS sends it
    nfc = unicodedata.normalize("NFC", "Čokolada.pdf")
    store.write(f"{root}/jobs/{nfd}", b"x")
    with pytest.raises(NameCollision):
        store.write(f"{root}/jobs/{nfc}", b"y")
    assert store.read_bytes(f"{root}/jobs/{nfd}") == b"x"   # exact name still works


# ---- listing ---------------------------------------------------------------------

def test_list(store, root):
    inbox = f"{root}/inbox/email"
    for n in ("b.PDF", "a.pdf", "c.tif", "Thumbs.db", ".DS_Store", "._a.pdf", "~$offer.docx"):
        open(f"{inbox}/{n}", "wb").close()
    open(f"{inbox}/{TEMP_PREFIX}abc.part", "wb").close()      # in-flight write of another process
    os.mkdir(f"{inbox}/sub")
    open(f"{inbox}/sub/d.pdf", "wb").close()

    names = lambda es: [e.name for e in es]
    assert names(store.list(inbox)) == ["a.pdf", "b.PDF", "c.tif", "sub"]
    assert names(store.files(inbox, "*.pdf")) == ["a.pdf", "b.PDF"]               # case-insensitive
    assert names(store.dirs(inbox)) == ["sub"]
    assert names(store.files(inbox, "*.pdf", recursive=True)) == ["a.pdf", "b.PDF", "d.pdf"]
    hidden = names(store.list(inbox, hidden=True))
    assert {"Thumbs.db", ".DS_Store", "._a.pdf", "~$offer.docx"} <= set(hidden)
    assert not any(n.startswith(TEMP_PREFIX) for n in hidden)
    with pytest.raises(NotFound):
        store.list(f"{root}/nope")


# ---- mkdir / delete -----------------------------------------------------------------

def test_mkdir(store, root):
    e = store.mkdir(f"{root}/jobs/2024/0001")
    assert e.is_dir and e.size == 0
    store.mkdir(f"{root}/jobs/2024/0001")                     # exist_ok default
    with pytest.raises(AlreadyExists):
        store.mkdir(f"{root}/jobs/2024/0001", exist_ok=False)
    with pytest.raises(NotFound):
        store.mkdir(f"{root}/jobs/x/y", parents=False)
    store.write(f"{root}/jobs/file", b"")
    with pytest.raises(WrongKind):
        store.mkdir(f"{root}/jobs/file")


def test_delete(store, root):
    store.write(f"{root}/jobs/j/a.pdf", b"x")
    with pytest.raises(NotEmpty):
        store.delete(f"{root}/jobs/j")
    store.delete(f"{root}/jobs/j/a.pdf")
    store.delete(f"{root}/jobs/j")
    store.write(f"{root}/jobs/k/sub/a.pdf", b"x")
    store.delete(f"{root}/jobs/k", recursive=True)
    assert store.list(f"{root}/jobs") == []
    with pytest.raises(NotFound):
        store.delete(f"{root}/jobs/k")
    with pytest.raises(InvalidPath):
        store.delete(root, recursive=True)


# ---- move / copy ----------------------------------------------------------------------

def test_move_file(store, root):
    store.write(f"{root}/inbox/email/a.pdf", b"x")
    e = store.move(f"{root}/inbox/email/a.pdf", f"{root}/hotfolders/digital/1234_a.pdf")
    assert e.name == "1234_a.pdf" and store.read_bytes(e.path) == b"x"
    assert not store.exists(f"{root}/inbox/email/a.pdf")
    with pytest.raises(NotFound):
        store.move(f"{root}/inbox/email/a.pdf", f"{root}/jobs/a.pdf")


def test_move_overwrite(store, root):
    store.write(f"{root}/jobs/a.pdf", b"new")
    store.write(f"{root}/jobs/b.pdf", b"old")
    with pytest.raises(AlreadyExists):
        store.move(f"{root}/jobs/a.pdf", f"{root}/jobs/b.pdf")
    store.move(f"{root}/jobs/a.pdf", f"{root}/jobs/b.pdf", overwrite=True)
    assert store.read_bytes(f"{root}/jobs/b.pdf") == b"new"
    store.write(f"{root}/jobs/c.pdf", b"c")
    with pytest.raises(NameCollision):
        store.move(f"{root}/jobs/c.pdf", f"{root}/jobs/B.PDF", overwrite=True)


def test_case_only_rename(store, root):
    store.write(f"{root}/jobs/front.PDF", b"x")
    e = store.move(f"{root}/jobs/front.PDF", f"{root}/jobs/front.pdf")
    assert [x.name for x in store.list(f"{root}/jobs")] == ["front.pdf"] and e.name == "front.pdf"


def test_move_dir(store, root):
    store.write(f"{root}/inbox/email/order/a.pdf", b"a")
    store.write(f"{root}/inbox/email/order/sub/b.pdf", b"b")
    store.move(f"{root}/inbox/email/order", f"{root}/jobs/1234")
    assert store.read_bytes(f"{root}/jobs/1234/sub/b.pdf") == b"b"
    with pytest.raises(InvalidPath):
        store.move(f"{root}/jobs/1234", f"{root}/jobs/1234/inside")
    with pytest.raises(InvalidPath):
        store.move(root, f"{root}/jobs/x")


def test_copy(store, root):
    store.write(f"{root}/jobs/1/a.pdf", b"a")
    store.write(f"{root}/jobs/1/s/b.pdf", b"b")
    e = store.copy(f"{root}/jobs/1/a.pdf", f"{root}/hotfolders/digital/a.pdf")
    assert store.read_bytes(e.path) == b"a" and store.exists(f"{root}/jobs/1/a.pdf")
    assert e.mtime == store.stat(f"{root}/jobs/1/a.pdf").mtime                 # mtime kept
    store.copy(f"{root}/jobs/1", f"{root}/jobs/2")
    assert store.read_bytes(f"{root}/jobs/2/s/b.pdf") == b"b"
    with pytest.raises(AlreadyExists):
        store.copy(f"{root}/jobs/1", f"{root}/jobs/2")
    with pytest.raises(WrongKind):
        store.copy(f"{root}/jobs/1", f"{root}/jobs/2", overwrite=True)        # no dir merging
    store.write(f"{root}/jobs/1/a.pdf", b"A", mode=WriteMode.REPLACE)
    store.copy(f"{root}/jobs/1/a.pdf", f"{root}/hotfolders/digital/a.pdf", overwrite=True)
    assert store.read_bytes(f"{root}/hotfolders/digital/a.pdf") == b"A"
    assert leftovers(root) == []
