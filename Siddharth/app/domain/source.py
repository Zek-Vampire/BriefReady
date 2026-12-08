"""Source vocabulary: formats, statuses, limits and identifiers.

Everything a source-related module needs to agree on lives here, so a limit is defined once and
cannot drift between the router, the extractor and the UI copy.
"""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timezone

# ---------------------------------------------------------------- identifiers

_PREFIX = {"source": "src", "version": "sv", "extraction": "sx", "segment": "sg"}


def new_id(kind: str) -> str:
    """A short, opaque, URL-safe identifier. Not sequential, never derived from a filename."""
    return f"{_PREFIX[kind]}_{secrets.token_urlsafe(12)}"


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


# ---------------------------------------------------------------- formats

# ext -> (family, canonical mime)
FORMATS: dict[str, tuple[str, str]] = {
    "pdf": ("pdf", "application/pdf"),
    "docx": ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    "txt": ("text", "text/plain"),
    "md": ("markdown", "text/markdown"),
    "markdown": ("markdown", "text/markdown"),
    "csv": ("csv", "text/csv"),
    "xlsx": ("excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
}

SUPPORTED_EXTENSIONS = tuple(sorted(FORMATS))
SUPPORTED_LABEL = "PDF, DOCX, TXT, Markdown, XLSX, CSV"

# Magic-byte prefixes. A filename claim is not evidence of a format.
SIGNATURES: dict[str, tuple[bytes, ...]] = {
    "pdf": (b"%PDF-",),
    "docx": (b"PK\x03\x04",),
    "xlsx": (b"PK\x03\x04",),
    # Text formats have no magic bytes; they are validated by decode, not by signature.
}

# ---------------------------------------------------------------- limits

MAX_UPLOAD_BYTES = 10 * 1024 * 1024          # 10 MiB, checked before parsing
MAX_EXTRACTED_CHARS = 2_000_000              # canonical text ceiling
MAX_PDF_PAGES = 300
MAX_DOCX_PARAGRAPHS = 20_000
MAX_SHEET_ROWS = 20_000
MAX_SHEET_COLUMNS = 200
MAX_SHEETS = 50
MAX_CSV_ROWS = 20_000
PROCESSING_SECONDS = 30.0                    # wall clock for one extraction
MAX_FILENAME = 200

LIMITS = {
    "upload_bytes": MAX_UPLOAD_BYTES,
    "extracted_characters": MAX_EXTRACTED_CHARS,
    "pdf_pages": MAX_PDF_PAGES,
    "docx_paragraphs": MAX_DOCX_PARAGRAPHS,
    "sheet_rows": MAX_SHEET_ROWS,
    "sheet_columns": MAX_SHEET_COLUMNS,
    "sheets": MAX_SHEETS,
    "csv_rows": MAX_CSV_ROWS,
    "processing_seconds": PROCESSING_SECONDS,
}

# ---------------------------------------------------------------- statuses

# A version moves forward only. The API never returns "queued": processing is synchronous, so
# claiming a queue would be a lie.
VERSION_STATUSES = ("uploaded", "validated", "extracting", "extracted", "failed", "rejected")

TRANSITIONS = {
    "uploaded": ("validated", "rejected", "failed"),
    "validated": ("extracting", "failed", "rejected"),
    "extracting": ("extracted", "failed"),
    "extracted": ("extracting",),   # retry re-runs extraction on the same version
    "failed": ("extracting",),      # retry
    "rejected": (),                 # unsupported or unsafe: never processed
}

EXTRACTION_STATUSES = ("ok", "empty", "warning", "failed")

SEGMENT_KINDS = (
    "page",
    "heading",
    "paragraph",
    "table",
    "sheet",
    "row",
    "line",
    "section",
)


def can_transition(current: str, target: str) -> bool:
    return target in TRANSITIONS.get(current, ())


def extension_of(filename: str) -> str:
    """Lower-case extension without the dot, or '' when there is none."""
    name = (filename or "").strip().rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    if "." not in name:
        return ""
    return name.rsplit(".", 1)[-1].lower()


_UNSAFE = re.compile(r"[\x00-\x1f<>:\"|?*]")


def safe_display_name(filename: str) -> str:
    """A filename safe to store and render. Never used to build a filesystem path.

    Strips directory components, control characters and Windows-reserved punctuation, collapses
    whitespace, refuses device names, and bounds the length. The original bytes keep their own
    checksum, so nothing is lost by shortening a display name.
    """
    name = (filename or "").strip().rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    name = _UNSAFE.sub("_", name)
    name = re.sub(r"\s+", " ", name).strip().strip(".")
    if not name:
        return "untitled"
    stem, _, ext = name.rpartition(".")
    if not stem:
        stem, ext = name, ""
    reserved = {
        "con", "prn", "aux", "nul",
        *(f"com{i}" for i in range(1, 10)),
        *(f"lpt{i}" for i in range(1, 10)),
    }
    if stem.lower() in reserved:
        stem = f"_{stem}"
    rebuilt = f"{stem}.{ext}" if ext else stem
    return rebuilt[:MAX_FILENAME]


def mime_for(ext: str) -> str:
    return FORMATS.get(ext, ("", "application/octet-stream"))[1]


def family_for(ext: str) -> str:
    return FORMATS.get(ext, ("", ""))[0]
