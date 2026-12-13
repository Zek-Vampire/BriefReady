-- Migration 0006 — explicitly audited, versioned project repairs.
CREATE TABLE IF NOT EXISTS project_repairs (
  project    TEXT NOT NULL REFERENCES projects(token),
  repair_key TEXT NOT NULL,
  version    INTEGER NOT NULL CHECK (version > 0),
  body       TEXT NOT NULL,
  actor      TEXT REFERENCES users(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (project, repair_key, version)
);

CREATE INDEX IF NOT EXISTS project_repairs_project ON project_repairs(project, repair_key, version);
