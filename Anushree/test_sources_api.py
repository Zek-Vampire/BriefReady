"""The /api/v1 sources surface, exercised through the real app."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

import docfactory as docs
from Siddharth.api import app
from Siddharth.app.domain import source as domain

client = TestClient(app)

SOURCE = "A modern shop. No customer accounts. We supply all photos."


def new_project(source: str = SOURCE) -> dict:
    result = client.post("/api/projects", json={"source": source})
    assert result.status_code == 200, result.text
    return result.json()


def upload(token: str, filename: str, data: bytes, **params):
    query = {"filename": filename}
    query.update({k: v for k, v in params.items() if v is not None})
    return client.post(
        f"/api/v1/projects/{token}/sources",
        params=query,
        content=data,
        headers={"Content-Type": "application/octet-stream"},
    )


# ------------------------------------------------------------------ upload


def test_upload_txt_extracts_and_lists():
    project = new_project()
    result = upload(project["token"], "brief.txt", b"Launch the shop in June.\nBudget is fixed.\n")
    assert result.status_code == 201, result.text
    body = result.json()
    assert body["reused"] is False
    version = body["version"]
    assert version["version"] == 1
    assert version["status"] == "extracted"
    assert version["extraction"]["status"] == "ok"
    assert version["extraction"]["char_count"] > 0

    listing = client.get(f"/api/v1/projects/{project['token']}/sources").json()
    assert listing["total"] == 1
    source = listing["sources"][0]
    assert source["label"] == "brief.txt"
    assert source["version_count"] == 1
    assert source["current"]["status"] == "extracted"
    assert {f["ext"] for f in listing["formats"]} >= {"pdf", "docx", "txt", "md", "xlsx", "csv"}
    assert listing["limits"]["upload_bytes"] == domain.MAX_UPLOAD_BYTES


def test_upload_does_not_bump_the_project_revision():
    project = new_project()
    before = project["revision"]
    upload(project["token"], "brief.txt", b"Some brief text.")
    after = client.get(f"/api/projects/{project['token']}").json()
    assert after["revision"] == before


def test_upload_identical_bytes_is_reused():
    project = new_project()
    data = b"One identical payload."
    first = upload(project["token"], "brief.txt", data).json()
    second = upload(project["token"], "brief.txt", data)
    assert second.status_code == 201
    body = second.json()
    assert body["reused"] is True
    assert body["version"]["id"] == first["version"]["id"]
    assert body["source"]["version_count"] == 1
    assert "already attached" in body["message"]


def test_identical_bytes_in_another_project_is_its_own_source():
    one = new_project()
    two = new_project("An event page.")
    data = b"Shared payload."
    first = upload(one["token"], "brief.txt", data).json()
    second = upload(two["token"], "brief.txt", data).json()
    assert second["reused"] is False
    assert second["source"]["id"] != first["source"]["id"]
    assert client.get(f"/api/v1/projects/{two['token']}/sources").json()["total"] == 1


def test_new_version_keeps_the_old_one_and_old_evidence():
    project = new_project()
    token = project["token"]
    one = upload(token, "brief.txt", b"Alpha scope only.").json()
    version_one = one["version"]["id"]

    two = upload(token, "brief.txt", b"Beta scope, revised.", version_of=one["source"]["id"])
    assert two.status_code == 201
    body = two.json()
    assert body["version"]["version"] == 2
    assert body["source"]["version_count"] == 2
    assert body["source"]["current_version_id"] == body["version"]["id"]

    versions = client.get(f"/api/v1/projects/{token}/sources/{one['source']['id']}/versions").json()
    assert [v["version"] for v in versions["versions"]] == [1, 2]

    old = client.post(
        f"/api/v1/projects/{token}/sources/{one['source']['id']}/evidence",
        json={"version_id": version_one, "quote": "Alpha scope only."},
    )
    assert old.status_code == 200
    assert old.json()["evidence"]["version"] == version_one

    new = client.post(
        f"/api/v1/projects/{token}/sources/{one['source']['id']}/evidence",
        json={"version_id": body["version"]["id"], "quote": "Alpha scope only."},
    )
    assert new.status_code == 422
    assert new.json()["code"] == "quote_not_found"


def test_detail_exposes_versions_and_events():
    project = new_project()
    token = project["token"]
    created = upload(token, "brief.md", b"# Title\n\nA paragraph.\n").json()
    detail = client.get(
        f"/api/v1/projects/{token}/sources/{created['source']['id']}"
    ).json()
    assert detail["source"]["id"] == created["source"]["id"]
    assert len(detail["versions"]) == 1
    labels = [e["label"] for e in detail["events"]]
    assert "source_created" in labels and "source_uploaded" in labels
    assert "extraction_completed" in labels


def test_segments_and_text_endpoints():
    project = new_project()
    token = project["token"]
    body = upload(token, "brief.txt", b"Line one.\n\nLine two.\n").json()
    source_id, version_id = body["source"]["id"], body["version"]["id"]

    segments = client.get(
        f"/api/v1/projects/{token}/sources/{source_id}/versions/{version_id}/segments"
    ).json()
    assert segments["total"] == 2
    assert [s["locator"]["line"] for s in segments["segments"]] == [1, 3]
    assert segments["segments"][0]["text"] == "Line one."

    filtered = client.get(
        f"/api/v1/projects/{token}/sources/{source_id}/versions/{version_id}/segments",
        params={"kind": "section"},
    ).json()
    assert filtered["total"] == 2
    bad = client.get(
        f"/api/v1/projects/{token}/sources/{source_id}/versions/{version_id}/segments",
        params={"kind": "banana"},
    )
    assert bad.status_code == 422

    paged = client.get(
        f"/api/v1/projects/{token}/sources/{source_id}/versions/{version_id}/segments",
        params={"limit": 1, "offset": 1},
    ).json()
    assert len(paged["segments"]) == 1 and paged["total"] == 2

    text = client.get(
        f"/api/v1/projects/{token}/sources/{source_id}/versions/{version_id}/text"
    ).json()
    assert "Line one." in text["text"] and "Line two." in text["text"]
    assert text["char_count"] == len(text["text"])


def test_segments_can_be_filtered_by_page_and_sheet():
    project = new_project()
    token = project["token"]

    pdf = upload(token, "brief.pdf", docs.make_pdf(["Alpha one", "Beta two"])).json()
    base = (
        f"/api/v1/projects/{token}/sources/{pdf['source']['id']}"
        f"/versions/{pdf['version']['id']}/segments"
    )
    second = client.get(base, params={"page": 2}).json()
    assert second["total"] == 1
    assert second["all_total"] == 2
    assert "Beta two" in second["segments"][0]["text"]
    assert second["segments"][0]["locator"] == {"page": 2}

    book = upload(
        token,
        "budget.xlsx",
        docs.make_xlsx(
            [
                ("Q1", [["Item"], ["Design"]], "visible"),
                ("Q2", [["Item"], ["Build"]], "visible"),
            ]
        ),
    ).json()
    sheet_base = (
        f"/api/v1/projects/{token}/sources/{book['source']['id']}"
        f"/versions/{book['version']['id']}/segments"
    )
    q2 = client.get(sheet_base, params={"sheet": "Q2"}).json()
    assert q2["total"] == 2
    assert {s["locator"]["sheet"] for s in q2["segments"]} == {"Q2"}
    assert "Build" in [s["text"] for s in q2["segments"]]


def test_evidence_accepts_an_explicit_span_and_rejects_a_bad_one():
    project = new_project()
    token = project["token"]
    body = upload(token, "brief.txt", b"Alpha scope only.\n").json()
    source_id, version_id = body["source"]["id"], body["version"]["id"]
    path = f"/api/v1/projects/{token}/sources/{source_id}/evidence"

    good = client.post(
        path, json={"version_id": version_id, "quote": "Alpha", "start": 0, "end": 5}
    )
    assert good.status_code == 200
    assert good.json()["evidence"]["start"] == 0

    bad = client.post(
        path, json={"version_id": version_id, "quote": "Alpha", "start": 6, "end": 11}
    )
    assert bad.status_code == 422
    assert bad.json()["code"] == "quote_mismatch"

    fabricated = client.post(path, json={"version_id": version_id, "quote": "Omega scope"})
    assert fabricated.status_code == 422
    assert fabricated.json()["code"] == "quote_not_found"


def test_evidence_from_a_foreign_version_is_not_redirected():
    project = new_project()
    token = project["token"]
    first = upload(token, "a.txt", b"Alpha text.").json()
    second = upload(token, "b.txt", b"Beta text.").json()
    result = client.post(
        f"/api/v1/projects/{token}/sources/{first['source']['id']}/evidence",
        json={"version_id": second["version"]["id"], "quote": "Beta text."},
    )
    assert result.status_code == 404
    assert result.json()["code"] == "version_not_found"


# ------------------------------------------------------------------ formats through the API


@pytest.mark.parametrize(
    "filename,data,kind",
    [
        ("brief.pdf", docs.make_pdf(["Scoped work", "Second page"]), "page"),
        ("spec.docx", docs.make_docx(paragraphs=["A requirement."]), "paragraph"),
        ("plan.md", b"# Goal\n\nDeliver the site.\n", "heading"),
        ("budget.xlsx", docs.make_xlsx([("Q1", [["Item", "Cost"], ["Design", 5000]], "visible")]), "row"),
        ("owners.csv", docs.make_csv([["Name", "Owner"]]), "row"),
    ],
)
def test_every_format_uploads_and_extracts(filename, data, kind):
    project = new_project()
    result = upload(project["token"], filename, data)
    assert result.status_code == 201, result.text
    body = result.json()
    assert body["version"]["status"] == "extracted"
    segments = client.get(
        f"/api/v1/projects/{project['token']}/sources/{body['source']['id']}"
        f"/versions/{body['version']['id']}/segments"
    ).json()
    assert segments["total"] > 0
    assert kind in segments["kinds"]


def test_spreadsheet_evidence_uses_cell_coordinates():
    project = new_project()
    token = project["token"]
    body = upload(
        token,
        "budget.xlsx",
        docs.make_xlsx([("Q1", [["Item", "Cost"], ["Design", 5000]], "visible")]),
    ).json()
    result = client.post(
        f"/api/v1/projects/{token}/sources/{body['source']['id']}/evidence",
        json={"version_id": body["version"]["id"], "quote": "5000"},
    )
    assert result.status_code == 200
    evidence = result.json()["evidence"]
    assert evidence["locator"] == {"sheet": "Q1", "row": 2, "column": 2, "cell": "B2"}


# ------------------------------------------------------------------ refusals


def test_unsupported_format_is_415_and_creates_nothing():
    project = new_project()
    result = upload(project["token"], "malware.exe", b"MZ\x90\x00")
    assert result.status_code == 415
    assert result.json()["code"] == "unsupported_type"
    assert client.get(f"/api/v1/projects/{project['token']}/sources").json()["total"] == 0


def test_signature_mismatch_is_415():
    project = new_project()
    result = upload(project["token"], "notreally.pdf", b"plain text pretending")
    assert result.status_code == 415
    assert result.json()["code"] == "unsupported"


def test_empty_body_is_400():
    project = new_project()
    result = upload(project["token"], "empty.txt", b"")
    assert result.status_code == 400
    assert result.json()["code"] == "empty_file"


def test_missing_filename_is_400():
    project = new_project()
    result = client.post(
        f"/api/v1/projects/{project['token']}/sources",
        content=b"data",
        headers={"Content-Type": "application/octet-stream"},
    )
    assert result.status_code == 400
    assert result.json()["code"] == "filename_required"


def test_oversized_upload_is_413(monkeypatch):
    from Siddharth.app.routers import sources_v1

    monkeypatch.setattr(sources_v1, "MAX_UPLOAD_BYTES", 16)
    monkeypatch.setattr(domain, "MAX_UPLOAD_BYTES", 16)
    project = new_project()
    result = upload(project["token"], "big.txt", b"x" * 64)
    assert result.status_code == 413
    assert result.json()["code"] == "too_large"


def test_unknown_project_is_404():
    assert client.get("/api/v1/projects/nope/sources").status_code == 404
    assert upload("nope", "a.txt", b"data").status_code == 404


def test_stale_revision_is_409():
    project = new_project()
    result = client.post(
        f"/api/v1/projects/{project['token']}/sources",
        params={"filename": "a.txt", "revision": 999},
        content=b"data",
    )
    assert result.status_code == 409
    assert result.json()["code"] == "stale_revision"


def test_pagination_bounds():
    project = new_project()
    path = f"/api/v1/projects/{project['token']}/sources"
    assert client.get(path, params={"limit": 0}).status_code == 422
    assert client.get(path, params={"limit": 500}).status_code == 422
    assert client.get(path, params={"offset": -1}).status_code == 422


# ------------------------------------------------------------------ failure and retry


def test_corrupt_document_is_recorded_as_failed_and_can_be_retried():
    project = new_project()
    token = project["token"]
    body = upload(token, "broken.pdf", docs.corrupt_pdf()).json()
    version = body["version"]
    assert version["status"] == "failed"
    assert version["error"]["code"] in ("corrupt", "malformed")
    # Revised invariant (Phase 5.6): a failed attempt has its own durable identity and remains
    # inspectable. It is never *usable* evidence, but it is no longer invisible history.
    assert version["extraction"]["status"] == "failed"
    assert version["usable"] is False

    retry = client.post(
        f"/api/v1/projects/{token}/sources/{body['source']['id']}"
        f"/versions/{version['id']}/retry"
    )
    assert retry.status_code == 200
    # Deterministic: the same bytes fail the same way, and the UI can say so.
    assert retry.json()["version"]["status"] == "failed"
    detail = client.get(f"/api/v1/projects/{token}/sources/{body['source']['id']}").json()
    labels = [e["label"] for e in detail["events"]]
    assert labels.count("extraction_retried") == 1
    assert labels.count("extraction_failed") == 2
    history = client.get(
        f"/api/v1/projects/{token}/sources/{body['source']['id']}"
        f"/versions/{version['id']}/extractions"
    ).json()
    assert len(history["attempts"]) == 2
    assert all(attempt["status"] == "failed" for attempt in history["attempts"])
    assert history["preferred"] is None


def test_retry_reprocesses_a_recovered_version(monkeypatch):
    """A version that failed on a transient condition succeeds when retried."""
    from Siddharth.app.sources import registry

    project = new_project()
    token = project["token"]
    real = registry.extract

    def fail_once(data, filename):
        raise registry.ExtractionError("corrupt", "simulated failure")

    monkeypatch.setattr("Siddharth.app.services.sources.extract", fail_once)
    body = upload(token, "brief.txt", b"Retryable text.").json()
    assert body["version"]["status"] == "failed"
    monkeypatch.setattr("Siddharth.app.services.sources.extract", real)
    retry = client.post(
        f"/api/v1/projects/{token}/sources/{body['source']['id']}"
        f"/versions/{body['version']['id']}/retry"
    )
    assert retry.status_code == 200
    assert retry.json()["version"]["status"] == "extracted"


# ------------------------------------------------------------------ removal


def test_remove_requires_a_fresh_revision_and_hides_the_source():
    project = new_project()
    token = project["token"]
    body = upload(token, "brief.txt", b"Remove me.").json()
    source_id = body["source"]["id"]

    stale = client.post(
        f"/api/v1/projects/{token}/sources/{source_id}/remove", json={"revision": 999}
    )
    assert stale.status_code == 409
    assert stale.json()["code"] == "stale_revision"

    removed = client.post(
        f"/api/v1/projects/{token}/sources/{source_id}/remove",
        json={"revision": project["revision"]},
    )
    assert removed.status_code == 200
    assert removed.json()["removed"] == source_id

    listing = client.get(f"/api/v1/projects/{token}/sources").json()
    assert listing["total"] == 0
    # The record is kept so a citation that already exists still resolves.
    assert client.get(f"/api/v1/projects/{token}/sources/{source_id}").status_code == 404


def test_second_project_cannot_see_the_first_projects_sources():
    one = new_project()
    two = new_project("An event page with a gallery.")
    body = upload(one["token"], "brief.txt", b"Private text.").json()
    assert client.get(f"/api/v1/projects/{two['token']}/sources").json()["total"] == 0
    result = client.get(f"/api/v1/projects/{two['token']}/sources/{body['source']['id']}")
    assert result.status_code == 404


# ------------------------------------------------------------------ leakage


def test_no_storage_path_or_key_ever_reaches_a_client():
    project = new_project()
    token = project["token"]
    body = upload(token, "brief.txt", b"Nothing to leak.")
    source_id = body.json()["source"]["id"]
    version_id = body.json()["version"]["id"]

    payloads = [
        body.text,
        client.get(f"/api/v1/projects/{token}/sources").text,
        client.get(f"/api/v1/projects/{token}/sources/{source_id}").text,
        client.get(f"/api/v1/projects/{token}/sources/{source_id}/versions").text,
        client.get(
            f"/api/v1/projects/{token}/sources/{source_id}/versions/{version_id}/text"
        ).text,
    ]
    for payload in payloads:
        assert "stored_key" not in payload
        assert "files/" not in payload.replace("filename", "")
        assert "C:\\" not in payload and "C:/" not in payload


def test_upload_accepts_a_unicode_filename_without_using_it_as_a_path():
    project = new_project()
    result = upload(project["token"], "brïef ünïcode.txt", b"Unicode name.")
    assert result.status_code == 201
    label = result.json()["source"]["label"]
    assert label.endswith(".txt")
    assert ".." not in label and "/" not in label and "\\" not in label


def test_traversal_shaped_filename_is_sanitised():
    project = new_project()
    result = upload(project["token"], "../../etc/passwd.txt", b"Trying a traversal.")
    assert result.status_code == 201
    label = result.json()["source"]["label"]
    assert label == "passwd.txt"
