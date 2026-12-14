# Phase 7 local acceptance

| Gate | Evidence | Scope |
|---|---|---|
| Authentication and integrity | PASS locally | Chrome signup, session list, issuance, sign-out, reset, sign-in and replay. Worker tests cover Origin, bad or missing CSRF, stale token after password change, idle/absolute expiry and account version. Chrome raw upload returned 403 then 201 with valid CSRF. |
| Tenant isolation | PASS for fixtures | Two real accounts exercise invitations, switching, admin promotion, removal, guest denial, stale invitation and rejoin. Concurrent self-demotions leave one Owner and one success audit event. |
| Foreign identifiers | PASS for listed routes | Worker tests cover sources, versions, extractions, segments, drift, work versions, diff and export. Miniflare checks organization members/projects/audit/invite, history, snapshot, findings list, sources, traceability, artifact export, notification receipt, assistant POST, team invite, analysis latest/start/step/cancel and comparison review. Assertions include unchanged revision, review, invitation, notice and audit data. |
| Audit | PASS for fixtures | Project-scoped access, pagination, actor attribution, note redaction, append-only triggers, artifact export, membership race and injected rollback. No claim of independent coverage of every write. |
| Backup | PASS for fixtures | Bounded Owner-only export, reauthentication, signed cursor, previous-page replay without double counting, second-session refusal, role loss, stale generation, Unicode bytes and digest verification. |
| Recovery | PASS for fixtures | Browser staging, refresh, negative permission test, activation, replay and revoked session. SQL checks cover source segments, rekeyed artifact references, AI disabled, foreign keys, successful analysis, semantic review links, preserved decisions and role intents. Offline tests reject corrupted or hostile records and silently skipped inserts. |
| Upgrade | PASS for fixtures | Seeded 0007 and 0009 to 0016, legacy owner reconciliation, quarantine, source and work history, semantic reviews, foreign keys. |
| Controlled semantic lifecycle | PASS for fixtures | Real D1 BLOBs, 5,000 cached rows, reversed provider order, foreign, missing and duplicate output, provider failure, stale evidence, model and consent changes, cancellation, lease expiry, revocation and concurrent rolling limits. Separate Chrome hook checks network interruption, explicit resume, stale refresh and late response handling. |
| Human quality and deployed capacity | BLOCKED | No adjudicated held-out dataset or authorized live inference. Local measurements cannot establish deployed CPU or provider eligibility. |
| Hosted recovery, production migration and Phase 8 | Out of scope | Disabled or untouched. |

## Reproduction

Use installed dependencies and a local Chrome executable. The browser test starts its own disposable Worker. All provider replacements exist only inside tests.

```sh
npm run build
npm --prefix Godson run build
npm run test:phase7:upgrade
npm run test:phase7:semantic
npm run test:phase7:restore
npm run test:phase7:browser
npm run test:phase7:analysis-browser
npm run test:phase7:worker
GROQ_API_KEY='' Siddharth/.venv/bin/python -B -m pytest -q -p no:cacheprovider Anushree/
```

The Worker runner creates a local-only config with a random CSRF secret, disposable persistence, ephemeral port and no inference bindings. Fixture changes use a local SQLite transaction in that directory. Each smoke request uses a fresh connection to avoid reusing a socket closed during synchronous offline drills. Mutations are never retried.

## Access and resource evidence

The [route review](PHASE_7_ROUTES.md) covers 95 literal templates. The suite checked 88 anonymous denials, 80 foreign-resource denials, 52 invalid origins and 49 missing CSRF tokens. Signup, signin and recovery reset use credentials. Health, metadata, session lookup and signout have separate public behavior. The before/after database fingerprint excludes sessions, rate limits, security events and the embedding cache. Two simultaneous revocations of the same session produced one success, one security event and an unusable session.

Across 115 instrumented local handler requests the median elapsed time was 21 ms and maximum 157 ms. Per-request maxima were 18 D1 calls and 35 submitted statements counting batch members separately. This sample excludes the direct access matrix and is neither CPU time nor a bound on production traffic. The export fixture split two 60,000-character events across pages, rejected a single oversized serialized event with HTTP 413, refused finalization and preserved the source events after cancellation.
