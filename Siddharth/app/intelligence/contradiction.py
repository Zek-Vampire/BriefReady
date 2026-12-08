"""Contradiction detection in two layers.

**Layer 1 — deterministic rules.** Always on, offline, and the test oracle. Each family has a
stable ``rule_id`` and a fixed severity. A rule fires only when it can quote *both* sides, so
every finding carries two verifiable spans. Nothing is resolved automatically: the output is
a question for a human.

**Layer 2 — opt-in semantic pass.** A single validated model call; every quotation must appear
verbatim in stored text and must not duplicate a Layer 1 finding. Rejected items are counted,
never stored. See :func:`from_semantic`.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from itertools import combinations

from Rojin import intelligence as legacy

from Siddharth.app.domain.evidence import Evidence, resolve, sources_for
from Siddharth.app.domain.finding import fingerprint
from Siddharth.app.intelligence.sources import Statement

MAX_PER_RULE = 5


@dataclass(frozen=True)
class PairRule:
    rule_id: str
    category: str
    severity: str
    left: str
    right: str
    explanation: str
    question: str
    # Optional context the right-hand statement must also match. This is a precision guard,
    # not a heuristic: "register to save an address" is not in conflict with guest checkout,
    # while "register before payment" is.
    right_context: str | None = None


PAIR_RULES: tuple[PairRule, ...] = (
    PairRule(
        "access.guest_vs_required",
        "access_rule",
        "High",
        r"guest checkout|check out as guests|without (?:registration|an account|registering)",
        r"must (?:register|sign in)|registration (?:is )?required|mandatory registration"
        r"|(?:an? )?(?:customer |user )?account (?:is )?(?:required|mandatory)"
        r"|accounts (?:are )?(?:required|mandatory)",
        "One statement allows access without an account while the other makes registration "
        "mandatory, so the same visitor is both allowed and blocked.",
        "Should accounts be optional alongside guest checkout, or required for every flow?",
        right_context=r"checkout|payment|pay|buy|purchase|order|shop|basket|cart",
    ),
    PairRule(
        "access.accounts_yes_no",
        "access_rule",
        "High",
        # The lookbehind stops a negated form ("do not need accounts") from counting as the
        # positive side, which would otherwise make the rule suppress itself.
        r"(?<!not )(?<!n't )(?:(?:need|require|include|with) (?:customer |user )?accounts"
        r"|(?:customer |user )?accounts? (?:are|is) (?:required|mandatory|needed))",
        r"no (?:customer |user )?accounts|do not need (?:customer |user )?accounts"
        r"|exclude (?:customer |user )?accounts|without accounts"
        r"|(?:customer |user )?accounts? (?:are|is) (?:not (?:required|needed)|optional)",
        "One statement asks for customer accounts and the other removes them from scope.",
        "Does the first release include customer accounts?",
    ),
    PairRule(
        "permission.read_write_conflict",
        "permission",
        "High",
        r"view only|read[- ]only|can only view",
        r"\b(?:edit|update|manage|delete|change)\b",
        "One statement restricts this object to viewing while the other grants a write action.",
        "Which roles may view this, and which may change it?",
    ),
    PairRule(
        "constraint.budget_conflict",
        "constraint",
        "Critical",
        r"no ongoing cost|no recurring (?:cost|fee)|zero running cost|no monthly fee",
        r"subscription|recurring billing|monthly fee|paid plan|billing",
        "One statement rules out recurring spend while the other depends on a recurring service.",
        "Which running costs are approved, and who owns them after launch?",
    ),
)

_TECH_MUST = re.compile(
    r"must (?:use|be built (?:with|on)|run on)\s+([A-Za-z][\w.+-]{1,30})", re.I
)
_TECH_MUST_NOT = re.compile(
    r"must not (?:use|depend on)\s+([A-Za-z][\w.+-]{1,30})"
    r"|avoid\s+([A-Za-z][\w.+-]{1,30})"
    r"|no\s+([A-Za-z][\w.+-]{1,30})\s+allowed",
    re.I,
)

# ``(?!\w)`` rather than ``\b``: a word boundary never follows ``%``, which meant no two
# percentage targets were ever compared. Fixed in Phase 1.5.
_TARGET = re.compile(
    r"(\d+(?:[.,]\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?|%|percent)(?!\w)", re.I
)


def _emit(
    rule_id: str,
    category: str,
    severity: str,
    left: Statement,
    right: Statement,
    explanation: str,
    question: str,
) -> dict:
    from Siddharth.app.domain.finding import build

    pair = tuple(sorted((left.key, right.key)))
    affected = sorted(set(left.requirements) | set(right.requirements))
    payload = [left.evidence(), right.evidence()]
    return build(
        kind="contradiction",
        fingerprint_parts=(rule_id, *pair),
        severity=severity,
        requirement=left.requirements[0] if left.requirements else None,
        data={
            "category": category,
            "statements": payload,
            "affected_requirements": affected,
            "explanation": explanation,
            "suggested_question": question,
            "detected_by": "rule",
            "rule_id": rule_id,
        },
        evidence=payload,
    )


def _pair_rules(statements: list[Statement]) -> list[dict]:
    found: list[dict] = []
    for rule in PAIR_RULES:
        left_pattern, right_pattern = re.compile(rule.left, re.I), re.compile(rule.right, re.I)
        hits = 0
        for left, right in combinations(statements, 2):
            if hits >= MAX_PER_RULE:
                break
            if left.quote == right.quote:
                continue
            for a, b in ((left, right), (right, left)):
                # The left statement must express one side only, otherwise it is describing
                # the interaction itself and there is nothing to report.
                if left_pattern.search(a.quote) and not right_pattern.search(a.quote):
                    if (
                        right_pattern.search(b.quote)
                        and not left_pattern.search(b.quote)
                        and (
                            rule.right_context is None
                            or re.search(rule.right_context, b.quote, re.I)
                        )
                    ):
                        found.append(
                            _emit(
                                rule.rule_id,
                                rule.category,
                                rule.severity,
                                a,
                                b,
                                rule.explanation,
                                rule.question,
                            )
                        )
                        hits += 1
                        break
    return found


def _stack_rule(statements: list[Statement]) -> list[dict]:
    """The same named technology required by one statement and forbidden by another."""
    required: dict[str, Statement] = {}
    forbidden: dict[str, Statement] = {}
    for statement in statements:
        for match in _TECH_MUST.finditer(statement.quote):
            # ``[\w.+-]`` keeps names such as Node.js intact, but it also swallowed the
            # sentence period, so "PostgreSQL." never matched "PostgreSQL".
            required.setdefault(match.group(1).lower().rstrip(".,;:"), statement)
        for match in _TECH_MUST_NOT.finditer(statement.quote):
            name = next(group for group in match.groups() if group)
            forbidden.setdefault(name.lower().rstrip(".,;:"), statement)
    found: list[dict] = []
    for name, left in required.items():
        right = forbidden.get(name)
        if right is None or right.key == left.key:
            continue
        found.append(
            _emit(
                "stack.must_vs_must_not",
                "technical_decision",
                "High",
                left,
                right,
                f"The project requires {name} in one statement and forbids it in another.",
                f"Is {name} mandatory, or should it be avoided?",
            )
        )
        if len(found) >= MAX_PER_RULE:
            break
    return found


def _deadline_dates(statements: list[Statement]) -> list[dict]:
    """Two different fixed dates attached to the same delivery topic."""
    dated = [
        (statement, re.findall(r"\b\d{4}-\d{2}-\d{2}\b", statement.quote))
        for statement in statements
    ]
    dated = [(s, d) for s, d in dated if d]
    found: list[dict] = []
    for (left, left_dates), (right, right_dates) in combinations(dated, 2):
        if left_dates[0] == right_dates[0]:
            continue
        found.append(
            _emit(
                "deadline.multiple_dates",
                "deadline",
                "High",
                left,
                right,
                f"The request states two different delivery dates ({left_dates[0]} and "
                f"{right_dates[0]}), so the team cannot schedule against both.",
                "Which single delivery date is agreed?",
            )
        )
        if len(found) >= MAX_PER_RULE:
            break
    return found


def _deadline_relative(statements: list[Statement]) -> list[dict]:
    """A relative deadline alongside a fixed one is ambiguous rather than contradictory."""
    relative = re.compile(r"\b(?:asap|soon|quickly|urgent|immediately)\b", re.I)
    fixed = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
    loose = [s for s in statements if relative.search(s.quote) and not fixed.search(s.quote)]
    anchored = [s for s in statements if fixed.search(s.quote)]
    found: list[dict] = []
    for left in loose:
        for right in anchored:
            found.append(
                _emit(
                    "deadline.relative_vs_fixed",
                    "deadline",
                    "Medium",
                    left,
                    right,
                    "One statement asks for the work as soon as possible while another fixes a "
                    "specific date; both cannot pace the same delivery.",
                    "Which calendar date replaces the urgent wording?",
                )
            )
            break
        if len(found) >= MAX_PER_RULE:
            break
    return found


def _normalised_targets(text: str) -> list[tuple[tuple[str, float], str]]:
    out = []
    for match in _TARGET.finditer(text):
        value = float(match.group(1).replace(",", "."))
        unit = match.group(2).lower()
        if unit.startswith("ms") or unit.startswith("milli"):
            out.append((("ms", value), match.group(0)))
        elif unit.startswith("s") or unit.startswith("sec"):
            out.append((("ms", value * 1000), match.group(0)))
        else:
            out.append((("pct", value), match.group(0)))
    return out


def _target_conflicts(statements: list[Statement]) -> list[dict]:
    """Two incompatible measurable targets for the same non-functional concern."""
    measured = [(statement, _normalised_targets(statement.quote)) for statement in statements]
    measured = [(s, t) for s, t in measured if t]
    families: dict[str, list[tuple[Statement, str, float]]] = {}
    for statement, targets in measured:
        for (family, value), raw in targets:
            families.setdefault(family, []).append((statement, raw, value))
    found: list[dict] = []
    for family, entries in families.items():
        by_span: dict[str, tuple[Statement, str, float]] = {}
        for statement, raw, value in entries:
            by_span.setdefault(statement.key, (statement, raw, value))
        values = {round(entry[2], 6) for entry in by_span.values()}
        if len(values) < 2:
            continue
        ordered = sorted(by_span.values(), key=lambda entry: entry[2])
        left, right = ordered[0][0], ordered[-1][0]
        if left.key == right.key:
            continue
        found.append(
            _emit(
                "nfr.target_conflict",
                "numeric_target",
                "High",
                left,
                right,
                "The request states two different measurable targets for the same "
                f"characteristic ({ordered[0][1]} and {ordered[-1][1]}), which cannot both be "
                "acceptance criteria.",
                "Which single measurable target is the acceptance criterion?",
            )
        )
        if len(found) >= MAX_PER_RULE:
            break
    return found


def _intent_opposition(statements: list[Statement], taken: set[frozenset]) -> list[dict]:
    """Keep the existing opposing-intent detection, now with two named statements."""
    found: list[dict] = []
    for topic, (_category, pattern, _question) in legacy.SPECS.items():
        matcher = re.compile(pattern, re.I)
        relevant = [s for s in statements if matcher.search(s.quote)]
        for left, right in combinations(relevant, 2):
            pair = frozenset((left.quote, right.quote))
            if pair in taken:
                continue
            if {legacy.intent(left.quote), legacy.intent(right.quote)} != {
                "Requested",
                "Excluded",
            }:
                continue
            taken.add(pair)
            found.append(
                _emit(
                    "intent.opposition",
                    "business_rule",
                    "Medium",
                    left,
                    right,
                    f"One statement requests {topic.replace('_', ' ')} and another appears to "
                    "exclude it.",
                    "Should " + topic.replace("_", " ") + " be included?",
                )
            )
            if len(found) >= MAX_PER_RULE:
                return found
    return found


def _modal_oppositions(statements):
    """Match the same subject and predicate with opposing explicit modalities."""
    clauses = {}
    pattern = re.compile(r"^(.{1,120}?)\s+(must not|shall not|cannot|may not|must|shall|may|can)\s+(.+?)[.!?]?$",re.I)
    for statement in statements:
        match = pattern.fullmatch(" ".join(statement.quote.lower().split()))
        if not match:continue
        subject,modal,predicate = match.groups()
        pair = clauses.setdefault((subject,predicate),{})
        pair[modal in ("must not","shall not","cannot","may not")] = statement
    return [_emit("permission.explicit_opposition","permission","High",pair[True],pair[False],
                  "The same actor and action are both permitted or required and explicitly prohibited.",
                  "Which permission applies to this action?")
            for pair in clauses.values() if len(pair)==2][:MAX_PER_RULE]


def detect(statements: list[Statement]) -> list[dict]:
    """Run every deterministic contradiction rule and return unique findings."""
    found = _pair_rules(statements) + _modal_oppositions(statements)
    found += _stack_rule(statements)
    found += _deadline_dates(statements)
    found += _deadline_relative(statements)
    found += _target_conflicts(statements)
    taken = {frozenset((f["data"]["statements"][0]["quote"], f["data"]["statements"][1]["quote"])) for f in found}
    found += _intent_opposition(statements, taken)

    unique: dict[str, dict] = {}
    for finding in found:
        unique.setdefault(finding["fingerprint"], finding)
    return list(unique.values())


def _span_key(evidence: dict) -> str:
    return f"{evidence['source']}:{evidence['start']}:{evidence['end']}"


def pair_key(left: dict, right: dict) -> str:
    """Identity of a *pair of statements*, independent of which rule found it.

    Fingerprints include the rule id, so they cannot tell whether the semantic layer is
    re-reporting a pair a deterministic rule already found. This key can.
    """
    return "pair:" + "|".join(sorted((_span_key(left), _span_key(right))))


def pair_keys(findings: list[dict]) -> set[str]:
    return {
        pair_key(finding["data"]["statements"][0], finding["data"]["statements"][1])
        for finding in findings
        if finding["kind"] == "contradiction"
    }


def from_semantic(batch: dict, item: dict, known: set[str]) -> tuple[list[dict], int]:
    """Validate a semantic batch, returning ``(accepted, rejected_count)``.

    A quotation that is not verbatim in the stored text, an identical pair, or a pair that
    Layer 1 already found is rejected. This is the guard that makes hallucinated evidence
    structurally impossible to persist.
    """
    from Siddharth.app.domain.finding import build

    sources = sources_for(item)
    accepted: list[dict] = []
    rejected = 0
    for conflict in (batch or {}).get("conflicts") or []:
        left = conflict.get("a_quote") or ""
        right = conflict.get("b_quote") or ""
        if not left or not right or left == right:
            rejected += 1
            continue
        a: Evidence | None = resolve(left, sources)
        b: Evidence | None = resolve(right, sources)
        if a is None or b is None:
            rejected += 1
            continue
        payload = [a.model_dump(), b.model_dump()]
        if pair_key(payload[0], payload[1]) in known:
            rejected += 1
            continue
        candidate = build(
            kind="contradiction",
            fingerprint_parts=(
                f"semantic.{conflict.get('category', 'business_rule')}",
                *sorted((f"{a.source}:{a.start}:{a.end}", f"{b.source}:{b.start}:{b.end}")),
            ),
            severity=conflict.get("severity", "Medium"),
            data={
                "category": conflict.get("category", "business_rule"),
                "statements": payload,
                "affected_requirements": [],
                "explanation": conflict.get("explanation") or "Two statements appear to conflict.",
                "suggested_question": conflict.get("suggested_question") or "Which statement is correct?",
                "detected_by": "semantic",
                "rule_id": None,
            },
            evidence=payload,
        )
        if candidate["fingerprint"] in known:
            rejected += 1
            continue
        known.add(candidate["fingerprint"])
        accepted.append(candidate)
    return accepted, rejected


def rule_ids() -> list[str]:
    """Every deterministic rule id, for documentation and tests."""
    return [
        *(rule.rule_id for rule in PAIR_RULES),
        "stack.must_vs_must_not",
        "deadline.multiple_dates",
        "deadline.relative_vs_fixed",
        "nfr.target_conflict",
        "intent.opposition",
    ]


__all__ = [
    "detect",
    "fingerprint",
    "from_semantic",
    "pair_key",
    "pair_keys",
    "rule_ids",
]
