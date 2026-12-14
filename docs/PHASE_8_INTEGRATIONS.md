# External delivery

The Delivery tab of the Workbench publishes one approved requirement to one destination after explicit confirmation. It never changes the requirement to reflect an external issue. The Worker is the sole provider client. See the [operator runbook](PHASE_8_OPERATOR_RUNBOOK.md) and [acceptance evidence](PHASE_8_ACCEPTANCE_MATRIX.md).

## Authority and identity

Migration 0017 adds provider destinations, encrypted credentials, single-use authorizations, immutable snapshots, jobs, receipts and append-only events. Destination uniqueness spans projects and organizations, including disconnected history. The same project may reconnect a paused or disconnected destination with the same issue type. Changing projects or issue types requires a separately reviewed migration. A connection cannot follow a project into another organization.

| Operation | Required role |
|---|---|
| View mappings and recent history | Authenticated project Owner, Editor, Reviewer or Viewer with organization membership |
| Connect, choose, disconnect | Project Owner who is also organization Owner or Admin |
| Preview, publish, retry a create, reconcile or record review | Project Owner |
| Read status from a provider | Project Owner or Editor |

The Worker checks current membership and live session in D1. Guest mode has no integration authority. Start, selection, publication, create retry and disconnect each require password confirmation, limited to 12 attempts per account in 15 minutes. Browser writes retain exact Origin and session CSRF checks. Only the two literal webhook POST paths have a provider authentication boundary.

## Route contract

All project operations use `/api/v1/projects/:token/integrations`. The [route inventory](PHASE_7_ROUTES.md) lists each handler.

- GET returns provider availability, permissions, connections, five links after an optional hexadecimal cursor and the latest 30 delivery events. Refresh to see incoming work.
- POST `/start` accepts provider and password. The authorization tab returns through a provider-specific callback. A transient BroadcastChannel passes the code and state back to the initiating tab. The callback removes its query string, sets a restrictive CSP and makes no database writes. The tab uses POST `/finish` under its existing Strict session. State is consumed before code exchange, expires in ten minutes and binds actor, project, provider and session. A failed exchange requires a new start.
- POST `/destinations` reads authorized choices. POST `/select` repeats discovery and checks the opaque choice digest. GitHub verifies installation access, Issues write, repository administration and a scoped installation token. Jira verifies accessible resources and create metadata. No issue is created during setup.
- POST `/preview` binds requirement, current revision, destination version, operation ID, exact outgoing body and session to a ten-minute HMAC proof. POST `/publish` recomputes the payload, checks confirmation and verifies the proof. Only the title, confirmed answer, current confirmed criteria and operation marker enter the issue. Revision pointers are retained in the local snapshot. Source quotation export is disabled. The preview includes the provider's complete outgoing issue JSON.
- POST `/sync`, `/retry`, `/reconcile` and `/review` take connection ID, version and operation ID. Review appends an acknowledgment. Drift remains visible because the snapshot never changes. POST `/disconnect` disables work and removes stored credentials. Revoke provider grants separately.
- Foreign resources return 404. Invalid input, stale state, throttle and unavailable configuration use 422, 409, 429 and 503 respectively. No provider error bodies are returned.

## Ordering and recovery

The publish transaction writes link intent, payload digest, job and audit before sending. Claiming uses a nonce and a 60-second lease. The Worker checks approval, criteria, authorization and connection version again before the issue POST and before recording success. The network runs outside transactions. Once sent, a request cannot be recalled. A lost response, lost grant during send or failed local commit leaves uncertainty. An expired create lease is treated as uncertain on read. Reconciliation searches up to 50 recent issues for the operation marker and provider identity, then retrieves the unique match by authenticated API. An empty or ambiguous result never authorizes a second create. Preserve the operation ID for manual investigation.

GitHub uses immutable repository and issue IDs and resolves current names before calls. Pull requests are rejected. Closed maps to done and open maps to open. Jira stores issue ID independently of key, uses ADF, and maps category keys new, indeterminate and done to open, in progress and done. Unknown categories stay unknown. Neither adapter performs transitions, compensation deletes or edits. A 404 pauses access for investigation.

GitHub signs raw bytes. The Worker verifies HMAC before JSON parsing, checks installation, repository, issue and event shape and records only delivery IDs and digests. Authenticated issue events coalesce on a single existing job. A receipt arriving during a sync marks it dirty for another read. Webhook payloads never directly set status. Installation removal or suspension pauses affected connections. Unauthenticated deliveries leave no domain records. Jira callbacks return 503 until its bearer profile is independently verified. Authenticated manual reads remain available.

## Bounds and operating costs

- One explicit operation per request. No scheduled handler or paid queue. Up to 20 reserved destinations per project, 10 active GitHub repositories per installation and 500 mappings per destination. Discovery examines at most five installations and 20 repositories each, or three Jira sites, five projects each and 20 types per project. A truncated discovery list needs narrower provider access.
- Rolling 24-hour intent limits are 10 per project, 20 per actor and 100 globally. Attempts including sync and reconciliation are limited to 40, 80 and 400 respectively. Successful reads have a ten-second cooldown. Create retries require an unsent queued intent or explicit rate-limit rejection, original session, new password confirmation, fewer than three attempts and age below one day. Retry-After uses a bounded delay and jitter. There are no automatic retries.
- Inbound webhook limit is 256 KiB, provider response limit 512 KiB, request timeout eight seconds. Receipt cleanup removes up to 50 expired rows per accepted delivery with seven-day deduplication and a 10,000 recent receipt cap. The archive and audit lifetime require operator review.
- [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) has a 10 ms CPU allowance. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) count each batch as one query toward 50 per invocation. [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) lists five million rows read and 100,000 written daily on Free. Authentication cost, index writes, audit growth and concurrent application traffic require deployed measurement before release.

## Recovery boundary

Schema 17 archives declare audit-only delivery history. Bounded mapping metadata travels through the existing audit registry with provider, destination, operation, approved hash and external ID. Every delivery event advances workspace generation. Import marks that history disconnected and cannot recreate credentials, active connections, jobs, receipts, snapshots or OAuth grants. Schema 16 archives remain readable. This is historical traceability only. Restored history does not reserve a new project mapping or authorize republishing. Keep the original installation and site inventory for manual reconciliation.

The [local restore limits](PHASE_7_BACKUP_RESTORE.md) remain 100 projects, 20,000 rows, 8 MiB decoded, 16 MiB archive input, 40 records and 96 KiB per page. No hosted restore or remote D1 write path is enabled.
