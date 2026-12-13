# Phase 6 evaluation protocol

## Acceptance target

The semantic feature is not accepted for quality-sensitive use until it is evaluated on at least 200 independently labeled, held-out statement pairs. Keep development/tuning cases separate from the frozen evaluation manifest. Report the five classes independently: `equivalent`, `contradiction`, `related_distinct`, `unrelated`, and `uncertain`.

Required outputs: per-class precision, recall, and F1; macro-F1; confusion matrix; candidate recall for equivalent and contradiction pairs; coverage/abstention rate; malformed/provider failure rate; and the number of omitted or unreviewable cases. Report each metric with its numerator and denominator. Do not count a pair omitted by candidate retrieval as a correct classification.

## Labeling workflow

1. Create a source manifest and remove direct identifiers and restricted/private source material. Record source domain, license/permission, and difficulty band.
2. Two reviewers independently label each pair without seeing model output or one another's labels. Use the five labels above and a short rationale. For `uncertain`, record why evidence is insufficient.
3. Adjudicate disagreements with a third reviewer. Preserve original labels, adjudication, and reviewer pseudonyms in the controlled dataset.
4. Freeze the evaluation CSV and manifest; record SHA-256 hashes, label guide revision, and freeze date. Never use the held-out set for prompts, thresholds, or examples.
5. Run the exact Worker API build/configuration being evaluated and retain run IDs, model IDs, prompt versions, outputs, failure records, and the generated metrics.

`Anushree/fixtures/semantic_phase6/pairs_template.csv` contains only a schema header. It contains no fabricated labels. The 200-case acceptance threshold is therefore currently **blocked**, not passed. The offline scorer is `Anushree/evaluate_semantic_phase6.py`; it accepts only saved Worker output joined one-to-one with a held-out, independently labeled manifest. It does not make provider calls. Run inference only after the operator explicitly authorizes provider use and supplies the frozen labeled corpus and credentials.

The labels CSV must use the scorer's `CSV_FIELDS` schema. The JSON manifest requires `schema_version: 1`, the labels file SHA-256, `split: "held_out"`, and `independent_labels: true`. Saved Worker output uses schema version 1 and binds to the manifest SHA-256, includes `run_metadata.run_id`, and has one output per case with candidate status, classification/status, latency and any error. Scoring refuses missing/extra pairs, duplicate IDs, invalid labels, and manifest hash mismatch. The report separates omitted, unclassified and provider-failure outcomes and includes a per-class matrix, per-class metrics, macro-F1, accuracy, coverage, candidate recall and latency.

Example offline invocation after producing authorized, frozen files:

```sh
Siddharth/.venv/bin/python Anushree/evaluate_semantic_phase6.py --score \
  --labels /path/to/frozen-labels.csv \
  --manifest /path/to/frozen-manifest.json \
  --outputs /path/to/saved-worker-output.json
```

The scorer's two toy tests pass. This verifies metric mechanics only, not model quality. A provider-backed evaluator harness and controlled-provider Worker lifecycle tests remain unimplemented; do not present offline toy metrics as product evaluation.

## Reproduction

First run offline validation:

```sh
npm run build
npm --prefix Godson run build
node --test --test-concurrency=1 tests/intelligence-core.test.mjs
```

The full Worker regression suite requires one local Wrangler Worker and a disposable D1 persistence directory (the test harness refuses paths outside `/tmp/briefready-audit-local-d1-*`). Use the Worker's `mode: "semantic"` API and repeatedly call its returned `run_id` step endpoint until `complete`, `partial`, or a terminal error. Export its returned comparison rows and score against the frozen labels using the required metrics above. Keep provider calls disabled for routine regression tests; tests use deterministic local fixtures. Do not run this protocol against production or remote D1.
