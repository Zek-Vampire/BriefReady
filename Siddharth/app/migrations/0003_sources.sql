-- Migration 0003 — multi-source foundation (Phase 2A).
-- Additive only. No existing table is altered, renamed or dropped; a database that has run this
-- migration still reads correctly for every Phase 0/1 feature, and the live file is not migrated
-- by this phase.
--
-- Identity model:
--   sources          one logical document in a project (what the user thinks of as "the brief")
--   source_versions  one upload of that document, immutable, numbered from 1
--   source_extractions  one deterministic extraction run for a version
--   source_segments  the citable units of that extraction (page, paragraph, sheet row, line)
--   source_events    an audit trail of uploads, retries and removals
--
-- `current_version_id` deliberately carries no foreign key: a real FK there would create a
-- cascade cycle with source_versions during project deletion. The service keeps it correct and
-- Anushree/test_sources_db.py asserts it.

CREATE TABLE sources (
  id                 TEXT PRIMARY KEY,
  project            TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  label              TEXT NOT NULL,
  removed            INTEGER NOT NULL DEFAULT 0,
  current_version_id TEXT,
  created            TEXT NOT NULL,
  updated            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS source_project ON sources(project, created);

CREATE TABLE source_versions (
  id                 TEXT PRIMARY KEY,
  source             TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  project            TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  version            INTEGER NOT NULL,
  filename           TEXT NOT NULL,
  ext                TEXT NOT NULL,
  mime               TEXT NOT NULL,
  size               INTEGER NOT NULL,
  sha256             TEXT NOT NULL,
  stored_key         TEXT NOT NULL,
  status             TEXT NOT NULL,
  extraction_version TEXT,
  error_code         TEXT,
  error_message      TEXT,
  uploaded           TEXT NOT NULL,
  UNIQUE(source, version),
  UNIQUE(source, sha256)
);

CREATE INDEX IF NOT EXISTS source_version_project ON source_versions(project, uploaded);

CREATE TABLE source_extractions (
  id                TEXT PRIMARY KEY,
  version           TEXT NOT NULL REFERENCES source_versions(id) ON DELETE CASCADE,
  extractor         TEXT NOT NULL,
  extractor_version TEXT NOT NULL,
  status            TEXT NOT NULL,
  text              TEXT NOT NULL DEFAULT '',
  char_count        INTEGER NOT NULL DEFAULT 0,
  meta              TEXT NOT NULL DEFAULT '{}',
  warnings          TEXT NOT NULL DEFAULT '[]',
  created           TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS source_extraction_version ON source_extractions(version);

CREATE TABLE source_segments (
  id          TEXT PRIMARY KEY,
  extraction  TEXT NOT NULL REFERENCES source_extractions(id) ON DELETE CASCADE,
  ordinal     INTEGER NOT NULL,
  kind        TEXT NOT NULL,
  text        TEXT NOT NULL,
  start       INTEGER NOT NULL,
  end         INTEGER NOT NULL,
  locator     TEXT NOT NULL DEFAULT '{}',
  UNIQUE(extraction, ordinal)
);

CREATE INDEX IF NOT EXISTS source_segment_extraction ON source_segments(extraction, ordinal);

CREATE TABLE source_events (
  id      INTEGER PRIMARY KEY,
  project TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  source  TEXT NOT NULL,
  version TEXT,
  label   TEXT NOT NULL,
  detail  TEXT NOT NULL DEFAULT '{}',
  at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS source_event_project ON source_events(project, id);
