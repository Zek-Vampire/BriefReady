"""Evidence references and the guard that makes fabricated citations impossible.

A reference is ``{source, quote, start, end}`` with code-point offsets, exactly as the
existing ``Siddharth.domain.Span``. The rules here are the product's traceability promise:

* a reference only validates if ``text[start:end] == quote``;
* a quote that cannot be located verbatim in the stored text is not "slightly wrong",
  it is rejected, so a model cannot invent a citation that reaches the database.
"""

from __future__ import annotations

from pydantic import BaseModel, Field

# How far into a single source we will look for a verbatim quotation.
MAX_QUOTE = 2000


class Evidence(BaseModel):
    source: str = Field(min_length=1, max_length=100)
    quote: str = Field(min_length=1, max_length=MAX_QUOTE)
    start: int = Field(ge=0)
    end: int = Field(gt=0)

    def matches(self, text: str) -> bool:
        return 0 <= self.start <= self.end <= len(text) and text[self.start : self.end] == self.quote


def sources_for(item: dict) -> dict[str, str]:
    """Every text a finding may cite: the original request plus each client response."""
    sources = {"original": item.get("source") or ""}
    for entry in item.get("records") or []:
        if entry.get("kind") == "Client response":
            sources[entry["id"]] = entry.get("title") or ""
    return sources


def verify(evidence: Evidence, sources: dict[str, str]) -> bool:
    text = sources.get(evidence.source)
    return text is not None and evidence.matches(text)


def resolve(quote: str, sources: dict[str, str]) -> Evidence | None:
    """Locate a verbatim quotation and return its span, or ``None`` if it is not there.

    The search is exact: no case folding, no whitespace repair, no fuzzy matching. A quote
    that is "close" is evidence the model paraphrased, and paraphrased evidence is discarded.
    """
    if not quote or len(quote) > MAX_QUOTE:
        return None
    for name, text in sources.items():
        index = text.find(quote)
        if index >= 0:
            return Evidence(source=name, quote=quote, start=index, end=index + len(quote))
    return None


def resolve_all(quotes: list[str], sources: dict[str, str]) -> list[Evidence] | None:
    """Resolve every quotation, or fail the whole set. Partial evidence is not evidence."""
    found = []
    for quote in quotes:
        evidence = resolve(quote, sources)
        if evidence is None:
            return None
        found.append(evidence)
    return found
