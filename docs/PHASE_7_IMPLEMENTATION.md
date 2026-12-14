# Phase 7 implementation

## Status

Phase 7 backend foundations are implemented locally, but Phase 7 is **not release-ready**. Organization, authorization, session, recovery, CSRF, and audit paths have code and local regression coverage. A bounded workspace export and offline staged restore CLI now exist, with a local round-trip regression. The isolated React recovery console and security journeys have local fixture coverage; see the acceptance matrix and backup/restore gate. No enterprise-compliance claim is made.

## Additive schema

- `0010_organizations.sql`: organization, organization membership/invitation tables and project organization assignment. Existing projects are isolated into one legacy organization each; projects without a valid owner are quarantined. Existing project grants remain project-scoped. A trigger rejects future NULL organization assignments.
- `0011_security_recovery_audit.sql`: session metadata and security version, durable auth throttles, digest-only recovery codes, append-only audit/security events.
- `0012_semantic_budget_reservations.sql`: unique account/project semantic-run reservation records with a scope/time index.
- `0013_phase7_security_and_backup.sql`: invitation provenance, organization generation counter and change triggers, backup-run bookkeeping, and removal of organization memberships that migration 0010 inferred from invitations. This adds backup snapshot groundwork only; it does not implement export or restore.
- `0014_workspace_generation_coverage.sql`: generation triggers for the additional durable project/source/history/document/semantic tables in the backup allowlist.
- `0015_backup_paging.sql`: backup page cursor state.
- `0016_restore_identity_intents.sql`: preserves archived member-role intent without granting membership during restore.
- Phase 6 adds `0008_semantic_run_vectors.sql` and `0009_semantic_evidence_generation.sql`.

Migrations 0001–0007 were not edited. The migrations were applied to a disposable local D1; no production or remote migration was run.

## Implemented service behavior

- Project authorization joins project membership, organization membership, organization lifecycle, and a live session. Organization administration alone does not grant project content access. Revoked organization membership blocks old project grants.
- New signed-in projects default to an idempotent personal workspace; team selection is validated against the authenticated user's membership. Local anonymous projects receive isolated local organizations. Quarantined projects are inaccessible.
- Organization create, invitation, join, membership role change/removal, scoped project listing, member listing, and paginated audit routes are available. Owner/admin/member capabilities are checked; removing/demoting the last owner is rejected. Team and personal-workspace project invitations require current organization membership, except the documented, narrowly-scoped legacy personal project flow.
- Unsafe API requests require a same-origin `Origin`; cookie-authenticated writes require a session-bound HMAC CSRF token. Tokens are returned no-store and held in memory by the frontend request helper. Missing CSRF secret fails closed.
- Sessions have idle and absolute expiry, a session ID, security-version binding, list/revoke/revoke-others routes, and password-change rotation. Recovery codes are one-time random codes; only digests are stored. Password reset rate limits and atomically consumes the code batch and revokes old sessions.
- Organization actions and project saves append audit records with bounded details. Security events record authentication/recovery outcomes without storing passwords or raw recovery codes.
- The account/library UI includes session and recovery controls, organization selection/creation/invite/join, member role/removal controls, project listing, and recent audit events. Organization member/audit requests are isolated, and project invitation join remains distinct from organization invitation join.
- Workspace export: `/src/backups.ts` implements bounded organization pages, Owner reauthentication, all-project Owner permission checks, HMAC cursors, page hashes, generation pinning and manifest finalization; the library UI verifies archive integrity before download. See `docs/PHASE_7_BACKUP_RESTORE.md` for caps and exclusions.
- Offline restore: `scripts/restore_workspace.py` validates a JSONL archive and imports it only into a dedicated stopped local D1 in `/tmp`; `scripts/activate_workspace_restore.py` performs explicit guarded activation. The separate loopback-only React recovery console calls these same functions. The hosted Worker exposes no restore endpoint.

## Deliberate exclusions

GitHub/Jira integrations are Phase 8 and not implemented. No paid resources, new remote infrastructure, live AI calls, migrations on remote databases, or deployment occurred. The protected Python SQLite file is not used as a fixture or migration target.

## Local verification and residual scope

The test matrix lists the exact executed journeys. The browser used a pre-provisioned disposable destination, two separate browser contexts and an actual downloaded archive. Recovery remains isolated to stopped local D1 instances. See the runbook for explicit activation, rejection and interrupted-job behavior.

Existing organization projects still require explicit project membership. Studio activity, artifacts, citations, comparisons, comments and precedence changes now use guarded batches. Project saves carry the actor through work, assistant and approval paths. Server extraction is prepared before the upload transaction. Retry and client extraction verify source, version, state and authorization before writing.

Rollout still requires independent labels, operator review of legacy ownership, retention policy and deployed resource testing. Production restore is disabled.

The [acceptance matrix](PHASE_7_ACCEPTANCE_MATRIX.md) records local route coverage and D1 measurements. The [recovery runbook](PHASE_7_BACKUP_RESTORE.md) describes the required staging digest and the artifact history checks.

## Phase 8 adapter seam

Future integrations should take an organization and project scope, check the caller's project capability, reference an approved requirement revision, accept an idempotency key, map an external identity, and append an audit event. This work does not implement OAuth, webhooks, issue creation, credentials, or provider calls.
