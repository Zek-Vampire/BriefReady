# Phase 6 repair report

## Scope and result

This repair continues from baseline `e84a83fee655f4963580277c892fa7fb34e1c603` and appends migrations 0008–0009 and 0012. It does not change migrations 0001–0007. The semantic implementation is more robust, but Phase 6 is not accepted for quality-sensitive use until the independent human evaluation and provider/resource gates pass.

## Repairs

- Embedding decoding accepts D1 byte arrays, `ArrayBuffer`, and offset `Uint8Array` views; it rejects malformed lengths, non-finite values, zero vectors, and unsupported dimensions. Input is bounded to 400 UTF-8 bytes, documented as a conservative bound rather than a tokenizer guarantee.
- Run vectors are stored independently of the reusable embedding cache, tied to run/model/preprocessing, and retained for resumable runs. Expired cache eviction is bounded. Candidate production uses a persisted queue and bounded writes; repeated candidates merge reasons and maximum similarity.
- Provider classification results are validated as a complete set and mapped by explicit pair IDs, independent of provider order. Heuristic conflict signals nominate pairs only; they do not assert semantic contradiction.
- Collection resolves source evidence through the canonical resolver, pins source evidence generation, validates offsets and quotes, and records omitted or invalid material. Resume pins model, preprocessing, classifier, and prompt versions and rejects consent/configuration changes.
- Run commit checks revision, source evidence generation, consent, authorization, and lease. Semantic budgets now reserve unique per-project and per-account entries in the same guarded transaction as run creation. Budget checks use a 24-hour rolling count rather than a global check-then-insert count.
- The offline evaluator validates frozen manifest metadata, complete pair joins, labels, and hashes; it reports omissions/failures separately. It does not call a provider or fabricate labels.

## Evidence

- `npm run build`: PASS (TypeScript no-emit validation).
- `npm --prefix Godson run build`: PASS (TypeScript and Vite production build).
- `node --test --test-concurrency=1 tests/intelligence-core.test.mjs tests/mutations.test.mjs`: PASS, 2 test files.
- `npm run test:worker` against a local Worker and disposable D1 at `127.0.0.1:8806`: PASS, 21 tests, 0 failures, 0 skipped (Phase 7 run, 13 December 2026).
- `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/test_evaluate_semantic_phase6.py`: PASS, 2 tests.
- Fresh local migrations 0001–0016 passed. Both seeded upgrades from schemas 0007 and 0009 passed. No remote D1 was accessed.
- `npm run test:phase7:semantic` passed with test-only Miniflare bindings and outbound requests blocked. It exercises the production routes for start, resume, classification in reversed order, review, cancellation, stale evidence, vector BLOB storage and cleanup, and concurrent project limits.
- The Worker regression suite uses deterministic intake and local fixtures; no AI provider request is part of this run. Its D1 fixture CLI subprocesses completed while the local Worker was running; `UND_ERR_SOCKET` did not reproduce.

## Acceptance still blocked

- No frozen set of 200+ independently labeled held-out pairs exists. Semantic accuracy, recall, contradiction precision, and model quality are **BLOCKED**.
- No authorized live provider execution was run. Provider/model eligibility and deployed resource usage are **BLOCKED**.
- Production quarantine review and full data-hash reconciliation remain open.

No semantic confidence is calibrated or represented as probability. The heuristic conflict path intentionally returns no final relation.

## Controlled collection

The Miniflare suite now runs a full cache, account/project/deployment cap races, invalid provider batches, consent and model changes, stale evidence, lease expiry, cancellation and authorization changes. A fixture sends actual persisted Worker statements and pairs through the exporter and the evaluator reader. The React hook has a separate offline Chrome test for interruption and resume. These are functional checks only.

For an independently frozen corpus and an already authorized, completed local Worker run, use the following offline commands. The first reads a stopped disposable Wrangler database in read-only mode. It joins by exact statement text in either order, rejects ambiguous text and duplicate IDs, records omitted cases and flags uncertain classifier failures. It records run and model identifiers and excludes source text from prediction output. Use a single run covering the intended corpus. Unrepresented cases count as omitted. A pre-retrieval failure is recorded against the failed run and missing cases.

```sh
python3 scripts/export_semantic_predictions.py --persist-to "$destination" --run-id "$run" --manifest "$manifest" --labels "$labels" --out "$predictions"
python3 Anushree/evaluate_semantic_phase6.py --score --manifest "$manifest" --labels "$labels" --outputs "$predictions"
```

The team must independently label at least 200 held-out pairs, adjudicate differences and freeze the manifest and label hashes before assessment. No human-quality metrics were produced in the local fixture.
