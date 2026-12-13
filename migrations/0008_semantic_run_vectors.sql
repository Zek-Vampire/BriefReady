-- Phase 6 repair: durable embeddings belong to a specific resumable run.
-- Reusable cache eviction must never discard vectors required by active runs.
CREATE TABLE IF NOT EXISTS semantic_run_vectors (
  run_id        TEXT NOT NULL REFERENCES semantic_runs(run_id) ON DELETE CASCADE,
  content_hash  TEXT NOT NULL,
  model         TEXT NOT NULL,
  preprocessing TEXT NOT NULL,
  dimensions    INTEGER NOT NULL CHECK(dimensions = 384),
  vector        BLOB NOT NULL CHECK(length(vector) = 1536),
  created       TEXT NOT NULL,
  PRIMARY KEY(run_id, content_hash, model, preprocessing)
);

CREATE INDEX IF NOT EXISTS semantic_run_vector_lookup
  ON semantic_run_vectors(run_id, model, preprocessing, content_hash);

ALTER TABLE semantic_runs ADD COLUMN embedding_model TEXT NOT NULL DEFAULT '@cf/baai/bge-small-en-v1.5';
ALTER TABLE semantic_runs ADD COLUMN preprocessing TEXT NOT NULL DEFAULT 'exact-text-v1';
ALTER TABLE semantic_runs ADD COLUMN classifier_model TEXT NOT NULL DEFAULT 'openai/gpt-oss-20b';
ALTER TABLE semantic_runs ADD COLUMN prompt_version TEXT NOT NULL DEFAULT 'semantic_pairs@1';
ALTER TABLE semantic_runs ADD COLUMN candidate_queue TEXT NOT NULL DEFAULT '[]';
