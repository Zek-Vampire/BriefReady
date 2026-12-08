"""PDF text extraction with page-level provenance.

Reading order is the order the PDF's content streams present text in, per page. That is what
library extraction can honestly offer: reconstructing multi-column layout is a Phase 2B problem at
best, and claiming it now would be a lie.

A scanned PDF has no text layer. It is reported as ``empty`` with an explicit warning, never as a
successful extraction of nothing.
"""

from __future__ import annotations

import io

from Siddharth.app.domain.source import MAX_PDF_PAGES
from Siddharth.app.sources.base import Extraction, ExtractionError, Segment


class PdfExtractor:
    name = "pdf"
    version = "1"
    extensions = ("pdf",)

    def extract(self, data: bytes, filename: str) -> Extraction:
        try:
            from pypdf import PdfReader
            from pypdf.errors import PdfReadError
        except ImportError:  # pragma: no cover - dependency is declared
            raise ExtractionError(
                "unavailable", "PDF support is not installed on this server."
            ) from None

        try:
            reader = PdfReader(io.BytesIO(data), strict=False)
        except PdfReadError as exc:
            raise ExtractionError("corrupt", f"This PDF could not be read: {exc}") from None
        except Exception as exc:  # malformed beyond the library's own error type
            raise ExtractionError("corrupt", f"This PDF could not be read: {exc}") from None

        if reader.is_encrypted:
            # An empty owner password is common and harmless; anything else is refused, because
            # decrypting arbitrary documents is not this phase's job.
            try:
                if not reader.decrypt(""):
                    raise ExtractionError(
                        "encrypted",
                        "This PDF is password protected. Supply an unprotected copy.",
                    )
            except ExtractionError:
                raise
            except Exception:
                raise ExtractionError(
                    "encrypted", "This PDF is password protected. Supply an unprotected copy."
                ) from None

        try:
            pages = len(reader.pages)
        except Exception as exc:
            raise ExtractionError("corrupt", f"Page count could not be read: {exc}") from None

        if pages == 0:
            raise ExtractionError("corrupt", "This PDF has no pages.")
        if pages > MAX_PDF_PAGES:
            raise ExtractionError(
                "too_large",
                f"This PDF has {pages:,} pages, beyond the {MAX_PDF_PAGES:,} page limit.",
            )

        segments: list[Segment] = []
        warnings: list[str] = []
        empty_pages: list[int] = []
        page_sizes: list[dict] = []

        for index in range(pages):
            number = index + 1
            try:
                page = reader.pages[index]
                text = page.extract_text() or ""
            except Exception as exc:
                warnings.append(f"Page {number} could not be read: {exc}")
                text = ""
            text = text.strip("\n")
            if not text.strip():
                empty_pages.append(number)
            else:
                segments.append(
                    Segment(kind="page", text=text, locator={"page": number})
                )
            try:
                box = reader.pages[index].mediabox
                page_sizes.append({"page": number, "width": float(box.width), "height": float(box.height)})
            except Exception:
                page_sizes.append({"page": number})

        if empty_pages:
            if len(empty_pages) == pages:
                warnings.append(
                    "This PDF has no text layer on any page. It is most likely a scan; OCR is not "
                    "available in this phase, so no text was extracted."
                )
            else:
                preview = ", ".join(str(n) for n in empty_pages[:10])
                more = "" if len(empty_pages) <= 10 else f" (+{len(empty_pages) - 10} more)"
                warnings.append(
                    f"{len(empty_pages)} of {pages} pages had no extractable text: {preview}{more}. "
                    "Text on those pages may be an image; OCR is not available in this phase."
                )

        meta = {
            "pages": pages,
            "pages_with_text": pages - len(empty_pages),
            "page_sizes": page_sizes,
            "producer": _safe(lambda: str(reader.metadata.producer)) if reader.metadata else None,
            "encrypted": bool(reader.is_encrypted),
        }
        return Extraction(segments=segments, warnings=warnings, meta=meta)


def _safe(fn):
    try:
        return fn()
    except Exception:
        return None
