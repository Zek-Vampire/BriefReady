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

`Anushree/fixtures/semantic_phase6/pairs_template.csv` contains only a schema header. It contains no fabricated labels. The 200-case acceptance threshold is therefore currently **blocked**, not passed. Run inference only after the operator explicitly authorizes provider use and supplies the frozen labeled corpus and credentials.

## Reproduction

First run offline validation:

```sh
npm run build
npm --prefix Godson run build
node --test --test-concurrency=1 tests/intelligence-core.test.mjs
```

The full Worker regression suite requires one local Wrangler Worker and a disposable D1 persistence directory (the test harness refuses paths outside `/tmp/briefready-audit-local-d1-*`). Use the Worker's `mode: "semantic"` API and repeatedly call its returned `run_id` step endpoint until `complete`, `partial`, or a terminal error. Export its returned comparison rows and score against the frozen labels using the required metrics above. Keep provider calls disabled for routine regression tests; tests use deterministic local fixtures. Do not run this protocol against production or remote D1.
