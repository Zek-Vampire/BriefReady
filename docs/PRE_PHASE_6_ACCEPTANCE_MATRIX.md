# Pre-Phase 6 Acceptance Matrix

**Date:** 2026-12-13
**Meaning:** PASS is backed by an executed check. BLOCKED means some required coverage was not executed; it is not a pass.

| Gate | Status | Evidence / remaining work |
|---|---|---|
| G01 Cross-project access | BLOCKED | Worker test denies cross-project source text, extraction history/segments, drift, and artifact versions/diff/export. Remaining object families need coverage. |
| G02 Role and capability tests | BLOCKED | Worker tests editor/reviewer/viewer restrictions and invitation binding. Full operation matrix not executed. |
| G03 Secure auth and sessions | BLOCKED | Worker auth, origin rejection, cookie, signup/signin/signout and legacy hash-upgrade checks pass. Session expiry, enumeration/timing, and production abuse controls not fully measured. |
| G04 Atomic mutation/failure injection | BLOCKED | D1 optimistic revision, concurrent finding review, atomic source versions and Python rollback tests pass. Failure injection across all D1 writes remains. |
| G05 Requirement revision integrity | PASS | Worker tests pending preservation, wording mismatch rejection, replacement/supersession, rejection, exact approval; Python stale, role, placeholder and rollback cases pass. |
| G06 Approved artifact immutability | PASS | Worker test verifies approved version retained, edit creates draft, re-review, re-approval, and regeneration to draft. |
| G07 Citation/historical evidence integrity | PASS | Worker exact quote citation accepted and forged quote rejected; Python suite validates historical citation and offset cases. |
| G08 Source lifecycle | BLOCKED | Worker extraction provenance and concurrent version allocation pass; Python retry/head-preservation cases pass. Full promotion/removal/quota matrix remains. |
| G09 Intelligence response contracts | BLOCKED | Worker deterministic analysis persistence and finding review pass. Provider/semantic contract matrix remains. |
| G10 Semantic findings integration | BLOCKED | Semantic provider outputs were not run against evaluation fixtures. |
| G11 Cross-backend parity metrics | BLOCKED | No fresh precision, recall, F1, or broad fixture-diff run was produced. |
| G12 Scheduling mathematics | BLOCKED | Python suite passes existing cases; Worker PERT/CPM/resource-scheduling parity was not run. |
| G13 Technical artifact/OpenAPI | BLOCKED | Artifact lifecycle passes; full OpenAPI validation and artifact-kind comparison were not run. |
| G14 Traceability/readiness | BLOCKED | Python tests pass selected traceability/readiness cases. Full Worker contract and invalidation matrix remains. |
| G15 Export validation | BLOCKED | Cross-project export access is denied. Unicode, CSV safety, DOCX/PDF and OpenAPI export validation was not run. |
| G16 Collaboration/notifications | BLOCKED | Python collaboration and notification tests pass. Equivalent Worker comment/change-request/notification matrix remains. |
| G17 Python regression suite | PASS | `Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/` — 332 passed. |
| G18 Worker regression suite | PASS | `npm run test:worker` against local Wrangler/D1 — 9 passed, 0 failed. |
| G19 Frontend production build | PASS | `npm --prefix Godson run build` completed successfully. |
| G20 Browser acceptance journeys | BLOCKED | Real-browser 20-journey checklist was not executed. |
| G21 Local D1 migrations | PASS | Migrations 0001–0006 applied and Worker tests ran on disposable local D1 only. |
| G22 Wrangler deployment dry run | PASS | `npx wrangler deploy --dry-run` exited successfully; no upload/deployment occurred. |
| G23 Protected SQLite unchanged | PASS | SHA-256 before and after: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9`. |
| G24 No paid services required | PASS | No paid provider or Cloudflare service was activated or called by automated checks. |
| G25 Documentation accuracy | PASS | Baseline, defect register, progress, final report, API parity and deployment docs report actual results and blockers. |

## Critical repair follow-up — 2026-12-13

The entries below supersede the earlier runtime PASS labels for affected areas until the updated Worker smoke suite runs successfully. That run was attempted, but Wrangler could not start because this execution environment returned `uv_interface_addresses returned Unknown system error 1` while initializing its local server.

| Repair | Status | Evidence / remaining work |
|---|---|---|
| Explicit requirement revision settlement | BLOCKED | Exact pending revision is required for approval; generic confirmation, stakeholder confirmation, split, and restore paths are guarded. `npm run build` passes; Worker runtime regression not rerun. |
| Transaction-time authorization | BLOCKED | Added session, role and membership predicates to changed work, artifact review/edit, source upload/archive, citation, and invitation acceptance writes. Full capability matrix and concurrent revoke test remain. |
| Historical document evidence and traceability | BLOCKED | Added canonical project/source/version/extraction/segment resolver and fixed nested work-item body projection. Worker evidence fixtures not rerun. |
| Artifact basis freshness | BLOCKED | Added schema-2 requirement and source/extraction/input basis plus transaction-time basis predicates at approval. D1 race fixtures not rerun. |
| Invitation acceptance race | BLOCKED | Acceptance is atomic with role/expiry/session checks; concurrent-acceptance smoke case added but not run. |
| Upload cleanup race | BLOCKED | Failure cleanup no longer deletes adopted bytes; reuse validates full reconstructed content. D1 failure injection and concurrency checks remain. |
| Updated Worker smoke suite | BLOCKED | `npm run test:worker` could not connect because Wrangler did not start; earlier 9-test pass is only baseline evidence. |

## Runtime-fix follow-up — 2026-12-13

| Check | Status | Actual evidence |
|---|---|---|
| Invitation acceptance test contract | BLOCKED | Test updated to `/studio`, signup `{ id, handle }`, one 200 plus one 404/409, one persisted membership, replay rejection, and foreign invitee rejection. The Worker test could not run because local Wrangler startup was blocked. |
| Independent D1 assertions | PARTIAL | Added three helper regression subtests for successful cleanup, false second assertion rollback, and later-statement failure rollback. They pass against a transactional D1 mock; the actual D1 batch path remains unverified. |
| Artifact approval query depth | BLOCKED | Artifact approval now sends each existing authorization, requirement, source/extraction, linked-version, and replacement guard as an independent assertion. Actual fixture could not run because Wrangler migration startup failed with `listen EPERM` on `127.0.0.1`. |
| Worker TypeScript build | PASS | `npm run build` completed successfully. |
| Frontend production build | PASS | `npm --prefix Godson run build` completed successfully. |
| Worker smoke suite | BLOCKED | `npm run test:worker` reported the helper tests passing and Worker smoke test failing because no local Worker could start. |
| Python suite | BLOCKED | Sandboxed pytest invocation hung and was interrupted before results; no pass is claimed for this follow-up. |
| Protected SQLite unchanged | PASS | Before and after hash: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9`. |

## Production-only measurements

Cloudflare Workers Free documents a 10 ms CPU limit and 128 MB memory limit. Local tests cannot establish that scrypt login, large project serialization, document processing, or analysis fit the deployed CPU budget. Measure those against the real Worker before rollout. The current compatibility date enables Node compatibility by default; Cloudflare documents `node:crypto` support. References: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Node.js crypto API](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/), [compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/).
