"""Format dispatch and the checks that happen before any parser sees bytes.

Two gates, in order:

1. **Allowlist** — the extension must be one the product supports. A filename is a claim, so
2. **signature** — the first bytes must agree with that claim (PDF header, OOXML zip with the right
   package part). Text formats have no signature, so they are validated by decoding instead.

A file that fails either gate is rejected before a parser runs, which is the cheapest possible
defence against a hostile document.
"""

from __future__ import annotations

import io
import zipfile

from Siddharth.app.domain.source import FORMATS, extension_of, family_for
from Siddharth.app.sources.base import Extraction, ExtractionError, Extractor
from Siddharth.app.sources.docx_ext import DocxExtractor
from Siddharth.app.sources.excel_ext import CsvExtractor, ExcelExtractor
from Siddharth.app.sources.pdf import PdfExtractor
from Siddharth.app.sources.text_ext import MarkdownExtractor, TextExtractor

_EXTRACTORS: tuple[Extractor, ...] = (
    PdfExtractor(),
    DocxExtractor(),
    TextExtractor(),
    MarkdownExtractor(),
    CsvExtractor(),
    ExcelExtractor(),
)

BY_EXTENSION: dict[str, Extractor] = {
    ext: extractor for extractor in _EXTRACTORS for ext in extractor.extensions
}

SUPPORTED = tuple(sorted(FORMATS))

# OOXML package parts that identify a format, beyond a plain zip signature.
OOXML_MARKER = {"docx": "word/document.xml", "xlsx": "xl/workbook.xml"}


def extractor_for(ext: str) -> Extractor | None:
    return BY_EXTENSION.get((ext or "").lower())


def check(ext: str, data: bytes) -> None:
    """Raise :class:`ExtractionError` when the bytes do not match the claimed format."""
    if ext not in FORMATS:
        raise ExtractionError(
            "unsupported",
            f"'.{ext}' files are not supported. Supported formats: "
            + ", ".join("." + e for e in SUPPORTED)
            + ".",
        )
    family = family_for(ext)
    if family == "pdf":
        if b"%PDF-" not in data[:1024]:
            raise ExtractionError(
                "unsupported",
                "This file is named .pdf but does not contain a PDF header.",
            )
    elif family in OOXML_MARKER:
        if not data.startswith(b"PK\x03\x04"):
            raise ExtractionError(
                "unsupported",
                f"This file is named .{ext} but is not a zip-based Office document.",
            )
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as package:
                entries = package.infolist()
                if len(entries) > 2500 or sum(e.file_size for e in entries) > 64 * 1024 * 1024 or any(e.file_size > 24 * 1024 * 1024 for e in entries):
                    raise ExtractionError("too_large", "Office document exceeds the supported unpacked size.")
                names = {entry.filename for entry in entries}
        except zipfile.BadZipFile:
            raise ExtractionError("malformed", "This Office file is a corrupt archive.") from None
        if OOXML_MARKER[family] not in names:
            raise ExtractionError(
                "unsupported",
                f"This file is named .{ext} but its contents are not a "
                f"{'Word' if family == 'docx' else 'Excel'} document.",
            )
    # text / markdown / csv: validated by decoding inside the extractor


def extract(data: bytes, filename: str) -> tuple[Extractor, Extraction]:
    """Validate, dispatch and extract. Returns the extractor so its version can be recorded."""
    ext = extension_of(filename)
    extractor = extractor_for(ext)
    if extractor is None:
        check(ext, data)  # raises the unsupported error with the full list
        raise ExtractionError("unsupported", f"'.{ext}' files are not supported.")
    check(ext, data)
    return extractor, extractor.extract(data, filename)


def describe() -> list[dict]:
    """What the UI advertises. Kept next to the registry so it cannot drift."""
    return [
        {"ext": ext, "family": family_for(ext), "extractor": BY_EXTENSION[ext].name,
         "version": BY_EXTENSION[ext].version}
        for ext in SUPPORTED
    ]
