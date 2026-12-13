# Phase 7 implementation

## Status

Phase 7 backend foundations are implemented locally, but Phase 7 is **not release-ready**. Organization, authorization, session, recovery, CSRF, and audit paths have code and local regression coverage. A real archive export/restore workflow and browser acceptance are missing; see the acceptance matrix and backup/restore gate. No enterprise-compliance claim is made.

## Additive schema

- `0010_organizations.sql`: organization, organization membership/invitation tables and project organization assignment. Existing projects are isolated into one legacy organization each; projects without a valid owner are quarantined. Existing project grants remain project-scoped. A trigger rejects future NULL organization assignments.
- `0011_security_recovery_audit.sql`: session metadata and security version, durable auth throttles, digest-only recovery codes, append-only audit/security events.
- `0012_semantic_budget_reservations.sql`: unique account/project semantic-run reservation records with a scope/time index.
- Phase 6 adds `0008_semantic_run_vectors.sql` and `0009_semantic_evidence_generation.sql`.

Migrations 0001–0007 were not edited. The migrations were applied to a disposable local D1; no production or remote migration was run.

## Implemented service behavior

- Project authorization joins project membership, organization membership, organization lifecycle, and a live session. Organization administration alone does not grant project content access. Revoked organization membership blocks old project grants.
- New signed-in projects default to an idempotent personal workspace; team selection is validated against the authenticated user's membership. Local anonymous projects receive isolated local organizations. Quarantined projects are inaccessible.
- Organization create, invitation, join, membership role change/removal, scoped project listing, member listing, and paginated audit routes are available. Owner/admin/member capabilities are checked; removing/demoting the last owner is rejected. Project invite acceptance adds org and project membership atomically.
- Unsafe API requests require a same-origin `Origin`; cookie-authenticated writes require a session-bound HMAC CSRF token. Tokens are returned no-store and held in memory by the frontend request helper. Missing CSRF secret fails closed.
- Sessions have idle and absolute expiry, a session ID, security-version binding, list/revoke/revoke-others routes, and password-change rotation. Recovery codes are one-time random codes; only digests are stored. Password reset rate limits and atomically consumes the code batch and revokes old sessions.
- Organization actions and project saves append audit records with bounded details. Security events record authentication/recovery outcomes without storing passwords or raw recovery codes.
- The account/library UI includes session and recovery controls, organization selection/creation/invite/join, member listing, project listing, and recent audit events. Team invitation join now calls the organization invitation route separately from project invitations.

## Deliberate exclusions

GitHub/Jira integrations are Phase 8 and not implemented. No paid resources, new remote infrastructure, live AI calls, migrations on remote databases, or deployment occurred. The protected Python SQLite file is not used as a fixture or migration target.

## Known implementation gaps

- There is no implemented bounded archive export/import service, checksum manifest workflow, or isolated restore activation flow. Phase 7 backup/recovery is therefore **BLOCKED**.
- Organization UI supports listing and inviting but not a complete member role/revoke management journey. Loading, errors, permissions and revocation need browser acceptance.
- Audit coverage is not yet proven for every project/source/membership/security mutation, and immutable audit retention/operations are not defined.
- Organization migration has not been exercised against a seeded, representative legacy database. Legacy quarantine ownership must be reviewed by an operator before any production rollout.
- The `/organizations/:id/projects` route intentionally returns only projects to which the member already has a project grant. This policy should be confirmed against product UX before release.
- Recovery, CSRF upload, concurrent membership revocation, and session revocation during active browser navigation have not completed the required browser-level matrix.

## Phase 8 adapter seam

Future integrations should take an organization and project scope, check the caller's project capability, reference an approved requirement revision, accept an idempotency key, map an external identity, and append an audit event. This work does not implement OAuth, webhooks, issue creation, credentials, or provider calls.
