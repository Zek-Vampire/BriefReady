# Operator runbook

**Release is blocked.** These steps require separate explicit approval for the specific test environment, app registrations, migration, deployment and live API activity. Use a disposable private repository, a disposable Jira project and synthetic wording throughout. Never paste secrets into chat or evidence.

## Prepare an isolated environment

1. Confirm the designated hostname, D1 database, Operator, test accounts, quota headroom and rollback owner. Take and validate a local backup. Review legacy ownership, quarantines and retention before any production migration. Apply migrations through 0018 only in the separately approved test environment. Verify foreign keys and that existing projects retain their organizations.
2. Use shared mode and HTTPS. Set `BRIEFREADY_MODE=team`, `BRIEFREADY_HTTPS=1` and `DELIVERY_ORIGIN` to the exact lowercase public HTTPS origin without a trailing slash, path or port. Use the same hostname for the app and callback. Supply independent cryptographically random 32-byte values encoded as 64 hexadecimal characters for `BRIEFREADY_CSRF_SECRET` and `DELIVERY_KEY`. Set a distinct nonsecret key identifier `DELIVERY_KEY_ID`. Use Worker secrets for sensitive values. The repository includes names only.
3. Keep invocation logging disabled for callback query privacy. Check any proxy and tracing configuration for URL, header and request body capture. [Workers logging controls](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) cover the invocation log setting. Confirm no provider credentials in browser storage, logs, backup or audit. Keep the original tab open during OAuth, allow its popup and return to that tab.
4. Sign in as a project Owner with organization Owner or Admin access. Open Workbench → Delivery. Missing provider configuration should disable connection controls. Configured indicators check prerequisites only. Real access requires successful discovery and selection.

## GitHub App

Create one operator-owned GitHub App. Limit installation to the disposable private repository and grant Metadata read and Issues read/write only. Turn on repository issues. Subscribe to Issues and observe installation and installation-repositories lifecycle events. Choose the exact callback `<DELIVERY_ORIGIN>/api/integrations/callback/github`. Install separately through GitHub. Leave the optional setup URL empty. Setup redirects cannot bind destinations.

Set the JSON webhook URL to `<DELIVERY_ORIGIN>/api/integrations/webhooks/github`. Configure a strong, unique signing secret and store it as `GH_WEBHOOK_SECRET`. Store `GH_CLIENT_ID`, `GH_CLIENT_SECRET` and the private PKCS#8 PEM as `GH_PRIVATE_KEY`. Convert a PKCS#1 key only offline in a private directory using `openssl pkcs8 -topk8 -nocrypt -in app.pem -out app-pkcs8.pem`. Restrict permissions before writing. Never add either PEM to the repository.

Use a repository administrator who can see the installation. The [user token flow](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) uses PKCE. The Worker uses the client ID as JWT issuer, RS256, one minute of skew and an eight-minute forward lifetime. [Installation tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) are narrowed to one repository and Issues write. The [REST version](https://docs.github.com/en/rest/about-the-rest-api/api-versions) is 2026-03-10.

Verify [webhook signatures](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) with a real test delivery. Check GitHub delivery results. GitHub [does not automatically redeliver failures](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks). Use the provider's redelivery UI within its supported window or explicit Sync status. A webhook queues work. The background consumer exists but is off by default: it needs `DELIVERY_AUTOSYNC_ENABLED=1`, an approved Cron Trigger and a per-connection grant. Until all three exist, use Sync status.

## Jira Cloud

Stay within [Jira Free](https://www.atlassian.com/en/software/jira/pricing) at ten or fewer users. Exceeding the cap can trigger an automatic Standard trial. Stop on any upgrade, trial, paid feature or card request. Use a dedicated Free site and project with a standard non-subtask type, summary and description enabled. Do not add mandatory custom fields without defaults.

Register one confidential [OAuth 2.0 3LO app](https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/). Set `<DELIVERY_ORIGIN>/api/integrations/callback/jira` and store `JIRA_CLIENT_ID` and `JIRA_CLIENT_SECRET`. Request `read:jira-work` for discovery and reads, `write:jira-work` for [issue creation](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/), `read:jira-user` for [current-user verification](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-myself/) and `offline_access` for refresh rotation. Verify the authorizing user has Browse Projects and Create Issues. Use the app owner for initial private-app testing. Choose the specific site, project and type returned by discovery.

**Notifications stay closed.** The receiver `<DELIVERY_ORIGIN>/api/integrations/webhooks/jira` returns 503 in production because the bearer claim profile is not yet verified. Manual sync is the supported path. Do not substitute the admin HMAC or the Connect profile. The registration lifecycle is implemented and tested with signed fixtures only.

When the profile is verified, add `manage:jira-webhook`, `read:jira-work` and the issue event scopes to the app and reauthorize. Existing grants without that scope stay manual-only, and the connection shows a reconnect hint. Open Workbench → Delivery and use Enable webhook. The Worker reserves a new routing identifier, rejects an existing registration on that site when five already exist, registers through the [webhook API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-webhooks/), then verifies the exact callback URL, event set, project filter, registration ID and expiry in the full inventory. It stores the state as active only after that check. Renew keeps the same registration, needs an active verified expiry inside five days and rechecks the returned expiration. Disable stops local processing immediately, deletes the local authority and keeps `removal_pending` if the remote delete fails. [Dynamic webhooks](https://developer.atlassian.com/cloud/jira/platform/webhooks/) expire after 30 days; review on day 20 and renew before day 25. Private-app delivery is limited to the app owner and the registrant, so test with the app owner first.

On disconnect the credentials are deleted at once. Remove any remaining remote registration in the Atlassian app with the operator account. Do not keep a client secret only for cleanup.

## Automatic status sync

Automatic sync is off by default. To enable it for one connection, open Workbench → Delivery, confirm your password and press Enable auto-sync. The Worker stores a read-only grant from a project Owner who is also an organization Owner or Admin. The grant ends on any role change, member removal, password or recovery reset, archive, connection change or disconnect, and re-enabling needs the same action again.

A deployment needs `DELIVERY_AUTOSYNC_ENABLED=1` and an approved Cron Trigger. Neither Wrangler file contains a trigger, so it must stay inactive until approval. The optional five-minute trigger is 288 ticks a day. A tick handles one due read or one expiring Jira registration renewal, and a disabled flag or a missing grant makes it idle. To roll back, remove the flag first, then the trigger, then revoke the grant. A cancelled read after a disconnect returns through one explicit Sync status after reconnect; it never recreates the issue. The rolling limits are 40 read attempts per project and 400 globally per day, shared with manual reads, and three attempts per job. Renewal uses every twelfth slot.

Check the Delivery panel for the scheduler state, last verified time, pending or failed read, retry time and the manual Sync status button. Turn the grant off before an incident, or remove the member or connection. To stop all background work, remove the flag. No issue is ever created by the scheduler.

## Restored projects

Open the Delivery panel of a restored project. Restored mappings appear with the provider, requirement, known issue key and state. Publication stays blocked for that destination until you press Verify original issue. The Worker searches for exactly one issue with the archived operation marker and immutable ID, reads it through the provider and only then attaches it with the original approval hash. If the search is empty, ambiguous or the ID changed, publication remains blocked. Never delete the remote issue or force a second create. An older archive without mapping rows shows a destination-level warning; review that destination by hand first.

## Authorized smoke and incident checklist

1. Confirm a synthetic requirement and one criterion. Verify the other users cannot connect or publish. Connect one destination for each provider. Verify zero issues were created during setup.
2. Preview each payload and inspect visibility, criterion, approved text and operation marker. Confirm once per destination. Record sanitized IDs and audit times. Verify precisely one issue per destination, correct Jira ADF and a stable mapping after refresh.
3. Change status externally. For GitHub check the verified receipt and queued state, then Sync status. For Jira use Sync status and record the webhook gate as blocked. Check that wording, approval, estimates and criteria remain unchanged. Reapprove edited wording and verify drift with no second create.
4. On rate limit, wait for cooldown. On uncertain outcome, use Reconcile and inspect the original operation marker. If results are missing or multiple, stop and investigate manually. Do not delete a remote issue, clear a reservation or repeatedly publish. A 404 can mean access loss. Restore access before reconnecting.
5. Capture sanitized CPU, memory, D1 reads, writes, storage and subrequests for sign-in, reauthentication, publish, callback, sync and backup. Stop if Free limits are exceeded. No automatic upgrades. Independent human evaluation and owner review remain gates.
6. Remove the Cron Trigger and `DELIVERY_AUTOSYNC_ENABLED`, then delete the test D1 database and any test App. Disconnect in BriefReady, revoke Jira authorization and GitHub user access, uninstall the test App and remove disposable secrets according to the approved cleanup plan. Preserve only approved sanitized evidence. For encryption-key rotation, disconnect all affected connections first, let pending authorizations expire, rotate key and key ID together, then explicitly reconnect. Lost keys or interrupted token rotation require fresh authorization. Keep CSRF keys independent.

## External actions still required

Local work is complete. These steps need separate approval for a named test environment.

1. A disposable HTTPS Worker with its own D1 database, and migrations applied through 0018 there only.
2. A GitHub App owned by the operator, installed on one disposable private repository, with the callback and webhook URL from this runbook.
3. A Jira Free site and one project, with a 3LO app and the callback URL. Stay at ten or fewer users.
4. Worker secrets by name: `BRIEFREADY_CSRF_SECRET`, `DELIVERY_KEY`, `DELIVERY_KEY_ID`, `DELIVERY_ORIGIN`, `GH_CLIENT_ID`, `GH_CLIENT_SECRET`, `GH_WEBHOOK_SECRET`, `GH_PRIVATE_KEY`, `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET`. Never send the values.
5. One synthetic requirement and one approved publication per provider, so real issue creation can be observed once.
6. A five-minute test Cron Trigger with `DELIVERY_AUTOSYNC_ENABLED=1`, then one grant per connection.
7. One genuine Jira webhook delivery from an approved site, kept as sanitized evidence, to establish the 3LO claim profile. Until then the receiver stays closed.
8. Deployed CPU, D1 read, write and storage measurements against the Free limits.
9. Cleanup: the steps in item 6 of the checklist above, plus evidence retention review.
