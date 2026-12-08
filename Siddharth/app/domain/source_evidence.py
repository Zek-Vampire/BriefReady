"""Source evidence: a quotation that can prove where it came from.

Two levels are checked, and both must pass:

* **span** — ``text[start:end] == quote`` inside one extraction's canonical text. This is the
  property that makes a citation unforgeable; a paraphrase is not "close", it is not evidence.
* **segment** — the span must sit inside exactly one segment, and if the caller named a segment it
  must be that one. That is what turns an offset into a page, paragraph or cell.

Nothing here touches the database; the service supplies the texts, so this module stays a pure
function and its tests need no fixtures.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from Siddharth.app.sources.provenance import locate

MAX_QUOTE = 4000


class EvidenceRejected(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


class SourceEvidence(BaseModel):
    """The citation shape returned to clients. ``locator`` is structured, not a sentence."""

    source: str
    version: str
    extraction: str
    segment: str | None = None
    kind: str | None = None
    quote: str
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    locator: dict = Field(default_factory=dict)
    occurrences: int = 1


def resolve(
    *,
    text: str,
    segments: list[dict],
    quote: str,
    start: int | None = None,
    end: int | None = None,
    segment_id: str | None = None,
    source_id: str,
    version_id: str,
    extraction_id: str,
) -> SourceEvidence:
    """Locate ``quote`` and prove it. Raises :class:`EvidenceRejected` on any mismatch."""
    if not quote or not quote.strip():
        raise EvidenceRejected("quote_required", "A quotation is required.")
    if len(quote) > MAX_QUOTE:
        raise EvidenceRejected(
            "quote_too_long", f"A quotation may be at most {MAX_QUOTE} characters."
        )

    occurrences = text.count(quote)
    if start is None:
        if occurrences == 0:
            raise EvidenceRejected(
                "quote_not_found",
                "That exact text does not appear in this version. Evidence must be verbatim.",
            )
        start = text.find(quote)
        end = start + len(quote)
    else:
        if end is None:
            end = start + len(quote)
        if not (0 <= start < end <= len(text)):
            raise EvidenceRejected(
                "span_invalid",
                f"The span {start}:{end} is outside the extracted text (length {len(text)}).",
            )
        if text[start:end] != quote:
            raise EvidenceRejected(
                "quote_mismatch",
                "The quotation does not match the extracted text at that offset.",
            )

    segment = locate(segments, start, end)
    if segment is None:
        raise EvidenceRejected(
            "span_crosses_segments",
            "That span crosses a page, paragraph or cell boundary, so it cannot be cited as one "
            "statement. Cite a single unit.",
        )
    if segment_id is not None and segment.get("id") != segment_id:
        raise EvidenceRejected(
            "segment_mismatch",
            "The quotation is not inside the segment that was named.",
        )

    return SourceEvidence(
        source=source_id,
        version=version_id,
        extraction=extraction_id,
        segment=segment.get("id"),
        kind=segment["kind"],
        quote=quote,
        start=start,
        end=end,
        locator=segment["locator"],
        occurrences=occurrences or 1,
    )
