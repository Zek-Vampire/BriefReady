"""Measure the cross-document relation classifier on a labelled corpus.

Two things are reported separately:

* **safety** — a contradictory pair must never be reported as equivalent or overlapping. This is
  the property a reviewer-facing product cannot get wrong.
* **quality** — per-class precision/recall. Semantic paraphrase detection is still lexical, so
  equivalent recall is expected to be poor; the number is printed rather than hidden.

Run from the project root:

    Siddharth/.venv/bin/python Anushree/evaluate_cross_source.py
"""

from __future__ import annotations

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from Siddharth.app.services.cross_source import relationship  # noqa: E402

CORPUS = Path(__file__).with_name("fixtures") / "cross_source" / "relations.json"
CLASSES = ("contradictory", "equivalent", "overlapping", "related_distinct")

def load() -> list[dict]:
    return json.loads(CORPUS.read_text(encoding="utf-8"))["pairs"]


def evaluate(pairs: list[dict]) -> dict:
    truth: Counter = Counter()
    predicted: Counter = Counter()
    hits: Counter = Counter()
    unsafe = []
    confusion: dict[str, Counter] = defaultdict(Counter)
    missed = []
    for pair in pairs:
        expected = pair["expect"]
        got = relationship(pair["left"], pair["right"])
        truth[str(expected)] += 1
        predicted[str(got)] += 1
        confusion[str(expected)][str(got)] += 1
        if got == expected:
            hits[str(expected)] += 1
        else:
            missed.append({"id": pair["id"], "expected": expected, "got": got})
        if expected == "contradictory" and got in ("equivalent", "overlapping"):
            unsafe.append({"id": pair["id"], "got": got})
    per_class = {}
    for label in (*CLASSES, "None"):
        tp = hits[label]
        fp = predicted[label] - tp
        fn = truth[label] - tp
        precision = tp / predicted[label] if predicted[label] else 0.0
        recall = tp / truth[label] if truth[label] else 0.0
        f1 = (2 * precision * recall / (precision + recall)) if precision + recall else 0.0
        per_class[label] = {
            "support": truth[label],
            "predicted": predicted[label],
            "precision": round(precision, 3),
            "recall": round(recall, 3),
            "f1": round(f1, 3),
        }
    total = len(pairs)
    correct = sum(hits.values())
    non_contradictory = total - truth["contradictory"]
    return {
        "pairs": total,
        "accuracy": round(correct / total, 3) if total else 0.0,
        "safety": {
            "contradictory_pairs": truth["contradictory"],
            "reported_as_equivalent_or_overlap": len(unsafe),
            "examples": unsafe,
        },
        "per_class": per_class,
        "confusion": {key: dict(value) for key, value in confusion.items()},
        "missed": missed,
        "unclassified_precision": round(1 - (predicted["None"] / non_contradictory), 3)
        if non_contradictory
        else 1.0,
    }


if __name__ == "__main__":
    result = evaluate(load())
    # stdout stays valid JSON so a script can parse it; the caveat goes to stderr.
    print(json.dumps(result, indent=2))
    print(
        "Reading: safety is the release gate. Per-class numbers are measured, not tuned. "
        "Semantic equivalence remains lexical and its recall is reported as-is.",
        file=sys.stderr,
    )
