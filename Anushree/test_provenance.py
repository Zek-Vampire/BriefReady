"""Provenance: offsets that cannot drift, and a resolver that cannot be fooled."""

from __future__ import annotations

import pytest

from Siddharth.app.domain.source_evidence import EvidenceRejected, resolve
from Siddharth.app.sources import Extraction, Segment, build, locate, provenance


def sample():
    extraction = Extraction(
        segments=[
            Segment(kind="page", text="Alpha page one.", locator={"page": 1}),
            Segment(kind="page", text="Beta page two.", locator={"page": 2}),
        ]
    )
    text, segments = build(extraction)
    # The database assigns segment ids; the resolver only compares them when both sides have one.
    segments[0]["id"] = "sg_1"
    segments[1]["id"] = "sg_2"
    return text, segments


def cite(text, segments, quote, **kwargs):
    return resolve(
        text=text,
        segments=segments,
        quote=quote,
        source_id="src_1",
        version_id="sv_1",
        extraction_id="sx_1",
        **kwargs,
    )


# ------------------------------------------------------------------ build


def test_offsets_address_exactly_each_segment():
    text, segments = sample()
    assert text == "Alpha page one.\nBeta page two."
    for segment in segments:
        assert text[segment["start"] : segment["end"]] == segment["text"]
    assert segments[0]["start"] == 0
    assert segments[1]["start"] == len(segments[0]["text"]) + 1


def test_ordinals_are_sequential_and_empty_segments_dropped():
    extraction = Extraction(
        segments=[
            Segment(kind="page", text="one", locator={}),
            Segment(kind="page", text="", locator={}),
            Segment(kind="page", text="two", locator={}),
        ]
    )
    text, segments = build(extraction)
    assert [s["ordinal"] for s in segments] == [0, 1]
    assert text == "one\ntwo"


def test_unicode_offsets_are_code_points(monkeypatch):
    body = "🚀 rocket\n日本語 text"
    text, segments = build(Extraction(segments=[Segment(kind="section", text=body, locator={})]))
    assert len(text) == len(body)
    assert text[segments[0]["start"] : segments[0]["end"]] == body
    found = cite(text, segments, "日本語")
    assert text[found.start : found.end] == "日本語"


def test_characters_limit_is_a_hard_error(monkeypatch):
    monkeypatch.setattr(provenance, "MAX_EXTRACTED_CHARS", 5)
    with pytest.raises(Exception) as exc:
        build(Extraction(segments=[Segment(kind="page", text="far too long", locator={})]))
    assert getattr(exc.value, "code", "") == "too_large"


def test_locate_requires_a_single_container():
    _, segments = sample()
    assert locate(segments, 0, 5)["locator"] == {"page": 1}
    assert locate(segments, 0, 100) is None


def test_excerpt_is_bounded_and_marked():
    text, segments = sample()
    window = provenance.excerpt(text, 0, 5, before=0, after=3)
    assert window.startswith("Alpha") and window.endswith("…")


# ------------------------------------------------------------------ resolver


def test_valid_quotation_resolves_with_its_locator():
    text, segments = sample()
    found = cite(text, segments, "Beta page")
    assert found.start == text.index("Beta page")
    assert found.locator == {"page": 2}
    assert found.segment == segments[1]["id"]
    assert found.kind == "page"


def test_paraphrase_is_rejected():
    text, segments = sample()
    with pytest.raises(EvidenceRejected) as exc:
        cite(text, segments, "Beta page 2")
    assert exc.value.code == "quote_not_found"


def test_wrong_offset_is_rejected():
    text, segments = sample()
    with pytest.raises(EvidenceRejected) as exc:
        cite(text, segments, "Beta page", start=0, end=9)
    assert exc.value.code == "quote_mismatch"


def test_out_of_range_offset_is_rejected():
    text, segments = sample()
    with pytest.raises(EvidenceRejected) as exc:
        cite(text, segments, "Beta page", start=9_000, end=9_009)
    assert exc.value.code == "span_invalid"


def test_span_across_two_pages_is_rejected():
    text, segments = sample()
    with pytest.raises(EvidenceRejected) as exc:
        cite(text, segments, "one.\nBeta")
    assert exc.value.code == "span_crosses_segments"


def test_naming_the_wrong_segment_is_rejected():
    text, segments = sample()
    with pytest.raises(EvidenceRejected) as exc:
        cite(text, segments, "Alpha", segment_id=segments[1]["id"])
    assert exc.value.code == "segment_mismatch"


def test_naming_the_right_segment_is_accepted():
    text, segments = sample()
    found = cite(text, segments, "Alpha", segment_id=segments[0]["id"])
    assert found.segment == segments[0]["id"]


def test_repeated_quotation_reports_occurrences():
    text, segments = build(
        Extraction(
            segments=[
                Segment(kind="page", text="same words", locator={"page": 1}),
                Segment(kind="page", text="same words", locator={"page": 2}),
            ]
        )
    )
    found = cite(text, segments, "same words")
    assert found.occurrences == 2
    assert found.locator == {"page": 1}


def test_empty_and_oversized_quotations_are_rejected():
    text, segments = sample()
    with pytest.raises(EvidenceRejected) as empty:
        cite(text, segments, "   ")
    assert empty.value.code == "quote_required"
    with pytest.raises(EvidenceRejected) as big:
        cite(text, segments, "x" * 4001)
    assert big.value.code == "quote_too_long"
