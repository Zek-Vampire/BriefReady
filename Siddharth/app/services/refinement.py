"""Deterministic requirement refinement proposals.

The proposal is never applied by this module. It returns an alternative wording, the exact
changes and the reason for each, so a reviewer can accept, edit or reject it. The original text
is preserved verbatim in the response because the safe default is to keep what the stakeholder
actually said.

Nothing here invents a business value. Where a measurable number is missing, the proposal inserts
a visibly unresolved marker such as ``[X ms]`` instead of choosing one.
"""

from __future__ import annotations

import re

# term -> (replacement marker, why it matters)
VAGUE: dict[str, tuple[str, str]] = {
    "fast": ("within [X ms]", "speed needs a measurable threshold"),
    "quickly": ("within [X seconds]", "speed needs a measurable threshold"),
    "slow": ("no slower than [X seconds]", "speed needs a measurable threshold"),
    "user-friendly": ("supporting [describe the task] without training", "'user-friendly' cannot be verified"),
    "user friendly": ("supporting [describe the task] without training", "'user-friendly' cannot be verified"),
    "easy to use": ("usable for [task] by [audience]", "'easy' cannot be verified"),
    "many": ("[N]", "a quantity needs a number"),
    "some": ("[N]", "a quantity needs a number"),
    "several": ("[N]", "a quantity needs a number"),
    "various": ("[enumerate them]", "an open list cannot be tested"),
    "appropriate": ("[state the criterion]", "an adjective with no criterion cannot be tested"),
    "suitable": ("[state the criterion]", "an adjective with no criterion cannot be tested"),
    "etc": ("[list every remaining item]", "an open list cannot be tested"),
    "efficient": ("using no more than [X]", "efficiency needs a resource limit"),
    "robust": ("surviving [failure mode]", "robustness needs a failure mode"),
    "modern": ("matching [named design reference]", "a style reference must be named"),
    "simple": ("[describe the concrete interaction]", "simplicity needs an observable definition"),
    "minimal": ("[describe the concrete interaction]", "minimality needs an observable definition"),
    "secure": ("protected by [named control]", "security needs a specific control"),
    "reliable": ("available [X]% of the time", "reliability needs a target"),
    "scalable": ("supporting [N] concurrent users", "scale needs a number"),
    "reasonable": ("[state the limit]", "reasonableness needs a limit"),
}

# ``(?!\d)`` matters: without it the engine backtracks from "15 minutes" to the prefix "1",
# whose lookahead passes, and every measured number is reported as if it had no unit.
UNITS = re.compile(
    r"(?<![\w.])(\d+(?:\.\d+)?)(?![\d.])"
    r"(?!\s*(?:ms|s|sec|seconds?|minutes?|hours?|days?|weeks?|months?|%|users?|items?|rows?|mb|gb|kb|px))",
    re.I,
)
SHOULD = re.compile(r"\bshould\b", re.I)
NO_ACTOR = re.compile(r"^(?!the\s|a\s|an\s|users?\b|admins?\b|customers?\b|clients?\b|staff\b|system\b|it\b|we\b|when\b|if\b|given\b)", re.I)
COMPOUND = re.compile(r"\b(and|as well as)\b", re.I)

# Every marker the proposal engine can insert. A requirement containing one is an explicit
# instruction to a human, not an agreed value, so approval must refuse it.
UNRESOLVED = re.compile(
    r"\[(?:X(?:\s[^\]]*)?|N|unit|named control|state the criterion|describe[^\]]*|"
    r"enumerate[^\]]*|list every[^\]]*|task|audience|failure mode|"
    r"named design reference|limit)\]",
    re.I,
)


def unresolved(text: str) -> list[str]:
    """Return the unresolved placeholders present in ``text``."""
    return sorted({match.group(0) for match in UNRESOLVED.finditer(text or "")})


def _replace(text: str) -> tuple[str, list[dict]]:
    changes: list[dict] = []
    proposed = text
    for term, (replacement, why) in sorted(VAGUE.items(), key=lambda kv: -len(kv[0])):
        pattern = re.compile(rf"(?<![\w-]){re.escape(term)}(?![\w-])", re.I)
        if pattern.search(proposed):
            proposed = pattern.sub(replacement, proposed)
            changes.append(
                {
                    "kind": "measurable",
                    "before": term,
                    "after": replacement,
                    "reason": f"'{term}' is subjective: {why}.",
                }
            )
    if SHOULD.search(proposed):
        changes.append(
            {
                "kind": "modality",
                "before": "should",
                "after": "should (reviewer may strengthen to 'must')",
                "reason": "A preference is not automatically a mandatory obligation. Confirm the intended strength.",
            }
        )
    if NO_ACTOR.match(proposed.strip()):
        proposed = "The system must " + proposed[0].lower() + proposed[1:]
        changes.append(
            {
                "kind": "actor",
                "before": text[:40],
                "after": "The system must …",
                "reason": "Naming the responsible actor removes the ambiguity about who performs the action.",
            }
        )
    for match in UNITS.finditer(proposed):
        changes.append(
            {
                "kind": "unit",
                "before": match.group(1),
                "after": match.group(1) + " [unit]",
                "reason": "A bare number has no unit, so a reviewer cannot verify it.",
            }
        )
    if COMPOUND.search(proposed):
        changes.append(
            {
                "kind": "atomicity",
                "before": "a compound statement",
                "after": "one statement per obligation",
                "reason": "Two obligations joined by 'and' are approved or rejected together, so split them if they can be tested separately.",
            }
        )
    return proposed, changes


def proposal(row: dict, *, text: str | None = None) -> dict:
    """Return an alternative wording for one requirement, with a criterion suggestion."""
    original = (text or row.get("answer") or row.get("evidence") or row.get("title") or "").strip()
    if not original:
        return {
            "changed": False,
            "original": "",
            "proposed": "",
            "changes": [],
            "acceptance_criterion": "",
            "note": "This requirement has no wording to refine.",
        }
    proposed, changes = _replace(original)
    title = (row.get("title") or "the requirement").strip()
    # A concrete observable result when supported by available information, otherwise a
    # clarification question. Never a generic placeholder.
    answer_text = (row.get("answer") or original).strip().rstrip(".")
    if answer_text:
        acceptance_criterion = (
            f"Verify that {answer_text[0].lower() + answer_text[1:]} produces the agreed outcome."
        )
    else:
        acceptance_criterion = ""
    return {
        "changed": proposed != original,
        "requirement": row.get("id", ""),
        "title": title,
        "original": original,
        "proposed": proposed,
        "changes": changes,
        "acceptance_criterion": acceptance_criterion,
        "note": (
            "Proposed wording. Confirm the observable outcome before using it; "
            "nothing has been applied to the requirement."
        ),
        "clarification": (
            "What observable result verifies this requirement?"
            if not answer_text
            else ""
        ),
    }
