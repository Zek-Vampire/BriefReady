# Phase 6 repair report

## Scope and result

This repair continues from baseline `e84a83fee655f4963580277c892fa7fb34e1c603` and appends migrations 0008–0009 and 0012. It does not change migrations 0001–0007. The semantic implementation is more robust, but Phase 6 is not accepted for quality-sensitive use until the human evaluation and end-to-end controlled-provider gates below pass.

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
- `npm run test:worker` against a local Worker and disposable D1 at `127.0.0.1:8790`: PASS, 20 tests, 0 failures, 0 skipped.
- `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/test_evaluate_semantic_phase6.py`: PASS, 2 tests.
- Fresh local migrations 0001–0012: PASS. Read-only `PRAGMA foreign_key_check` returned no rows and the nullable-organization reconciliation query returned zero. No remote D1 was accessed.
- The Worker regression suite uses deterministic intake and local fixtures; no AI provider request is part of this run. Its D1 fixture CLI subprocesses completed while the local Worker was running; `UND_ERR_SOCKET` did not reproduce.

## Acceptance still blocked

- No frozen set of 200+ independently labeled held-out pairs exists. Semantic accuracy, recall, contradiction precision, and model quality are **BLOCKED**.
- No authorized live provider execution was run. Provider/model eligibility and deployed resource usage are **BLOCKED**.
- The new Worker tests do not yet exercise the complete semantic lifecycle with a controlled provider adapter, full-cache resume, source-stale race, cancellation/lease race, and cross-project run-vector access as one API-level matrix. Those lifecycle claims remain **BLOCKED**.
- Fresh D1 was migrated, but seeded legacy upgrade reconciliation, quarantine ownership review, and full foreign-key/data-hash reconciliation were not proved here.

No semantic confidence is calibrated or represented as probability. The heuristic conflict path intentionally returns no final relation.
