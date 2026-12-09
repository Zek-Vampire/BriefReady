-- Migration 0004 — workspace (D1)
-- Users, sessions, memberships, work items and audit tables.

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  handle        TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  digest   TEXT PRIMARY KEY,
  user_id  TEXT NOT NULL REFERENCES users(id),
  expires  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  project  TEXT REFERENCES projects(token),
  user_id  TEXT REFERENCES users(id),
  role     TEXT NOT NULL CHECK(role IN ('Owner','Editor','Reviewer','Viewer')),
  PRIMARY KEY (project, user_id)
);

CREATE INDEX IF NOT EXISTS member_user ON members(user_id, project);

CREATE TABLE IF NOT EXISTS invitations (
  digest    TEXT PRIMARY KEY,
  project   TEXT NOT NULL REFERENCES projects(token),
  invited   TEXT NOT NULL REFERENCES users(id),
  role      TEXT NOT NULL,
  expires   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS work_items (
  id          TEXT PRIMARY KEY,
  project     TEXT NOT NULL REFERENCES projects(token),
  kind        TEXT NOT NULL,
  version     INTEGER NOT NULL,
  status      TEXT NOT NULL,
  body        TEXT NOT NULL,
  actor       TEXT REFERENCES users(id),
  at          TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS work_project ON work_items(project, kind, at);

CREATE TABLE IF NOT EXISTS work_versions (
  item      TEXT NOT NULL REFERENCES work_items(id),
  version   INTEGER NOT NULL,
  body      TEXT NOT NULL,
  status    TEXT NOT NULL,
  actor     TEXT REFERENCES users(id),
  at        TEXT NOT NULL,
  PRIMARY KEY (item, version)
);

CREATE TABLE IF NOT EXISTS activity (
  id      INTEGER PRIMARY KEY,
  project TEXT NOT NULL REFERENCES projects(token),
  actor   TEXT REFERENCES users(id),
  action  TEXT NOT NULL,
  target  TEXT NOT NULL,
  at      TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS activity_project ON activity(project, id);

CREATE TABLE IF NOT EXISTS notices (
  id        INTEGER PRIMARY KEY,
  project   TEXT NOT NULL REFERENCES projects(token),
  recipient TEXT NOT NULL REFERENCES users(id),
  message   TEXT NOT NULL,
  target    TEXT NOT NULL,
  is_read   INTEGER NOT NULL DEFAULT 0,
  at        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS notice_user ON notices(recipient, project, id);

