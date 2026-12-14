# Phase 7 local backup and recovery

## Export

The library Owner re-enters the password. The Worker requires current ownership of every included project, session binding and a stable workspace generation. Entries use signed keyset cursors, SHA-256 and a schema 16 manifest. The preceding data cursor can be replayed while current without advancing twice. The library verifies page bytes and manifest before download. An interrupted browser download can require a fresh export after cancellation or expiry.

Each page holds at most 40 records and 96 KiB decoded. The exporter splits pages on record boundaries. A single oversized ordinary record is rejected. Document fragments use up to 32,768 base64 characters. The workspace cap is 8 MiB decoded, 20,000 records and 100 projects. The importer caps input at 16 MiB. Hashes detect corruption. Authenticate the backup source and retain a trusted checksum separately.

The registries in src/backups.ts and scripts/restore_workspace.py include organization and project data, role intent, entities, events, snapshots, sources, extractions, segments, document bytes, work history, notices, repairs, analysis, findings, semantic history and permitted audits. Credentials, active sessions, invitations, recovery codes, security and rate-limit state, provider secrets, staging bookkeeping and regenerable semantic caches are excluded. AI is disabled on import.

## React operator console

1. Prepare a separate disposable destination under /tmp/briefready-audit-local-d1-* with migrations through 0016. Use the destination Worker at 127.0.0.1 to sign in as the intended personal workspace Owner in a dedicated browser profile. Stop that Worker while retaining the session.
2. Start the console from the repository root with the operator-selected archive. Open its printed loopback URL in the same profile.

```sh
python3 -B scripts/local_restore.py --archive "$archive" --persist-to "$destination" --owner-handle "$owner"
```

3. Verify the checksum and counts. Confirm staging and enter the owner password. The console creates fresh domain identifiers and grants only the destination owner. Archives with notice recipients need the CLI identity map.
4. Refresh to recover the staged job, review its destination ID and verify the manifest. Confirm activation with the password again. Access, session, generation, actor, staged state, project count, grants and foreign keys are checked under lock. Replay cannot activate twice. Stop the console before restarting the Worker.

The console is opt-in, expires in 15 minutes and never runs on the hosted Worker. The library explains this boundary. The operator selects paths at startup. The browser cannot send database paths, SQL or arbitrary archives.

## Offline CLI

Use the same stopped disposable destination. Supply a private JSON map from historical IDs to reviewed existing destination handles. Empty maps leave historical membership intents inert. Use --new-ids to rewrite project, document, source, work and analysis references. Omitting it preserves collision-free identifiers for compatibility and rejects collisions.

```sh
python3 -B scripts/restore_workspace.py --archive "$archive" --persist-to "$destination" --owner-handle "$owner" --identity-map "$mapping" --new-ids --confirm CREATE-NEW-WORKSPACE
python3 -B scripts/activate_workspace_restore.py --persist-to "$destination" --owner-handle "$owner" --organization-id "$staged_id" --confirm ACTIVATE-RESTORE
```

The CLI is trusted local operator access. Keep both directories private. Staging uses one SQLite transaction with bounded inserts, document reconstruction, per-table reconciliation, imported audit provenance and foreign-key validation. Interrupted writes roll back. An interrupted activation leaves staging archived. Reopen the console with the same archive and owner to check status before acting. To abandon a staged import, keep it archived and retire the separate disposable destination. There is no live row purge or partial-import cursor. Never disable append-only triggers.

Activation recomputes a SHA-256 digest of the scoped staged rows in primary-key order under the write lock. It compares the result with the staging audit record before enabling access. The staging record itself is excluded. A missing digest or changed content blocks activation even if counts and generation match. For older unactivated stages without a digest, stage the trusted archive again in a fresh disposable destination. A missing activation audit insert rolls back activation.

## Measured recovery drills

The local Worker restored 62 records and 1,418,923 decoded bytes through activation in 448 ms on a prepared database, including a rejected wrong-owner attempt. The Chrome test exercised 25 records and 11,897 decoded bytes with text extraction and an artifact. Snapshot to simulated loss was 15.940 seconds and recovery through activation checks was 1.791 seconds. It verified role loss, refresh, replay rejection, revoked session, source and artifact linkage, AI disabled and foreign keys. Both drills exclude destination provisioning and establish no production SLA.

Chrome also rejected a corrupted page before download and a wrong staging password before workspace creation. It checked remapped source and version IDs in current and historical artifact data. A separate offline fixture with 100 projects and 9,500 Unicode requirements restored 9,603 records through activation in 1.093 seconds. It used 7,467,842 decoded bytes, 10,029,126 JSONL bytes and 8,908,800 SQLite bytes. The 101-project fixture was rejected.

## Whole-database recovery

This is a separate operator incident procedure. Freeze writes, preserve the current database and migration list, establish the approved recovery point and identify every affected tenant. Verify the selected full backup in an isolated environment. Reconcile tenant counts, quarantined owners, source hashes, grants, schema and foreign keys. Plan invalidation of restored authentication state and retain rollback evidence before any separately approved production cutover. A tenant JSONL archive cannot restore accounts, secrets or hosting configuration.
