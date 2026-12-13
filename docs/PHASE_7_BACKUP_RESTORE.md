# Phase 7 backup and restore gate

## Status: BLOCKED

The requested backup/restore workflow has not been implemented. There is no application export API, archive format implementation, checksum-verifying importer, staged restore, restore isolation test, or measured sample RPO/RTO. Do not treat a D1 export as a complete organization backup, and do not claim a verified restore.

## Required design before implementation

An eventual organization backup must require an Owner, recent reauthentication and CSRF. It must bind one consistent organization generation across project pages and abort if the source changes. The manifest must record the actual schema version, entry path, byte count, SHA-256, count, organization ID and snapshot basis. It must cover the authorized organization/project records, versions, sources and bytes, semantic records, and audit history while excluding credentials, session/invitation digests, recovery codes, CSRF/provider secrets and active leases. Embeddings may be excluded only if marked regenerable.

Archive input must have strict total, per-entry, count and decompression limits; reject traversal, duplicate paths, foreign tenant references, bad hashes and schema mismatch. Restore first targets a new isolated local D1, validates all hashes/counts/references before writes, maps identities without importing credentials, and leaves imported projects inaccessible until an explicit guarded activation. Failed imports must leave existing workspaces unchanged.

## Acceptance needed

- Successful export/import round-trip with manifest hash and relational counts.
- Corrupt archive, missing entry, duplicate ID, foreign tenant, permission revocation and partial restore failures leave destination unchanged and staged data inaccessible.
- Run only against a disposable local database. Operator D1 backup/restore with official Cloudflare tooling is a separate process and requires explicit authorization.
- Record measured sample RPO/RTO without presenting them as an SLA.
