"""Storage providers. One protocol, one implementation in Phase 2A."""

from Siddharth.app.storage.local import (
    LocalStorage,
    Missing,
    Storage,
    StorageError,
    default_root,
    digest,
    key_for,
    storage,
)

__all__ = [
    "LocalStorage",
    "Missing",
    "Storage",
    "StorageError",
    "default_root",
    "digest",
    "key_for",
    "storage",
]
