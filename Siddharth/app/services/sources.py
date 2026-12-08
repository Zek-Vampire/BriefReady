"""Source lifecycle: upload, extract, read, retry, remove, resolve.

The router translates HTTP; this module owns the decisions. Processing is *synchronous*, and the
code says so everywhere: there is no queue, no worker and no "queued" status to mislead a user or a
future maintainer. The seam where a worker would go is the single ``_process`` call in ``ingest``.
"""

from __future__ import annotations

import time

from Siddharth.app import errors
from Siddharth.app.domain import source as domain
from Siddharth.app.domain.source_evidence import EvidenceRejected, SourceEvidence, resolve
from Siddharth.app.identity import event as record_activity
from Siddharth.app.repositories import sources as repo
from Siddharth.app.repositories import workspace
from Siddharth.app.sources import ExtractionError
from Siddharth.app.sources import build as build_text
from Siddharth.app.sources import describe as describe_formats
from Siddharth.app.sources import excerpt, extract
from Siddharth.app.storage import LocalStorage, StorageError, digest, storage


# ------------------------------------------------------------------ views


def _version_view(version: dict, extraction: dict | None) -> dict:
    """A client-safe version. ``stored_key`` and any path never leave the server."""
    view = {
        "id": version["id"],
        "version": version["version"],
        "filename": version["filename"],
        "ext": version["ext"],
        "mime": version["mime"],
        "size": version["size"],
        "sha256": version["sha256"],
        "status": version["status"],
        "uploaded": version["uploaded"],
        "error": None,
        "extraction": None,
        "usable": False,
    }
    if version.get("error_code"):
        view["error"] = {"code": version["error_code"], "message": version["error_message"]}
    if extraction:
        # An empty or failed attempt is still visible, but it is not usable evidence.
        view["usable"] = extraction["status"] in repo.USABLE
        view["extraction"] = {
            "id": extraction["id"],
            "status": extraction["status"],
            "extractor": extraction["extractor"],
            "extractor_version": extraction["extractor_version"],
            "char_count": extraction["char_count"],
            "warnings": extraction["warnings"],
            "meta": extraction["meta"],
            "created": extraction["created"],
        }
    return view


def _source_view(row: dict, versions: list[dict], current: dict | None) -> dict:
    return {
        "id": row["id"],
        "label": row["label"],
        "created": row["created"],
        "updated": row["updated"],
        "current_version_id": row["current_version_id"],
        "version_count": len(versions),
        "current": current,
    }


def _require_source(conn, project: str, source_id: str) -> dict:
    row = repo.get_source(conn, project, source_id)
    if row is None or row["removed"]:
        raise errors.ApiError(404, "source_not_found", "That source is not in this project.")
    return row


def _require_version(conn, project: str, source_id: str, version_id: str) -> dict:
    version = repo.get_version_in_project(conn, project, version_id)
    if version is None or version["source"] != source_id:
        raise errors.ApiError(
            404, "version_not_found", "That version does not belong to this source."
        )
    return version


# ------------------------------------------------------------------ ingest


def ingest(
    item: dict,
    conn,
    *,
    data: bytes,
    filename: str,
    label: str | None = None,
    version_of: str | None = None,
    distinct: bool = False,
    store: LocalStorage | None = None,
) -> dict:
    """Store and extract one upload. Synchronous; the whole lifecycle happens before returning."""
    project = item["token"]
    store = store or storage()

    # ---- pre-flight: nothing is written until the upload has passed every cheap check
    if not data:
        raise errors.ApiError(400, "empty_file", "The uploaded file is empty.")
    if len(data) > domain.MAX_UPLOAD_BYTES:
        raise errors.ApiError(
            413,
            "too_large",
            f"Files may be at most {domain.MAX_UPLOAD_BYTES // (1024 * 1024)} MiB.",
            "file",
        )
    display = domain.safe_display_name(filename)
    ext = domain.extension_of(display)
    if ext not in domain.FORMATS:
        raise errors.ApiError(
            415,
            "unsupported_type",
            f"'.{ext or '?'}' is not supported. Supported formats: "
            + ", ".join("." + e for e in domain.SUPPORTED_EXTENSIONS)
            + ".",
            "file",
        )
    try:
        from Siddharth.app.sources.registry import check

        check(ext, data)
    except ExtractionError as exc:
        raise errors.ApiError(415, exc.code, exc.message, "file") from None

    sha = digest(data)
    try:
        stored_key = store.put(data, sha256=sha, ext=ext)
    except StorageError as exc:
        raise errors.ApiError(500, "storage_failed", str(exc)) from None

    # ---- identity
    # A plain upload of bytes that are already in this project is not a new document. Identity is
    # the file's checksum, never its text similarity (Phase 1.5 measured similarity as unreliable).
    if not version_of and not distinct:
        hit = repo.find_digest_in_project(conn, project, sha)
        if hit is not None:
            existing_source = _require_source(conn, project, hit["source"])
            extraction = repo.current_extraction(conn, hit["id"])
            return {
                "source": _source_view(
                    existing_source,
                    repo.versions_for(conn, hit["source"]),
                    _version_view(hit, extraction),
                ),
                "version": _version_view(hit, extraction),
                "reused": True,
                "message": (
                    f"This exact file is already attached as '{existing_source['label']}' "
                    f"(version {hit['version']}). Upload it again only to add a revised copy."
                ),
            }

    if version_of:
        source_row = _require_source(conn, project, version_of)
        source_id = source_row["id"]
        label = source_row["label"]
    else:
        source_id = repo.create_source(conn, project, label or display)
        repo.add_event(
            conn,
            project=project,
            source_id=source_id,
            label="source_created",
            detail={"label": label or display},
        )

    existing = repo.find_version_by_digest(conn, source_id, sha)
    if existing is not None:
        # Same bytes, same source: reuse. Retrying extraction is a separate explicit action.
        extraction = repo.current_extraction(conn, existing["id"])
        return {
            "source": _source_view(
                _require_source(conn, project, source_id),
                repo.versions_for(conn, source_id),
                _version_view(existing, extraction),
            ),
            "version": _version_view(existing, extraction),
            "reused": True,
            "message": f"This exact file is already version {existing['version']}.",
        }

    number = repo.next_version_number(conn, source_id)
    version_id = repo.create_version(
        conn,
        source_id=source_id,
        project=project,
        version=number,
        filename=display,
        ext=ext,
        mime=domain.mime_for(ext),
        size=len(data),
        sha256=sha,
        stored_key=stored_key,
        status="uploaded",
    )
    repo.add_event(
        conn,
        project=project,
        source_id=source_id,
        version_id=version_id,
        label="source_uploaded",
        detail={"filename": display, "size": len(data), "version": number},
    )
    # The project timeline (workbench Activity) must show document changes, not only records.
    record_activity(
        conn, project, "Source uploaded" if number == 1 else f"Source revised to v{number}", display
    )

    _process(conn, project, source_id, version_id, data=data, filename=display, ext=ext, store=store)

    version = repo.get_version(conn, version_id)
    extraction = repo.current_extraction(conn, version_id)
    promote_usable_version(conn, source_id, version_id)
    # A new revision can invalidate technical documents built on the previous one. Announce that
    # as a notice instead of silently regenerating approved content (Phase 5, 17.8).
    workspace.notify_stale(conn, project)
    return {
        "source": _source_view(
            _require_source(conn, project, source_id),
            repo.versions_for(conn, source_id),
            _version_view(version, extraction),
        ),
        "version": _version_view(version, extraction),
        "reused": False,
        # The message reports what actually happened. A failed extraction must never be announced
        # as a success just because the upload itself succeeded.
        "message": _outcome(version, extraction),
    }


def _outcome(version: dict, extraction: dict | None) -> str:
    if version["status"] == "failed":
        return (
            f"Uploaded, but extraction failed ({version['error_code']}). "
            "The original file is stored; re-run extraction after checking it."
        )
    if version["status"] != "extracted":
        return f"Uploaded; status is {version['status']}."
    if extraction and extraction["status"] == "empty":
        return "Uploaded. No text could be extracted, so there is nothing to cite yet."
    if extraction and extraction["status"] == "warning":
        return "Uploaded and extracted, with warnings."
    return "Uploaded and extracted."


def _process(
    conn,
    project: str,
    source_id: str,
    version_id: str,
    *,
    data: bytes,
    filename: str,
    ext: str,
    store: LocalStorage,
) -> None:
    """Run extraction and record every transition. A failure is recorded, never raised as 500."""
    repo.set_status(conn, version_id, "validated")
    repo.add_event(
        conn, project=project, source_id=source_id, version_id=version_id, label="validated"
    )
    repo.set_status(conn, version_id, "extracting")
    repo.add_event(
        conn, project=project, source_id=source_id, version_id=version_id, label="extraction_started"
    )

    started = time.monotonic()
    try:
        extractor, extraction = extract(data, filename)
    except ExtractionError as exc:
        repo.set_status(
            conn,
            version_id,
            "failed",
            error_code=exc.code,
            error_message=exc.message,
        )
        _record_failed_attempt(conn, version_id, "unavailable", "unknown", exc.code, exc.message)
        repo.add_event(
            conn,
            project=project,
            source_id=source_id,
            version_id=version_id,
            label="extraction_failed",
            detail={"code": exc.code, "message": exc.message},
        )
        return
    except Exception as exc:  # a parser bug must not take the request down with it
        repo.set_status(
            conn,
            version_id,
            "failed",
            error_code="extractor_crashed",
            error_message=f"The extractor failed unexpectedly: {type(exc).__name__}.",
        )
        _record_failed_attempt(
            conn,
            version_id,
            "unavailable",
            "unknown",
            "extractor_crashed",
            f"The extractor failed unexpectedly: {type(exc).__name__}.",
        )
        repo.add_event(
            conn,
            project=project,
            source_id=source_id,
            version_id=version_id,
            label="extraction_failed",
            detail={"code": "extractor_crashed"},
        )
        return

    elapsed = time.monotonic() - started
    warnings = list(extraction.warnings)
    if elapsed > domain.PROCESSING_SECONDS:
        # Honest limit: Python cannot preempt a parser already inside a C call, so the budget is
        # measured and reported rather than pretended to be enforced.
        warnings.append(
            f"Extraction took {elapsed:.1f}s, longer than the "
            f"{domain.PROCESSING_SECONDS:.0f}s budget. It was kept because the text is valid."
        )

    try:
        text, segments = build_text(extraction)
    except ExtractionError as exc:
        repo.set_status(conn, version_id, "failed", error_code=exc.code, error_message=exc.message)
        _record_failed_attempt(
            conn, version_id, extractor.name, extractor.version, exc.code, exc.message
        )
        repo.add_event(
            conn,
            project=project,
            source_id=source_id,
            version_id=version_id,
            label="extraction_failed",
            detail={"code": exc.code, "message": exc.message},
        )
        return

    meta = dict(extraction.meta)
    meta["duration_ms"] = int(elapsed * 1000)
    meta["segment_count"] = len(segments)
    meta["text_length"] = len(text)
    if extracted_text := text.strip():
        meta["start_excerpt"] = excerpt(extracted_text, 0, min(len(extracted_text), 200), before=0, after=0)

    status = "warning" if warnings and segments else ("empty" if not segments else "ok")
    extraction_id = repo.create_extraction(
        conn,
        version_id=version_id,
        extractor=extractor.name,
        extractor_version=extractor.version,
        status=status,
        text=text,
        meta=meta,
        warnings=warnings,
    )
    repo.insert_segments(conn, extraction_id, segments)
    repo.set_status(
        conn,
        version_id,
        "extracted",
        extraction_version=f"{extractor.name}/{extractor.version}",
    )
    repo.add_event(
        conn,
        project=project,
        source_id=source_id,
        version_id=version_id,
        label="extraction_completed",
        detail={
            "status": status,
            "segments": len(segments),
            "characters": len(text),
            "warnings": len(warnings),
            "duration_ms": int(elapsed * 1000),
        },
    )


def _record_failed_attempt(
    conn, version_id: str, extractor: str, extractor_version: str, code: str, message: str
) -> None:
    """Every attempt has a durable identity, including the ones that produced nothing."""
    repo.create_extraction(
        conn,
        version_id=version_id,
        extractor=extractor,
        extractor_version=extractor_version,
        status="failed",
        text="",
        meta={"error": code},
        warnings=[message],
    )


def promote_usable_version(conn, source_id: str, version_id: str) -> bool:
    """Promote a version to source head when it has a usable extraction.

    Never promotes an older historical version over a newer usable one merely
    because it was retried more recently.
    """
    from Siddharth.app.repositories import sources as source_repo

    extraction = source_repo.usable_extraction(conn, version_id)
    if extraction is None:
        return False

    candidate = source_repo.get_version(conn, version_id)
    if candidate is None:
        return False

    source = source_repo.get_source(conn, candidate["project"], source_id)
    if source is None:
        return False

    current_id = source.get("current_version_id")
    current = (
        source_repo.get_version(conn, current_id) if current_id else None
    )

    if current is None or candidate["version"] > current["version"]:
        source_repo.set_current_version(conn, source_id, version_id)
        return True
    return False


def retry(
    conn, project: str, source_id: str, version_id: str, *, store: LocalStorage | None = None
) -> dict:
    """Re-run extraction for one version from the stored bytes. The version id never changes."""
    source_row = _require_source(conn, project, source_id)
    version = _require_version(conn, project, source_id, version_id)
    if version["status"] not in ("failed", "extracted", "validated"):
        raise errors.ApiError(
            409, "not_retryable", f"A version in state '{version['status']}' cannot be reprocessed."
        )

    store = store or storage()
    try:
        data = store.get(version["stored_key"])
    except StorageError as exc:
        raise errors.ApiError(410, "file_missing", str(exc)) from None
    if digest(data) != version["sha256"]:
        raise errors.ApiError(
            500,
            "checksum_mismatch",
            "The stored file no longer matches its recorded checksum, so it was not reprocessed.",
        )

    # Deliberately do not delete earlier extractions: citations reference immutable segments.
    repo.set_status(conn, version_id, "extracting")
    repo.add_event(
        conn,
        project=project,
        source_id=source_id,
        version_id=version_id,
        label="extraction_retried",
    )
    _process(
        conn,
        project,
        source_id,
        version_id,
        data=data,
        filename=version["filename"],
        ext=version["ext"],
        store=store,
    )
    refreshed = repo.get_version(conn, version_id)
    extraction = repo.current_extraction(conn, version_id)
    promote_usable_version(conn, source_id, version_id)
    # Reload the source so the projection reflects the actual current version, not the
    # attempted one unless it was promoted.
    source_row = repo.get_source(conn, project, source_id)
    return {
        "source": _source_view(source_row, repo.versions_for(conn, source_id),
                               _version_view(refreshed, extraction)),
        "version": _version_view(refreshed, extraction),
    }


# ------------------------------------------------------------------ reads


def extraction_history(
    conn, project: str, source_id: str, version_id: str
) -> dict:
    _require_source(conn, project, source_id)
    version = _require_version(conn, project, source_id, version_id)
    attempts = repo.extractions_for(conn, version_id)
    preferred = repo.usable_extraction(conn, version_id)
    return {
        "version": version["id"],
        "preferred": preferred["id"] if preferred else None,
        "attempts": [
            {
                "id": row["id"],
                "status": row["status"],
                "extractor": row["extractor"],
                "extractor_version": row["extractor_version"],
                "char_count": row["char_count"],
                "warnings": row["warnings"],
                "created": row["created"],
            }
            for row in attempts
        ],
    }


def listing(conn, project: str, *, limit: int, offset: int) -> dict:
    rows, total = repo.list_sources(conn, project, limit=limit, offset=offset)
    items = []
    for row in rows:
        versions = repo.versions_for(conn, row["id"])
        current = None
        if row["current_version_id"]:
            for version in versions:
                if version["id"] == row["current_version_id"]:
                    current = _version_view(version, repo.current_extraction(conn, version["id"]))
                    break
        items.append(_source_view(row, versions, current))
    return {
        "sources": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "formats": describe_formats(),
        "limits": domain.LIMITS,
    }


def detail(conn, project: str, source_id: str) -> dict:
    row = _require_source(conn, project, source_id)
    versions = repo.versions_for(conn, source_id)
    current = None
    views = []
    for version in versions:
        view = _version_view(version, repo.current_extraction(conn, version["id"]))
        views.append(view)
        if version["id"] == row["current_version_id"]:
            current = view
    return {
        "source": _source_view(row, versions, current),
        "versions": views,
        "events": repo.events_for(conn, source_id),
    }


def version_detail(conn, project: str, source_id: str, version_id: str) -> dict:
    _require_source(conn, project, source_id)
    version = _require_version(conn, project, source_id, version_id)
    extraction = repo.current_extraction(conn, version_id)
    body = {
        "version": _version_view(version, extraction),
        "segments": repo.count_segments(conn, extraction["id"]) if extraction else 0,
        "kinds": repo.kinds_present(conn, extraction["id"]) if extraction else [],
    }
    return body


def segments(
    conn,
    project: str,
    source_id: str,
    version_id: str,
    *,
    kind: str | None,
    limit: int,
    offset: int,
    page: int | None = None,
    sheet: str | None = None,
) -> dict:
    _require_source(conn, project, source_id)
    _require_version(conn, project, source_id, version_id)
    extraction = repo.current_extraction(conn, version_id)
    if extraction is None:
        raise errors.ApiError(
            409, "no_extraction", "This version has not been extracted successfully."
        )
    rows = repo.segments_for(
        conn, extraction["id"], kind=kind, page=page, sheet=sheet, limit=limit, offset=offset
    )
    total = repo.count_segments(conn, extraction["id"], kind=kind, page=page, sheet=sheet)
    return {
        "extraction": extraction["id"],
        "kind": kind,
        "page": page,
        "sheet": sheet,
        "segments": rows,
        "total": total,
        "all_total": repo.count_segments(conn, extraction["id"]),
        "limit": limit,
        "offset": offset,
        "kinds": repo.kinds_present(conn, extraction["id"]),
    }


def text_of(conn, project: str, source_id: str, version_id: str) -> dict:
    _require_source(conn, project, source_id)
    _require_version(conn, project, source_id, version_id)
    extraction = repo.current_extraction(conn, version_id)
    if extraction is None:
        raise errors.ApiError(
            409, "no_extraction", "This version has not been extracted successfully."
        )
    return {
        "extraction": extraction["id"],
        "status": extraction["status"],
        "text": extraction["text"],
        "char_count": extraction["char_count"],
        "warnings": extraction["warnings"],
        "meta": extraction["meta"],
    }


# ------------------------------------------------------------------ mutations


def remove(conn, item: dict, source_id: str, *, revision: int) -> dict:
    project = item["token"]
    if revision != item["revision"]:
        raise errors.ApiError(
            409,
            "stale_revision",
            "This project changed since you loaded it. Reload before removing a source.",
            "revision",
        )
    row = _require_source(conn, project, source_id)
    versions = repo.versions_for(conn, source_id)
    repo.mark_removed(conn, source_id)
    repo.add_event(
        conn,
        project=project,
        source_id=source_id,
        label="source_removed",
        detail={"label": row["label"], "versions": len(versions)},
    )
    workspace.notify_stale(conn, project)
    record_activity(conn, project, "Source removed", row["label"])
    return {
        "removed": source_id,
        "label": row["label"],
        "note": "The document and its versions are kept so existing citations stay resolvable.",
    }


def _exact_extraction(
    conn, project: str, source_id: str, version_id: str, extraction_id: str
) -> dict:
    extraction = repo.get_extraction_in_project(
        conn, project, source_id, version_id, extraction_id
    )
    if extraction is None:
        raise errors.ApiError(
            404, "extraction_not_found", "That extraction does not belong to this version."
        )
    if extraction["status"] not in repo.USABLE:
        raise errors.ApiError(
            409, "no_extraction", "That extraction attempt has no usable text or segments."
        )
    return extraction


def evidence(
    conn,
    project: str,
    source_id: str,
    *,
    version_id: str,
    quote: str,
    start: int | None = None,
    end: int | None = None,
    segment_id: str | None = None,
    extraction_id: str | None = None,
) -> dict:
    """Validate a quotation against an exact extraction revision.

    A segment id identifies its own extraction even after a retry. Explicitly naming an extraction
    is also supported. A historical citation is never silently redirected to the preferred
    extraction, whose text may differ.
    """
    source_row = _require_source(conn, project, source_id)
    version = _require_version(conn, project, source_id, version_id)
    if segment_id:
        segment_row = repo.get_segment(conn, segment_id)
        if segment_row is None:
            raise errors.ApiError(422, "segment_mismatch", "That segment does not exist.")
        actual = segment_row["extraction"]
        if extraction_id and extraction_id != actual:
            raise errors.ApiError(
                422, "segment_mismatch", "That segment belongs to a different extraction."
            )
        extraction_id = actual
    extraction = (
        _exact_extraction(conn, project, source_id, version_id, extraction_id)
        if extraction_id
        else repo.usable_extraction(conn, version_id)
    )
    if extraction is None:
        raise errors.ApiError(
            409, "no_extraction", "This version has no usable extraction to cite."
        )

    rows = repo.segments_for(conn, extraction["id"], kind=None, limit=100_000, offset=0)
    try:
        found: SourceEvidence = resolve(
            text=extraction["text"],
            segments=rows,
            quote=quote,
            start=start,
            end=end,
            segment_id=segment_id,
            source_id=source_id,
            version_id=version["id"],
            extraction_id=extraction["id"],
        )
    except EvidenceRejected as exc:
        raise errors.ApiError(422, exc.code, exc.message, "quote") from None

    # The segment is part of the evidence identity too. If its stored text no longer agrees with
    # the cited slice, the reference is broken even when the extraction text still matches.
    segment_row = repo.get_segment(conn, found.segment) if found.segment else None
    if segment_row is None or segment_row["text"] != extraction["text"][
        segment_row["start"] : segment_row["end"]
    ]:
        raise errors.ApiError(
            422,
            "segment_mismatch",
            "The cited segment no longer agrees with the extracted text.",
            "segment",
        )
    payload = found.model_dump()
    payload["label"] = source_row["label"]
    payload["filename"] = version["filename"]
    payload["version_number"] = version["version"]
    payload["excerpt"] = excerpt(extraction["text"], found.start, found.end)
    return {"evidence": payload}


def extraction_detail(
    conn, project: str, source_id: str, version_id: str, extraction_id: str
) -> dict:
    _require_source(conn, project, source_id)
    _require_version(conn, project, source_id, version_id)
    extraction = repo.get_extraction_in_project(
        conn, project, source_id, version_id, extraction_id
    )
    if extraction is None:
        raise errors.ApiError(404, "extraction_not_found", "That extraction is unavailable.")
    return {
        "id": extraction["id"],
        "version": extraction["version"],
        "status": extraction["status"],
        "extractor": extraction["extractor"],
        "extractor_version": extraction["extractor_version"],
        "char_count": extraction["char_count"],
        "warnings": extraction["warnings"],
        "meta": extraction["meta"],
        "created": extraction["created"],
        "segments": repo.count_segments(conn, extraction["id"]),
        "kinds": repo.kinds_present(conn, extraction["id"]),
        "preferred": extraction["id"] == (repo.usable_extraction(conn, version_id) or {}).get("id"),
    }


def extraction_segments(
    conn,
    project: str,
    source_id: str,
    version_id: str,
    extraction_id: str,
    *,
    kind: str | None,
    limit: int,
    offset: int,
) -> dict:
    extraction = _exact_extraction(conn, project, source_id, version_id, extraction_id)
    return {
        "extraction": extraction["id"],
        "segments": repo.segments_for(
            conn, extraction["id"], kind=kind, limit=limit, offset=offset
        ),
        "total": repo.count_segments(conn, extraction["id"], kind=kind),
        "all_total": repo.count_segments(conn, extraction["id"]),
        "limit": limit,
        "offset": offset,
    }


def extraction_text(
    conn, project: str, source_id: str, version_id: str, extraction_id: str
) -> dict:
    extraction = _exact_extraction(conn, project, source_id, version_id, extraction_id)
    return {
        "extraction": extraction["id"],
        "status": extraction["status"],
        "text": extraction["text"],
        "char_count": extraction["char_count"],
        "warnings": extraction["warnings"],
        "meta": extraction["meta"],
    }
