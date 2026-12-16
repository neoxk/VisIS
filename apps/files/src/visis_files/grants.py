"""Signed, short-lived URLs that let a browser upload or download one file (or upload into
one folder) without ever seeing the service token.

A backend that already decided *where* a file goes asks for a grant (POST /v1/grants);
the browser then PUTs the file to the returned URL. The ticket is self-contained
(HMAC-signed JSON), so the service keeps no state and survives restarts.
"""
import base64
import hashlib
import hmac
import json
import time
from dataclasses import asdict, dataclass

from .errors import AccessDenied
from .model import WriteMode


@dataclass(frozen=True)
class Grant:
    op: str                       # "upload" | "download"
    path: str                     # file path, or the target folder when into_dir
    into_dir: bool = False        # upload: file name comes from the uploader (sanitised)
    mode: str = WriteMode.CREATE.value
    max_bytes: int | None = None
    exp: int = 0                  # unix time


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _unb64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


class Signer:
    def __init__(self, key: str):
        self._key = hashlib.sha256(b"visis-files grant v1\0" + key.encode()).digest()

    def _mac(self, payload: bytes) -> str:
        return _b64(hmac.new(self._key, payload, hashlib.sha256).digest())

    def sign(self, g: Grant) -> str:
        payload = json.dumps(asdict(g), separators=(",", ":"), sort_keys=True).encode()
        return f"{_b64(payload)}.{self._mac(payload)}"

    def verify(self, ticket: str, op: str) -> Grant:
        try:
            p64, mac = ticket.split(".")
            payload = _unb64(p64)
            ok = hmac.compare_digest(mac, self._mac(payload))
            g = Grant(**json.loads(payload)) if ok else None
        except (ValueError, TypeError):
            g = None
        if g is None:
            raise AccessDenied("invalid link")
        if g.exp < time.time():
            raise AccessDenied("link expired")
        if g.op != op:
            raise AccessDenied(f"this link does not allow {op}")
        return g
