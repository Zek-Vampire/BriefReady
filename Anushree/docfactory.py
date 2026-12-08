"""Deterministic document factories for the Phase 2A tests.

Real bytes, built in-memory, so extraction is tested against actual PDF/DOCX/XLSX files rather than
mocks. Nothing here is downloaded: the PDF is written by hand (a valid uncompressed PDF is short
enough to be worth controlling precisely) and the Office formats use the libraries the server
depends on.
"""

from __future__ import annotations

import csv
import io

# ---------------------------------------------------------------- PDF


def _escape(text: str) -> str:
    return text.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")


def make_pdf(pages: list[str], *, text: bool = True) -> bytes:
    """A valid multi-page PDF with Helvetica text, one line per page."""
    objects: dict[int, bytes] = {}
    kids: list[str] = []
    objects[1] = b"<< /Type /Catalog /Pages 2 0 R >>"
    objects[3] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
    next_id = 4
    for body in pages:
        content_id, page_id = next_id, next_id + 1
        next_id += 2
        if text:
            stream = f"BT /F1 12 Tf 72 720 Td ({_escape(body)}) Tj ET".encode("latin-1")
        else:
            stream = b""  # an image-only page has no text operators at all
        objects[content_id] = (
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream"
        )
        objects[page_id] = (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>"
        ).encode("latin-1")
        kids.append(f"{page_id} 0 R")
    objects[2] = (
        f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(pages)} >>"
    ).encode("latin-1")

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: dict[int, int] = {}
    for ident in sorted(objects):
        offsets[ident] = len(out)
        out += f"{ident} 0 obj\n".encode("latin-1") + objects[ident] + b"\nendobj\n"
    xref_at = len(out)
    size = max(objects) + 1
    out += f"xref\n0 {size}\n".encode("latin-1")
    out += b"0000000000 65535 f \n"
    for ident in range(1, size):
        out += f"{offsets[ident]:010d} 00000 n \n".encode("latin-1")
    out += (
        f"trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{xref_at}\n%%EOF\n"
    ).encode("latin-1")
    return bytes(out)


def corrupt_pdf() -> bytes:
    """A PDF header followed by noise: passes the signature gate, fails inside the parser."""
    return b"%PDF-1.4\n" + b"\x00\xff garbage not a pdf body " * 20


# ---------------------------------------------------------------- DOCX


def make_docx(
    *,
    headings: list[tuple[int, str]] | None = None,
    paragraphs: list[str] | None = None,
    table: list[list[str]] | None = None,
) -> bytes:
    import docx

    document = docx.Document()
    if headings:
        for level, text in headings:
            document.add_heading(text, level=level)
    for text in paragraphs or []:
        document.add_paragraph(text)
    if table:
        grid = document.add_table(rows=len(table), cols=len(table[0]) if table else 0)
        for r, row in enumerate(table):
            for c, value in enumerate(row):
                grid.cell(r, c).text = value
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def empty_docx() -> bytes:
    import docx

    document = docx.Document()
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def not_a_docx() -> bytes:
    """A zip package that is not Word: right signature, wrong content."""
    import zipfile

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as package:
        package.writestr("[Content_Types].xml", "<Types/>")
        package.writestr("xl/workbook.xml", "<workbook/>")
    return buffer.getvalue()


# ---------------------------------------------------------------- XLSX


def make_xlsx(
    sheets: list[tuple[str, list[list[object]], str]] | None = None,
) -> bytes:
    """``sheets`` is ``[(name, rows, state)]`` with state visible|hidden."""
    import openpyxl

    book = openpyxl.Workbook()
    book.remove(book.active)
    for name, rows, state in sheets or []:
        sheet = book.create_sheet(title=name)
        for row in rows:
            sheet.append(row)
        sheet.sheet_state = state
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def not_an_xlsx() -> bytes:
    import zipfile

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as package:
        package.writestr("[Content_Types].xml", "<Types/>")
        package.writestr("word/document.xml", "<document/>")
    return buffer.getvalue()


# ---------------------------------------------------------------- text / csv


def make_csv(rows: list[list[str]]) -> bytes:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    written = 0
    for row in rows:
        writer.writerow(row)
        written += 1
        if written > 20_000:
            break
    return buffer.getvalue().encode("utf-8")
