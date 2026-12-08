"""Extraction for all five format families, plus the honest failure modes.

Every document here is real bytes produced by ``docfactory``. Nothing is mocked: a test that passes
means the parser actually read a file.
"""

from __future__ import annotations

import io

import pytest

import docfactory as docs
from Siddharth.app.sources import ExtractionError, build, extract, extractor_for
from Siddharth.app.sources import provenance


def run(data: bytes, name: str):
    _, extraction = extract(data, name)
    text, segments = build(extraction)
    return extraction, text, segments


# ------------------------------------------------------------------ PDF


def test_pdf_pages_are_preserved():
    extraction, text, segments = run(docs.make_pdf(["Alpha page one", "Beta page two"]), "a.pdf")
    assert extraction.meta["pages"] == 2
    assert [s["locator"] for s in segments] == [{"page": 1}, {"page": 2}]
    assert [s["kind"] for s in segments] == ["page", "page"]
    assert "Alpha page one" in text and "Beta page two" in text
    # Offsets are real: slicing the canonical text reproduces each page.
    for segment in segments:
        assert text[segment["start"] : segment["end"]] == segment["text"]


def test_pdf_without_a_text_layer_is_reported_as_empty_not_success():
    extraction, text, segments = run(docs.make_pdf(["", ""], text=False), "scan.pdf")
    assert segments == [] and text == ""
    assert extraction.status() == "empty"
    assert any("no text layer" in w.lower() for w in extraction.warnings)


def test_partially_empty_pdf_warns_about_the_empty_pages():
    extraction, _, segments = run(docs.make_pdf(["One", ""]), "mixed.pdf")
    assert len(segments) == 1
    assert any("1 of 2 pages" in w for w in extraction.warnings)


def test_corrupt_pdf_fails_with_a_code():
    with pytest.raises(ExtractionError) as exc:
        extract(docs.corrupt_pdf(), "broken.pdf")
    assert exc.value.code in ("corrupt", "malformed")


def test_encrypted_pdf_is_refused():
    from pypdf import PdfReader, PdfWriter

    reader = PdfReader(io.BytesIO(docs.make_pdf(["Secret"])))
    writer = PdfWriter()
    for page in reader.pages:
        writer.add_page(page)
    writer.encrypt("hunter2", algorithm="RC4-128")
    buffer = io.BytesIO()
    writer.write(buffer)
    with pytest.raises(ExtractionError) as exc:
        extract(buffer.getvalue(), "locked.pdf")
    assert exc.value.code == "encrypted"


def test_pdf_page_limit(monkeypatch):
    from Siddharth.app.sources import pdf as pdf_module

    monkeypatch.setattr(pdf_module, "MAX_PDF_PAGES", 1)
    with pytest.raises(ExtractionError) as exc:
        extract(docs.make_pdf(["One", "Two"]), "long.pdf")
    assert exc.value.code == "too_large"


def test_a_text_file_renamed_pdf_is_rejected_by_signature():
    with pytest.raises(ExtractionError) as exc:
        extract(b"just some text", "fake.pdf")
    assert exc.value.code == "unsupported"


# ------------------------------------------------------------------ DOCX


def test_docx_preserves_order_headings_paragraphs_and_tables():
    data = docs.make_docx(
        headings=[(1, "Project goals")],
        paragraphs=["We need a shop by June.", "Budgets are fixed."],
        table=[["Item", "Cost"], ["Design", "5000"]],
    )
    extraction, text, segments = run(data, "spec.docx")
    kinds = [s["kind"] for s in segments]
    assert kinds[0] == "heading"
    assert "paragraph" in kinds and "table" in kinds
    assert segments[0]["locator"]["style"].startswith("Heading")
    table = [s for s in segments if s["kind"] == "table"]
    assert {(s["locator"]["row"], s["locator"]["column"]) for s in table} == {
        (1, 1), (1, 2), (2, 1), (2, 2)
    }
    assert text[segments[0]["start"] : segments[0]["end"]] == "Project goals"


def test_empty_docx_is_empty():
    extraction, _, segments = run(docs.empty_docx(), "empty.docx")
    assert segments == []
    assert extraction.status() == "empty"


def test_docx_with_wrong_package_is_rejected():
    with pytest.raises(ExtractionError) as exc:
        extract(docs.not_a_docx(), "spreadsheet.docx")
    assert exc.value.code == "unsupported"


def test_malformed_docx_is_reported():
    with pytest.raises(ExtractionError) as exc:
        extract(b"PK\x03\x04 this is not really a zip", "bad.docx")
    assert exc.value.code in ("malformed", "unsupported")


# ------------------------------------------------------------------ XLSX / CSV


def test_xlsx_keeps_sheets_coordinates_and_hidden_state():
    data = docs.make_xlsx(
        [
            ("Budget", [["Item", "Cost"], ["Design", 5000], ["Build", "=B3*2"]], "visible"),
            ("Scratch", [["secret"]], "hidden"),
        ]
    )
    extraction, text, segments = run(data, "budget.xlsx")
    assert [s["name"] for s in extraction.meta["sheets"]] == ["Budget", "Scratch"]
    assert segments[0]["locator"] == {"sheet": "Budget", "row": 1, "column": 1, "cell": "A1"}
    cost = next(s for s in segments if s["locator"].get("cell") == "B2")
    assert cost["text"] == "5000"
    hidden = [s for s in segments if s["locator"].get("sheet") == "Scratch"]
    assert hidden and hidden[0]["locator"]["hidden"] is True
    assert any("Hidden sheet" in w for w in extraction.warnings)
    assert any("formula" in w.lower() for w in extraction.warnings)
    # The formula is reported as written, never evaluated.
    formula = next(s for s in segments if s["locator"].get("cell") == "B3")
    assert formula["text"].startswith("=")


def test_empty_workbook_report():
    data = docs.make_xlsx([("Empty", [], "visible")])
    extraction, _, segments = run(data, "blank.xlsx")
    assert segments == []
    assert any("empty" in w.lower() for w in extraction.warnings)


def test_xlsx_renamed_from_word_is_rejected():
    with pytest.raises(ExtractionError) as exc:
        extract(docs.not_an_xlsx(), "word.xlsx")
    assert exc.value.code == "unsupported"


def test_xlsx_row_limit(monkeypatch):
    from Siddharth.app.sources import excel_ext

    monkeypatch.setattr(excel_ext, "MAX_SHEET_ROWS", 2)
    data = docs.make_xlsx([("Big", [["a"], ["b"], ["c"]], "visible")])
    with pytest.raises(ExtractionError) as exc:
        extract(data, "big.xlsx")
    assert exc.value.code == "too_large"


def test_csv_keeps_row_and_cell_coordinates():
    data = docs.make_csv([["Name", "Owner"], ["Homepage", "Ava"]])
    extraction, text, segments = run(data, "owners.csv")
    assert segments[0]["locator"] == {
        "sheet": "owners", "row": 1, "column": 1, "cell": "A1"
    }
    assert segments[3]["locator"]["cell"] == "B2"
    assert text[segments[3]["start"] : segments[3]["end"]] == "Ava"
    assert extraction.meta["sheet_count"] == 1


def test_csv_row_limit(monkeypatch):
    from Siddharth.app.sources import excel_ext

    monkeypatch.setattr(excel_ext, "MAX_CSV_ROWS", 2)
    with pytest.raises(ExtractionError) as exc:
        extract(docs.make_csv([["a"], ["b"], ["c"]]), "many.csv")
    assert exc.value.code == "too_large"


def test_empty_csv_is_empty():
    _, _, segments = run(b"", "nothing.csv")
    assert segments == []


# ------------------------------------------------------------------ text / markdown


def test_text_preserves_lines_and_unicode_offsets():
    body = "First line.\n\nSecond — with an emoji 🚀 and CJK 日本語.\n"
    extraction, text, segments = run(body.encode("utf-8"), "brief.txt")
    assert len(segments) == 2
    assert segments[0]["locator"] == {"line": 1, "lines": 1}
    assert segments[1]["locator"]["line"] == 3
    quote = "Second — with an emoji 🚀 and CJK 日本語."
    assert quote in text
    assert text[segments[1]["start"] : segments[1]["end"]] == segments[1]["text"]
    # Code-point offsets: the emoji counts as one character, not four bytes.
    assert len(segments[1]["text"]) == len(quote)


def test_crlf_is_normalised_with_a_recorded_warning():
    extraction, text, _ = run(b"a\r\nb\r\n", "crlf.txt")
    assert "\r" not in text
    assert any("line endings" in w.lower() for w in extraction.warnings)


def test_cp1252_fallback_is_recorded():
    extraction, text, _ = run("café".encode("cp1252"), "latin.txt")
    assert "café" in text
    assert any("Windows-1252" in w for w in extraction.warnings)


def test_binary_garbage_is_an_encoding_failure():
    with pytest.raises(ExtractionError) as exc:
        extract(bytes(range(256)) * 4, "binary.txt")
    assert exc.value.code == "encoding"


def test_markdown_headings_become_heading_segments():
    body = "# Title\n\nIntro text here.\n\n## Section\n\nMore detail.\n"
    _, text, segments = run(body.encode("utf-8"), "plan.md")
    kinds = [s["kind"] for s in segments]
    assert kinds == ["heading", "section", "heading", "section"]
    assert segments[0]["locator"] == {"line": 1, "level": 1}
    assert segments[2]["locator"]["level"] == 2
    assert "Intro text here." in text


def test_empty_text_file():
    extraction, _, segments = run(b"", "empty.txt")
    assert segments == [] and extraction.status() == "empty"


# ------------------------------------------------------------------ gates


@pytest.mark.parametrize("name", ["a.exe", "a.zip", "a.docx.bak", "noextension"])
def test_unsupported_extensions_are_refused(name):
    with pytest.raises(ExtractionError) as exc:
        extract(b"data", name)
    assert exc.value.code == "unsupported"


def test_extension_lookup_is_case_insensitive():
    assert extractor_for("PDF").name == "pdf"
    extraction, _, _ = run(docs.make_pdf(["Upper"]), "UPPER.PDF")
    assert extraction.meta["pages"] == 1


def test_extracted_text_limit_is_enforced(monkeypatch):
    monkeypatch.setattr(provenance, "MAX_EXTRACTED_CHARS", 10)
    extraction = extract(b"a much longer body of text than ten characters", "long.txt")[1]
    with pytest.raises(ExtractionError) as exc:
        build(extraction)
    assert exc.value.code == "too_large"


def test_zip_bomb_package_part_limit(monkeypatch):
    """A DOCX with an implausible number of parts is refused before parsing."""
    import zipfile

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as package:
        package.writestr("[Content_Types].xml", "<Types/>")
        package.writestr("word/document.xml", "<document/>")
        for index in range(5001):
            package.writestr(f"word/media/part{index}.xml", "x")
    with pytest.raises(ExtractionError) as exc:
        extract(buffer.getvalue(), "bomb.docx")
    assert exc.value.code in ("too_large", "unsupported")
