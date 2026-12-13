import csv
import importlib.util
import tempfile
import unittest
from pathlib import Path


SPEC = importlib.util.spec_from_file_location("semantic_eval", Path(__file__).with_name("evaluate_semantic_phase6.py"))
EVAL = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(EVAL)


class SemanticEvaluationTests(unittest.TestCase):
    def test_scoring_includes_omissions_and_reports_exact_counts(self):
        gold = {
            "a": {"gold_relation": "equivalent"},
            "b": {"gold_relation": "contradiction"},
            "c": {"gold_relation": "unrelated"},
        }
        output = {
            "a": {"candidate": True, "relation": "equivalent", "status": "classified", "latency_ms": 10},
            "b": {"candidate": False, "relation": None, "status": "omitted", "latency_ms": 0},
            "c": {"candidate": True, "relation": "unrelated", "status": "classified", "latency_ms": 20},
        }
        report = EVAL.score(gold, output)
        self.assertEqual(report["cases"], 3)
        self.assertEqual(report["confusion_matrix"]["contradiction"]["omitted"], 1)
        self.assertAlmostEqual(report["accuracy"], 2 / 3)
        self.assertAlmostEqual(report["coverage"], 2 / 3)
        self.assertAlmostEqual(report["candidate_recall_equivalent_or_contradiction"], 1 / 2)
        self.assertEqual(report["latency_ms"]["max"], 20)

    def test_rejects_incomplete_join_and_invalid_labels(self):
        with self.assertRaisesRegex(ValueError, "incomplete"):
            EVAL.score({"a": {"gold_relation": "equivalent"}}, {})
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "labels.csv"
            with path.open("w", newline="", encoding="utf-8") as stream:
                writer = csv.DictWriter(stream, fieldnames=EVAL.CSV_FIELDS)
                writer.writeheader()
                writer.writerow({"case_id": "a", "left_text": "x", "right_text": "y", "gold_relation": "maybe"})
            with self.assertRaisesRegex(ValueError, "Invalid gold"):
                EVAL.read_gold(path)


if __name__ == "__main__":
    unittest.main()
