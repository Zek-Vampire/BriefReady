# Phase 7 security model

## Tenant and capability boundaries

- A project is assigned to one organization. Organization IDs from request bodies are not authorization; project creation verifies current organization membership. V1 has no organization move route.
- Every shared project read/write requires an authenticated current session, active non-quarantined organization membership, and the user's explicit project membership. Organization Owner/Admin does not imply access to project content. Project roles continue to determine project capabilities.
- Foreign or unavailable project resources use non-disclosing not-found responses where protected routes resolve project identity.
- Org Owner manages org membership and ownership; Admin can manage ordinary membership but cannot grant another Owner. Members receive only assigned project roles. Last-owner removal/demotion is rejected. Revoked org membership immediately blocks old project membership grants.
- Accepting a team or personal-workspace project invite requires an active membership in that project's organization. The only implicit organization membership compatibility path is the isolated legacy `legacy:<project-token>` personal workspace; invitation provenance and inviter authority are checked.
- Existing ownerless projects are assigned to quarantine by migration and have no automatic owner. They need reviewed recovery outside ordinary user access.

## Authentication and recovery

- Sessions use a random cookie token whose digest is stored. Session IDs are non-secret identifiers. Sessions bind to the user's security version, enforce absolute and idle expiry, and support individual and other-session revocation.
- Password changes and recovery increment the security version and invalidate old sessions. Recovery codes are random, one-time, digest-only, replaced as a batch, and consumed atomically with reset. Rate limits are durable.
- Recovery issuance requires recent password verification. Recovery reset returns the same generic response for valid and invalid account/code combinations.

## Request integrity

- Unsafe `/api/*` calls require exact same-origin `Origin` validation. Cookie-authenticated writes also require an HMAC token bound to the session digest and secret. Tokens are no-store and are not persisted in browser storage. A missing server secret rejects writes.
- Raw uploads use the shared request integrity policy. The frontend obtains CSRF tokens in memory before writes.
- HTTPS responses set HSTS; sensitive API responses are no-store.

## Audit and data handling

- Audit and security records are append-only at the database layer. API listing is tenant-scoped and paginated. The centralized builder bounds allowed details, but action coverage and redaction are not yet complete.
- Passwords, raw session cookies, raw recovery codes, provider secrets and CSRF tokens must never enter audit details or backups.
- The local recovery console binds to 127.0.0.1 on an ephemeral port, checks Host and Origin, and accepts bounded JSON. A valid destination session and personal workspace Owner grant are checked again under the database write lock. Stage and activation each require password confirmation and a session-bound token tied to the archive checksum. The console expires after 15 minutes and locks after five failed password checks. Stop the Worker before opening it. Use an isolated browser profile and a trusted local machine because cookies are shared across ports on the same host.
- The deployment-wide semantic ceiling is 20 starts per rolling day, counting the existing per-project reservations exactly once. The existing project and account limits are 5 and 20. These are application safety limits. They do not guarantee provider cost or quota eligibility. Each run has at most 200 statements, 500 candidates and 64 classifications. An expired lease cannot commit either success or failure. A run idle for a day transitions to stale on its next step.

Sign-in rechecks the password hash and security version at session creation. Revocation checks the exact target digest in the write transaction. Activity updates require a still-active session. Expired-session cleanup deletes at most 100 rows per authentication request. Throttled recovery exits before password hashing. The UI clears sensitive inputs during backup and password operations and hides previously displayed recovery codes when closing settings or changing passwords.

See the [route inventory](PHASE_7_ROUTES.md) for the distinction between audit entries, security events, operational state and previews.

## Measurements and remaining checks

Five local Node scrypt samples with N=32768, r=8, p=1 and a 64-byte key consumed 217.720, 159.194, 132.067, 121.453 and 127.621 ms process CPU. Median 132.067 ms. No password settings were weakened. These are local measurements. Worker CPU and provider free-tier eligibility still require independent deployment evidence.

The application guards and tests do not establish compliance, an audit retention policy or tamper resistance against database operators. Review legacy quarantine ownership before production migration.
