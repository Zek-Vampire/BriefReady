"""Content-addressed local file storage.

A storage key is derived from the file's own SHA-256 and nothing else, so a client-supplied
filename can never influence a path. That single decision removes traversal, reserved device
names, 8.3 aliasing, trailing dots and separator games from the attack surface at once.

Layout::

    <root>/ab/cd/abcdef...<64 hex>.pdf

``ab/cd`` are the first four hex characters. Files are written to a temporary sibling and moved
into place with :func:`os.replace`, which is atomic on one volume, so a crash never leaves a
half-written document under a real key.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
from pathlib import Path
from typing import Protocol

# Defence in depth: even though keys are generated here, every public method re-validates the
# shape before touching the filesystem.
KEY = re.compile(r"^[0-9a-f]{2}/[0-9a-f]{2}/[0-9a-f]{64}\.[a-z0-9]{1,8}$")

CHUNK = 1024 * 1024


class StorageError(Exception):
    """The store could not complete an operation."""


class Missing(StorageError):
    """The key does not exist."""


class Storage(Protocol):
    def put(self, data: bytes, *, sha256: str, ext: str) -> str: ...
    def get(self, key: str) -> bytes: ...
    def exists(self, key: str) -> bool: ...
    def size(self, key: str) -> int: ...
    def delete(self, key: str) -> None: ...


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def key_for(sha256: str, ext: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{64}", sha256 or ""):
        raise StorageError("Refusing to build a storage key from an invalid checksum.")
    clean = re.sub(r"[^a-z0-9]", "", (ext or "").lower())[:8] or "bin"
    return f"{sha256[:2]}/{sha256[2:4]}/{sha256}.{clean}"


class LocalStorage:
    """The only provider in Phase 2A. S3-compatible stores plug into the same protocol."""

    def __init__(self, root: Path | str):
        self.root = Path(root)

    # ------------------------------------------------------------------ helpers

    def _path(self, key: str) -> Path:
        if not KEY.match(key or ""):
            raise StorageError("Invalid storage key.")
        target = (self.root / key).resolve()
        root = self.root.resolve()
        if root not in target.parents:
            raise StorageError("Invalid storage key.")
        return target

    def ensure_root(self) -> None:
        self.root.mkdir(parents=True, exist_ok=True)

    # ------------------------------------------------------------------ protocol

    def put(self, data: bytes, *, sha256: str, ext: str) -> str:
        key = key_for(sha256, ext)
        if hashlib.sha256(data).hexdigest() != sha256:
            raise StorageError("Checksum does not match the bytes supplied.")
        target = self._path(key)
        if target.exists() and target.stat().st_size == len(data):
            return key  # content-addressed: the identical file is already stored
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_suffix(target.suffix + ".tmp")
        try:
            with open(temp, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp, target)
        except OSError as exc:
            temp.unlink(missing_ok=True)
            raise StorageError(f"Could not store the file: {exc}") from None
        return key

    def get(self, key: str) -> bytes:
        path = self._path(key)
        if not path.is_file():
            raise Missing("The stored file is missing.")
        return path.read_bytes()

    def exists(self, key: str) -> bool:
        try:
            return self._path(key).is_file()
        except StorageError:
            return False

    def size(self, key: str) -> int:
        path = self._path(key)
        if not path.is_file():
            raise Missing("The stored file is missing.")
        return path.stat().st_size

    def delete(self, key: str) -> None:
        try:
            self._path(key).unlink(missing_ok=True)
        except OSError as exc:
            raise StorageError(f"Could not delete the file: {exc}") from None

    def total_bytes(self) -> int:
        if not self.root.exists():
            return 0
        return sum(p.stat().st_size for p in self.root.rglob("*") if p.is_file())

    def clear(self) -> None:
        """Test helper: remove the whole tree. Never called by application code."""
        if self.root.exists():
            shutil.rmtree(self.root, ignore_errors=True)


def default_root() -> Path:
    """Where files live. Environment-driven, never request-driven."""
    configured = os.environ.get("BRIEFREADY_FILES")
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parents[2] / "files"


def storage() -> LocalStorage:
    return LocalStorage(default_root())
