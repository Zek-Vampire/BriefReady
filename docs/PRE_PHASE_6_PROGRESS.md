# Pre-Phase 6 Stabilization Progress

**Updated:** 2026-12-13
**Starting commit:** `e94a94885ac69ad401441879365cbd6b166ca152`
**Working tree:** source and documentation changes are uncommitted by instruction.

## Completed repairs

- Added D1 atomic mutation assertions and moved document-store schema creation into additive migrations 0005 and 0006.
- Scoped source, extraction, segment, citation, work-item, and artifact lookups to their owning project; added targeted cross-project regression coverage.
- Enforced explicit capability checks on consequential Worker operations and added role-focused tests.
- Made signup/session creation, project creation/membership, finding review, analysis persistence, requirement settlement, artifact review, and source version writes atomic or version guarded.
- Removed requirement reconstruction and inferred approval from ordinary project reads; added explicit versioned, audited legacy repair routes.
- Preserved the approved requirement answer while a refinement is pending; only the exact current revision can settle it.
- Made reviewed artifact versions immutable; material edits and regeneration create a draft requiring review.
- Validated citations against exact project, source version, extraction, segment, quotation, and offsets.
- Implemented versioned scrypt records (`scrypt$v1$32768$8$1$...`) with compatibility and upgrade for legacy Python scrypt and prior Worker PBKDF2 hashes.
- Added bounded per-isolate signup/sign-in controls and strict same-origin checks for cookie-authenticated writes.
- Fixed the assistant’s “remaining categories / suggestions for all” flow: it offers at most three new areas, preserves their displayed order, gives concrete guidance for every selected area, and does not present suggestions as approved project scope.
- Updated the Python test harness to use browser-like Origin headers and reset synthetic-IP limiter state between isolated cases.

## Verification ledger

### Critical repair follow-up — 2026-12-13

The follow-up repair brief identified six remaining gaps. This checkout now includes: an explicit pending-revision requirement approval path; guarded revision settlement for review and legacy approval; transaction-time role/session guards on the changed work, artifact-review, source-upload/archive, citation, and invitation-acceptance writes; a canonical resolver that checks project/source/version/extraction/segment ownership and exact quote offsets (including retained historical sources); schema-versioned artifact basis fingerprints covering requirement wording, references, source version/extraction identity, and linked work-item versions, with basis checks inside artifact approval; and non-destructive upload failure handling with stored-byte verification before content-addressed reuse.

Regression coverage was extended for concurrent invitation acceptance. This follow-up has **not** completed the broader six-fix acceptance run: `npm run build` passes, but Wrangler cannot start in this restricted environment (`uv_interface_addresses returned Unknown system error 1`), so `npm run test:worker` could not exercise the Worker. The earlier Worker and Python pass counts in this report are the prior baseline, not verification of these new edits. No deploy, remote D1 operation, or Git mutation was performed.

### Runtime-fix follow-up — actual results

The narrower runtime-fixes brief addressed the two reported failures. The invitation regression now checks the `/studio` response shape and signup's `{ id, handle }` contract, retains concurrent/replay/foreign-invitee checks, and accepts only a 404 or 409 for the losing concurrent request. `atomicMutation()` now runs each independent precondition as its own assertion pair in the same D1 batch; artifact review and `saveProject()` pass these guards independently. Artifact staleness now receives the record kind so legacy artifacts are rejected as stale.

| Command | Actual result |
|---|---|
| `npm run build` | PASS |
| `npm --prefix Godson run build` | PASS |
| `node --check tests/worker-smoke.test.mjs` | PASS |
| `node --test tests/mutations.test.mjs` | PASS, 1 parent test and 3 rollback/success subtests |
| `npm run test:worker` | BLOCKED, helper tests passed but Worker smoke test could not connect because Wrangler was not running |
| Fresh local D1 migration with Wrangler | BLOCKED, `listen EPERM: operation not permitted 127.0.0.1` while applying migrations |
| `curl http://127.0.0.1:8788/api/health` | BLOCKED, local socket access denied |
| `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/` | INTERRUPTED after the sandboxed run hung without producing results; no pass is claimed |
| Protected SQLite SHA-256 before / after | PASS, unchanged: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9` |

Modified in this runtime follow-up: `package.json`, `src/mutations.ts`, `src/services.ts`, `src/studio.ts`, `tests/worker-smoke.test.mjs`, and new `tests/mutations.test.mjs`. Documentation updated: this file and `PRE_PHASE_6_ACCEPTANCE_MATRIX.md`. No commit, deployment, remote database operation, or protected database write was made.

| Check | Result |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npm --prefix Godson run build` | PASS |
| `Siddharth/.venv/bin/python -m py_compile Siddharth/app/identity.py Anushree/conftest.py Anushree/test_worker_auth_compat.py` | PASS |
| `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/` | PASS, 332 tests |
| `npm run test:worker` on local Wrangler + isolated D1 | PASS, 9 tests |
| `npx wrangler deploy --dry-run` | PASS; no deploy occurred |
| Local D1 migrations 0001–0006 | PASS on disposable `/tmp/briefready-audit-local-d1-v5` only |
| `git diff --check` | PASS |
| Protected SQLite hash before / after | PASS; identical: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9` |

The Python run required execution outside the restricted sandbox because AnyIO's blocking portal cannot be awakened from the sandboxed process. All database and source-file tests used temporary paths.

## Work still unverified

- Real-browser acceptance across the full 20-journey checklist.
- Fresh cross-backend parity metrics for intelligence, planning, exports, readiness, traceability, and artifacts.
- Full Worker role-by-operation and cross-project endpoint matrix beyond the targeted cases in `tests/worker-smoke.test.mjs`.
- D1 failure injection for every mutation family; local migration success does not cover all rollback permutations.
- Production CPU, D1 quota, storage, and concurrency behavior on the actual Workers Free account.
- Existing remote D1 schema state and the operational result of applying migrations 0005–0006 remotely.

No production deployment, remote migration, Git mutation, credential transfer, or paid service call was performed. Do not describe the current checkout as deployed or fully accepted for Phase 6.
