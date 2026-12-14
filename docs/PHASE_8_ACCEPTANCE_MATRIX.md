# Phase 8 local acceptance

Evidence collected against baseline e63458f3b60b9b0bc4f3d07cc0b0c2651e322ab2 with the local changes listed below, schema 18 and 114 registered routes. **PASS LOCALLY** means a sanitized local run with fixtures passed. **PASS LIVE** means a real provider delivery was observed, and no gate has it. **BLOCKED** means the check needs authorization or evidence this task did not have. No fixture result is reported as live. Provider requests ran through an injected Miniflare outbound service. The fixtures use ephemeral RSA keys, synthetic grants, disposable D1 databases and controlled responses. No deployment, app registration or live API request was performed.

| Gate | Result | Evidence and limits |
|---|---|---|
| Schema and tenant access | PASS LOCALLY | A seeded schema 16 project upgraded through 17 to 18 with foreign keys intact. The reviewed inventory covers 114 routes, equal to the registrations in `src`. The route matrix ran an Origin and a CSRF check on every non-GET path, plus an anonymous and a foreign-resource check on every protected path, and confirmed no state change. Four project roles exercised. Callback relay and webhook authentication have separate tests. |
| Credential protection | PASS LOCALLY | AES-GCM with distinct IVs, tampered data, different organization, project, connection, provider, purpose and key ID. Expired, mismatched-session and reused OAuth state rejected. Host, redirect and size limits tested. |
| GitHub App adapter | PASS LOCALLY (fixtures) | PKCE authorization, installation selection, scoped token request, immutable IDs, creation, repository rename, marker lookup and authenticated read. Real GitHub installation permissions and response fields still need verification. |
| Jira adapter | PASS LOCALLY (fixtures) | Scope filtering, metadata, unsupported mandatory field, ADF, changed key, status category, token rotation and revoked grant. Discovery and publishing are exercised through the Worker. |
| Publication and reconciliation | PASS LOCALLY (fixtures) | Rejected draft, merged and pending rows, stale criteria, revision drift and altered preview proof. Concurrent submissions made one provider create. Explicit retry after 429, lost response, failed local link transaction and permission loss before and during send tested. |
| GitHub notification intake | PASS LOCALLY (fixtures) | Exact raw signature and size checked before parse. Signed ping, unsupported event, unrelated issue action, unmapped installation and removed repository acknowledged without domain change. Invalid signature 401, malformed supported payload 422, oversized body 413. Installation suspension pauses every matching connection, and the code has no automatic reactivation path. Duplicate deliveries are no-ops, conflicting digests are 409 and a partial multi-target replay finishes the remaining targets. Job and receipt roll back together. Live redelivery and lifecycle events need provider evidence. |
| Jira registration lifecycle | PASS LOCALLY (fixtures) | Enable, inspect, renew and disable through POST `/integrations/hook` under a reauthenticated project Owner with organization Owner or Admin. Opt-in scope, reconnect hint, five-registration site cap, exact callback/site/destination match, ambiguous or foreign registration, expiry, renewal expiry check, removal after a failed remote delete, uncertainty after a lost response, concurrent renew and disconnect, revoked actor, 429 and timeout tested. |
| Jira receiver | PASS LOCALLY (fixtures); BLOCKED live | Body and header bounds, algorithm allowlist, signature, routing identifier, registration, site, destination, expiry, `matchedWebhookIds`, replay and conflicting delivery tested with an injected signed verifier. Valid irrelevant events acknowledged. Production stays closed: `jiraProfile()` returns no verifier and the endpoint returns 503. Fixture success does not prove Jira authenticity; manual sync stays available. |
| Automatic read-only sync | PASS LOCALLY (fixtures) | Scheduled tick with the flag on and off, no due job, one bounded read, Jira renewal slot, concurrent ticks, shared manual lease, dirty event during a read, stale response, expired lease, role revocation and password change during the provider request, archived tenant, disabled grant, foreign mapping, 429, timeout, invalid provider response, credential rotation race, quota race, terminal failure and renewal fairness. Every background path made zero issue-create calls. |
| UI | PASS LOCALLY (fixtures) | Headless Chrome exercised the production React panel, real Worker, local callback relay, selection, preview, uncertain create, reconciliation, issue link, sync, auto-sync enable and disable, and project switch. It also asserts the scheduler state line. External authorization screen substituted. Restored-mapping, webhook, auto-sync and scheduler controls are rendered from the API; auto-sync toggling is clicked, the others were not. |
| Reconnect after disconnect | PASS LOCALLY (fixtures) | A disconnect cancelled a queued read. A due tick with the grant present made zero provider requests. An authorized reconnect kept one connection and one link, and one explicit read returned the job to `linked` with no issue create. |
| Restore mappings | PASS LOCALLY | Schema 18 `delivery_restore_intents` in export and Python import. Linked and uncertain round trips, rekeyed requirements, unchanged operation markers, foreign and corrupt identifiers, destination conflicts, old schema 16 and 17 imports, staging digest, no secrets, no automatic jobs. Publish is blocked while an intent is unresolved; attachment needs exactly one authenticated marker match with the archived ID. |
| Existing regressions | PASS LOCALLY | Both builds, 21 Worker tests, 2 seeded upgrades, 1 semantic lifecycle, 22 offline restore tests, 2 Chrome journeys, 3 contract tests, 13 integration results and 334 reference tests. |
| Live GitHub, Jira and deployed Free capacity | BLOCKED | Separate explicit permission, disposable operator apps, provider accounts, the real Jira token profile and deployed measurements required. |
| Independent quality and governance | BLOCKED | Frozen human labels, legacy ownership reconciliation, audit retention and authentication CPU review outstanding. |

## Resource measurements

Measured in the local Node harness with a wrapped D1 binding; these are not deployed Worker values. Over 128 instrumented responses the maximum was 26 D1 calls and 88 submitted statements, including batch members. Snapshot JSON occupied 1,930 bytes. The harness used 3.94 s user and 0.51 s system CPU over the run. A scheduled tick used 1 HTTP call and 1 statement when idle and at most 9 calls and 63 statements for a read with token refresh. Workers Free CPU, D1 rows and storage still need a deployed smoke.

## Reproduction

Use installed dependencies, local Chrome, Python and Wrangler. Keep live secrets out of the test environment. Fixtures allocate their own local state. Run from the repository root.

```sh
sha256sum Siddharth/briefready.sqlite3
npm run build
npm --prefix Godson run build
npm run test:phase8
npm run test:phase7:worker
npm run test:phase7:upgrade
npm run test:phase7:semantic
npm run test:phase7:restore
npm run test:phase7:browser
npm run test:phase7:analysis-browser
GROQ_API_KEY='' Siddharth/.venv/bin/python -B -m pytest -q -p no:cacheprovider Anushree/
git diff --check
sha256sum Siddharth/briefready.sqlite3
```

The protected SQLite digest was 7e2cb7b7b61d2db9420b3850fc64d764e6ff29b7d8c5f787f34539cb385572b9 before and after. The large restore sample used 100 projects, 9,603 records, 7,467,842 decoded bytes and 9,105,408 database bytes. These are local measurements only.
