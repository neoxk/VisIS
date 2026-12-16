# visis-files

Saving, reading, listing, moving and deleting files on the NAS datasets, behind one
interface. It knows **how** to store a file safely on TrueNAS. It does not decide **where**
a file goes: the caller (web backend, order poller, router) passes the full path.

```
 browser (LAN) ──PUT signed link──┐
 web backend ───── HTTP + token ──┤                    ┌─ /mnt/tank/visiokom/inbox
 order poller ──── HTTP + token ──┼──▶ visis-files ────┼─ /mnt/tank/visiokom/jobs
 python service ── LocalStore ────┘   (568:568)        └─ /mnt/tank/visiokom/...
                    (mounts datasets itself)
```

## What it guarantees

| | |
|---|---|
| **Atomic writes** | data goes to a hidden `.~visis-*` temp file next to the target, is fsynced, then renamed into place. RIPs, watchers and SMB users never see a half-written file. A failed upload leaves nothing behind. |
| **No accidental overwrite** | default mode `create` refuses if the file exists, even when two writers race. `replace` / `upsert` overwrite on purpose; `rename` keeps both (`logo (2).pdf`). |
| **Optimistic locking** | every entry has an `etag`; pass it as `if_match` to replace/delete only if nobody changed the file meanwhile. |
| **Works across datasets** | `move` between datasets (inbox → jobs → hotfolders) copies atomically, then deletes the source. ZFS refuses a plain `rename()` there. |
| **SMB-safe names** | names Windows can't open (`a:b.pdf`, `CON.pdf`, trailing dot) are refused. Names that only differ in case or accents from an existing one (`Logo.pdf` vs `logo.pdf`, macOS vs Windows `č`) raise `NameCollision` instead of creating a twin. `safe_name()` turns untrusted names into valid ones. |
| **Confined** | only paths under `FILES_ROOTS` (default `/mnt/tank/visiokom`), symlinks included. |
| **Checksums** | `write()` returns the SHA-256 of what was stored. |
| **Listing** | glob filter (case-insensitive like SMB), recursive, files/dirs only. OS junk (`Thumbs.db`, `._*`, `.DS_Store`, `~$*`) and in-flight temp files are hidden. |

## Interface

`visis_files.FileStore` (in `src/visis_files/store.py`) is the contract:

```python
from visis_files import open_store, WriteMode, AlreadyExists, NotFound

fs = open_store()   # $VISIS_FILES: "http://files:8100" (+ $FILES_TOKEN) or "/mnt/tank/visiokom"

e = fs.write(f"{job}/front.pdf", data)                 # bytes, open file or iterator of chunks
fs.replace(f"{job}/front.pdf", fixed, if_match=e.etag)  # atomic replace, only if unchanged
fs.write(f"{job}/logo.pdf", data, mode=WriteMode.RENAME)   # -> logo (2).pdf if taken
for f in fs.files("/mnt/tank/visiokom/inbox/email", "*.pdf", recursive=True): ...
fs.move(f.path, f"/mnt/tank/visiokom/hotfolders/digital/{f.name}")
fs.copy(src, dst); fs.mkdir(path); fs.delete(path, recursive=True)
with fs.open_read(path) as fh: fh.read(1024)            # streaming
```

| Implementation | Use when |
|---|---|
| `LocalStore(roots)` | the container mounts the datasets itself (fastest; no extra service) |
| `HttpStore(url, token)` | everything else, including services in other languages, which use the HTTP API directly |

Errors are the same classes on both (`NotFound`, `AlreadyExists`, `NameCollision`,
`PreconditionFailed`, `InvalidPath`, `OutsideRoots`, `WrongKind`, `NotEmpty`, `TooLarge`,
`AccessDenied`, all subclasses of `FileStoreError`). Over HTTP they come back as
`{"error": "<code>", "message": ..., "path": ...}` with a matching status code.

**Adding a backend** (S3, SFTP, a test fake): subclass `FileStore`, implement the abstract
methods, and add it to the `store` fixture in `tests/test_contract.py`. The whole contract
suite then runs against it.

## HTTP API

Full list and request schemas: `src/visis_files/server.py` header, or live at
http://localhost:8100/docs. All `/v1` routes need `Authorization: Bearer $FILES_TOKEN`.
Paths are passed as `?path=` query parameters (absolute NAS paths).

## Scenario 1: "Attach files" in a web interface

The browser must not get the token, and big print files shouldn't go through the web backend
twice. So the backend hands out a **signed link** and the browser uploads straight to visis-files:

```
backend:  POST /v1/grants  {"op": "upload", "dir": "/mnt/tank/visiokom/jobs/2024-0815/customer",
                            "mode": "rename", "max_bytes": 2000000000, "expires_in": 900}
          → {"url": "http://truenas.local:8100/x/eyJ…", "method": "PUT", "expires_at": "…"}
```

```js
// browser, for each attached file
const r = await fetch(`${link.url}?name=${encodeURIComponent(file.name)}`, { method: "PUT", body: file });
const entry = await r.json();       // {path, name, size, sha256, ...} → send back to the backend
```

- `dir` grant: the browser chooses the name (sanitised with `safe_name`); one link takes many
  files until it expires. `path` grant: exactly that file.
- `mode`: `create` (refuse if taken), `rename` (keep both) or `replace`/`upsert`.
- `max_bytes` is enforced while streaming. Links expire (default 15 min, max 24 h).
- Download links work the same way (`"op": "download"`, then a plain `<a href>`).
- Python: `HttpStore.upload_link(dir=…)` / `.download_link(path)`.
- Set `FILES_CORS_ORIGINS` to the web interface's origin and `FILES_PUBLIC_URL` to the
  address browsers reach the NAS at.
- **HTTPS:** a page served over `https://` may not upload to an `http://` address (mixed
  content). If the web interface is HTTPS, put visis-files behind HTTPS too (e.g. a reverse
  proxy on the NAS) and use that as `FILES_PUBLIC_URL`.

## Scenario 2: a service saves order files

The poller decides the folder and streams the download through, no temp copy needed:

```python
fs = open_store()                                    # VISIS_FILES=http://<nas>:8100
with httpx.stream("GET", file_url) as r:
    e = fs.write(f"/mnt/tank/visiokom/inbox/web/{order_no}/{safe_name(name)}", r.iter_bytes())
# e.sha256 to verify / record; a retry of the same order raises AlreadyExists instead of duplicating
```

## Running

```bash
cp apps/files/.env.example apps/files/.env     # set FILES_TOKEN (openssl rand -hex 32)
bin/sim app apps/files up -d --build           # http://localhost:8100/docs
bin/sim app apps/files run --rm --build test   # all tests, incl. real dataset checks in the sim
```

Locally without Docker: `pip install -e "apps/files[test]" && pytest apps/files`.

| Variable | |
|---|---|
| `FILES_TOKEN` | required; bearer token for backends |
| `FILES_ROOTS` | comma-separated allowed roots (compose: `/mnt/tank/visiokom`) |
| `FILES_SIGNING_KEY` | signs browser links (default: derived from the token) |
| `FILES_PUBLIC_URL` | base of generated links, as browsers reach it |
| `FILES_CORS_ORIGINS` | web origins allowed to upload from the browser |

## Deploying to TrueNAS

Push the image (`docker build --target base -t <registry>/visis-files:0.1.0 apps/files`),
put it in `image:` and remove `build:`. Then run `bin/sim app apps/files export --env-file
apps/files/.env.truenas` → Apps → Install via YAML. The app runs as `apps` (568), which already
has Modify on the shared datasets.

## Not here yet

- Change events (inotify → webhook/queue) for the router and the web view.
- Signed links can be reused until they expire (fine for "attach files"; one-time links
  would need state).
- Upload resume for very large files over flaky connections.
