-- Migration 0003 — multi-source foundation (D1)
-- Additive only. No existing table is altered, renamed or dropped.

CREATE TABLE IF NOT EXISTS sources (
  id                 TEXT PRIMARY KEY,
  project            TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  label              TEXT NOT NULL,
  removed            INTEGER NOT NULL DEFAULT 0,
  current_version_id TEXT,
  created            TEXT NOT NULL,
  updated            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS source_project ON sources(project, created);

CREATE TABLE IF NOT EXISTS source_versions (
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

CREATE TABLE IF NOT EXISTS source_extractions (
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

CREATE TABLE IF NOT EXISTS source_segments (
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

CREATE TABLE IF NOT EXISTS source_events (
  id      INTEGER PRIMARY KEY,
  project TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  source  TEXT NOT NULL,
  version TEXT,
  label   TEXT NOT NULL,
  detail  TEXT NOT NULL DEFAULT '{}',
  at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS source_event_project ON source_events(project, id);

