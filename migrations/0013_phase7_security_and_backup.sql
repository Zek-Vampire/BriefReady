-- Phase 7 hardening: retain project-invitation provenance, remove migration
-- membership inferred only from an unaccepted project invite, and provide a
-- generation counter for complete organization snapshots.
ALTER TABLE invitations ADD COLUMN created_by TEXT REFERENCES users(id);
ALTER TABLE organizations ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;

DELETE FROM organization_members
WHERE organization_id LIKE 'legacy:%'
  AND NOT EXISTS (
    SELECT 1 FROM projects p JOIN members m ON m.project=p.token
    WHERE 'legacy:'||p.token=organization_members.organization_id
      AND m.user_id=organization_members.user_id
  );

CREATE TABLE IF NOT EXISTS workspace_backup_runs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  actor TEXT NOT NULL REFERENCES users(id),
  generation INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('exporting','complete','stale','cancelled','failed')),
  created TEXT NOT NULL,
  expires INTEGER NOT NULL,
  cursor TEXT,
  audit_cutoff_at TEXT,
  audit_cutoff_id TEXT,
  manifest TEXT
);
CREATE INDEX IF NOT EXISTS workspace_backup_scope ON workspace_backup_runs(organization_id,actor,expires);

CREATE TRIGGER IF NOT EXISTS workspace_generation_org_update
AFTER UPDATE OF name,archived_at ON organizations BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_org_member_insert AFTER INSERT ON organization_members BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=NEW.organization_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_org_member_update AFTER UPDATE ON organization_members BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=OLD.organization_id OR id=NEW.organization_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_org_member_delete AFTER DELETE ON organization_members BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=OLD.organization_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_org_invite_insert AFTER INSERT ON organization_invitations BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=NEW.organization_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_org_invite_update AFTER UPDATE ON organization_invitations BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=OLD.organization_id OR id=NEW.organization_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_org_invite_delete AFTER DELETE ON organization_invitations BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=OLD.organization_id;
END;

CREATE TRIGGER IF NOT EXISTS workspace_generation_project_insert AFTER INSERT ON projects BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=NEW.organization_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_project_update AFTER UPDATE ON projects BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=OLD.organization_id OR id=NEW.organization_id;
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_project_delete AFTER DELETE ON projects BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=OLD.organization_id;
END;

CREATE TRIGGER IF NOT EXISTS workspace_generation_entities_insert AFTER INSERT ON entities BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_entities_update AFTER UPDATE ON entities BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_entities_delete AFTER DELETE ON entities BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_events_insert AFTER INSERT ON events BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_events_update AFTER UPDATE ON events BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_events_delete AFTER DELETE ON events BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_snapshots_insert AFTER INSERT ON snapshots BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_snapshots_update AFTER UPDATE ON snapshots BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_snapshots_delete AFTER DELETE ON snapshots BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;

CREATE TRIGGER IF NOT EXISTS workspace_generation_members_insert AFTER INSERT ON members BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_members_update AFTER UPDATE ON members BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_members_delete AFTER DELETE ON members BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_project_invites_insert AFTER INSERT ON invitations BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_project_invites_update AFTER UPDATE ON invitations BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_project_invites_delete AFTER DELETE ON invitations BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;

CREATE TRIGGER IF NOT EXISTS workspace_generation_sources_insert AFTER INSERT ON sources BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_sources_update AFTER UPDATE ON sources BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_sources_delete AFTER DELETE ON sources BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_source_versions_insert AFTER INSERT ON source_versions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_source_versions_update AFTER UPDATE ON source_versions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_source_versions_delete AFTER DELETE ON source_versions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_extractions_insert AFTER INSERT ON source_extractions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT p.organization_id FROM projects p JOIN source_versions v ON v.project=p.token WHERE v.id=NEW.version);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_extractions_update AFTER UPDATE ON source_extractions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT p.organization_id FROM projects p JOIN source_versions v ON v.project=p.token WHERE v.id IN (OLD.version,NEW.version));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_extractions_delete AFTER DELETE ON source_extractions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT p.organization_id FROM projects p JOIN source_versions v ON v.project=p.token WHERE v.id=OLD.version);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_segments_insert AFTER INSERT ON source_segments BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT p.organization_id FROM projects p JOIN source_versions v ON v.project=p.token JOIN source_extractions e ON e.version=v.id WHERE e.id=NEW.extraction);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_segments_update AFTER UPDATE ON source_segments BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT p.organization_id FROM projects p JOIN source_versions v ON v.project=p.token JOIN source_extractions e ON e.version=v.id WHERE e.id IN (OLD.extraction,NEW.extraction));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_segments_delete AFTER DELETE ON source_segments BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT p.organization_id FROM projects p JOIN source_versions v ON v.project=p.token JOIN source_extractions e ON e.version=v.id WHERE e.id=OLD.extraction);
END;
