"""/api/v1/projects/{token}/sources — the multi-source surface.

Every route is additive: nothing here can change a Phase 0/1 response. The module holds no SQL and
no extraction logic; it parses intent, calls one service function and maps failures onto the shared
error envelope.

Upload takes a **raw binary body** with the filename in the query string. That avoids adding a
multipart parser, lets the size limit be enforced while reading instead of after buffering, and
keeps the browser call to a single ``fetch``.
"""

from __future__ import annotations

from fastapi import APIRouter, FastAPI, Query, Request
from pydantic import BaseModel, Field

from Siddharth import store
from Siddharth.app import errors
from Siddharth.app.domain.source import SEGMENT_KINDS, SEGMENT_KINDS as KINDS
from Siddharth.app.domain.source import MAX_UPLOAD_BYTES
from Siddharth.app.services import sources as service

router = APIRouter(prefix="/api/v1", tags=["sources"])


class EvidenceRequest(BaseModel):
    version_id: str = Field(min_length=1, max_length=64)
    quote: str = Field(min_length=1, max_length=4000)
    start: int | None = Field(default=None, ge=0)
    end: int | None = Field(default=None, ge=1)
    segment_id: str | None = Field(default=None, max_length=64)
    extraction_id: str | None = Field(default=None, max_length=64)


class RemoveRequest(BaseModel):
    revision: int = Field(ge=1)


def load_project(token: str) -> dict:
    try:
        return store.load(token)
    except Exception as exc:
        status = getattr(exc, "status_code", 500)
        detail = getattr(exc, "detail", str(exc))
        if status == 404:
            raise errors.ApiError(404, "not_found", str(detail)) from None
        raise errors.ApiError(status, "error", str(detail)) from None


def _page(limit: int, offset: int) -> tuple[int, int]:
    if limit < 1 or limit > 200:
        raise errors.ApiError(422, "invalid_pagination", "limit must be between 1 and 200.", "limit")
    if offset < 0:
        raise errors.ApiError(422, "invalid_pagination", "offset must be 0 or greater.", "offset")
    return limit, offset


async def _read_upload(request: Request) -> bytes:
    """Read the body with a hard cap, refusing before buffering anything large."""
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_UPLOAD_BYTES:
        raise errors.ApiError(
            413,
            "too_large",
            f"Files may be at most {MAX_UPLOAD_BYTES // (1024 * 1024)} MiB.",
            "file",
        )
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > MAX_UPLOAD_BYTES:
            raise errors.ApiError(
                413,
                "too_large",
                f"Files may be at most {MAX_UPLOAD_BYTES // (1024 * 1024)} MiB.",
                "file",
            )
        chunks.append(chunk)
    return b"".join(chunks)


@router.post("/projects/{token}/sources", status_code=201)
async def upload(
    token: str,
    request: Request,
    filename: str | None = Query(default=None, max_length=400),
    label: str | None = Query(default=None, max_length=200),
    distinct: bool = False,
    version_of: str | None = Query(default=None, max_length=64),
    revision: int | None = Query(default=None, ge=1),
) -> dict:
    item = load_project(token)
    if revision is not None and revision != item["revision"]:
        raise errors.ApiError(
            409,
            "stale_revision",
            "This project changed since you loaded it. Reload before uploading.",
            "revision",
        )
    if not filename or not filename.strip():
        raise errors.ApiError(400, "filename_required", "A filename is required.", "filename")
    data = await _read_upload(request)
    with store.db() as conn:
        return service.ingest(
            item, conn, data=data, filename=filename, label=label, version_of=version_of, distinct=distinct
        )


@router.get("/projects/{token}/sources")
def list_sources(
    token: str,
    limit: int = Query(default=50),
    offset: int = Query(default=0),
) -> dict:
    item = load_project(token)
    limit, offset = _page(limit, offset)
    with store.db() as conn:
        return service.listing(conn, item["token"], limit=limit, offset=offset)


@router.get("/projects/{token}/sources/{source_id}")
def source_detail(token: str, source_id: str) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.detail(conn, item["token"], source_id)


@router.get("/projects/{token}/sources/{source_id}/versions")
def source_versions(token: str, source_id: str) -> dict:
    item = load_project(token)
    with store.db() as conn:
        body = service.detail(conn, item["token"], source_id)
    return {"versions": body["versions"], "current_version_id": body["source"]["current_version_id"]}


@router.get("/projects/{token}/sources/{source_id}/versions/{version_id}")
def version_detail(token: str, source_id: str, version_id: str) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.version_detail(conn, item["token"], source_id, version_id)


@router.get("/projects/{token}/sources/{source_id}/versions/{version_id}/segments")
def version_segments(
    token: str,
    source_id: str,
    version_id: str,
    kind: str | None = Query(default=None),
    page: int | None = Query(default=None, ge=1),
    sheet: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=100),
    offset: int = Query(default=0),
) -> dict:
    item = load_project(token)
    limit, offset = _page(limit, offset)
    if kind is not None and kind not in KINDS:
        raise errors.ApiError(
            422, "invalid_kind", f"kind must be one of: {', '.join(SEGMENT_KINDS)}.", "kind"
        )
    with store.db() as conn:
        return service.segments(
            conn,
            item["token"],
            source_id,
            version_id,
            kind=kind,
            page=page,
            sheet=sheet,
            limit=limit,
            offset=offset,
        )


@router.get("/projects/{token}/sources/{source_id}/versions/{version_id}/extractions")
def extraction_history(token: str, source_id: str, version_id: str) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.extraction_history(conn, item["token"], source_id, version_id)


@router.get(
    "/projects/{token}/sources/{source_id}/versions/{version_id}/extractions/{extraction_id}"
)
def extraction_detail(token: str, source_id: str, version_id: str, extraction_id: str) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.extraction_detail(
            conn, item["token"], source_id, version_id, extraction_id
        )


@router.get(
    "/projects/{token}/sources/{source_id}/versions/{version_id}/extractions/{extraction_id}/segments"
)
def extraction_segments(
    token: str,
    source_id: str,
    version_id: str,
    extraction_id: str,
    kind: str | None = Query(default=None),
    limit: int = Query(default=100),
    offset: int = Query(default=0),
) -> dict:
    item = load_project(token)
    limit, offset = _page(limit, offset)
    if kind is not None and kind not in KINDS:
        raise errors.ApiError(
            422, "invalid_kind", f"kind must be one of: {', '.join(SEGMENT_KINDS)}.", "kind"
        )
    with store.db() as conn:
        return service.extraction_segments(
            conn,
            item["token"],
            source_id,
            version_id,
            extraction_id,
            kind=kind,
            limit=limit,
            offset=offset,
        )


@router.get(
    "/projects/{token}/sources/{source_id}/versions/{version_id}/extractions/{extraction_id}/text"
)
def extraction_text(
    token: str, source_id: str, version_id: str, extraction_id: str
) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.extraction_text(
            conn, item["token"], source_id, version_id, extraction_id
        )


@router.get("/projects/{token}/sources/{source_id}/versions/{version_id}/text")
def version_text(token: str, source_id: str, version_id: str) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.text_of(conn, item["token"], source_id, version_id)


@router.post("/projects/{token}/sources/{source_id}/versions/{version_id}/retry")
def retry_extraction(token: str, source_id: str, version_id: str) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.retry(conn, item["token"], source_id, version_id)


@router.post("/projects/{token}/sources/{source_id}/remove")
def remove_source(token: str, source_id: str, body: RemoveRequest) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.remove(conn, item, source_id, revision=body.revision)


@router.post("/projects/{token}/sources/{source_id}/evidence")
def source_evidence(token: str, source_id: str, body: EvidenceRequest) -> dict:
    item = load_project(token)
    with store.db() as conn:
        return service.evidence(
            conn,
            item["token"],
            source_id,
            version_id=body.version_id,
            quote=body.quote,
            start=body.start,
            end=body.end,
            segment_id=body.segment_id,
            extraction_id=body.extraction_id,
        )


def mount(app: FastAPI) -> None:
    app.include_router(router)
