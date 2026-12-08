"""Duplicate and near-duplicate detection.

Determine similarity, then classify. The thresholds live here and nowhere else, so a test can
assert each boundary. Nothing is merged automatically: the finding is a recommendation, and
``related_distinct`` exists precisely so genuinely different requirements that merely share
vocabulary are *not* proposed for merging.
"""

from __future__ import annotations

from itertools import combinations
from collections import Counter, defaultdict

from Siddharth.app.domain.finding import build
from Siddharth.app.intelligence.text import normalise, similarity, words

EXACT = 0.95
PARAPHRASE = 0.75
OVERLAP = 0.45
RELATED = 0.30

# Below this, two texts share too little to say anything useful about them.
MIN_TEXT = 20
MAX_FINDINGS = 50

SEVERITY = {
    "exact": "High",
    "paraphrase": "Medium",
    "overlap": "Low",
    "related_distinct": "Low",
}
ACTION = {
    "exact": "inspect",
    "paraphrase": "inspect",
    "overlap": "separate",
    "related_distinct": "retain",
}


# Word pairs that reverse each other. "Admins can block an account" and "admins can unblock
# an account" are 0.92 similar and are different requirements, so a merge recommendation for
# that pair is worse than no finding at all. Only true opposites are listed: synonyms such as
# add/create must not appear, or genuine duplicates would stop being detected.
OPPOSITES: tuple[frozenset[str], ...] = tuple(
    frozenset(pair)
    for pair in (
        ("add", "remove"),
        ("save", "remove"),
        ("create", "delete"),
        ("create", "deactivate"),
        ("enable", "disable"),
        ("activate", "deactivate"),
        ("block", "unblock"),
        ("lock", "unlock"),
        ("approve", "reject"),
        ("accept", "reject"),
        ("show", "hide"),
        ("allow", "forbid"),
        ("allow", "prevent"),
        ("include", "exclude"),
        ("import", "export"),
        ("send", "receive"),
        ("before", "after"),
        ("above", "below"),
        ("over", "under"),
        ("free", "paid"),
        ("always", "never"),
        ("grant", "revoke"),
        ("bulk", "single"),
        ("open", "close"),
        ("public", "private"),
        ("all", "one"),
        ("mobile", "desktop"),
    )
)


def _stem(word: str) -> str:
    """Crude suffix strip so "imported" and "import" are comparable in one pair."""
    for suffix in ("ing", "ed", "es", "s"):
        if len(word) > len(suffix) + 3 and word.endswith(suffix):
            word = word[: -len(suffix)]
            break
    return word[:-1] if len(word) > 4 and word.endswith("e") else word


def disagreements(left: str, right: str) -> list[str]:
    """Reasons two requirements cannot be the same requirement, despite similar wording.

    Each reason names a concrete difference a reviewer would act on. It suppresses a merge
    recommendation only; ``overlap`` and ``related_distinct`` are unaffected, so the pair is
    still surfaced as related.
    """
    raw_a, raw_b = set(words(left)), set(words(right))
    a, b = {_stem(w) for w in raw_a}, {_stem(w) for w in raw_b}
    found: list[str] = []
    # Two different numbers describe two different requirements (1000 vs 5000 users,
    # 30 days vs 12 months).
    numbers_a = {w for w in raw_a if w.isdigit()}
    numbers_b = {w for w in raw_b if w.isdigit()}
    if numbers_a and numbers_b and numbers_a != numbers_b:
        found.append("states different numbers")
    # One side forbids or reverses what the other requires.
    for pair in OPPOSITES:
        x, y = (_stem(part) for part in tuple(pair))
        if (x in a and y in b) or (y in a and x in b):
            found.append(f"uses opposing wording: {x}/{y}")
    return found


def text_of(row: dict) -> str:
    return (row.get("answer") or row.get("evidence") or row.get("title") or "").strip()


def classify(left: str, right: str, *, same_topic: bool) -> tuple[str, float] | None:
    """Return ``(classification, similarity)`` or ``None`` below the reporting floor."""
    score = similarity(left, right)
    if normalise(left) and normalise(left) == normalise(right):
        return "exact", 1.0
    # A pair that states different numbers or opposite operations is never a candidate for
    # merging, however similar the wording looks. It is still reported as overlapping, so
    # the reviewer sees the relationship without being told to merge two different things.
    differs = disagreements(left, right)
    if score >= EXACT and not differs:
        return "exact", score
    if score >= PARAPHRASE and not differs:
        return "paraphrase", score
    if score >= OVERLAP:
        return "overlap", score
    if score >= RELATED and same_topic:
        return "related_distinct", score
    return None


def _spans(row: dict) -> set[tuple]:
    return {
        (ref.get("source"), ref.get("start"), ref.get("end"))
        for ref in row.get("refs") or []
    }


def candidate_pairs(rows):
    if len(rows) <= 32:
        yield from combinations(rows, 2)
        return
    index = defaultdict(list)
    for i, row in enumerate(rows):
        tokens = sorted(set(words(text_of(row))))
        scores = Counter(j for word in tokens for j in index[word][-32:])
        for j, _ in scores.most_common(12):
            yield rows[j], row
        for word in tokens:
            index[word].append(i)


def detect(rows: list[dict]) -> list[dict]:
    """Compare every pair of live requirements and report the ones that look alike."""
    candidates = [
        row
        for row in rows
        if not row.get("mergedInto") and len(text_of(row)) >= MIN_TEXT
    ]
    found: list[dict] = []
    for left, right in candidate_pairs(candidates):
        # Two requirements drawn from the same sentence are facets of one statement, not
        # duplicates. Grouping and splitting those is the existing evidence workflow's job.
        if _spans(left) & _spans(right):
            continue
        left_text, right_text = text_of(left), text_of(right)
        verdict = classify(
            left_text, right_text, same_topic=left.get("category") == right.get("category")
        )
        if verdict is None:
            continue
        classification, score = verdict
        # The more complete statement is the primary; ties break on id so output is stable.
        primary, duplicate = sorted(
            (left, right), key=lambda row: (-len(text_of(row)), row["id"])
        )
        found.append(
            build(
                kind="duplicate",
                fingerprint_parts=tuple(sorted((left["id"], right["id"]))),
                severity=SEVERITY[classification],
                requirement=primary["id"],
                data={
                    "classification": classification,
                    "similarity": round(score, 4),
                    "primary": primary["id"],
                    "duplicates": [duplicate["id"]],
                    "recommended_action": ACTION[classification],
                    "explanation": (
                        f"{primary['title']!r} and {duplicate['title']!r} overlap "
                        f"({classification.replace('_', ' ')}, similarity {score:.2f})."
                        + (
                            " They are reported as related but distinct, so keep both."
                            if classification == "related_distinct"
                            else ""
                        )
                    ),
                },
                evidence=list(primary.get("refs") or [])[:1] + list(duplicate.get("refs") or [])[:1],
            )
        )
        if len(found) >= MAX_FINDINGS:
            break
    return found


def involved(findings: list[dict]) -> dict[str, str]:
    """Map requirement id -> classification for every requirement in a duplicate finding."""
    mapping: dict[str, str] = {}
    for finding in findings:
        data = finding["data"]
        if data["classification"] == "related_distinct":
            continue
        for key in (data["primary"], *data["duplicates"]):
            mapping.setdefault(key, data["classification"])
    return mapping
