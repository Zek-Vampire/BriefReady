import pytest


@pytest.fixture(autouse=True)
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.setenv("BRIEFREADY_MODE", "personal")
    monkeypatch.setenv("BRIEFREADY_DB", str(tmp_path / "test.sqlite3"))


@pytest.fixture(autouse=True)
def isolated_files(tmp_path, monkeypatch):
    """Source files must never be written into the repository during a test run."""
    monkeypatch.setenv("BRIEFREADY_FILES", str(tmp_path / "files"))


@pytest.fixture(autouse=True)
def isolated_rate_limit():
    """Reset the in-process limiters around every test.

    TestClient presents the same synthetic IP across a test session, so accumulated
    state would make independent cases interfere with one another.
    """
    from Siddharth import api
    from Siddharth.app import identity

    stores = (
        api.hits,
        identity.FAILED_SIGNINS,
        identity.FAILED_SIGNINS_IP,
        identity.SIGNUP_ATTEMPTS,
        identity.FAILED_SIGNINS_SWEEP_AT,
    )
    for store in stores:
        store.clear()
    yield
    for store in stores:
        store.clear()


@pytest.fixture(autouse=True)
def browser_origin_for_cookie_writes(monkeypatch):
    """Give TestClient mutations the Origin header a browser sends automatically."""
    from urllib.parse import urlsplit

    from fastapi.testclient import TestClient

    original_init = TestClient.__init__

    def init_with_origin(self, *args, **kwargs):
        headers = dict(kwargs.get("headers") or {})
        if not any(key.lower() == "origin" for key in headers):
            parsed = urlsplit(str(kwargs.get("base_url", "http://testserver")))
            headers["Origin"] = f"{parsed.scheme}://{parsed.netloc}"
        kwargs["headers"] = headers
        original_init(self, *args, **kwargs)

    monkeypatch.setattr(TestClient, "__init__", init_with_origin)
