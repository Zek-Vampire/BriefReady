# BriefReady Stabilization — Final Engineering Report

**Date:** 2026-12-13
**Starting revision:** `e94a94885ac69ad401441879365cbd6b166ca152`
**Deployment status:** No deployment or remote migration was performed.
**Git status:** Changes remain uncommitted, as requested.

## What changed

### Authentication and authorization

- `src/crypto.ts`, `Siddharth/app/identity.py`, `src/index.ts`: New scrypt records identify algorithm/version/work factor/salt/digest. Existing Python scrypt and the previous Worker PBKDF2 format are verified and upgraded on successful login. Signup plus session creation is atomic. Cookie writes require a complete same-origin check. Rate limit maps have bounded entry counts and expiry windows.
- `src/work.ts`, `src/index.ts`, `src/sources.ts`, `src/studio.ts`: Consequential operations use explicit server-side capability checks. Descendant records are resolved through project ownership before reads or writes.
- `Anushree/conftest.py`: Tests model browser-supplied Origin headers and isolate module-level limiter state between cases. This keeps the strict application check intact while making synthetic TestClient requests representative.

### Persistence, requirements, sources, and artifacts

- `src/mutations.ts`, `src/services.ts`, `src/work.ts`, `src/index.ts`, `src/studio.ts`, `src/sources.ts`, `src/storage.ts`, `src/util.ts`: Added D1 precondition assertions and atomic/version-guarded writes across project creation, revisions, analyses/findings, sources, citations, membership and artifact review.
- `migrations/0005_atomic_mutations_and_documents.sql`, `migrations/0006_project_repairs.sql`: Additive schema for mutation assertions, document storage, and audited legacy repairs. Applied only to temporary local D1 in this task.
- `src/services.ts`: Ordinary reads no longer reconstruct requirement identities or infer confirmation. Legacy recovery is explicit, versioned and auditable.
- `src/studio.ts`: Pending refinements preserve the approved answer until exact revision approval. Reviewed artifact versions remain immutable; edits and regeneration produce drafts that need review.
- `src/sources.ts`, `src/studio.ts`: Evidence and citations are resolved to exact project/source/version/extraction/segment relationships and verified against exact quotation offsets.
- `src/index.ts`, `tests/worker-smoke.test.mjs`: Assistant suggestions now offer three remaining categories, preserve the order shown to the user, and answer a selection with concrete guidance for every selected category. Suggestions are not recorded as project approvals.

### Regression coverage

- `tests/worker-smoke.test.mjs`: Expanded Worker coverage for malformed JSON, auth/origin, membership, optimistic updates, exact requirement revision settlement, role checks, finding/analysis persistence, extraction provenance, exact citations, source version allocation, cross-project isolation, artifact lifecycle, and assistant category selection.
- `Anushree/test_worker_auth_compat.py`: Covers previous Worker PBKDF2 hash upgrade and legacy scrypt compatibility.

## Verification performed

| Command / action | Result |
|---|---|
| `npx tsc --noEmit` | PASS |
| `npm --prefix Godson run build` | PASS |
| `Siddharth/.venv/bin/python -m py_compile Siddharth/app/identity.py Anushree/conftest.py Anushree/test_worker_auth_compat.py` | PASS |
| `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/` | PASS, 332 passed |
| `npm run test:worker` with `BRIEFREADY_TEST_URL=http://127.0.0.1:8788` and disposable local D1 | PASS, 9 passed |
| `npx wrangler deploy --dry-run` | PASS, 9 assets, 370.84 KiB; dry run exited without deployment |
| Local migrations 0001–0006 | PASS on `/tmp/briefready-audit-local-d1-v5` |
| `git diff --check` | PASS |
| Protected DB hash before / after | PASS, unchanged: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9` |

Python testing required execution outside the restricted sandbox because its AnyIO blocking portal could not be awakened within the sandbox. Test databases and source files were temporary. The initial Python failures were caused by missing browser Origin headers in TestClient and synthetic-IP limiter state leaking between tests; the harness was corrected without relaxing server checks.

## Acceptance not established

See [PRE_PHASE_6_ACCEPTANCE_MATRIX.md](PRE_PHASE_6_ACCEPTANCE_MATRIX.md). In particular, no real-browser journeys, broad cross-backend precision/recall/F1, complete role-by-operation matrix, comprehensive D1 failure injection, or production CPU/quota measurement was performed. The current work is not a Phase 6 acceptance sign-off.

Cloudflare's current documentation reports 10 ms CPU and 128 MB memory limits for Workers Free. The current Wrangler compatibility date enables Node compatibility by default, and Cloudflare documents the supported `node:crypto` APIs. This does not prove that the scrypt workload fits the production CPU limit: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Node.js crypto](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/), [compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/).

## Manual release and rollback procedure

These are instructions only; none of these production commands ran in this task.

1. Review the currently applied remote migrations and back up the existing D1 data using the team's normal protected backup process.
2. Confirm the additive migrations 0005 and 0006 are pending, then apply only those numbered migrations:

   ```bash
   npx wrangler d1 migrations list briefready-db --remote
   npx wrangler d1 migrations apply briefready-db --remote
   ```

3. Rebuild and validate, then deploy the existing Worker:

   ```bash
   npx tsc --noEmit
   npm --prefix Godson run build
   npx wrangler deploy --dry-run
   npx wrangler deploy
   ```

4. Verify the deployed health route, account signup/signin, project update after approving exactly one decision, assistant suggestion selection, source/citation ownership, and artifact re-review. Measure authentication CPU and D1 quotas on the actual Free plan.
5. If the Worker behavior regresses, inspect known-good versions and roll back the Worker code:

   ```bash
   npx wrangler versions list --name briefready
   npx wrangler rollback <known-good-version-id> --name briefready
   ```

   A Worker rollback does not reverse D1 state. Migrations 0005 and 0006 are additive; do not delete their tables as part of a code rollback. Confirm compatibility of the selected old Worker with the additive schema first. See Cloudflare's [rollback documentation](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/).

## Modified and added files

- `Anushree/conftest.py`
- `Anushree/requirements.txt`
- `Anushree/test_worker_auth_compat.py`
- `Siddharth/app/identity.py`
- `src/crypto.ts`, `src/index.ts`, `src/mutations.ts`, `src/node-crypto.d.ts`, `src/services.ts`, `src/sources.ts`, `src/storage.ts`, `src/studio.ts`, `src/util.ts`, `src/work.ts`
- `tests/worker-smoke.test.mjs`
- `migrations/0005_atomic_mutations_and_documents.sql`, `migrations/0006_project_repairs.sql`
- `docs/PRE_PHASE_6_BASELINE.md`, `docs/PRE_PHASE_6_DEFECT_REGISTER.md`, `docs/PRE_PHASE_6_PROGRESS.md`, `docs/PRE_PHASE_6_FINAL_REPORT.md`, `docs/PRE_PHASE_6_ACCEPTANCE_MATRIX.md`, `docs/WORKER_API_PARITY.md`, `docs/CLOUDFLARE_DEPLOYMENT.md`

No Git index changes, commit, push, remote migration, production deployment, or paid service call was made.
