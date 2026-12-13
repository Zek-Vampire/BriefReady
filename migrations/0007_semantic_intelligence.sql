-- Phase 6 — project-scoped, resumable semantic comparison state.
-- Additive only; existing analysis runs and findings remain readable.

CREATE TABLE IF NOT EXISTS semantic_embeddings (
  project       TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  content_hash  TEXT NOT NULL,
  model         TEXT NOT NULL,
  preprocessing TEXT NOT NULL,
  dimensions    INTEGER NOT NULL CHECK (dimensions > 0),
  vector        BLOB NOT NULL,
  created       TEXT NOT NULL,
  PRIMARY KEY (project, content_hash, model, preprocessing)
);

CREATE INDEX IF NOT EXISTS semantic_embedding_retention
  ON semantic_embeddings(project, created);

CREATE TABLE IF NOT EXISTS semantic_runs (
  run_id             TEXT PRIMARY KEY REFERENCES analysis_runs(id) ON DELETE CASCADE,
  project            TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  revision           INTEGER NOT NULL,
  basis_hash         TEXT NOT NULL,
  statements         TEXT NOT NULL,
  stage              TEXT NOT NULL CHECK (stage IN ('embedding','candidates','classification','complete','partial','failed','cancelled','stale')),
  embedding_cursor   INTEGER NOT NULL DEFAULT 0,
  candidate_cursor   INTEGER NOT NULL DEFAULT 0,
  candidate_count    INTEGER NOT NULL DEFAULT 0,
  classified_count   INTEGER NOT NULL DEFAULT 0,
  omitted_count      INTEGER NOT NULL DEFAULT 0,
  warnings           TEXT NOT NULL DEFAULT '[]',
  error              TEXT,
  lease              TEXT,
  lease_expires      INTEGER,
  created            TEXT NOT NULL,
  updated            TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS semantic_run_project ON semantic_runs(project, created);

CREATE TABLE IF NOT EXISTS semantic_pairs (
  run_id          TEXT NOT NULL REFERENCES semantic_runs(run_id) ON DELETE CASCADE,
  project         TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  pair_id         TEXT NOT NULL,
  left_id         TEXT NOT NULL,
  right_id        TEXT NOT NULL,
  reasons         TEXT NOT NULL DEFAULT '[]',
  similarity      REAL,
  relation        TEXT CHECK (relation IS NULL OR relation IN ('equivalent','contradiction','related_distinct','unrelated','uncertain')),
  confidence      REAL,
  explanation     TEXT,
  method          TEXT,
  model           TEXT,
  prompt_version  TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','classified','accepted','dismissed','resolved')),
  review_note     TEXT,
  created         TEXT NOT NULL,
  updated         TEXT NOT NULL,
  PRIMARY KEY (run_id, pair_id)
);

CREATE INDEX IF NOT EXISTS semantic_pair_project_status ON semantic_pairs(project, run_id, status);

CREATE TABLE IF NOT EXISTS semantic_pair_reviews (
  id        TEXT PRIMARY KEY,
  project   TEXT NOT NULL REFERENCES projects(token) ON DELETE CASCADE,
  run_id    TEXT NOT NULL,
  pair_id   TEXT NOT NULL,
  actor     TEXT,
  action    TEXT NOT NULL CHECK (action IN ('accept','dismiss','resolve')),
  note      TEXT,
  at        TEXT NOT NULL,
  FOREIGN KEY (run_id, pair_id) REFERENCES semantic_pairs(run_id, pair_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS semantic_review_history ON semantic_pair_reviews(project, run_id, pair_id, at);
