-- Migration 0005 — transaction assertions and managed document tables.
-- D1 rejects a statement that violates CHECK constraints and rolls back its batch.
CREATE TABLE IF NOT EXISTS mutation_assertion (
  singleton  INTEGER PRIMARY KEY CHECK (singleton = 1),
  authorized INTEGER NOT NULL CHECK (authorized = 1)
);

-- These tables were previously created lazily by request handlers. Keep their
-- schema compatible with existing installations while making fresh installs
-- and upgrades create them before traffic reaches the Worker.
CREATE TABLE IF NOT EXISTS document_store (
  key         TEXT PRIMARY KEY,
  project     TEXT NOT NULL,
  sha256      TEXT NOT NULL,
  size        INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  chunk_size  INTEGER NOT NULL,
  uploaded    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_chunks (
  key         TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  data        TEXT NOT NULL,
  PRIMARY KEY (key, chunk_index)
);

CREATE INDEX IF NOT EXISTS doc_store_project ON document_store(project);
CREATE INDEX IF NOT EXISTS doc_chunks_key ON document_chunks(key, chunk_index);
