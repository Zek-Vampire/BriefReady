# Phase 6 semantic comparison — implementation

## Scope

Phase 6 adds an opt-in, project-scoped semantic comparison path alongside the existing deterministic analysis. It compares source-backed statements, retrieves a bounded set of likely pairs, and stores comparisons as reviewable evidence. It does not approve project decisions or silently convert model output into findings.

## Runtime flow

1. `POST /api/v1/projects/{token}/analysis` with `mode: "semantic"` creates a snapshot with the current project revision and evidence-basis hash. AI must already be enabled for that project.
2. `POST /api/v1/projects/{token}/analysis/{run_id}/step` advances one bounded stage. A step embeds at most 16 statements, queries at most 8 source statements for candidates, or classifies at most 8 pairs. Runs retain their cursors and lease in D1 and can be resumed, cancelled, or marked stale if project/source evidence changes.
3. `GET /api/v1/projects/{token}/analysis/latest` returns normalized counts and the semantic comparison projection. Review actions are recorded separately and require the project write role.

The embedding implementation targets `@cf/baai/bge-small-en-v1.5` (384 dimensions). Text is rejected when over the safe input cap rather than silently truncated. Vectors are project-scoped and keyed by content hash, model, and preprocessing version. Candidate generation combines embedding top-K retrieval with deterministic conflict checks. The Groq classifier accepts only schema-valid relation labels and source pair IDs; unavailable or malformed responses become `uncertain`.

## Guardrails and limits

- Semantic work requires the project AI consent flag, a configured Workers AI binding, and the classifier credential. The default deterministic analysis remains independent of those services.
- Candidate, pair, per-run, and daily run limits are enforced in the Worker. Runs preserve their source snapshot and exact evidence references (including source version, extraction, segment, and UTF-16 offsets where available).
- Semantic results are review suggestions. They cannot approve, reject, or change requirement decisions.
- Migration `0007_semantic_intelligence.sql` is additive and has only been applied to disposable local D1 during development. No remote database was migrated.
- Workers AI binding behavior in local Wrangler is not a faithful offline provider fixture. This implementation has not run live embedding/classification inference in this task.

## Verification status

TypeScript and frontend builds, deterministic core tests, and local Worker regression tests are tracked in [Phase 6 progress](PHASE_6_PROGRESS.md). Production CPU, D1 query budgets, live provider availability, and browser behavior still require explicit measurements. The 200-label quality gate remains blocked until independently labeled cases exist; see [evaluation](PHASE_6_EVALUATION.md) and [acceptance](PHASE_6_ACCEPTANCE_MATRIX.md).
