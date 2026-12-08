import pytest


@pytest.fixture(autouse=True)
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setenv("BRIEFREADY_MODE","personal")
    monkeypatch.setenv("BRIEFREADY_DB", str(tmp_path / "test.sqlite3"))


@pytest.fixture(autouse=True)
def isolated_files(tmp_path, monkeypatch):
    """Source files must never be written into the repository during a test run."""
    monkeypatch.setenv("BRIEFREADY_FILES", str(tmp_path / "files"))


@pytest.fixture(autouse=True)
def isolated_rate_limit():
    """Clear the in-process rate-limit window between tests.

    ``Siddharth.api.hits`` is a module-level dict that survives across a test session, so a
    suite that makes many requests would start returning 429 and mask real failures. The
    limiter itself is not modified: this only resets its state.
    """
    from Siddharth import api

    api.hits.clear()
    yield
    api.hits.clear()
