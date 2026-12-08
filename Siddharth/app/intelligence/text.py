"""Text primitives: normalisation, similarity and the fixed lexicons.

Everything here is pure and deterministic, so every threshold in the product can be tested
at its boundary. No model, no randomness, no locale dependence.
"""

from __future__ import annotations

import math
import re
from collections import Counter

# Words that carry no distinguishing meaning for similarity. Chosen narrowly on purpose:
# over-stripping makes unrelated requirements look alike.
STOPWORDS = frozenset(
    """a an the and or but if then than that this these those is are was were be been being
    to of in on at for from by with without as it its we our you your they their he she
    should must will would can could may might shall do does did have has had not no yes
    also into about over under such so more most very any all some each other there here
    when while where which who whom what how why i me my""".split()
)

_WORD = re.compile(r"[a-z0-9]+(?:[.'-][a-z0-9]+)*")
_NON_WORD = re.compile(r"[^a-z0-9]+")

# Unmeasurable quality adjectives. A requirement containing one of these cannot be verified
# until a target replaces it, which is why they cost clarity points and raise ambiguity.
VAGUE_TERMS = (
    "modern",
    "user friendly",
    "user-friendly",
    "fast",
    "simple",
    "professional",
    "seamless",
    "robust",
    "scalable",
    "scalability",
    "soon",
    "quickly",
    "promptly",
    "appropriate",
    "easy",
    "intuitive",
    "efficient",
    "reliable",
    "flexible",
    "clean",
    "minimal",
    "nice",
    "better",
    "various",
    "improved",
    "high quality",
    "high-quality",
    "asap",
    "state of the art",
    "best practice",
    "etc",
    "acceptable",
    "sufficient",
    "high",
    "excellent",
    "lots of",
    "a bit",
    "not too",
    "reasonable",
    "quick",
)

# Relative quantities: a number that is not a number.
RELATIVE_QUANTITIES = (
    "many",
    "several",
    "most",
    "some",
    "few",
    "plenty",
    "numerous",
    "various",
    "a lot",
    "lots",
    "majority",
    "minority",
    "handful",
    "as many as possible",
    "as much as possible",
)

# Topics that are meaningless without a measurable target.
NUMERIC_TOPICS = frozenset(
    {"performance", "scalability", "availability", "storage", "deadline", "accessibility"}
)

# Observable verbs: the smallest signal that a requirement can be demonstrated.
OBSERVABLE_VERBS = (
    "display",
    "show",
    "list",
    "browse",
    "view",
    "edit",
    "manage",
    "publish",
    "trigger",
    "receive",
    "issue",
    "schedule",
    "submit",
    "return",
    "redirect",
    "send",
    "store",
    "save",
    "generate",
    "block",
    "reject",
    "allow",
    "create",
    "delete",
    "update",
    "upload",
    "download",
    "export",
    "import",
    "email",
    "notify",
    "calculate",
    "render",
    "print",
    "approve",
    "confirm",
    "track",
    "search",
    "filter",
    "sort",
    "sign in",
    "log in",
    "register",
    "purchase",
    "check out",
    "checkout",
    "pay",
    "refund",
    "assign",
    "invite",
    "restrict",
    "validate",
    "verify",
    "record",
    "log",
    "cache",
    "encrypt",
    "authenticate",
    "authorise",
    "authorize",
)

# Actors an error path is written about. "When payment fails" names the failing input, so it
# is an error path even though the sentence never says "error".
FAILURE_SUBJECTS = (
    "payment",
    "stock",
    "order",
    "login",
    "sign-in",
    "session",
    "upload",
    "card",
    "delivery",
    "shipment",
    "account",
    "email",
    "invoice",
    "refund",
    "subscription",
    "search",
    "request",
    "api",
    "product",
    "item",
    "ticket",
    "message",
    "user",
)
_FAILS = re.compile(
    r"\b(?:fails?|failed|failing|declined|rejected|out of stock|zero|none|no results"
    r"|cannot|could not|unavailable|expires?|expired|times? out|invalid|duplicate)\b",
    re.I,
)

ROLE_WORDS = (
    "customer",
    "user",
    "client",
    "admin",
    "administrator",
    "manager",
    "staff",
    "member",
    "owner",
    "guest",
    "visitor",
    "shopper",
    "editor",
    "reviewer",
    "operator",
    "supervisor",
    "team",
)

# NOTE: the trailing guard is ``(?!\w)`` and not ``\b``. A word boundary cannot follow ``%``
# (a non-word character), so the original ``\b`` silently prevented every percentage from
# counting as a measurable target — "99.9%" scored as having no number at all. Found by the
# Phase 1.5 evaluation; see test_phase15_regression.
UNIT_PATTERN = re.compile(
    r"\b\d+(?:[.,]\d+)?\s*(?:ms|milliseconds?|s|secs?|seconds?|minutes?|mins?|hours?|hrs?"
    r"|days?|weeks?|months?|years?|%|percent|kb|mb|gb|tb|users?|sessions?|requests?"
    r"|transactions?|orders?|records?)(?!\w)",
    re.I,
)
ANY_NUMBER = re.compile(r"\b\d+(?:[.,]\d+)?\b")
ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
NAMED_DATE = re.compile(
    r"\b(?:by|before|until|on)\s+(?:the\s+)?(?:end\s+of\s+)?"
    r"(?:january|february|march|april|may|june|july|august|september|october|november|december"
    r"|\d{1,2}\s+\w+|q[1-4]|next\s+(?:week|month|quarter|year))\b",
    re.I,
)
# "by 2027-03-01", "weekday 9 to 5", "within 24 hours". A written-out or ISO date is a fixed
# commitment, so wording like "urgent" no longer leaves the deadline unmeasurable.
ANCHORED_DATE = re.compile(
    r"\b\d{4}-\d{2}-\d{2}\b"
    r"|\b(?:by|before|until|on|from)\b[^.]{0,20}?\b(?:january|february|march|april|may|june"
    r"|july|august|september|october|november|december|monday|tuesday|wednesday|thursday"
    r"|friday|saturday|sunday)\b"
    r"|\b\d{1,2}\s*:\s*\d{2}\b"
    r"|\b(?:within|in)\s+\d+\s*(?:hours?|hrs?|days?|weeks?|minutes?)\b",
    re.I,
)


def normalise(text: str) -> str:
    """Lowercase, strip punctuation, collapse whitespace. Numbers are kept: they mean things."""
    return " ".join(_NON_WORD.sub(" ", (text or "").lower()).split())


def words(text: str) -> list[str]:
    return _WORD.findall((text or "").lower())


def tokens(text: str) -> list[str]:
    """Normalised tokens with stop words removed."""
    return [word for word in normalise(text).split() if word not in STOPWORDS]


def jaccard(left: str, right: str) -> float:
    a, b = set(tokens(left)), set(tokens(right))
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def _trigrams(text: str) -> Counter:
    clean = normalise(text)
    if len(clean) < 3:
        return Counter([clean]) if clean else Counter()
    padded = f" {clean} "
    return Counter(padded[i : i + 3] for i in range(len(padded) - 2))


def cosine(left: str, right: str) -> float:
    a, b = _trigrams(left), _trigrams(right)
    if not a or not b:
        return 0.0
    shared = set(a) & set(b)
    numerator = sum(a[g] * b[g] for g in shared)
    denominator = math.sqrt(sum(v * v for v in a.values())) * math.sqrt(
        sum(v * v for v in b.values())
    )
    return numerator / denominator if denominator else 0.0


def similarity(left: str, right: str) -> float:
    """Blend of set overlap and character n-gram cosine, in ``0..1``.

    Taking the maximum keeps short paraphrases ("buy online" / "purchase online") scoring
    well on tokens while long rewordings score well on trigrams.
    """
    if normalise(left) and normalise(left) == normalise(right):
        return 1.0
    return max(jaccard(left, right), cosine(left, right))


def vague_terms(text: str) -> list[str]:
    found = []
    lowered = (text or "").lower()
    for term in VAGUE_TERMS:
        if re.search(r"(?<![a-z])" + re.escape(term) + r"(?![a-z])", lowered):
            found.append(term)
    return found


def relative_quantities(text: str) -> list[str]:
    lowered = (text or "").lower()
    return [
        term
        for term in RELATIVE_QUANTITIES
        if re.search(r"(?<![a-z])" + re.escape(term) + r"(?![a-z])", lowered)
    ]


def observable_verb(text: str) -> str | None:
    lowered = (text or "").lower()
    for verb in OBSERVABLE_VERBS:
        if re.search(r"(?<![a-z])" + re.escape(verb) + r"(?![a-z])", lowered):
            return verb
    return None


def has_measure(text: str) -> bool:
    return bool(UNIT_PATTERN.search(text or "") or ISO_DATE.search(text or ""))


def has_date_anchor(text: str) -> bool:
    """A written-out deadline: an ISO date, a named date, a clock time or a duration."""
    return bool(ANCHORED_DATE.search(text or ""))


def failure_sides(text: str) -> list[str]:
    """Subjects an error path can be written about (``payment`` in "when payment fails")."""
    lowered = (text or "").lower()
    return [s for s in FAILURE_SUBJECTS if re.search(r"(?<![a-z])" + re.escape(s) + r"s?(?![a-z])", lowered)]


def failure_verbs(text: str) -> list[str]:
    """Failure wording, including "when … fails" and "on expiry" compounds."""
    return [m.group(0).lower() for m in _FAILS.finditer(text or "")]


def has_number(text: str) -> bool:
    return bool(ANY_NUMBER.search(text or ""))


def dates(text: str) -> list[str]:
    return ISO_DATE.findall(text or "")


def relative_dates(text: str) -> list[str]:
    return [m.group(0) for m in NAMED_DATE.finditer(text or "")]


def roles(text: str) -> list[str]:
    """Named actors, tolerating the plural: requirements say 'Customers', not 'Customer'."""
    lowered = (text or "").lower()
    return [
        r
        for r in ROLE_WORDS
        if re.search(r"(?<![a-z])" + re.escape(r) + r"s?(?![a-z])", lowered)
    ]
