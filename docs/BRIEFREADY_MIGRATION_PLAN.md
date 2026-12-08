# BriefReady — Migration Plan (Phase 0)

How to move BriefReady from its current single-file SQLite application to the BriefReady 2.0 target
architecture **without losing history, snapshots, or working behaviour**.

Guiding rule: no destructive step ships until the step before it is verified against a copy of the
live database. Every stage is independently reversible.

---

## 1. What must survive (measured, not assumed)

Read directly from `Siddharth/briefready.sqlite3` on 2026-12-08:

| Table | Rows | Contents |
|---|---|---|
| `projects` | 12 | token, name, type, original source text, ai flag, draft, revision, updated |
| `entities` | 269 | requirement rows, register records, assistant transcripts (JSON per entity) |
| `events` | 68 | append-only audit events with before/after |
| `snapshots` | 8 | full-project JSON versions |
| `PRAGMA user_version` | 1 | schema version |

Hard invariants to preserve across every stage:

1. **Evidence validity.** For all 269 entities, every `refs[]` entry must still satisfy
   `source[start:end] == quote` (or, for response-sourced spans, match the stored
   `Client response` title).
2. **Revision sequence.** `projects.revision` must never decrease and no future write may be
   accepted against a stale value.
3. **Snapshot fidelity.** `snapshots.body` must remain parseable and restorable; a restore from any
   migrated snapshot must produce a workspace equal to the pre-migration restore.
4. **Event immutability.** Existing `events` rows are never rewritten; only new columns may be added
   with backfilled defaults.
5. **Project identity.** `projects.token` values must not change — they are live bookmarks and
   `localStorage` library keys.

Treat all 12 projects as client data: **do not delete, truncate, or "clean" any of them**, and do not
run the migration against this file first. Always migrate a copy.

---

## 2. Preconditions (do these first, in this order)

### P-0.1 Establish version control (blocking)

`BriefReady/.git` is empty; `git rev-parse --show-toplevel` resolves to `C:/Users/GODSON`, which has
no commits. There is currently no baseline diff and no rollback. The brief forbids automatic commits,
so this is a user action:

```bash
cd "C:/Users/GODSON/Downloads/BriefReady"
git init
# add .gitignore entries for: Siddharth/.venv/, **/node_modules/, Godson/dist/, *.sqlite3*,
#                             **/__pycache__/, .pytest_cache/
git add -A && git commit -m "Baseline: BriefReady as audited for 2.0 Phase 0"
```

Do not start Phase 1 without this. Without it, "keep modifications reviewable" is unenforceable.

### P-0.2 Out-of-band backup of the live database

```bash
cd "C:/Users/GODSON/Downloads/BriefReady"
STAMP=$(date +%Y%m%dT%H%M%S)
mkdir -p "$TEMP/briefready-backup-$STAMP"
# sqlite3 CLI may be absent on Windows; use Python (any 3.8+)
py -3 - <<'PY'
import sqlite3, os, shutil
src = "Siddharth/briefready.sqlite3"
dst = os.path.join(os.environ["TEMP"], "br-audit-copy.sqlite3")
s = sqlite3.connect(src); d = sqlite3.connect(dst)
with d: s.backup(d)
d.close(); s.close()
print("copied ->", dst)
PY
```

Copy the resulting file to two locations (one off-machine). Snapshots inside the DB are **not** a
backup — they share the file (TD-10).

### P-0.3 Reproducible dependencies

Pin Python deps (`requirements.lock` via uv/pip-tools) so migration verification runs on the same
FastAPI/Pydantic versions everywhere. Keep `requirements.txt` ranges as the readable input.

### P-0.4 Baseline test run recorded

```bash
py -3 -m pytest -q -p no:cacheprovider Anushree
```

Current recorded baseline: **32 passed** (Python 3.15, isolated temp `BRIEFREADY_DB`). Any stage that
changes this number must justify the delta.

---

## 3. Target architecture

```
                    ┌───────────────────────────────────────────────┐
  React SPA ──────▶ │ FastAPI composition root (Siddharth/api.py)    │
  (hash routes)     │  /api      legacy contract  (frozen)           │
                    │  /api/v1   versioned surface  (new)            │
                    └───────────────┬───────────────────────────────┘
                                    │
        ┌───────────────────────────┼──────────────────────────────┐
        ▼                           ▼                              ▼
  routers/api_v1/*            services/*                     ai/{provider,
  (thin, validated)           projection, review,           prompts, evals}
                              intelligence, documents
        │                           │                              │
        └───────────────┬───────────┴──────────────┬───────────────┘
                        ▼                          ▼
                 repositories/*              domain/* (Pydantic)
                        │
              ┌─────────┴──────────┐
              ▼                    ▼
         SQLite (today)      PostgreSQL (target)
         migrations 0001→    Alembic, same schema
```

Rules that make this migration safe:

- **Legacy `/api` never changes shape.** All new capability lands on `/api/v1`. The SPA keeps working
  through the transition; new views use v1.
- **Repositories hide the database.** Services never build SQL. Today one SQLite implementation,
  later a PostgreSQL implementation behind the same protocol.
- **Domain models stay Pydantic and stay in one place.** `domain.py` becomes `domain/` with
  `requirement.py`, `register.py`, `finding.py`, `source.py`.
- **Additive columns only** on existing tables; never rename or drop during the programme.
- **Per-person folders are not deleted.** `Rojin/intelligence.py` and `Rojin/model.py` remain the
  deterministic engine; new modules import them through adapters. Moving them is a Phase 3
  refactor with its own tests, not a Phase 1 prerequisite.

---

## 4. Staged migration

### Stage M0 — Baseline and safety net (no schema change)

**Do:** P-0.1 … P-0.4; add `scripts/verify_db.py` that prints row counts, `user_version`, a
SHA-256 of canonicalised `entities` JSON, and re-validates every evidence span.
**Verify:** script output recorded before the first change; store it as
`docs/baseline-integrity.txt` (generated, not hand-written).
**Rollback:** none needed.
**Exit:** backup exists in two locations; integrity fingerprint recorded; 32 tests green.

---

### Stage M1 — Repository + service extraction (no schema change)

**Do:**
- Add `Siddharth/app/` package with `repositories/{projects,entities,events,snapshots}.py`
  implementing exactly today's SQL (move, don't rewrite).
- Move `api.py::workspace` → `Siddharth/app/services/projection.py` (fixes TD-21, TD-22: memoised
  `by_id`, iterative `applies()`, guarded parent lookup — TD-11).
- Keep `Siddharth/api.py` as the composition root and **re-export** `workspace` so `review.py`'s
  late import keeps working until it is updated.
- Add `/api/v1/meta` returning states, phases, register kinds, finding kinds (single source of truth,
  TD-20 start).

**Verify:** full suite green; `verify_db.py` fingerprint unchanged; a diff of generated SQL shows
only parameterised statements moved verbatim.
**Rollback:** revert the commit; no data changed.
**Exit:** behaviour identical, tests green, no schema touched.

---

### Stage M2 — Migration runner + `findings` schema (additive)

**Do:**
- Add an ordered runner: `app/migrations/__init__.py` exposing `MIGRATIONS = [(2, "0002_intelligence.sql")]`
  applied inside one transaction, bumping `user_version`; refuse to run if `user_version` is newer,
  and refuse to skip versions. (Replaces the `RuntimeError` ceiling in `store.db()`; TD-08.)
- `0002_intelligence.sql` creates only **new** tables (see §5.1) and one index set. No existing table
  is altered.
- `store.db()` calls the runner instead of the inline bootstrap.

**Verify:** on a **copy** of the live DB: `user_version` 1 → 2, all 12/269/68/8 counts unchanged,
fingerprint of `entities` unchanged, `verify_db.py` evidence revalidation passes, old app code still
opens the DB (forward-compatible read).
**Rollback:** restore the copy; the runner is additive so downgrade is "ignore the tables".
**Exit:** migration is idempotent (running twice is a no-op) and covered by a test that opens a copy
at version 1 and asserts version 2 with identical counts.

---

### Stage M3 — Intelligence write path (Phase 1 delivery)

**Do:** implement the Phase 1 engine (see `BRIEFREADY_PHASE_1_PLAN.md`) writing `analysis_runs` and
`findings`; expose `/api/v1/...`; add the Intelligence view.
**Verify:** existing suite green; new suites green; findings never auto-confirm a requirement;
re-running analysis on an unchanged revision produces zero duplicate findings (fingerprint unique
constraint).
**Rollback:** delete findings for a project via a documented `analysis_runs` cascade; legacy tables
untouched, so the product behaves exactly as before Phase 1 if v1 is unused.
**Exit:** Phase 1 definition of done met with the live DB copy as one of the fixtures.

---

### Stage M4 — Normalise requirements and registers (Phase 3)

**Do:** add relational tables (`requirements`, `requirement_spans`, `registers`, `transcript_turns`)
and a **SQLite→SQLite backfill** that decomposes the JSON blobs, keyed by `(project, id)` with FKs.
Keep `entities` readable as a projection during the transition (dual-read: relational first, blob
fallback), and keep writing the blob on save so any rollback is safe.
**Verify:** for each project, the relational projection serialises back to a document equal to the
blob (canonical JSON compare); evidence spans revalidate; `workspace()` output byte-identical for all
12 projects (snapshot the projection before and after and diff).
**Rollback:** stop reading relational tables (feature flag `BRIEFREADY_RELATIONAL_READ=0`); blobs are
current because dual-write never stopped.
**Exit:** dual-read for one full development cycle with no divergence reported, then flip the flag.

---

### Stage M5 — PostgreSQL adoption (Phase 3 end)

**Do:**
- Write Alembic migrations producing the **same** tables/columns as M4 plus PostgreSQL types.
- Add `Repository` protocol implementations for PostgreSQL (`app/repositories/postgres/*`).
- Bring up Postgres locally (Docker compose checked into the repo, no credentials committed).
- Run `scripts/export_sqlite.py` → canonical JSON bundle → `scripts/import_postgres.py`, preserving
  tokens, revisions, timestamps, and snapshot bodies verbatim.
- Run both backends in parallel for a verification window: replay the recorded `events` sequence and
  compare projections.

**Verify (mandatory, per project, before cutover):** counts equal; canonical JSON equal; projection
equal; evidence spans valid; snapshot restore equal; `/api` and `/api/v1` responses compare equal for
the same requests; a restore drill from an exported bundle into a fresh Postgres database.
**Rollback:** keep SQLite authoritative until all 12 projects pass; flip the connection flag back.
**Exit:** cutover only after a written verification report, with SQLite retained read-only for one
release.

---

### Stage M6 — Multi-tenancy and object storage (Phase 4, design only here)

- `users`, `workspaces`, `memberships(role)`, `projects.workspace_id`; backfill a single default
  workspace containing all 12 existing projects, owned by the first authenticated account.
- `sources` + `source_files` tables and object storage keys; originals immutable, access via signed
  URLs only after a membership check.
- Migration must be additive and must not expose existing projects publicly: default workspace is
  private until an owner is explicitly assigned.

**Not in scope until TD-01 is designed and signed off.**

---

## 5. Schema mapping

### 5.1 New in migration `0002_intelligence` (Phase 1)

```sql
CREATE TABLE analysis_runs (
  id            TEXT PRIMARY KEY,
  project       TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  revision      INTEGER NOT NULL,
  engine_version TEXT NOT NULL,
  prompt_version TEXT,
  status        TEXT NOT NULL,           -- 'queued' | 'running' | 'succeeded' | 'failed'
  mode          TEXT NOT NULL,           -- 'deterministic' | 'semantic'
  stats         TEXT NOT NULL DEFAULT '{}',  -- counts, timings, token usage
  error         TEXT,
  started       TEXT NOT NULL,
  finished      TEXT
);
CREATE INDEX analysis_run_project ON analysis_runs(project, started);

CREATE TABLE findings (
  id            TEXT PRIMARY KEY,
  project       TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  run_id        TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,   -- contradiction | duplicate | quality | ambiguity
                                 -- | scope_change | risk
  fingerprint   TEXT NOT NULL,   -- sha256(kind + normalised subject keys)
  severity      TEXT NOT NULL,   -- Low | Medium | High | Critical
  score         INTEGER,         -- 0..100 for quality; 0..25 for risk
  status        TEXT NOT NULL,   -- open | accepted | dismissed | resolved
  requirement   TEXT,            -- primary requirement id, nullable
  data          TEXT NOT NULL,   -- full structured record (JSON)
  evidence      TEXT NOT NULL DEFAULT '[]', -- [{source,quote,start,end}]
  created       TEXT NOT NULL,
  updated       TEXT NOT NULL,
  UNIQUE(project, kind, fingerprint)
);
CREATE INDEX finding_project ON findings(project, kind, status);
CREATE INDEX finding_requirement ON findings(project, requirement);
```

Why JSON payloads here, when TD-07 says JSON is the problem? Because these records are
**read-mostly, versioned by the engine, and always fetched whole**; they are not joined in queries.
Normalising statement text and evidence offsets inside findings is deferred to M4, where the
`source`/`spans` tables exist to reference. The unique `(project, kind, fingerprint)` is what makes
re-analysis idempotent, which the blob design cannot do.

### 5.2 Existing → normalised (Phase 3, M4)

| Today | Target table | Notes |
|---|---|---|
| `projects` | `projects` | + `workspace_id` (M6), + `source_sha256` |
| `entities` kind=`rows` | `requirements` + `requirement_spans` | `parent` → FK `parent_id` (nullable), `refs[]` → span rows; unknowns → `attributes` JSONB |
| `entities` kind=`records` | `registers` + `register_links` | `kind`/`state` become constrained columns; `related`/`parent`/`deliverable` → FK columns; remaining `extra="allow"` fields → `attributes` JSONB |
| `entities` kind=`transcript` | `transcript_turns` | stable ids (TD-12), ordered by `position` |
| `events` | `events` | + `actor`, + `code`; existing rows backfilled `actor='system'` |
| `snapshots` | `snapshots` + `snapshot_documents` | body preserved verbatim in `documents.document` for byte-faithful restore |
| `projects.source` | `sources` + `source_files` (M6) | first row is the original `plain_text` source with `id='original'` to keep `refs.source` values valid |

PostgreSQL type mapping: `TEXT` → `text`, timestamps → `timestamptz` (values are already ISO-8601
with UTC offsets), JSON → `jsonb`, ids stay `text` (uuid4 hex) rather than `uuid` to avoid rewriting
every stored reference in snapshots.

---

## 6. Verification protocol (run at every stage)

`scripts/verify_db.py` (added in M0) is the gate. It must print and exit non-zero on any mismatch:

1. `PRAGMA user_version` equals expected.
2. Row counts for `projects`, `entities`, `events`, `snapshots` (and new tables) match expectations.
3. Canonical SHA-256 over `entities(project, kind, id, body)` ordered by key — identical pre/post for
   non-migrating stages.
4. Every `refs[]` span revalidates against its source (`original` → `projects.source`, otherwise the
   `Client response` record).
5. Every `parent`, `mergedInto`, `related`, `deliverable` id resolves within the same project.
6. Every `snapshots.body` parses and its `rows`/`records` revalidate.
7. `workspace()` projection for every project is reproducible and (for M4/M5) identical to the
   pre-migration capture.

Plus, per stage: `pytest -q -p no:cacheprovider Anushree` green, `tsc --noEmit` green.

---

## 7. Risk register for the migration itself

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| MR-1 | No version control ⇒ unrecoverable bad edit | High | Critical | P-0.1 before any code change; user action |
| MR-2 | Backup is only the in-DB snapshots; file loss destroys all 12 projects | Medium | Critical | P-0.2 two copies, off-machine |
| MR-3 | Evidence spans break under re-encoding (Unicode/offsets) | Medium | High | Spans are code-point offsets validated on every write; verify_db re-validates all 269 entities after each stage |
| MR-4 | `workspace()` `KeyError` on dangling parent makes a project unopenable | Medium | High | TD-11 guard lands in M1, before any data movement |
| MR-5 | Dual-write divergence during M4 | Medium | High | Canonical JSON compare per project; fail the stage on any diff |
| MR-6 | Snapshot restore differs after normalisation | Low | High | Keep snapshot body verbatim; restore reads `snapshot_documents` |
| MR-7 | Postgres importer mangles timestamps/timezones | Medium | Medium | Import as `timestamptz` preserving the original ISO string in a shadow column; compare strings, not parsed values |
| MR-8 | 12 live projects are demo data and can be discarded | Unknown | Critical | Assume client data. Ask the owner before any destructive step (Decision D2) |
| MR-9 | Migration runner applied to the wrong database path | Medium | High | Run against a copy; assert the path and `user_version` before writing; refuse if the file is the production path during tests |

---

## 8. Rollback summary

| Stage | Rollback |
|---|---|
| M1 (extraction) | Revert commit; no data touched |
| M2 (0002 tables) | Restore DB copy; new tables are inert |
| M3 (findings) | Delete `analysis_runs`/`findings` rows (cascade); legacy path unaffected |
| M4 (normalised) | Set `BRIEFREADY_RELATIONAL_READ=0`; blobs remained authoritative |
| M5 (Postgres) | Flip connection back to SQLite; it stayed authoritative and read-write |
| M6 (tenancy) | Additive columns; revert flag `BRIEFREADY_TENANCY=0` |

No stage requires a destructive `DROP` or an in-place column rename. That is deliberate: the product
is live and the only backups are copies the operator takes.

---

## 9. Recommendations and decisions

**Recommendation:** run M0 + M1 + M2 as Phase 1 preparation (they are prerequisites for a clean
Phase 1 write path), deliver the Phase 1 intelligence slice on top of them, and postpone M4–M6 to
Phase 3/4 exactly as staged. Do **not** attempt PostgreSQL alongside Phase 1 — the schema being
migrated would change underneath the migration, doubling the work and the risk.

Decisions requiring the owner's sign-off (also listed in the Phase 1 plan):

- **D1** Version control baseline (blocking).
- **D2** Confirm the 12 stored projects may be used as migration fixtures (copies only).
- **D3** PostgreSQL timing: after Phase 1 (recommended) vs now.
- **D4** Whether semantic AI analysis may call Groq by default or must be opt-in per project (cost).
- **D5** Object storage choice for Phase 2 originals (local disk for dev, S3-compatible for deploy).
- **D6** Authentication approach for Phase 4 (self-hosted sessions vs managed identity provider).
