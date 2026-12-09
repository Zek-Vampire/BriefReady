-- Migration 0001 — BriefReady base schema (D1)
-- Additive only. Creates the four core tables used by every phase.

CREATE TABLE IF NOT EXISTS projects (
  token    TEXT PRIMARY KEY,
  name     TEXT,
  type     TEXT,
  source   TEXT,
  ai       INTEGER,
  draft    TEXT,
  revision INTEGER,
  updated  TEXT
);

CREATE TABLE IF NOT EXISTS entities (
  project TEXT,
  kind    TEXT,
  id      TEXT,
  body    TEXT,
  PRIMARY KEY (project, kind, id)
);

CREATE TABLE IF NOT EXISTS events (
  id      INTEGER PRIMARY KEY,
  project TEXT,
  label   TEXT,
  at      TEXT,
  before  TEXT,
  after   TEXT
);

CREATE TABLE IF NOT EXISTS snapshots (
  id      INTEGER PRIMARY KEY,
  project TEXT,
  label   TEXT,
  at      TEXT,
  body    TEXT
);

CREATE INDEX IF NOT EXISTS event_project ON events(project, id);

