"""DOCX extraction that preserves document order.

python-docx exposes ``paragraphs`` and ``tables`` as separate collections, which loses their real
interleaving. Walking the body element's children keeps the reviewer's order: paragraph, table,
paragraph, table. Headings are recognised from the paragraph style name (``Heading 1`` etc.), which
is the only heading signal a DOCX reliably carries.

Table cells become individual segments so a quotation can name a cell, not "somewhere in the table".
"""

from __future__ import annotations

import io
import zipfile

from Siddharth.app.domain.source import MAX_DOCX_PARAGRAPHS
from Siddharth.app.sources.base import Extraction, ExtractionError, Segment

MAX_SEGMENTS = 50_000


class DocxExtractor:
    name = "docx"
    version = "1"
    extensions = ("docx",)

    def extract(self, data: bytes, filename: str) -> Extraction:
        try:
            import docx
            from docx.table import Table
            from docx.text.paragraph import Paragraph
        except ImportError:  # pragma: no cover - dependency is declared
            raise ExtractionError(
                "unavailable", "DOCX support is not installed on this server."
            ) from None

        self._check_package(data)

        try:
            document = docx.Document(io.BytesIO(data))
        except Exception as exc:
            raise ExtractionError(
                "malformed", f"This DOCX could not be opened: {exc}"
            ) from None

        segments: list[Segment] = []
        warnings: list[str] = []
        paragraphs = 0
        tables = 0
        headings = 0
        table_cells = 0
        empty_tables = 0

        try:
            body = document.element.body
            children = list(body.iterchildren())
        except Exception as exc:
            raise ExtractionError("malformed", f"This DOCX has no readable body: {exc}") from None

        for child in children:
            tag = str(child.tag)
            if tag.endswith("}p"):
                paragraphs += 1
                if paragraphs > MAX_DOCX_PARAGRAPHS:
                    raise ExtractionError(
                        "too_large",
                        f"This document has more than {MAX_DOCX_PARAGRAPHS:,} paragraphs.",
                    )
                try:
                    paragraph = Paragraph(child, document)
                    text = (paragraph.text or "").strip()
                except Exception as exc:
                    warnings.append(f"Paragraph {paragraphs} could not be read: {exc}")
                    continue
                if not text:
                    continue
                style = ""
                try:
                    style = paragraph.style.name if paragraph.style is not None else ""
                except Exception:
                    style = ""
                locator = {"paragraph": paragraphs}
                if style:
                    locator["style"] = style
                if style.lower().startswith("heading") or style.lower() == "title":
                    headings += 1
                    segments.append(Segment(kind="heading", text=text, locator=locator))
                else:
                    segments.append(Segment(kind="paragraph", text=text, locator=locator))
            elif tag.endswith("}tbl"):
                tables += 1
                try:
                    table = Table(child, document)
                    rows = list(table.rows)
                except Exception as exc:
                    warnings.append(f"Table {tables} could not be read: {exc}")
                    continue
                if not rows:
                    empty_tables += 1
                    continue
                for row_number, row in enumerate(rows, start=1):
                    try:
                        cells = list(row.cells)
                    except Exception as exc:
                        warnings.append(
                            f"Table {tables} row {row_number} could not be read: {exc}"
                        )
                        continue
                    for column, cell in enumerate(cells, start=1):
                        text = (cell.text or "").strip()
                        if not text:
                            continue
                        table_cells += 1
                        segments.append(
                            Segment(
                                kind="table",
                                text=text,
                                locator={
                                    "table": tables,
                                    "row": row_number,
                                    "column": column,
                                },
                            )
                        )
            if len(segments) > MAX_SEGMENTS:
                raise ExtractionError(
                    "too_large",
                    f"This document produced more than {MAX_SEGMENTS:,} text units.",
                )

        if not paragraphs and not tables:
            warnings.append("This DOCX contains no paragraphs or tables.")
        if empty_tables:
            warnings.append(f"{empty_tables} empty table(s) were skipped.")
        if tables and not table_cells:
            warnings.append("Tables contained no text cells.")

        meta = {
            "paragraphs": paragraphs,
            "headings": headings,
            "tables": tables,
            "table_cells": table_cells,
            "core_title": _safe(lambda: document.core_properties.title) or None,
            "core_author": _safe(lambda: document.core_properties.author) or None,
        }
        return Extraction(segments=segments, warnings=warnings, meta=meta)

    def _check_package(self, data: bytes) -> None:
        """A DOCX is an OOXML zip. Reject a zip that is not one, without expanding anything."""
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as package:
                names = set(package.namelist())
        except zipfile.BadZipFile:
            raise ExtractionError(
                "malformed", "This file is named .docx but is not a valid Word package."
            ) from None
        if "[Content_Types].xml" not in names:
            raise ExtractionError(
                "malformed", "This DOCX is missing its content types. It is not a Word document."
            )
        if "word/document.xml" not in names:
            raise ExtractionError(
                "unsupported",
                "This package is not a Word document (no word/document.xml).",
            )
        if len(names) > 5000:
            raise ExtractionError(
                "too_large", "This DOCX contains an implausible number of package parts."
            )


def _safe(fn):
    try:
        return fn()
    except Exception:
        return None
