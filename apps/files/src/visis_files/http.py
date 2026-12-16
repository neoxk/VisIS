"""FileStore client for the visis-files service. Same interface and errors as LocalStore."""
from __future__ import annotations

import io
from typing import BinaryIO

import httpx

from .errors import ERRORS, FileStoreError
from .model import Entry, Kind, WriteMode
from .store import ChunkReader, Data, FileStore, iter_chunks


class HttpStore(FileStore):
    """
    HttpStore("http://visis-files:8100", token="...")
    `client` may be any httpx.Client (e.g. FastAPI's TestClient) - then base_url is ignored.
    """

    def __init__(self, base_url: str = "", token: str | None = None, *,
                 client: httpx.Client | None = None, timeout: float = 60.0):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        if client is None:
            client = httpx.Client(base_url=base_url.rstrip("/"),
                                  timeout=httpx.Timeout(timeout, connect=5.0))
            self._owns_client = True
        else:
            self._owns_client = False
        client.headers.update(headers)
        self._c = client

    # ---- plumbing --------------------------------------------------------------

    @staticmethod
    def _raise_for(r: httpx.Response) -> None:
        if r.is_success:
            return
        try:
            body = r.json()
        except ValueError:
            body = {}
        code = body.get("error") if isinstance(body, dict) else None
        if code in ERRORS:
            raise ERRORS[code](body.get("message", code), body.get("path"))
        detail = body.get("detail") if isinstance(body, dict) else None
        raise FileStoreError(f"HTTP {r.status_code}: {detail or r.text[:200]}")

    def _call(self, method: str, url: str, **kw) -> httpx.Response:
        r = self._c.request(method, url, **kw)
        self._raise_for(r)
        return r

    @staticmethod
    def _if_match(etag: str | None) -> dict:
        return {"If-Match": etag} if etag else {}

    # ---- FileStore ---------------------------------------------------------------

    def stat(self, path: str) -> Entry:
        return Entry.from_json(self._call("GET", "/v1/stat", params={"path": path}).json())

    def list(self, path: str, *, pattern: str | None = None, recursive: bool = False,
             kind: Kind | None = None, hidden: bool = False) -> list[Entry]:
        params = {"path": path, "recursive": recursive, "hidden": hidden}
        if pattern:
            params["pattern"] = pattern
        if kind:
            params["kind"] = Kind(kind).value
        r = self._call("GET", "/v1/list", params=params)
        return [Entry.from_json(e) for e in r.json()["entries"]]

    def open_read(self, path: str) -> BinaryIO:
        req = self._c.build_request("GET", "/v1/file", params={"path": path})
        r = self._c.send(req, stream=True)
        if not r.is_success:
            r.read()
            r.close()
            self._raise_for(r)
        return io.BufferedReader(ChunkReader(r.iter_bytes(), on_close=r.close))

    def write(self, path: str, data: Data, *, mode: WriteMode = WriteMode.CREATE,
              if_match: str | None = None, parents: bool = True) -> Entry:
        content = bytes(data) if isinstance(data, (bytes, bytearray, memoryview)) else iter_chunks(data)
        r = self._call("PUT", "/v1/file", content=content,
                       params={"path": path, "mode": WriteMode(mode).value, "parents": parents},
                       headers={"Content-Type": "application/octet-stream", **self._if_match(if_match)})
        return Entry.from_json(r.json())

    def mkdir(self, path: str, *, parents: bool = True, exist_ok: bool = True) -> Entry:
        r = self._call("POST", "/v1/mkdir", json={"path": path, "parents": parents, "exist_ok": exist_ok})
        return Entry.from_json(r.json())

    def delete(self, path: str, *, recursive: bool = False, if_match: str | None = None) -> None:
        self._call("DELETE", "/v1/file", params={"path": path, "recursive": recursive},
                   headers=self._if_match(if_match))

    def move(self, src: str, dst: str, *, overwrite: bool = False, parents: bool = True) -> Entry:
        r = self._call("POST", "/v1/move", json={"src": src, "dst": dst, "overwrite": overwrite, "parents": parents})
        return Entry.from_json(r.json())

    def copy(self, src: str, dst: str, *, overwrite: bool = False, parents: bool = True) -> Entry:
        r = self._call("POST", "/v1/copy", json={"src": src, "dst": dst, "overwrite": overwrite, "parents": parents})
        return Entry.from_json(r.json())

    # ---- browser links (service feature, not part of FileStore) ------------------------

    def upload_link(self, path: str | None = None, *, dir: str | None = None,
                    mode: WriteMode = WriteMode.CREATE, expires_in: int = 900,
                    max_bytes: int | None = None) -> dict:
        """Signed URL a browser can PUT one file to. Give `path` (exact file) or `dir`
        (the browser adds ?name=<its file name>). Returns {"url", "method", "expires_at"}."""
        return self._call("POST", "/v1/grants", json={
            "op": "upload", "path": path, "dir": dir, "mode": WriteMode(mode).value,
            "expires_in": expires_in, "max_bytes": max_bytes}).json()

    def download_link(self, path: str, *, expires_in: int = 900) -> dict:
        return self._call("POST", "/v1/grants", json={
            "op": "download", "path": path, "expires_in": expires_in}).json()

    def close(self) -> None:
        if self._owns_client:
            self._c.close()
