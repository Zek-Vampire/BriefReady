"""Run the held-out independent corpus through the real deterministic intelligence.

This is an evaluation harness, not a test. It reports what the implementation does; it never
asserts a score, so a regression shows up as a changed number rather than a red test.

Usage (from the project root):

    py -3 Anushree/evaluate_intelligence.py
    py -3 Anushree/evaluate_intelligence.py --json
    py -3 Anushree/evaluate_intelligence.py --verbose

Exit status is 0 whenever the corpus loaded and every case ran, regardless of the metrics.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from Siddharth.app.intelligence import contradiction, duplicates  # noqa: E402
from Siddharth.app.intelligence.ambiguity import checks_for  # noqa: E402
from Siddharth.app.intelligence.sources import Statement, split_sentences  # noqa: E402
from Siddharth.app.intelligence.text import roles  # noqa: E402

CORPUS = Path(__file__).resolve().parent / "fixtures" / "ai" / "independent"

# Duplicate classifications that would put two requirements in the same slot.
MERGE = {"exact", "paraphrase"}


def load(name: str) -> list[dict]:
    path = CORPUS / name
    if not path.exists():
        raise SystemExit(f"missing corpus file: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def statements_for(items: list[str]) -> list[Statement]:
    """Build exact spans over a synthetic source, split at clause boundaries.

    A real project cites one clause of a compound sentence, and the extractor's own spans do
    the same. Splitting here keeps each corpus case citable on its own without inventing an
    offset, so the engine sees the same shape of input it sees in production.
    """
    text = " ".join(items)
    out: list[Statement] = []
    for start, end, quote in split_sentences(text):
        out.append(Statement(source="original", quote=quote, start=start, end=end))
    return out


def metrics(tp: int, fp: int, fn: int, tn: int) -> dict:
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "precision": round(precision, 3),
        "recall": round(recall, 3),
        "f1": round(f1, 3),
        "fpr": round(fp / (fp + tn), 3) if fp + tn else 0.0,
        "fnr": round(fn / (tp + fn), 3) if tp + fn else 0.0,
    }


# ------------------------------------------------------------------ contradictions


def eval_contradictions() -> dict:
    positives, negatives = load("contradiction_positive.json"), load("contradiction_negative.json")
    tp = fp = fn = tn = 0
    by_category: dict[str, list[int]] = defaultdict(lambda: [0, 0])  # [caught, total]
    by_difficulty: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    missed, spurious = [], []
    category_hits = 0
    fired_on_negative: Counter = Counter()

    for case in positives:
        found = contradiction.detect(statements_for(case["statements"]))
        caught = bool(found)
        by_category[case["expected_category"]][1] += 1
        by_difficulty[case["difficulty"]][1] += 1
        if caught:
            tp += 1
            by_category[case["expected_category"]][0] += 1
            by_difficulty[case["difficulty"]][0] += 1
            if any(f["data"]["category"] == case["expected_category"] for f in found):
                category_hits += 1
        else:
            fn += 1
            missed.append(
                {"id": case["id"], "difficulty": case["difficulty"],
                 "expected": case["expected_category"], "gold": "contradiction"}
            )

    for case in negatives:
        found = contradiction.detect(statements_for(case["statements"]))
        if found:
            fp += 1
            for finding in found:
                fired_on_negative[finding["data"]["rule_id"]] += 1
            spurious.append(
                {"id": case["id"], "difficulty": case["difficulty"],
                 "rules": sorted({f["data"]["rule_id"] for f in found}),
                 "explanation": case["explanation"]}
            )
        else:
            tn += 1

    return {
        "name": "contradiction",
        "metrics": metrics(tp, fp, fn, tn),
        "category_accuracy": {
            "hits": category_hits, "of": tp, "rate": round(category_hits / tp, 3) if tp else 0.0
        },
        "per_category": {
            key: {"caught": values[0], "total": values[1],
                  "recall": round(values[0] / values[1], 3)}
            for key, values in sorted(by_category.items())
        },
        "per_difficulty": {
            key: {"caught": values[0], "total": values[1],
                  "recall": round(values[0] / values[1], 3)}
            for key, values in sorted(by_difficulty.items())
        },
        "false_positive_rules": dict(fired_on_negative.most_common()),
        "missed": missed,
        "spurious": spurious,
    }


# --------------------------------------------------------------------- duplicates


def eval_duplicates() -> dict:
    positives, negatives = load("duplicate_positive.json"), load("related_distinct.json")
    tp = fp = fn = tn = 0
    by_difficulty: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    missed, spurious = [], []

    for case in positives:
        verdict = duplicates.classify(case["left"], case["right"], same_topic=True)
        classification = verdict[0] if verdict else None
        by_difficulty[case["difficulty"]][1] += 1
        if classification in MERGE:
            tp += 1
            by_difficulty[case["difficulty"]][0] += 1
        else:
            fn += 1
            missed.append({"id": case["id"], "got": classification,
                           "similarity": round(verdict[1], 3) if verdict else 0.0,
                           "difficulty": case["difficulty"]})

    for case in negatives:
        verdict = duplicates.classify(case["left"], case["right"], same_topic=True)
        classification = verdict[0] if verdict else None
        if classification in MERGE:
            fp += 1
            spurious.append({"id": case["id"], "got": classification,
                             "similarity": round(verdict[1], 3),
                             "difficulty": case["difficulty"]})
        else:
            tn += 1

    return {
        "name": "duplicates",
        "metrics": metrics(tp, fp, fn, tn),
        "per_difficulty": {
            key: {"caught": values[0], "total": values[1],
                  "recall": round(values[0] / values[1], 3)}
            for key, values in sorted(by_difficulty.items())
        },
        "missed": missed,
        "spurious": spurious,
    }


# --------------------------------------------------------------------- ambiguity


def _row(case: dict) -> dict:
    text = case["requirement"]
    # Real rows are keyed by topic; some checks are topic-scoped, so use the topic when given.
    return {
        "id": case.get("topic") or case["id"],
        "title": text,
        "answer": text,
        "evidence": text,
        "refs": [{"source": "original", "quote": text, "start": 0, "end": len(text)}],
        "category": case["category"],
        "lifecycle": "Unreviewed",
        "phase": "Unscheduled",
        "severity": "Medium",
        "owner": "",
        "intent": "Requested",
        "origin": "Explicitly stated",
        "question": "",
        "status": "unclear",
        "parent": "",
        "choices": [],
    }


def eval_ambiguity() -> dict:
    """Each case is scored on whether any expected check fired for the requirement."""
    cases = load("ambiguous.json")
    tp = fn = 0
    by_difficulty: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    missed, wrong_check = [], []
    check_hits: Counter = Counter()

    for case in cases:
        text = case["requirement"]
        fired, _reasons = checks_for(_row(case), text, set(roles(text)))
        expected = set(case["expected_checks"])
        by_difficulty[case["difficulty"]][1] += 1
        if fired:
            check_hits.update(fired)
        if expected & set(fired):
            tp += 1
            by_difficulty[case["difficulty"]][0] += 1
        else:
            fn += 1
            missed.append({"id": case["id"], "expected": sorted(expected), "got": fired,
                           "difficulty": case["difficulty"]})
            wrong_check.append(case["id"])

    return {
        "name": "ambiguity",
        "metrics": metrics(tp, 0, fn, 0),
        "per_difficulty": {
            key: {"caught": values[0], "total": values[1],
                  "recall": round(values[0] / values[1], 3)}
            for key, values in sorted(by_difficulty.items())
        },
        "checks_fired": dict(check_hits.most_common()),
        "missed": missed,
    }


def eval_complex() -> dict:
    """Well-specified multi-condition requirements must not be flagged; controls must be."""
    cases = load("complex.json")
    correct = flagged_wrongly = missed = 0
    details = []

    for case in cases:
        text = case["requirement"]
        fired, _reasons = checks_for(_row(case), text, set(roles(text)))
        expected = set(case["expected_checks"])
        ok = bool(expected & set(fired)) if expected else not fired
        if ok:
            correct += 1
        elif expected:
            missed += 1
            details.append({"id": case["id"], "kind": "missed", "expected": sorted(expected),
                            "got": fired})
        else:
            flagged_wrongly += 1
            details.append({"id": case["id"], "kind": "over-flagged", "got": fired,
                            "explanation": case["explanation"]})

    return {
        "name": "complex",
        "cases": len(cases),
        "correct": correct,
        "over_flagged": flagged_wrongly,
        "missed": missed,
        "accuracy": round(correct / len(cases), 3) if cases else 0.0,
        "details": details,
    }


# ------------------------------------------------------------------------- report


def table(rows: list[dict]) -> str:
    head = f"{'dataset':16}{'n':>4}{'TP':>5}{'FP':>5}{'FN':>5}{'TN':>5}{'prec':>8}{'rec':>7}{'f1':>7}{'FPR':>7}{'FNR':>7}"
    lines = [head, "-" * len(head)]
    for entry in rows:
        m = entry["metrics"]
        count = m["tp"] + m["fp"] + m["fn"] + m["tn"]
        lines.append(
            f"{entry['name']:16}{count:>4}{m['tp']:>5}{m['fp']:>5}{m['fn']:>5}{m['tn']:>5}"
            f"{m['precision']:>8.3f}{m['recall']:>7.3f}{m['f1']:>7.3f}{m['fpr']:>7.3f}{m['fnr']:>7.3f}"
        )
    return "\n".join(lines)


def summarise(report: dict) -> str:
    out = [table([entry for entry in (report["contradiction"], report["duplicates"],
                                      report["ambiguity"])])]
    contradiction = report["contradiction"]
    out.append("")
    out.append(f"contradiction per category: {json.dumps(contradiction['per_category'])}")
    out.append(f"contradiction per difficulty: {json.dumps(contradiction['per_difficulty'])}")
    out.append(f"contradiction category match: {json.dumps(contradiction['category_accuracy'])}")
    out.append(f"duplicate per difficulty: {json.dumps(report['duplicates']['per_difficulty'])}")
    out.append(f"ambiguity per difficulty: {json.dumps(report['ambiguity']['per_difficulty'])}")
    out.append(f"ambiguity checks fired: {json.dumps(report['ambiguity']['checks_fired'])}")
    complex_ = report["complex"]
    out.append(
        f"complex: {complex_['correct']}/{complex_['cases']} correct, "
        f"{complex_['over_flagged']} over-flagged, {complex_['missed']} missed"
    )
    if contradiction["false_positive_rules"]:
        out.append(
            "rules firing on negative pairs: "
            + json.dumps(contradiction["false_positive_rules"])
        )
    return "\n".join(out)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="emit the full report as JSON")
    parser.add_argument("--verbose", action="store_true", help="list every miss and false positive")
    args = parser.parse_args()

    report = {
        "contradiction": eval_contradictions(),
        "duplicates": eval_duplicates(),
        "ambiguity": eval_ambiguity(),
        "complex": eval_complex(),
    }
    report["corpus"] = json.loads((CORPUS / "index.json").read_text(encoding="utf-8"))

    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return 0

    print(summarise(report))
    if args.verbose:
        print()
        for key in ("contradiction", "duplicates", "ambiguity"):
            for label in ("missed", "spurious"):
                for item in report[key].get(label, []):
                    print(f"  {key}/{label}: {json.dumps(item, ensure_ascii=False)}")
        for item in report["complex"]["details"]:
            print(f"  complex: {json.dumps(item, ensure_ascii=False)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
