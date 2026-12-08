# BriefReady — Database Validation and Migration Readiness

**Gate F: PASS for integrity and migration readiness. The live database is NOT migrated**
(owner approval not given, and this phase does not require it).

---

## 1. What exists, verified

| Item | Value |
|---|---|
| Database path | `Siddharth/briefready.sqlite3` (438,272 bytes) |
| Schema version | **1** (`PRAGMA user_version`) |
| Projects | 12 |
| Entities (requirements + records) | 269 |
| Events | 68 |
| Snapshots | 8 |
| Entity fingerprint | `b8b3d79a49cbb9eec5627f371e5a911d60acfb59a4abf85c45c759df506a3c40` |
| Verified problems | **0** |

```
$ py -3 scripts/verify_db.py Siddharth/briefready.sqlite3
user_version      1
count projects      12
count entities      269
count events        68
count snapshots     8
entity_fingerprint b8b3d79a…
problems          0
RESULT OK
```

`verify_db.py` opens the file **read-only** and checks, beyond the counts:

* `PRAGMA integrity_check`;
* every evidence span re-sliced against its stored source (`text[start:end] == quote`);
* every `parent`, `mergedInto`, `related`, `deliverable` reference resolves;
* every snapshot body re-parsed, and its rows re-validated against the same invariant.

It exits non-zero on any mismatch, so it can be used as a gate in any future migration.

## 2. Backups

| Backup | Contents | Status |
|---|---|---|
| `BriefReady-backups/20261208T152040Z-phase1-w1` | Phase 1 pre-work | verified, 49 files |
| `BriefReady-backups/20261208T162648Z-phase15` | Phase 1.5 pre-work (second, independent) | **verified, 113 files, 1,191,301 bytes, `integrity=ok`, 12 projects / 269 entities** |

Both were produced by `scripts/backup_project.py`, which creates a **new** timestamped directory,
copies the database through the SQLite backup API (consistent even mid-write), writes a per-file
SHA-256 manifest, then **re-reads and re-hashes the copy** before reporting success. It refuses to
overwrite an existing backup.

Both were re-opened and verified after creation; neither replaces the other.

## 3. Migration readiness (verified on copies, never on the live file)

```
$ cp Siddharth/briefready.sqlite3 <temp>/br-mig15.sqlite3
$ py -3 -c "from Siddharth.app import db; db.db(<temp>); ..."
user_version after open: 2
tables: ['analysis_runs', 'entities', 'events', 'findings', 'projects', 'snapshots']

$ py -3 scripts/verify_db.py <temp>/br-mig15.sqlite3 --expect-version 2 \
      --expect-fingerprint b8b3d79a…
count snapshots     8
count analysis_runs 0
count findings      0
entity_fingerprint b8b3d79a…   (identical)
problems            0
RESULT OK
```

| Assertion | Result |
|---|---|
| Opening a version-1 file migrates it to 2 automatically | PASS |
| Entity fingerprint identical before and after | PASS |
| Legacy row counts identical (12 / 269 / 68 / 8) | PASS |
| Only additive tables appear (`analysis_runs`, `findings`) | PASS |
| No `ALTER`, `DROP` or rename in the migration | PASS (by inspection of `0002_intelligence.sql`) |
| Recovery if it fails | the DDL and the `user_version` bump share one transaction; a failure leaves the file untouched |
| A restart after migration is a no-op | PASS (covered by `Anushree/test_migration_0002.py`) |

## 4. What the owner must do to migrate the live file

Nothing destructive, and no manual SQL. Starting the application against the live file migrates
it on first connection. The safe sequence:

```bash
# 1. Take a fresh verified backup (never overwrite an earlier one)
py -3 scripts/backup_project.py --dest ../BriefReady-backups --label pre-migration

# 2. Start the app against the live database; migration runs on first connection
py -3 -m uvicorn Siddharth.api:app --host 127.0.0.1 --port 8000 --no-access-log

# 3. Confirm the result is additive and lossless
py -3 scripts/verify_db.py Siddharth/briefready.sqlite3 \
      --expect-version 2 \
      --expect-fingerprint b8b3d79a49cbb9eec5627f371e5a911d60acfb59a4abf85c45c759df506a3c40
# expect: RESULT OK, identical fingerprint, 0 problems

# 4. If step 3 ever fails: stop the server, restore the database file from the backup
#    directory created in step 1 (the whole directory is a complete copy).
```

**Do not run this until the owner approves it.** Phase 1.5 deliberately leaves the live database
at version 1: the application works at version 1 for every read, only the intelligence endpoints
need version 2, and an unmigrated file with a verified backup is the safer resting state.

## 5. Fixtures

12 sanitised fixtures in `Anushree/fixtures/projects/`, holding 211 requirements, 53 records,
8 snapshots and 68 events. They were exported from a **copy** of the database by
`scripts/export_fixtures.py`, which refuses the live path. Tokens and names are replaced; source
text, requirement wording, evidence spans, relationships and event order are untouched, so spans
stay valid by construction. Re-verified in this phase: 12 files present, all load, all analysis
runs complete (270 findings).

## 6. Residual risks

| Risk | Note |
|---|---|
| No scheduled backup | backups are manual and verified, but nothing runs them automatically. Highest-value operational gap after auth. |
| No off-machine copy | both backups live beside the project directory on the same disk |
| `entities` still JSON blobs | normalisation is stage M4; findings are the only normalised layer |
| No restore drill | restoring has never been rehearsed end-to-end from a backup directory |
| WAL files | `briefready.sqlite3-wal`/`-shm` may exist while the server runs; the backup script uses the SQLite API so this is handled, but a naive `cp` of the file alone would not be safe |
