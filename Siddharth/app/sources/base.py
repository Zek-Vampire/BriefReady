"""Extraction contract shared by every format family.

An extractor turns bytes into an ordered list of :class:`Segment`. It may not invent text, and it
may not silently drop a page, sheet or paragraph: anything lost must appear in ``warnings``.

Failures are typed. ``ExtractionError.code`` is what the UI and the database record, so "the PDF is
a scan" and "the PDF is corrupt" are never the same thing.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol


class ExtractionError(Exception):
    """A document could not be extracted. ``code`` is stored verbatim."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(slots=True)
class Segment:
    """One citable unit. ``locator`` is structured, never a display string."""

    kind: str
    text: str
    locator: dict


@dataclass
class Extraction:
    segments: list[Segment]
    warnings: list[str] = field(default_factory=list)
    meta: dict = field(default_factory=dict)

    def status(self) -> str:
        if not self.segments:
            return "empty"
        return "warning" if self.warnings else "ok"


class Extractor(Protocol):
    name: str
    version: str
    extensions: tuple[str, ...]

    def extract(self, data: bytes, filename: str) -> Extraction: ...


def column_letter(index: int) -> str:
    """1-based column index to spreadsheet letters (1 -> A, 27 -> AA)."""
    if index < 1:
        return ""
    letters = ""
    while index:
        index, remainder = divmod(index - 1, 26)
        letters = chr(ord("A") + remainder) + letters
    return letters


def cell_ref(row: int, column: int) -> str:
    return f"{column_letter(column)}{row}"
