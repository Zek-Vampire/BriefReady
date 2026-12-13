ALTER TABLE users ADD COLUMN security_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sessions ADD COLUMN id TEXT;
ALTER TABLE sessions ADD COLUMN created TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN last_seen TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN security_version INTEGER NOT NULL DEFAULT 1;
UPDATE sessions SET id='legacy_'||substr(digest,1,24) WHERE id IS NULL;
UPDATE sessions SET created=datetime('now'),last_seen=datetime('now') WHERE created='' OR last_seen='';
CREATE UNIQUE INDEX IF NOT EXISTS sessions_public_id ON sessions(id);
CREATE INDEX IF NOT EXISTS sessions_user_expiry ON sessions(user_id,expires,last_seen);
CREATE TRIGGER IF NOT EXISTS sessions_metadata_required BEFORE INSERT ON sessions
WHEN NEW.id IS NULL OR NEW.created IS NULL OR NEW.last_seen IS NULL BEGIN
  SELECT RAISE(ABORT,'session metadata is required');
END;

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  scope_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL CHECK(hits >= 0),
  updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_rate_limit_window ON auth_rate_limits(window_start);

CREATE TABLE IF NOT EXISTS account_recovery_codes (
  digest TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  batch_id TEXT NOT NULL,
  created TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS recovery_user ON account_recovery_codes(user_id,batch_id);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id),
  project TEXT REFERENCES projects(token),
  actor TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  outcome TEXT NOT NULL,
  request_id TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_org_time ON audit_events(organization_id,at,id);
CREATE INDEX IF NOT EXISTS audit_project_time ON audit_events(project,at,id);
CREATE TRIGGER IF NOT EXISTS audit_events_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT,'audit events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_events_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT,'audit events are append-only'); END;

CREATE TABLE IF NOT EXISTS security_events (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  outcome TEXT NOT NULL,
  request_id TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS security_event_user_time ON security_events(user_id,at,id);
CREATE TRIGGER IF NOT EXISTS security_events_no_update BEFORE UPDATE ON security_events BEGIN SELECT RAISE(ABORT,'security events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS security_events_no_delete BEFORE DELETE ON security_events BEGIN SELECT RAISE(ABORT,'security events are append-only'); END;
