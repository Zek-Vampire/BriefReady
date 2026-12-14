# Phase 7 local handoff

The isolated recovery workflow runs locally. Hosted restore remains disabled. Release approval is open. See [acceptance evidence](PHASE_7_ACCEPTANCE_MATRIX.md), [security model](PHASE_7_SECURITY_MODEL.md) and [the recovery runbook](PHASE_7_BACKUP_RESTORE.md).

## Verified locally

- Worker TypeScript and React TypeScript/Vite production builds passed. The sequential Worker suite passed 21 tests with zero skipped. The two upgrade fixtures passed from versions 0007 and 0009 through 0016.
- Eighteen offline recovery tests passed. Two separate Chrome journeys covered the application with a real local Worker and the analysis hook with controlled responses. A separate Miniflare integration exercised the real semantic handlers and D1 with fixture providers.
- All 334 Anushree tests passed in 19.85 seconds, including the evaluator tests. The sandboxed run stalled in the TestClient event loop. A local run with socket access and temporary databases completed.
- The Chrome drill restored 25 records, 11,897 decoded bytes, an uploaded file and artifact basis. The verified snapshot was 15.940 seconds old at simulated loss. Recovery through activation checks took 1.791 seconds on a pre-provisioned destination. These are fixture measurements only.
- The protected database SHA-256 remained 7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9. No remote D1, live AI, deployment, commit or push was used.
- The [route review](PHASE_7_ROUTES.md) matches 95 registrations. Access checks, concurrent revocation, oversized export rejection and a 100-project offline restore passed. See the acceptance matrix for measurement boundaries.

## Remaining gates

- Independent humans must freeze and adjudicate at least 200 held-out pairs. No labels, accuracy numbers or live-provider results were manufactured.
- Production owner reconciliation, deployed CPU, memory, D1 and aggregate provider usage require separate authorization. The local scrypt measurements warrant particular attention before rollout.
- The tests exercise representative capabilities and deterministic races. They cannot certify every route/resource combination, arbitrary legacy JSON formats, crash recovery at every write, or production audit retention. The offline console uses one SQLite transaction per stage with bounded insert batches. It has no in-place restore, remote write path or incremental partial-import cursor. Interrupted uncommitted work rolls back. Committed staging is resumable.

## File inventory

- Anushree/compiler.ts
- Godson/Account.tsx
- Godson/ProjectLibrary.tsx
- Godson/studio.tsx
- Godson/useProject.ts
- docs/PHASE_6_REPAIR_REPORT.md
- docs/PHASE_7_ACCEPTANCE_MATRIX.md
- docs/PHASE_7_BACKUP_RESTORE.md
- docs/PHASE_7_IMPLEMENTATION.md
- docs/PHASE_7_PROGRESS.md
- docs/PHASE_7_SECURITY_MODEL.md
- package-lock.json
- package.json
- src/index.ts
- src/mutation-auth.ts
- src/services.ts
- src/sources.ts
- src/storage.ts
- src/studio.ts
- src/work.ts
- tests/worker-smoke.test.mjs
- Godson/RestoreConsole.tsx
- Godson/api.ts
- Godson/restore.css
- migrations/0013_phase7_security_and_backup.sql
- migrations/0014_workspace_generation_coverage.sql
- migrations/0015_backup_paging.sql
- migrations/0016_restore_identity_intents.sql
- scripts/activate_workspace_restore.py
- scripts/export_semantic_predictions.py
- scripts/local_restore.py
- scripts/restore_workspace.py
- src/audit.ts
- src/backups.ts
- tests/analysis-browser.mjs
- tests/migration-upgrade-smoke.test.mjs
- tests/phase7-browser.mjs
- tests/semantic-lifecycle.test.mjs
- tests/test_restore_workspace.py
- docs/PHASE_7_ROUTES.md
- tests/phase7-metrics.mjs
- tests/phase7-routes.mjs
- tests/phase7-worker.mjs
