-- Migration 0002 — intelligence foundation (Phase 1).
-- Additive only: two new tables and their indexes. No existing table is altered, renamed or
-- dropped, so a database that has run this migration remains readable by older code.

CREATE TABLE analysis_runs (
  id             TEXT PRIMARY KEY,
  project        TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  revision       INTEGER NOT NULL,
  engine_version TEXT NOT NULL,
  prompt_version TEXT,
  status         TEXT NOT NULL,           -- queued | running | succeeded | failed
  mode           TEXT NOT NULL,           -- deterministic | semantic
  stats          TEXT NOT NULL DEFAULT '{}',
  error          TEXT,
  started        TEXT NOT NULL,
  finished       TEXT
);

CREATE INDEX IF NOT EXISTS analysis_run_project ON analysis_runs(project, started);

CREATE TABLE findings (
  id          TEXT PRIMARY KEY,
  project     TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  run_id      TEXT NOT NULL REFERENCES analysis_runs(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,              -- contradiction | duplicate | quality
                                          -- | ambiguity | scope_change | risk
  fingerprint TEXT NOT NULL,              -- sha256(kind + normalised subject keys)
  severity    TEXT NOT NULL,              -- Low | Medium | High | Critical
  score       INTEGER,                    -- 0..100 quality, 0..25 risk
  status      TEXT NOT NULL,              -- open | accepted | dismissed | resolved
  requirement TEXT,                       -- primary requirement id, nullable
  data        TEXT NOT NULL,              -- the whole structured record (JSON)
  evidence    TEXT NOT NULL DEFAULT '[]',
  created     TEXT NOT NULL,
  updated     TEXT NOT NULL,
  UNIQUE(project, kind, fingerprint)
);

CREATE INDEX IF NOT EXISTS finding_project ON findings(project, kind, status);
CREATE INDEX IF NOT EXISTS finding_requirement ON findings(project, requirement);
