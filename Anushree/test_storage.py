"""Local storage: content addressing, atomicity and refusal of unsafe keys."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from Siddharth.app.storage import LocalStorage, Missing, StorageError, digest, key_for


@pytest.fixture()
def store(tmp_path) -> LocalStorage:
    return LocalStorage(tmp_path / "files")


def test_put_and_get_roundtrip(store):
    data = b"hello world"
    sha = digest(data)
    key = store.put(data, sha256=sha, ext="txt")
    assert key == key_for(sha, "txt")
    assert store.exists(key)
    assert store.size(key) == len(data)
    assert store.get(key) == data


def test_key_layout_is_content_addressed(store):
    sha = "a" * 64
    assert key_for(sha, "pdf") == f"aa/aa/{sha}.pdf"
    path = Path(key_for(sha, "pdf"))
    assert path.parts[0] == "aa" and path.parts[1] == "aa"


def test_put_is_checksum_verified(store):
    with pytest.raises(StorageError):
        store.put(b"payload", sha256="b" * 64, ext="txt")
    # Nothing was written under the wrong name.
    assert store.total_bytes() == 0


def test_put_twice_keeps_one_file(store):
    data = b"identical"
    sha = digest(data)
    first = store.put(data, sha256=sha, ext="txt")
    second = store.put(data, sha256=sha, ext="txt")
    assert first == second
    files = [p for p in store.root.rglob("*") if p.is_file()]
    assert len(files) == 1


def test_failed_write_leaves_no_temporary_file(store, monkeypatch):
    data = b"atomic"
    sha = digest(data)

    def explode(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(os, "replace", explode)
    with pytest.raises(StorageError):
        store.put(data, sha256=sha, ext="txt")
    leftovers = [p.name for p in store.root.rglob("*") if p.is_file()]
    assert leftovers == []


@pytest.mark.parametrize(
    "key",
    [
        "../../etc/passwd",
        "aa/bb/../../etc/passwd",
        "/absolute/path.txt",
        "C:\\Windows\\system32\\drivers\\etc\\hosts",
        "aa/bb/notahash.txt",
        "aa/bb/" + "a" * 64 + ".txt/../../x",
        "",
        "aa/bb/" + "z" * 64 + ".txt",
    ],
)
def test_unsafe_keys_are_refused(store, key):
    with pytest.raises(StorageError):
        store.get(key)
    assert store.exists(key) is False


def test_missing_key_raises(store):
    with pytest.raises(Missing):
        store.get("aa/bb/" + "e" * 64 + ".txt")


def test_delete_is_idempotent(store):
    data = b"gone"
    key = store.put(data, sha256=digest(data), ext="txt")
    store.delete(key)
    assert not store.exists(key)
    store.delete(key)  # deleting twice is not an error
    assert store.total_bytes() == 0


def test_key_for_rejects_invalid_checksums():
    for bad in ("", "abc", "z" * 64, "A" * 64):
        with pytest.raises(StorageError):
            key_for(bad, "txt")


def test_extension_is_sanitised(store):
    sha = digest(b"x")
    key = store.put(b"x", sha256=sha, ext="../../evil")
    assert key.endswith(".evil") or key.endswith(".bin")
    assert ".." not in key.split(".")[0]


def test_environment_root_is_used(monkeypatch, tmp_path):
    from Siddharth.app.storage import default_root

    monkeypatch.setenv("BRIEFREADY_FILES", str(tmp_path / "envs"))
    assert default_root() == tmp_path / "envs"
