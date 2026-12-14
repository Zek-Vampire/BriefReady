# Phase 8 local acceptance

Evidence collected against baseline 07f129082b72c88d8de539d7ff716335f05c4999 with local changes. Provider requests ran through an injected Miniflare outbound service. The fixtures use ephemeral RSA keys, synthetic grants, disposable D1 databases and controlled responses. No deployment, app registration or live API request was performed.

| Gate | Result | Evidence and limits |
|---|---|---|
| Schema and tenant access | PASS locally | A seeded schema 16 project upgraded to 17 with foreign keys intact. The inventory includes 111 routes, with 100 anonymous, 92 foreign-resource, 63 Origin and 60 CSRF checks. Four project roles exercised. Callback relay and webhook authentication have separate tests. |
| Credential protection | PASS locally | AES-GCM with distinct IVs, tampered data, different organization, project, connection, provider, purpose and key ID. Expired, mismatched-session and reused OAuth state rejected. Host, redirect and size limits tested. |
| GitHub App adapter | PASS with fixtures | PKCE authorization, installation selection, scoped token request, immutable IDs, creation, repository rename, marker lookup and authenticated read. Real GitHub installation permissions and response fields still need verification. |
| Jira adapter | PASS with fixtures | Scope filtering, metadata, unsupported mandatory field, ADF, changed key, status category, token rotation and revoked grant. Browser journey uses GitHub. Jira discovery and publishing are exercised through the Worker. |
| Publication and reconciliation | PASS with fixtures | Rejected draft, merged and pending rows, stale criteria, revision drift and altered preview proof. Concurrent submissions made one provider create. Explicit retry after 429, lost response, failed local link transaction and permission loss before and during send tested. |
| GitHub webhook | PASS with fixtures | Exact raw signature, size, installation, parallel duplicate, conflicting ID, queued status read and expired lease. Status checks preserved the requirement. Live redelivery and lifecycle events need provider evidence. |
| Jira webhook | BLOCKED | REST administration methods passed isolated tests. No registration route or receiver enabled. Authentication profile, matched registration, private app restrictions, expiry and live receipt remain open. Use manual sync. |
| UI | PASS with fixtures | Headless Chrome exercised production React panel, real Worker, local callback relay, selection, preview, uncertain create, reconciliation, issue link, sync, disconnect and project switch. External authorization screen substituted. |
| Backup and upgrade | PASS locally | Worker export contained historical mapping audits and excluded runtime tables. Offline import preserved disconnected history with empty operational tables. Schema 16 compatibility and unsupported-header rejection tested. No full integration restore claim. |
| Resource measurements | PASS locally | 85 instrumented HTTP calls, maximum 26 D1 calls and 86 submitted statements including batch members. Snapshot JSON occupied 1,928 bytes across fixture links. The Node harness consumed 1.067 s user and 0.109 s system CPU over the sample. This excludes separate Worker and Chrome processes. |
| Existing regressions | PASS locally | Both builds, 21 Worker tests, two seeded migrations, semantic lifecycle, 19 offline restores, two Chrome journeys and 334 reference tests. |
| Live GitHub, Jira and deployed Free capacity | BLOCKED | Separate explicit permission, disposable operator apps, provider accounts and deployed measurements required. |
| Independent quality and governance | BLOCKED | Frozen human labels, legacy ownership reconciliation, audit retention and authentication CPU review outstanding. |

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

Phase 8 reported 3 Node contract tests, 11 Node integration results including the parent suite and 1 Python test. The large restore sample used 100 projects, 9,603 records, 7,467,842 decoded bytes and 9,035,776 database bytes. These are local measurements only.
