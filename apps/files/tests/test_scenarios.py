"""The two flows the service exists for.

1. Browser upload: a PC on the LAN uses the web interface, attaches files, saves. The web
   backend decides where they go and gets a signed upload link; the browser PUTs the file
   to visis-files directly. The browser never sees FILES_TOKEN.
2. Order poller: a service on the NAS finds a new order on visiokom.si and streams its
   files into the right folder through visis-files.
"""
import hashlib
import os
import time

import pytest
from fastapi.testclient import TestClient

from visis_files import AlreadyExists, WriteMode
from visis_files.grants import Grant, Signer
from visis_files.http import HttpStore
from visis_files.local import LocalStore
from visis_files.names import TEMP_PREFIX, numbered, safe_name
from visis_files.server import create_app

TOKEN, KEY, WEB = "svc-token", "signing-key", "https://web.visiokom.si"


@pytest.fixture
def root(tmp_path):
    r = tmp_path / "visiokom"
    (r / "jobs").mkdir(parents=True)
    return str(r)


@pytest.fixture
def app(root):
    return create_app(LocalStore([root]), TOKEN, signing_key=KEY, public_url="http://truenas:8100",
                      cors_origins=[WEB])


@pytest.fixture
def backend(app):
    with TestClient(app) as c:
        yield HttpStore(token=TOKEN, client=c)


@pytest.fixture
def browser(app):
    with TestClient(app) as c:                     # no token
        yield c


def put(browser, url, data, **params):
    return browser.put(url.removeprefix("http://truenas:8100"), content=data, params=params)


# ---- 1. browser upload --------------------------------------------------------------------

def test_browser_attaches_files_to_an_order(backend, browser, root):
    link = backend.upload_link(dir=f"{root}/jobs/2024-0815/customer", mode=WriteMode.RENAME,
                               max_bytes=1000)
    assert link["method"] == "PUT" and link["url"].startswith("http://truenas:8100/x/")

    # the same link takes several files; browsers may send odd names
    r1 = put(browser, link["url"], b"%PDF a", name=r"C:\fakepath\Logo: final?.pdf")
    r2 = put(browser, link["url"], b"%PDF b", name="logo: final?.PDF")
    assert r1.status_code == r2.status_code == 200, (r1.text, r2.text)
    assert r1.json()["name"] == "Logo_ final_.pdf"
    assert r2.json()["name"] == "logo_ final_ (2).PDF"            # SMB twin -> kept both
    assert r1.json()["sha256"] == hashlib.sha256(b"%PDF a").hexdigest()
    assert [e.name for e in backend.files(f"{root}/jobs/2024-0815/customer")] == \
        ["Logo_ final_.pdf", "logo_ final_ (2).PDF"]


def test_browser_upload_limits(backend, browser, root):
    link = backend.upload_link(dir=f"{root}/jobs/x", max_bytes=10)
    r = put(browser, link["url"], b"0123456789AB", name="big.pdf")
    assert r.status_code == 413 and r.json()["error"] == "too_large"
    r = put(browser, link["url"], (b"0123456" for _ in range(3)), name="big.pdf")  # no Content-Length
    assert r.status_code == 413
    assert not any(n.startswith(TEMP_PREFIX) for _, ds, fs in os.walk(root) for n in ds + fs)
    assert put(browser, link["url"], b"ok", name="").status_code == 400        # dir link needs a name

    exact = backend.upload_link(f"{root}/jobs/x/proof.pdf")                    # fixed file, CREATE
    assert put(browser, exact["url"], b"1", name="ignored.exe").json()["name"] == "proof.pdf"
    assert put(browser, exact["url"], b"2").json()["error"] == "already_exists"


def test_links_cannot_be_forged_or_reused_for_other_things(backend, browser, root):
    up = backend.upload_link(f"{root}/jobs/a.pdf")["url"].removeprefix("http://truenas:8100")
    assert browser.get(up).status_code == 403                                   # upload link != download
    ticket = up.split("/x/")[1]
    forged = Signer("wrong-key").sign(Grant(op="upload", path=f"{root}/jobs/evil.pdf", exp=int(time.time()) + 60))
    assert browser.put(f"/x/{forged}", content=b"x").status_code == 403
    assert browser.put(f"/x/{ticket[:-2]}xx", content=b"x").status_code == 403
    expired = Signer(KEY).sign(Grant(op="upload", path=f"{root}/jobs/old.pdf", exp=int(time.time()) - 1))
    r = browser.put(f"/x/{expired}", content=b"x")
    assert r.status_code == 403 and "expired" in r.json()["message"]
    assert browser.get("/v1/list", params={"path": root}).status_code == 401  # API still needs the token


def test_browser_download_link(backend, browser, root):
    backend.write(f"{root}/jobs/proof.pdf", b"%PDF proof")
    link = backend.download_link(f"{root}/jobs/proof.pdf")
    r = browser.get(link["url"].removeprefix("http://truenas:8100"))
    assert r.status_code == 200 and r.content == b"%PDF proof"
    assert r.headers["content-disposition"].startswith("attachment")
    with pytest.raises(Exception):
        backend.download_link(f"{root}/jobs/missing.pdf")


def test_cors_preflight_for_the_web_interface(browser):
    r = browser.options("/x/whatever", headers={"Origin": WEB, "Access-Control-Request-Method": "PUT"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == WEB
    r = browser.options("/x/whatever", headers={"Origin": "https://evil.example",
                                                "Access-Control-Request-Method": "PUT"})
    assert "access-control-allow-origin" not in r.headers


# ---- 2. order poller ------------------------------------------------------------------------

def test_order_poller_streams_files_in(backend, root):
    remote = os.urandom(3 * 1024 * 1024)                      # stands in for an HTTP download
    stream = (remote[i:i + 65536] for i in range(0, len(remote), 65536))
    e = backend.write(f"{root}/jobs/web-10442/artwork.pdf", stream)
    assert e.sha256 == hashlib.sha256(remote).hexdigest() and e.size == len(remote)

    # poller crashed and retries the same order: CREATE refuses, nothing is overwritten
    with pytest.raises(AlreadyExists):
        backend.write(f"{root}/jobs/web-10442/artwork.pdf", b"again")
    assert backend.read_bytes(f"{root}/jobs/web-10442/artwork.pdf") == remote


# ---- names ------------------------------------------------------------------------------------

@pytest.mark.parametrize("raw,clean", [
    (r"C:\Users\ana\Desktop\letak.pdf", "letak.pdf"),
    ("../../etc/passwd", "passwd"),
    ("a<b>c|d.pdf", "a_b_c_d.pdf"),
    (".htaccess", "htaccess"),
    ("name. . ", "name"),
    ("CON.pdf", "_CON.pdf"),
    ("", "file"),
    ("...", "file"),
    ("x" * 300 + ".pdf", "x" * 251 + ".pdf"),
])
def test_safe_name(raw, clean):
    assert safe_name(raw) == clean


def test_numbered():
    assert numbered("logo.pdf", 2) == "logo (2).pdf"
    assert numbered("archive.tar.gz", 3) == "archive.tar (3).gz"
    assert numbered("README", 2) == "README (2)"
