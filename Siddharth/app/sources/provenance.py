"""Canonical text and code-point spans.

The canonical text is *derived from* the segments, joined by a single newline, so an offset can
never disagree with the segments it addresses. A test re-slices all three views of every segment
against the stored text; if any representation drifted, that test fails.

Offsets are Unicode code-point offsets into a Python ``str``. Byte offsets and UTF-16 units are never
used anywhere in this system, which matters as soon as a document contains anything outside ASCII.
"""

from __future__ import annotations

from Siddharth.app.domain.source import MAX_EXTRACTED_CHARS
from Siddharth.app.sources.base import Extraction, ExtractionError

SEPARATOR = "\n"


def build(extraction: Extraction) -> tuple[str, list[dict]]:
    """Return ``(text, segments)`` where each segment carries ``ordinal/start/end``.

    Empty segments are dropped: a zero-length span can never be cited and would only create
    ambiguity about which segment a quotation belongs to.
    """
    parts: list[str] = []
    rows: list[dict] = []
    offset = 0
    for segment in extraction.segments:
        if not segment.text:
            continue
        start = offset
        parts.append(segment.text)
        end = start + len(segment.text)
        offset = end + len(SEPARATOR)
        rows.append(
            {
                # The database assigns the real id; a pure caller gets None so the key exists.
                "id": None,
                "ordinal": len(rows),
                "kind": segment.kind,
                "text": segment.text,
                "start": start,
                "end": end,
                "locator": dict(segment.locator),
            }
        )
    text = SEPARATOR.join(parts)
    if len(text) > MAX_EXTRACTED_CHARS:
        raise ExtractionError(
            "too_large",
            f"Extracted text is {len(text):,} characters, beyond the "
            f"{MAX_EXTRACTED_CHARS:,} character limit. Nothing was stored.",
        )
    return text, rows


def locate(segments: list[dict], start: int, end: int) -> dict | None:
    """The segment that fully contains ``[start, end)``, or ``None``."""
    for segment in segments:
        if segment["start"] <= start and end <= segment["end"]:
            return segment
    return None


def excerpt(text: str, start: int, end: int, *, before: int = 40, after: int = 40) -> str:
    """A bounded window around a span, for the UI. Not evidence; never stored as one."""
    left = max(0, start - before)
    right = min(len(text), end + after)
    prefix = "…" if left else ""
    suffix = "…" if right < len(text) else ""
    return f"{prefix}{text[left:right]}{suffix}"
