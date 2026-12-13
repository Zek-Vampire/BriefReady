# Phase 7 security model

## Tenant and capability boundaries

- A project is assigned to one organization. Organization IDs from request bodies are not authorization; project creation verifies current organization membership. V1 has no organization move route.
- Every shared project read/write requires an authenticated current session, active non-quarantined organization membership, and the user's explicit project membership. Organization Owner/Admin does not imply access to project content. Project roles continue to determine project capabilities.
- Foreign or unavailable project resources use non-disclosing not-found responses where protected routes resolve project identity.
- Org Owner manages org membership and ownership; Admin can manage ordinary membership but cannot grant another Owner. Members receive only assigned project roles. Last-owner removal/demotion is rejected. Revoked org membership immediately blocks old project membership grants.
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

- Audit and security records are append-only at the database layer. API listing is tenant-scoped and paginated. Current event details are intended to avoid secrets and include bounded role/revision metadata.
- Passwords, raw session cookies, raw recovery codes, provider secrets and CSRF tokens must never enter audit details or backups.
- Audit implementation and retention remain incomplete operationally: event coverage and redaction have not been audited across every mutation path, and no export/restore exists.

## Threats and residual controls

Shared deployment still needs browser-level CSRF, permission-revocation, recovery and tenant-leakage acceptance. Production migration must first reconcile legacy rows and manually review quarantined projects. No compliance certification or enterprise security assurance is claimed. GitHub/Jira credentials and callbacks are outside this phase.
