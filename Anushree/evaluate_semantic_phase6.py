#!/usr/bin/env python3
"""Score frozen Phase 6 labels against saved, one-row-per-pair Worker output.

This offline tool never calls a provider. Provider-backed execution must be a
separate explicitly authorized local harness; see the Phase 6 protocol docs.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path
from typing import Any

LABELS = ("equivalent", "contradiction", "related_distinct", "unrelated", "uncertain")
OUTCOMES = LABELS + ("omitted", "unclassified", "provider_failure")
CSV_FIELDS = ("case_id", "left_text", "right_text", "gold_relation", "rationale", "domain", "difficulty", "source_license", "reviewer_a", "reviewer_b", "adjudicated_relation", "adjudication_note")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def read_gold(path: Path) -> dict[str, dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as stream:
        reader = csv.DictReader(stream)
        if tuple(reader.fieldnames or ()) != CSV_FIELDS:
            raise ValueError("Gold CSV does not match the Phase 6 schema.")
        rows = list(reader)
    if not rows:
        raise ValueError("Gold CSV contains no labeled pairs.")
    result: dict[str, dict[str, str]] = {}
    for row in rows:
        case_id = (row.get("case_id") or "").strip()
        label = (row.get("adjudicated_relation") or row.get("gold_relation") or "").strip()
        if not case_id or case_id in result:
            raise ValueError("Case IDs must be non-empty and unique.")
        if label not in LABELS:
            raise ValueError(f"Invalid gold relation for case {case_id!r}.")
        if not row.get("left_text") or not row.get("right_text"):
            raise ValueError(f"Case {case_id!r} is missing statement text.")
        result[case_id] = row
    return result


def read_outputs(path: Path, manifest: dict[str, Any]) -> dict[str, dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema_version") != 1:
        raise ValueError("Unsupported Worker output schema.")
    if data.get("manifest_sha256") != manifest.get("manifest_sha256"):
        raise ValueError("Worker outputs do not bind to the supplied frozen manifest.")
    if not isinstance(data.get("run_metadata"), dict) or not data["run_metadata"].get("run_id"):
        raise ValueError("Worker run metadata must include a run_id.")
    records = data.get("pairs")
    if not isinstance(records, list):
        raise ValueError("Worker output must contain a pairs array.")
    result: dict[str, dict[str, Any]] = {}
    for row in records:
        if not isinstance(row, dict) or not isinstance(row.get("case_id"), str) or row["case_id"] in result:
            raise ValueError("Worker case IDs must be strings and unique.")
        if not isinstance(row.get("candidate"), bool):
            raise ValueError(f"Worker output for {row['case_id']!r} needs a candidate boolean.")
        if row.get("relation") is not None and row["relation"] not in LABELS:
            raise ValueError(f"Worker output for {row['case_id']!r} has an invalid relation.")
        latency = row.get("latency_ms")
        if latency is not None and (isinstance(latency, bool) or not isinstance(latency, (int, float)) or not math.isfinite(latency) or latency < 0):
            raise ValueError(f"Worker output for {row['case_id']!r} has invalid latency.")
        result[row["case_id"]] = row
    return result


def score(gold: dict[str, dict[str, str]], outputs: dict[str, dict[str, Any]]) -> dict[str, Any]:
    if set(gold) != set(outputs):
        missing = sorted(set(gold) - set(outputs))
        extra = sorted(set(outputs) - set(gold))
        raise ValueError(f"Output/gold join is incomplete; missing={missing[:10]}, extra={extra[:10]}.")

    matrix = {label: {outcome: 0 for outcome in OUTCOMES} for label in LABELS}
    candidates = positives = candidate_positives = classified_count = correct_count = 0
    latency_values: list[float] = []
    errors: list[dict[str, str]] = []
    for case_id, gold_row in gold.items():
        raw = outputs[case_id]
        label = gold_row.get("adjudicated_relation") or gold_row.get("gold_relation")
        if label in ("equivalent", "contradiction"):
            positives += 1
            candidate_positives += int(raw["candidate"])
        candidates += int(raw["candidate"])
        if raw.get("latency_ms") is not None:
            latency_values.append(float(raw["latency_ms"]))
        if raw.get("error"):
            errors.append({"case_id": case_id, "error": str(raw["error"])[:500]})
        relation = raw.get("relation")
        status = raw.get("status")
        if not raw["candidate"] or status == "omitted":
            outcome = "omitted"
        elif status == "provider_failure" or raw.get("provider_failure"):
            outcome = "provider_failure"
        elif relation is None or status in ("pending", "unclassified"):
            outcome = "unclassified"
        else:
            outcome = relation
            classified_count += 1
        matrix[label][outcome] += 1
        correct_count += int(outcome == label)

    per_class: dict[str, dict[str, float | int]] = {}
    f1s = []
    for label in LABELS:
        tp = matrix[label][label]
        fp = sum(matrix[other][label] for other in LABELS if other != label)
        fn = sum(count for outcome, count in matrix[label].items() if outcome != label)
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        per_class[label] = {"tp": tp, "fp": fp, "fn": fn, "precision": precision, "recall": recall, "f1": f1}
        f1s.append(f1)

    total = len(gold)
    return {
        "cases": total,
        "confusion_matrix": matrix,
        "per_class": per_class,
        "macro_f1": sum(f1s) / len(f1s),
        "accuracy": correct_count / total,
        "coverage": classified_count / total,
        "candidate_coverage": candidates / total,
        "candidate_recall_equivalent_or_contradiction": candidate_positives / positives if positives else None,
        "candidate_positive_denominator": positives,
        "classifier_only_accuracy": sum(per_class[label]["tp"] for label in LABELS) / classified_count if classified_count else 0.0,
        "latency_ms": {"count": len(latency_values), "mean": sum(latency_values) / len(latency_values) if latency_values else None, "max": max(latency_values) if latency_values else None},
        "errors": errors,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--score", action="store_true", help="score saved local Worker outputs (the only supported mode)")
    parser.add_argument("--labels", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--outputs", type=Path, required=True)
    args = parser.parse_args()
    if not args.score:
        parser.error("Only offline scoring is supported; this runner never initiates live provider calls.")
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    if manifest.get("schema_version") != 1 or manifest.get("labels_sha256") != sha256(args.labels):
        raise SystemExit("Manifest schema or frozen labels hash does not match.")
    if manifest.get("split") != "held_out" or manifest.get("independent_labels") is not True:
        raise SystemExit("Acceptance scoring requires an independently labeled held-out manifest.")
    manifest["manifest_sha256"] = sha256(args.manifest)
    gold = read_gold(args.labels)
    outputs = read_outputs(args.outputs, manifest)
    print(json.dumps({"manifest_sha256": manifest["manifest_sha256"], "labels_sha256": manifest["labels_sha256"], "run_metadata": json.loads(args.outputs.read_text(encoding="utf-8"))["run_metadata"], "metrics": score(gold, outputs)}, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
