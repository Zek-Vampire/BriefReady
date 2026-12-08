"""Plain text and Markdown extraction with line provenance.

Bytes are decoded UTF-8 first, then cp1252, and refused otherwise. Line endings are normalised to
``\\n`` — a deliberate, recorded change, because carrying carriage returns into evidence would make
quotations compare unequal for no reviewer-visible reason. Nothing else is normalised: no case
folding, no whitespace repair, no unicode trimming.

Segments are blocks of consecutive non-empty lines, so a quotation can cover a sentence or a
paragraph but cannot silently bridge unrelated parts of the document. Markdown headings (ATX) become
their own segments so a reviewer can navigate the document structure.
"""

from __future__ import annotations

import re

from Siddharth.app.sources.base import Extraction, ExtractionError, Segment

HEADING = re.compile(r"^(#{1,6})\s+(.*\S)\s*$")


def decode(data: bytes) -> tuple[str, list[str]]:
    warnings: list[str] = []
    if data.startswith(b"\xef\xbb\xbf"):
        warnings.append("A UTF-8 byte-order mark was found and removed.")
        raw = data[3:]
        text = _try(raw, "utf-8")
        if text is not None:
            return _normalise(text, warnings), warnings
    text = _try(data, "utf-8")
    if text is not None:
        return _normalise(text, warnings), warnings
    text = _try(data, "cp1252")
    if text is not None:
        warnings.append(
            "This file is not valid UTF-8; it was decoded as Windows-1252. Characters may be "
            "misread if the original used another encoding."
        )
        return _normalise(text, warnings), warnings
    raise ExtractionError(
        "encoding",
        "This file could not be decoded as UTF-8 or Windows-1252. Save it as UTF-8 and retry.",
    )


def _try(data: bytes, encoding: str) -> str | None:
    try:
        return data.decode(encoding)
    except (UnicodeDecodeError, LookupError):
        return None


def _normalise(text: str, warnings: list[str]) -> str:
    if "\x00" in text:
        warnings.append(f"{text.count(chr(0))} NUL bytes were removed.")
        text = text.replace("\x00", "")
    if "\r\n" in text or "\r" in text:
        warnings.append("Line endings were normalised to LF.")
        text = text.replace("\r\n", "\n").replace("\r", "\n")
    return text


def blocks(text: str, *, markdown: bool) -> list[Segment]:
    segments: list[Segment] = []
    run: list[str] = []
    run_start = 0

    def flush() -> None:
        nonlocal run
        if run:
            body = "\n".join(run).rstrip()
            if body.strip():
                segments.append(
                    Segment(
                        kind="section",
                        text=body,
                        locator={"line": run_start, "lines": len(run)},
                    )
                )
            run = []

    for number, line in enumerate(text.split("\n"), start=1):
        if not line.strip():
            flush()
            continue
        heading = HEADING.match(line) if markdown else None
        if heading:
            flush()
            title = heading.group(2)
            segments.append(
                Segment(
                    kind="heading",
                    text=title,
                    locator={"line": number, "level": len(heading.group(1))},
                )
            )
            continue
        if not run:
            run_start = number
        run.append(line)
    flush()
    return segments


class TextExtractor:
    name = "text"
    version = "1"
    extensions = ("txt",)

    def extract(self, data: bytes, filename: str) -> Extraction:
        text, warnings = decode(data)
        segments = blocks(text, markdown=False)
        meta = {
            "lines": text.count("\n") + 1 if text else 0,
            "characters": len(text),
            "encoding": "utf-8" if not any("1252" in w for w in warnings) else "cp1252",
        }
        return Extraction(segments=segments, warnings=warnings, meta=meta)


class MarkdownExtractor:
    name = "markdown"
    version = "1"
    extensions = ("md", "markdown")

    def extract(self, data: bytes, filename: str) -> Extraction:
        text, warnings = decode(data)
        segments = blocks(text, markdown=True)
        headings = sum(1 for s in segments if s.kind == "heading")
        meta = {
            "lines": text.count("\n") + 1 if text else 0,
            "characters": len(text),
            "headings": headings,
            "encoding": "utf-8" if not any("1252" in w for w in warnings) else "cp1252",
        }
        return Extraction(segments=segments, warnings=warnings, meta=meta)
