"""visis-files HTTP service: exposes any FileStore over HTTP (JSON + raw file bodies).

Service API (Authorization: Bearer $FILES_TOKEN) - for other visis services / backends:
  GET    /v1/stat?path=                      -> Entry
  GET    /v1/list?path=&pattern=&recursive=&kind=&hidden=   -> {"entries": [Entry...]}
  GET    /v1/file?path=                      -> file bytes (Range requests supported)
  PUT    /v1/file?path=&mode=&parents=       body = file bytes, optional If-Match -> Entry
  DELETE /v1/file?path=&recursive=           optional If-Match
  POST   /v1/mkdir  {"path", "parents", "exist_ok"}         -> Entry
  POST   /v1/move   {"src", "dst", "overwrite", "parents"}  -> Entry
  POST   /v1/copy   {"src", "dst", "overwrite", "parents"}  -> Entry
  POST   /v1/grants {"op": "upload"|"download", "path" | "dir", "mode", "expires_in", "max_bytes"}
                                             -> {"url", "method", "expires_at"}

Browser links (no token; the signed ticket in the URL is the permission):
  PUT    /x/{ticket}[?name=<file name>]      body = file bytes -> Entry   (name: for "dir" grants)
  GET    /x/{ticket}                         -> file download

  GET    /healthz

Errors: HTTP status from the error class, body {"error": code, "message": ..., "path": ...}.
Interactive docs at /docs.
"""
import os
import posixpath
import secrets
import time
from collections.abc import Iterator
from datetime import datetime, timezone
from typing import Annotated, Literal

import anyio
from anyio import from_thread
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, model_validator

from . import __version__
from .errors import FileStoreError, InvalidPath, TooLarge, WrongKind
from .grants import Grant, Signer
from .local import LocalStore
from .model import Entry, Kind, WriteMode
from .names import check_path, safe_name
from .store import FileStore

MAX_GRANT_SECONDS = 24 * 3600


class MkdirBody(BaseModel):
    path: str
    parents: bool = True
    exist_ok: bool = True


class TransferBody(BaseModel):
    src: str
    dst: str
    overwrite: bool = False
    parents: bool = True


class GrantBody(BaseModel):
    op: Literal["upload", "download"]
    path: str | None = Field(None, description="the file to upload/download")
    dir: str | None = Field(None, description="upload only: folder to save into; the browser "
                                              "supplies the file name (?name=), which is sanitised")
    mode: WriteMode = Field(WriteMode.CREATE, description="upload only; 'rename' keeps both on a name clash")
    expires_in: int = Field(900, gt=0, le=MAX_GRANT_SECONDS, description="seconds")
    max_bytes: int | None = Field(None, gt=0, description="upload only: refuse bigger files")

    @model_validator(mode="after")
    def _one_target(self):
        if (self.path is None) == (self.dir is None):
            raise ValueError("give exactly one of path or dir")
        if self.op == "download" and self.dir is not None:
            raise ValueError("download needs path")
        return self


def _upload_body(request: Request, max_bytes: int | None, path: str) -> Iterator[bytes]:
    """Sync iterator over the request body, for store.write() running in a worker thread.
    Pulls each chunk from the event loop, enforcing max_bytes as it goes."""
    if max_bytes is not None and int(request.headers.get("content-length") or 0) > max_bytes:
        raise TooLarge(f"file is larger than {max_bytes} bytes", path)
    body = request.stream()

    async def next_chunk():
        try:
            return await body.__anext__()
        except StopAsyncIteration:
            return None

    def chunks():
        total = 0
        while (c := from_thread.run(next_chunk)) is not None:
            total += len(c)
            if max_bytes is not None and total > max_bytes:
                raise TooLarge(f"file is larger than {max_bytes} bytes", path)
            if c:
                yield c
    return chunks()


def create_app(store: FileStore, token: str | None, *, signing_key: str | None = None,
               public_url: str | None = None, cors_origins: list[str] | None = None) -> FastAPI:
    app = FastAPI(title="visis-files", version=__version__,
                  description="File access to the visis NAS datasets.")
    bearer = HTTPBearer(auto_error=False)
    signer = Signer(signing_key or token or secrets.token_hex(32))
    if cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=cors_origins, allow_methods=["GET", "PUT"],
                           allow_headers=["Content-Type"], expose_headers=["X-Entry-Etag"], max_age=3600)

    def auth(cred: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
        if token and not (cred and secrets.compare_digest(cred.credentials.encode(), token.encode())):
            raise HTTPException(401, "missing or wrong bearer token", headers={"WWW-Authenticate": "Bearer"})

    @app.exception_handler(FileStoreError)
    async def store_error(request: Request, exc: FileStoreError):
        return JSONResponse({"error": exc.code, "message": exc.message, "path": exc.path},
                            status_code=exc.status)

    @app.get("/healthz", include_in_schema=False)
    def healthz():
        return {"ok": True}

    def send_file(path: str, *, attachment: bool) -> object:
        e = store.stat(path)
        if not e.is_file:
            raise WrongKind(f"is a directory: {path}", path)
        headers = {"X-Entry-Etag": e.etag}
        if isinstance(store, LocalStore):        # zero-copy + Range support
            return FileResponse(store.local_path(path), headers=headers, filename=e.name,
                                content_disposition_type="attachment" if attachment else "inline")
        return StreamingResponse(store.iter_bytes(path), headers=headers,
                                 media_type="application/octet-stream")

    async def receive_file(request: Request, path: str, mode: WriteMode, *, if_match: str | None = None,
                           parents: bool = True, max_bytes: int | None = None) -> Entry:
        body = _upload_body(request, max_bytes, path)
        return await anyio.to_thread.run_sync(
            lambda: store.write(path, body, mode=mode, if_match=if_match, parents=parents))

    # ---- service API ---------------------------------------------------------------

    v1 = APIRouter(prefix="/v1", dependencies=[Depends(auth)])

    @v1.get("/stat")
    def stat(path: str):
        return store.stat(path).to_json()

    @v1.get("/list")
    def list_(path: str, pattern: str | None = None, recursive: bool = False,
              kind: Kind | None = None, hidden: bool = False):
        entries = store.list(path, pattern=pattern, recursive=recursive, kind=kind, hidden=hidden)
        return {"entries": [e.to_json() for e in entries]}

    @v1.get("/file")
    def get_file(path: str):
        return send_file(path, attachment=False)

    @v1.put("/file")
    async def put_file(request: Request, path: str, mode: WriteMode = WriteMode.CREATE,
                       parents: bool = True, if_match: Annotated[str | None, Header()] = None):
        return (await receive_file(request, path, mode, if_match=if_match, parents=parents)).to_json()

    @v1.delete("/file", status_code=204)
    def delete(path: str, recursive: bool = False, if_match: Annotated[str | None, Header()] = None):
        store.delete(path, recursive=recursive, if_match=if_match)

    @v1.post("/mkdir")
    def mkdir(b: MkdirBody):
        return store.mkdir(b.path, parents=b.parents, exist_ok=b.exist_ok).to_json()

    @v1.post("/move")
    def move(b: TransferBody):
        return store.move(b.src, b.dst, overwrite=b.overwrite, parents=b.parents).to_json()

    @v1.post("/copy")
    def copy(b: TransferBody):
        return store.copy(b.src, b.dst, overwrite=b.overwrite, parents=b.parents).to_json()

    @v1.post("/grants")
    def grant(b: GrantBody, request: Request):
        target = check_path(b.path or b.dir)
        if b.op == "download":
            store.stat(target)                    # fail now, not when the user clicks
        g = Grant(op=b.op, path=target, into_dir=b.dir is not None, mode=WriteMode(b.mode).value,
                  max_bytes=b.max_bytes, exp=int(time.time()) + b.expires_in)
        base = (public_url or str(request.base_url)).rstrip("/")
        return {"url": f"{base}/x/{signer.sign(g)}", "method": "PUT" if b.op == "upload" else "GET",
                "expires_at": datetime.fromtimestamp(g.exp, timezone.utc).isoformat()}

    app.include_router(v1)

    # ---- browser links -------------------------------------------------------------

    @app.put("/x/{ticket}", tags=["browser links"])
    async def upload_via_link(ticket: str, request: Request, name: str | None = None):
        g = signer.verify(ticket, "upload")
        if g.into_dir:
            if not name:
                raise InvalidPath("this link saves into a folder: add ?name=<file name>")
            path = posixpath.join(g.path, safe_name(name))
        else:
            path = g.path
        e = await receive_file(request, path, WriteMode(g.mode), max_bytes=g.max_bytes)
        return e.to_json()

    @app.get("/x/{ticket}", tags=["browser links"])
    def download_via_link(ticket: str):
        return send_file(signer.verify(ticket, "download").path, attachment=True)

    return app


def app_from_env() -> FastAPI:
    env = os.environ
    roots = [r.strip() for r in env.get("FILES_ROOTS", "/mnt/tank/visiokom").split(",") if r.strip()]
    token = env.get("FILES_TOKEN") or None
    if not token and env.get("FILES_ALLOW_NO_TOKEN") != "1":
        raise SystemExit("FILES_TOKEN is not set (set FILES_ALLOW_NO_TOKEN=1 to run without auth)")
    origins = [o.strip() for o in env.get("FILES_CORS_ORIGINS", "").split(",") if o.strip()]
    return create_app(LocalStore(roots), token, signing_key=env.get("FILES_SIGNING_KEY") or None,
                      public_url=env.get("FILES_PUBLIC_URL") or None, cors_origins=origins)


def main():
    import uvicorn
    os.umask(int(os.environ.get("UMASK", "002"), 8))
    uvicorn.run(app_from_env(), host="0.0.0.0", port=int(os.environ.get("FILES_PORT", "8100")),
                log_level=os.environ.get("LOG_LEVEL", "info"))


if __name__ == "__main__":
    main()
