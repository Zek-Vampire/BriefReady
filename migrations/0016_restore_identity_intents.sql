-- Preserve historical member roles during an isolated restore without
-- silently granting access to an unmapped account.
CREATE TABLE IF NOT EXISTS workspace_restore_identity_intents (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  project TEXT REFERENCES projects(token) ON DELETE CASCADE,
  source_user_id TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('organization_member','project_member')),
  role TEXT NOT NULL,
  mapped_user_id TEXT REFERENCES users(id),
  created TEXT NOT NULL,
  UNIQUE(organization_id,project,source_user_id,source_kind)
);
CREATE INDEX IF NOT EXISTS restore_identity_intent_scope ON workspace_restore_identity_intents(organization_id,project,source_kind);

CREATE TRIGGER IF NOT EXISTS workspace_generation_restore_intents_insert AFTER INSERT ON workspace_restore_identity_intents BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=NEW.organization_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_restore_intents_update AFTER UPDATE ON workspace_restore_identity_intents BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (OLD.organization_id,NEW.organization_id);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_restore_intents_delete AFTER DELETE ON workspace_restore_identity_intents BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=OLD.organization_id;
END;
