"""LocalStore internals and HTTP-only behaviour."""
import errno
import os

import pytest
from fastapi.testclient import TestClient

import visis_files.local as L
from visis_files import AlreadyExists
from visis_files.http import HttpStore
from visis_files.names import TEMP_PREFIX
from visis_files.server import create_app


@pytest.fixture
def root(tmp_path):
    r = tmp_path / "visiokom"
    (r / "inbox").mkdir(parents=True)
    (r / "jobs").mkdir()
    return str(r)


@pytest.fixture
def exdev(monkeypatch):
    """Make inbox -> jobs behave like two ZFS datasets: rename() between them fails with EXDEV."""
    real_noreplace, real_replace = L._rename_noreplace, os.replace

    def crosses(src, dst):
        return ("/inbox" in src) != ("/inbox" in dst) and TEMP_PREFIX not in os.path.basename(src)

    def noreplace(src, dst):
        if crosses(src, dst):
            raise OSError(errno.EXDEV, "Invalid cross-device link")
        return real_noreplace(src, dst)

    def replace(src, dst):
        if crosses(src, dst):
            raise OSError(errno.EXDEV, "Invalid cross-device link")
        return real_replace(src, dst)

    monkeypatch.setattr(L, "_rename_noreplace", noreplace)
    monkeypatch.setattr(L.os, "replace", replace)


def test_move_across_datasets(root, exdev):
    s = L.LocalStore([root])
    s.write(f"{root}/inbox/a.pdf", b"file")
    s.write(f"{root}/inbox/order/x/b.pdf", b"tree")
    s.write(f"{root}/jobs/old.pdf", b"old")
    s.write(f"{root}/inbox/new.pdf", b"new")
    mt = s.stat(f"{root}/inbox/a.pdf").mtime

    assert s.move(f"{root}/inbox/a.pdf", f"{root}/jobs/a.pdf").mtime == mt
    s.move(f"{root}/inbox/order", f"{root}/jobs/order")
    s.move(f"{root}/inbox/new.pdf", f"{root}/jobs/old.pdf", overwrite=True)
    assert s.read_bytes(f"{root}/jobs/order/x/b.pdf") == b"tree"
    assert s.read_bytes(f"{root}/jobs/old.pdf") == b"new"
    assert os.listdir(f"{root}/inbox") == []
    assert sorted(os.listdir(f"{root}/jobs")) == ["a.pdf", "old.pdf", "order"]


def test_noreplace_fallback(root, monkeypatch):
    """Filesystems without renameat2 flags: link()+unlink() still never overwrites."""
    monkeypatch.setattr(L, "_noreplace_ok", False)
    s = L.LocalStore([root])
    s.write(f"{root}/jobs/a.pdf", b"one")
    s.write(f"{root}/jobs/b.pdf", b"two")
    with pytest.raises(FileExistsError):
        L._rename_noreplace(f"{root}/jobs/a.pdf", f"{root}/jobs/b.pdf")
    with pytest.raises(AlreadyExists):                       # also via the public API
        s.write(f"{root}/jobs/a.pdf", b"x")
    assert s.read_bytes(f"{root}/jobs/b.pdf") == b"two"
    s.move(f"{root}/jobs/a.pdf", f"{root}/jobs/c.pdf")
    assert s.read_bytes(f"{root}/jobs/c.pdf") == b"one" and not os.path.exists(f"{root}/jobs/a.pdf")


def test_renameat2_noreplace(root):
    for n in ("a", "b"):
        open(f"{root}/jobs/{n}", "w").write(n)
    with pytest.raises(FileExistsError):
        L._rename_noreplace(f"{root}/jobs/a", f"{root}/jobs/b")
    assert open(f"{root}/jobs/b").read() == "b"


def test_http_auth_and_range(root):
    app = create_app(L.LocalStore([root]), "secret")
    with TestClient(app) as c:
        assert c.get("/healthz").status_code == 200
        assert c.get("/v1/list", params={"path": root}).status_code == 401
        h = {"Authorization": "Bearer secret"}
        assert c.get("/v1/list", params={"path": root}, headers={"Authorization": "Bearer nope"}).status_code == 401
        r = c.put("/v1/file", params={"path": f"{root}/jobs/r.bin"}, content=b"0123456789", headers=h)
        assert r.status_code == 200, r.text
        r = c.get("/v1/file", params={"path": f"{root}/jobs/r.bin"}, headers={**h, "Range": "bytes=2-5"})
        assert r.status_code == 206 and r.content == b"2345"
        assert r.headers["X-Entry-Etag"] == HttpStore(client=c, token="secret").stat(f"{root}/jobs/r.bin").etag
        r = c.get("/v1/stat", params={"path": f"{root}/jobs/missing"}, headers=h)
        assert r.status_code == 404 and r.json()["error"] == "not_found"


def test_http_wrong_token_raises_store_error(root):
    from visis_files import FileStoreError
    with TestClient(create_app(L.LocalStore([root]), "secret")) as c:
        with pytest.raises(FileStoreError, match="401"):
            HttpStore(token="wrong", client=c).stat(root)
