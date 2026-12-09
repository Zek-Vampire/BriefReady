-- Migration 0002 — intelligence foundation (D1)
-- Additive only: analysis_runs and findings tables. No existing table is altered.

CREATE TABLE IF NOT EXISTS analysis_runs (
  id            TEXT PRIMARY KEY,
  project       TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  revision      INTEGER NOT NULL,
  engine_version TEXT NOT NULL,
  prompt_version TEXT,
  status        TEXT NOT NULL,
  mode          TEXT NOT NULL,
  stats         TEXT NOT NULL DEFAULT '{}',
  error         TEXT,
  started       TEXT NOT NULL,
  finished      TEXT
);

CREATE INDEX IF NOT EXISTS analysis_run_project ON analysis_runs(project, started);

CREATE TABLE IF NOT EXISTS findings (
  id          TEXT PRIMARY KEY,
  project     TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  run_id      TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  severity    TEXT NOT NULL,
  score       INTEGER,
  status      TEXT NOT NULL,
  requirement TEXT,
  data        TEXT NOT NULL,
  evidence    TEXT NOT NULL DEFAULT '[]',
  created     TEXT NOT NULL,
  updated     TEXT NOT NULL,
  UNIQUE(project, kind, fingerprint)
);

CREATE INDEX IF NOT EXISTS finding_project ON findings(project, kind, status);
CREATE INDEX IF NOT EXISTS finding_requirement ON findings(project, requirement);

