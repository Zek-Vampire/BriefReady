"""Statement extraction: the citable units every rule reasons over.

A statement is one sentence of the original request or of a client response, with its exact
code-point span and the requirements that cite it. Rules may only fire when they can name two
statements, which is what guarantees that a contradiction always has two quotations.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from Rojin import intelligence as legacy

from Siddharth.app.domain.evidence import sources_for


@dataclass(frozen=True)
class Statement:
    source: str
    quote: str
    start: int
    end: int
    requirements: tuple[str, ...] = field(default=())

    @property
    def key(self) -> str:
        """Stable identity used inside fingerprints."""
        return f"{self.source}:{self.start}:{self.end}"

    def evidence(self) -> dict:
        return {
            "source": self.source,
            "quote": self.quote,
            "start": self.start,
            "end": self.end,
        }


def split_sentences(text: str) -> list[tuple[int, int, str]]:
    """Clause boundaries for evaluation, not a replacement for the extractor's own spans.

A real requirement can legitimately cite one clause of a compound sentence. The engine's
``statements`` come from the extractor; this splitter exists so an evaluation corpus can make
each case's clause citable on its own.
    """
    import re as _re

    found: list[tuple[int, int, str]] = []
    start = 0
    for match in _re.finditer(r"[.;!?]\s+|;\s*", text):
        piece = text[start : match.start()].strip()
        if piece:
            offset = text.index(piece, start)
            found.append((offset, offset + len(piece), piece))
        start = match.end()
    tail = text[start:].strip()
    if tail:
        offset = text.index(tail, start)
        found.append((offset, offset + len(tail), tail))
    return found


def _cited(item: dict) -> dict[tuple[str, int, int], list[str]]:
    index: dict[tuple[str, int, int], list[str]] = {}
    for row in item.get("rows") or []:
        for ref in row.get("refs") or []:
            key = (ref.get("source"), ref.get("start"), ref.get("end"))
            index.setdefault(key, []).append(row["id"])
    return index


def statements(item: dict) -> list[Statement]:
    """Every citable sentence in the project, in source order."""
    cited = _cited(item)
    found: list[Statement] = []
    seen: set[tuple[str, int, int]] = set()
    for name, text in sources_for(item).items():
        for span in legacy.spans(text):
            key = (name, span["start"], span["end"])
            if key in seen:
                continue
            seen.add(key)
            found.append(
                Statement(
                    source=name,
                    quote=span["quote"],
                    start=span["start"],
                    end=span["end"],
                    requirements=tuple(sorted(cited.get(key, ()))),
                )
            )
    return found


def projects(statements_: list[Statement]) -> dict[str, str]:
    """Map requirement id -> the first statement that cites it (for evidence lookups)."""
    mapping: dict[str, str] = {}
    for statement in statements_:
        for requirement in statement.requirements:
            mapping.setdefault(requirement, statement.quote)
    return mapping
