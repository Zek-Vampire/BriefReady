-- Organization tenancy foundation. Every historical project is placed in an
-- isolated workspace so this migration never merges unrelated project data.
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('personal','team','quarantine')),
  created TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS organization_members (
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK(role IN ('Owner','Admin','Member')),
  created TEXT NOT NULL,
  PRIMARY KEY(organization_id,user_id)
);
CREATE INDEX IF NOT EXISTS org_member_user ON organization_members(user_id,organization_id);

CREATE TABLE IF NOT EXISTS organization_invitations (
  digest TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  invited TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK(role IN ('Admin','Member')),
  expires INTEGER NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created TEXT NOT NULL
);

ALTER TABLE projects ADD COLUMN organization_id TEXT REFERENCES organizations(id);

INSERT INTO organizations(id,name,kind,created)
SELECT 'legacy:'||p.token,
       COALESCE(NULLIF(p.name,''),'Recovered project')||' workspace',
       CASE WHEN EXISTS (SELECT 1 FROM members m JOIN users u ON u.id=m.user_id WHERE m.project=p.token AND m.role='Owner') THEN 'personal' ELSE 'quarantine' END,
       COALESCE(p.updated,datetime('now'))
FROM projects p;

INSERT INTO organization_members(organization_id,user_id,role,created)
SELECT 'legacy:'||m.project,m.user_id,
       CASE WHEN m.role='Owner' THEN 'Owner' ELSE 'Member' END,
       COALESCE(p.updated,datetime('now'))
FROM members m JOIN projects p ON p.token=m.project JOIN users u ON u.id=m.user_id
GROUP BY m.project,m.user_id,m.role;

-- Invitees receive organization membership only; their project grant is still
-- created only after consuming the existing project invitation.
INSERT OR IGNORE INTO organization_members(organization_id,user_id,role,created)
SELECT 'legacy:'||i.project,i.invited,'Member',COALESCE(p.updated,datetime('now'))
FROM invitations i JOIN projects p ON p.token=i.project JOIN users u ON u.id=i.invited;

UPDATE projects SET organization_id='legacy:'||token WHERE organization_id IS NULL;

CREATE INDEX IF NOT EXISTS projects_org ON projects(organization_id,token);
CREATE TRIGGER IF NOT EXISTS projects_organization_required_insert
BEFORE INSERT ON projects WHEN NEW.organization_id IS NULL BEGIN
  SELECT RAISE(ABORT,'project organization is required');
END;
CREATE TRIGGER IF NOT EXISTS projects_organization_required_update
BEFORE UPDATE OF organization_id ON projects WHEN NEW.organization_id IS NULL BEGIN
  SELECT RAISE(ABORT,'project organization is required');
END;
