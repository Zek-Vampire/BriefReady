# External delivery

The Delivery tab of the Workbench publishes one approved requirement to one destination after explicit confirmation. It never changes the requirement to reflect an external issue. The Worker is the sole provider client. See the [operator runbook](PHASE_8_OPERATOR_RUNBOOK.md) and [acceptance evidence](PHASE_8_ACCEPTANCE_MATRIX.md).

## Authority and identity

Migration 0017 adds provider destinations, encrypted credentials, single-use authorizations, immutable snapshots, jobs, receipts and append-only events. Migration 0018 adds the webhook scope flag, registrations, read grants, the due index, restore intents and the authorization view. Destination uniqueness spans projects and organizations, including disconnected history. The same project may reconnect a paused or disconnected destination with the same issue type. Changing projects or issue types requires a separately reviewed migration. A connection cannot follow a project into another organization.

| Operation | Required role |
|---|---|
| View mappings and recent history | Authenticated project Owner, Editor, Reviewer or Viewer with organization membership |
| Connect, choose, disconnect | Project Owner who is also organization Owner or Admin |
| Preview, publish, retry a create, reconcile or record review | Project Owner |
| Read status from a provider | Project Owner or Editor |
| Enable or disable automatic status sync | Project Owner who is also organization Owner or Admin |
| Register, renew or remove the Jira webhook | Project Owner who is also organization Owner or Admin |
| Attach a verified restored issue | Project Owner who is also organization Owner or Admin |

The Worker checks current membership and live session in D1. Guest mode has no integration authority. Start, selection, publication, create retry and disconnect each require password confirmation, limited to 12 attempts per account in 15 minutes. Browser writes retain exact Origin and session CSRF checks. Only the two literal webhook POST paths have a provider authentication boundary.

## Route contract

All project operations use `/api/v1/projects/:token/integrations`. The [route inventory](PHASE_7_ROUTES.md) lists each handler.

- GET returns provider availability, permissions, connections, five links after an optional hexadecimal cursor and the latest 30 delivery events. Refresh to see incoming work.
- POST `/start` accepts provider and password. The authorization tab returns through a provider-specific callback. A transient BroadcastChannel passes the code and state back to the initiating tab. The callback removes its query string, sets a restrictive CSP and makes no database writes. The tab uses POST `/finish` under its existing Strict session. State is consumed before code exchange, expires in ten minutes and binds actor, project, provider and session. A failed exchange requires a new start.
- POST `/destinations` reads authorized choices. POST `/select` repeats discovery and checks the opaque choice digest. GitHub verifies installation access, Issues write, repository administration and a scoped installation token. Jira verifies accessible resources and create metadata. No issue is created during setup.
- POST `/preview` binds requirement, current revision, destination version, operation ID, exact outgoing body and session to a ten-minute HMAC proof. POST `/publish` recomputes the payload, checks confirmation and verifies the proof. Only the title, confirmed answer, current confirmed criteria and operation marker enter the issue. Revision pointers are retained in the local snapshot. Source quotation export is disabled. The preview includes the provider's complete outgoing issue JSON.
- POST `/sync`, `/retry`, `/reconcile` and `/review` take connection ID, version and operation ID. Review appends an acknowledgment. Drift remains visible because the snapshot never changes. POST `/disconnect` disables work and removes stored credentials. Revoke provider grants separately.
- POST `/automation` takes a password and an `enabled` flag. It stores or revokes the read-only sync grant for one connection. POST `/hook` takes a password and one action: `enable`, `inspect`, `renew` or `disable`. It drives the Jira registration lifecycle and returns the stored state. POST `/attach` takes a password and the original operation ID of a restored mapping. It verifies the original issue through the authenticated provider read and then attaches the task.
- Foreign resources return 404. Invalid input, stale state, throttle and unavailable configuration use 422, 409, 429 and 503 respectively. No provider error bodies are returned.

## Ordering and recovery

The publish transaction writes link intent, payload digest, job and audit before sending. Claiming uses a nonce and a 60-second lease. The Worker checks approval, criteria, authorization and connection version again before the issue POST and before recording success. The network runs outside transactions. Once sent, a request cannot be recalled. A lost response, lost grant during send or failed local commit leaves uncertainty. An expired create lease is treated as uncertain on read. Reconciliation searches up to 50 recent issues for the operation marker and provider identity, then retrieves the unique match by authenticated API. An empty or ambiguous result never authorizes a second create. Preserve the operation ID for manual investigation.

GitHub uses immutable repository and issue IDs and resolves current names before calls. Pull requests are rejected. Closed maps to done and open maps to open. Jira stores issue ID independently of key, uses ADF, and maps category keys new, indeterminate and done to open, in progress and done. Unknown categories stay unknown. Neither adapter performs transitions, compensation deletes or edits. A 404 pauses access for investigation.

GitHub signs raw bytes. The Worker checks size and HMAC before it classifies the event or parses JSON. It records only delivery IDs and digests. A valid signed ping, an unsupported event, an unrelated issue action and an unmapped installation return 2xx with no domain change. An invalid signature returns 401, a malformed supported payload 4xx and an oversized body 413. Authenticated issue events coalesce on the single existing sync job. A receipt that arrives during a read marks it dirty for another read. Webhook payloads never set status. Installation removal or suspension pauses every matching connection. A later unsuspend or repository addition does not reactivate a connection; a verified reconnect is required. Unauthenticated deliveries leave no domain records.

Jira follows the same receipt helper through a separate verifier. The receiver checks the Authorization header length and shape, then verifies a signed bearer through an injected `JiraWebhookVerifier` before it parses the body. It needs one exact routing identifier, one active registration for the exact site, destination and callback, and expiry in the future. It also needs `matchedWebhookIds` equal to that registration and the issue project equal to the stored destination. Valid but irrelevant events are acknowledged. Issue updates and deletes queue one authoritative read. A provider 404 is not proof of deletion.

### Jira webhook authentication: documented contract

The production verifier is closed. `jiraProfile()` returns no verifier, so `/api/integrations/webhooks/jira` returns 503 and the registration route returns 503. Atlassian documents a bearer token signed with the app client secret and recommends a JWT library, but the exact claim profile needs live evidence. No environment value opens this gate. Local tests replace the verifier with a signed fixture. Fixture success does not prove Jira authenticity, and manual sync stays available.

Sources: [webhooks guide](https://developer.atlassian.com/cloud/jira/platform/webhooks/), [webhooks REST API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-webhooks/), [3LO apps](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/). The table separates what Atlassian states from what this Worker does and what remains unproven.

| Property | Official evidence | Local rule | Status |
|---|---|---|---|
| Authentication scheme | "Webhooks for OAuth 2.0 apps are secured by bearer authentication." | One `Authorization: Bearer` header, header cap 8192 bytes | Documented |
| Signing secret | "The token is present in the `Authorization` header and is signed with the app's client secret." | Verifier receives the token and the raw body only | Documented |
| Token format | "The use of a library to verify the token is recommended", with a link to jwt.io | Three dot-separated parts required before parse | Documented; JWT shape is inference |
| Algorithm | Not stated for 3LO deliveries | Fixture uses HS256 and rejects HS384 | UNRESOLVED |
| Claims `iss`, `aud`, `iat`, `exp`, `qsh`, `sub` | Not stated for 3LO deliveries | Fixture requires site, registration, route, digest and a future `exp` | UNRESOLVED |
| Body coverage | Not stated | Fixture requires the digest of the exact raw body | UNRESOLVED |
| Delivery identifier | Not stated | Replay guarded by one receipt per connection and delivery | Local rule only |
| Tenant binding | Not stated | Site, destination, registration, route and callback must match local rows | Local rule only |
| `matchedWebhookIds` | Documented root property for REST registrations | Exactly one entry, equal to the stored registration | Documented |
| Registration call | `POST /rest/api/3/webhook` returns `createdWebhookId` per entry | Enable reads the full inventory and stores only the verified ID | Documented |
| Expiry | 30 days; `PUT /rest/api/3/webhook` extends it | Renew checks the returned `expirationDate`; the scheduler renews one registration per twelve slots | Documented |
| Admin HMAC | `X-Hub-Signature` from the webhook `secret` | Not used and not accepted | Separate mechanism |
| Connect descriptor JWT | `sharedSecret` and descriptor registration | Not used | Separate mechanism |

A production verifier needs the algorithm, claim layout, body coverage and replay identity to be confirmed by a genuine delivery from an approved disposable site. Atlassian does not document them for 3LO apps, so the gate stays closed. The admin HMAC and the Connect JWT are different contracts and never substitute for it.

### Reconnect after disconnect

Disconnect sets the connection to `disconnected`, deletes the credentials, and cancels queued, retryable and in-flight non-read work. Linked issues keep their immutable provider IDs and the original approval hash. A later authorized reconnect keeps the same connection and link. POST `/sync` then performs one explicit read on a cancelled read job and returns it to `linked`; the scheduler never revives cancelled work. No issue is created, so recovery cannot duplicate the original. A cancelled create still needs Reconcile and is never retried automatically.

## Automatic read-only sync

A background read needs a stored grant. POST `/automation` stores the grantor, the grantor security version, the connection version and a generation in `delivery_grants`. Migration 0018 keeps it valid only while the grantor is a project Owner and an organization Owner or Admin, the organization is active, the account security version and connection version are current and the connection is active. A role change, member removal, password change, recovery reset, archive, connection version change or disconnect disables the grant in the same transaction. Sessionless work is limited to this one sync read. It cannot create, review, approve or change credentials.

The view `delivery_authorized` joins those checks. The scheduled handler selects at most one due sync job. It orders by due time and operation ID through the `delivery_sync_due` index. It skips create and reconcile jobs, unknown external IDs, disabled grants and inactive connections. Every twelfth five-minute slot is reserved for one due webhook renewal, so renewal cannot starve reads and reads can use a free renewal slot. Only GET requests are allowed to provider issues. A token refresh POST and a GitHub installation-token mint are the only accepted writes, and both stay inside the connection and grant guards.

A claim writes a nonce, a 60-second lease, the attempt count and a due time in one CAS transaction. Manual and scheduled reads share that lease, so one worker cannot overwrite the other. On result the Worker checks the nonce, lease, delegation, current membership and connection version again, ignores an older provider timestamp and keeps a dirty flag that arrived during the read. A revoked grant or expired lease discards the result. Service work appends a redacted audit event with `service: true`; it never acts as the grantor.

Both Wrangler files stay equal and carry no trigger. An approved deployment adds a five-minute [Cron Trigger](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/) that runs 288 ticks a day, and sets the flag:

```jsonc
"triggers": { "crons": ["*/5 * * * *"] }
```

The shared rolling 24-hour limits are 40 attempts per project and 400 globally for `integration.sending`, counting manual and automatic reads together. A grantor is limited to 80. Reads use the existing ten-second cooldown, backoff of 30 seconds doubling to one hour with jitter, `Retry-After` respect and at most three attempts. A terminal failure shows as failed with no further automatic read. Authorization failure pauses the connection for reconnect. A 404 pauses the connection for investigation and keeps the last verified status; it never records deletion. Creates and reconciliations are never retried by the scheduler.

## Bounds and operating costs

- One explicit operation per request. The scheduled handler runs only when `DELIVERY_AUTOSYNC_ENABLED=1`. It processes one due read or one bounded renewal per tick. No paid queue, Durable Object or extra service is used. Up to 20 reserved destinations per project, 10 active GitHub repositories per installation and 500 mappings per destination. Discovery examines at most five installations and 20 repositories each, or three Jira sites, five projects each and 20 types per project. A truncated discovery list needs narrower provider access.
- Rolling 24-hour intent limits are 10 per project, 20 per actor and 100 globally. Attempts including sync and reconciliation are limited to 40, 80 and 400 respectively. Successful reads have a ten-second cooldown. Create retries require an unsent queued intent or explicit rate-limit rejection, original session, new password confirmation, fewer than three attempts and age below one day. Retry-After uses a bounded delay and jitter. There are no automatic retries.
- Inbound webhook limit is 256 KiB, provider response limit 512 KiB, request timeout eight seconds. Receipt cleanup removes up to 50 expired rows per accepted delivery with seven-day deduplication and a 10,000 recent receipt cap. The archive and audit lifetime require operator review.
- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) has a 10 ms CPU allowance. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) count each batch as one query toward 50 per invocation. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) lists five million rows read and 100,000 written daily on Free. Authentication cost, index writes, audit growth and concurrent application traffic require deployed measurement before release.

## Recovery boundary

Schema 18 archives carry a bounded `delivery_restore_intents` registry: provider, site, destination, requirement, approved hash, original operation ID, known external ID and key, last verified status and time, state and provenance. It holds no credentials, tokens, OAuth state, leases, active jobs, receipts, snapshots or grants. Every change advances the organization generation. Import marks the rows unverified and does not reactivate a connection. Schema 16 and 17 archives stay importable; their audit-only delivery history is treated as a legacy gap.

A restored intent blocks the publish reservation for its own destination and requirement, and an unattributed legacy history record blocks the whole destination. Selection shows the warning before preview. POST `/attach` re-reads the original issue through the authenticated provider, needs exactly one marker match with the archived immutable ID, then records the link and a due read. A mismatch, an uncertain prior create or a missing issue stays blocked. The archive URL and the archived status are never trusted. A destination that another live project already reserves cannot be taken over.

The [local restore limits](PHASE_7_BACKUP_RESTORE.md) remain 100 projects, 20,000 rows, 8 MiB decoded, 16 MiB archive input, 40 records and 96 KiB per page. No hosted restore or remote D1 write path is enabled.
