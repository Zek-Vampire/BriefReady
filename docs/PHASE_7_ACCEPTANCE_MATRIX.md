# Phase 7 acceptance matrix

| Gate | Status | Evidence / remaining work |
|---|---|---|
| Additive migration files 0010–0012 parse and apply to fresh local D1 | PASS | Wrangler local migration run applied 0001–0012 successfully to `/tmp/briefready-audit-local-d1-phase7-final`; `PRAGMA foreign_key_check` returned no rows and zero projects had NULL `organization_id`. |
| Seeded upgrade, reconciliation counts, ownerless quarantine and foreign-key audit | BLOCKED | Fresh database only; run seeded pre-0010 legacy fixtures and reconcile users, projects, invitations, memberships, semantic history and `foreign_key_check`. |
| Organization separation and last-owner protection | PASS | Worker regression creates a team, invites/joins, verifies org membership does not grant project access, promotes/removes members and rejects removal of final owner. |
| Every foreign project/resource ID matrix and concurrent role revocation | BLOCKED | Only representative project read and org role transitions covered. Add route-wide resource matrix and race tests. |
| Session idle/absolute expiry, listing, revocation, password rotation, recovery replay | PARTIAL | Backend routes/UI implemented; full automated API and browser lifecycle matrix not run. |
| Same-origin and session-bound CSRF for writes and upload | PARTIAL | Missing token and bad/missing Origin checks pass; upload, stale token, all mutation paths and browser behavior remain unverified. |
| Durable throttles and atomic semantic run budgets | PARTIAL | Implemented with transactional reservation. Dedicated simultaneous-request budget test and boundary/expiry tests remain. |
| Audit redaction, immutability, pagination and atomicity | PARTIAL | Append-only triggers and organization route exist; complete action coverage, paging boundary and redaction assertions remain. |
| Backup manifest, checksums, bounded archive, isolated restore and failed restore isolation | BLOCKED | No archive/export/restore implementation or round-trip evidence. |
| Organization, security, recovery and restore frontend journeys | BLOCKED | Builds pass. No browser acceptance; member role management and backup workflow are incomplete. |
| Local Worker and frontend builds | PASS | `npm run build`; `npm --prefix Godson run build`. |
| Sequential Worker regression suite | PASS | `npm run test:worker`: 20 passed, 0 failed, 0 skipped on disposable local D1. |
| Protected Python database integrity | PASS | SHA-256 before and after work: `7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9`. |
| Production migrations, deployment, paid services, remote D1 changes | N/A | Explicitly out of scope and not performed. |
| Independent semantic quality, provider eligibility and deployed quota/CPU | BLOCKED | Requires human labels and separate operator authorization for live/deployed measurements. |
| GitHub/Jira integrations | N/A | Phase 8; excluded by the prompt. |

## Reproduction commands

```sh
npm run build
npm --prefix Godson run build
npm run test:worker
Siddharth/.venv/bin/python -m pytest -q -p no:cacheprovider Anushree/test_evaluate_semantic_phase6.py
```

The Worker tests must run sequentially against one local Worker and a dedicated disposable D1 persistence path. Do not point these commands at production, remote D1, or the protected SQLite database.
