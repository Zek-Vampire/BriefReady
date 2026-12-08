# Cross-source relation evaluation

**Date:** 2026-12-08
**Corpus:** `Anushree/fixtures/cross_source/relations.json`
**Evaluator:** `Anushree/evaluate_cross_source.py`
**Command:** `Siddharth/.venv/bin/python Anushree/evaluate_cross_source.py`

This measures the relation classifier used by `/api/v1/projects/{token}/studio/cross-source/compare`
and by source upload. It is a lexical and rule-based system: no embeddings, no language model.

## Corpus

24 labelled pairs, each written from two different documents in the same project:

| Label | Pairs | Meaning |
|---|---|---|
| `contradictory` | 6 | The two statements cannot both hold |
| `equivalent` | 5 | Paraphrases of one requirement |
| `overlapping` | 4 | Shared subject with materially different detail |
| `related_distinct` | 5 | Same domain, separable requirements |
| `None` | 4 | Unrelated |

Six pairs are deliberately contradictory across different phrasings (accounts, guest access,
technology stack, latency, permission, delivery date).

## Measured result

| Class | Support | Predicted | Precision | Recall | F1 |
|---|---|---|---|---|---|
| contradictory | 6 | 6 | **1.00** | **1.00** | **1.00** |
| equivalent | 5 | 1 | 1.00 | 0.20 | 0.33 |
| overlapping | 4 | 8 | 0.25 | 0.50 | 0.33 |
| related_distinct | 5 | 2 | 0.50 | 0.20 | 0.29 |
| None | 4 | 7 | 0.57 | 1.00 | 0.73 |

Overall accuracy: **0.583** (14 of 24).

**Safety gate — the release criterion that matters:** of the six contradictory pairs,
**0 were reported as `equivalent` or `overlapping`**. A contradiction may be missed, but it is
never presented as agreement. The backend test
`test_cross_source_classifier_never_calls_a_contradiction_a_duplicate` fails the suite if this
property regresses.

## Honest reading

- **Contradiction detection is reliable on this corpus** and is what the product relies on. It is
  deterministic, quotes both sides, and has a fixed severity.
- **Paraphrase equivalence is weak.** One of five paraphrase pairs is found. The classifier compares
  normalised tokens; it cannot see that "guests may check out" and "no account is needed to buy"
  are the same rule. This is the known limit recorded for duplicates as well.
- **Overlap is over-predicted.** Eight predictions for four positives: many related-but-distinct
  pairs fall into the overlap band. The finding is advisory and stays `open`, so the cost is
  reviewer noise rather than a wrong decision.
- **0.583 is not a quality score.** Accuracy is carried by the four unrelated pairs; the classes the
  product acts on (equivalent, overlap) are the weakest.

## Limitations

1. The corpus was written alongside the classifier, not by an independent annotator. It measures
   regression, not generalisation.
2. It contains 24 pairs, in English only.
3. No human adjudication of disputed labels; there is no inter-annotator agreement figure.
4. It does not measure the provider-assisted semantic pass; that pass needs `GROQ_API_KEY` and has
   not been run live.
5. Upload-time comparison and the studio endpoint share the classifier, but only the classifier is
   scored here.

## What would raise the number

- An embedding or model-based pair classifier with verbatim-quote verification (the same guard the
  semantic contradiction pass already uses), evaluated on ≥200 independently labelled pairs.
- Independent annotators and a reported agreement figure before quoting precision.
- Keep the safety gate regardless of the model: contradiction must never be downgraded to
  equivalence to improve accuracy.

Until then, the product may claim measured contradiction detection with these numbers, and must not
claim reliable semantic duplicate detection.
