ALTER TABLE delivery_credentials ADD COLUMN webhook_scope INTEGER NOT NULL DEFAULT 0 CHECK(webhook_scope IN (0,1));
CREATE TABLE delivery_hooks(
 connection_id TEXT PRIMARY KEY REFERENCES delivery_connections(id), generation TEXT NOT NULL,
 routing TEXT NOT NULL UNIQUE, callback TEXT NOT NULL, registration TEXT, expires INTEGER,
 site TEXT NOT NULL, destination TEXT NOT NULL, connection_version INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('registering','active','uncertain','expired','removal_pending','disabled','reauth')),
 lease INTEGER NOT NULL, UNIQUE(site,registration)
);
CREATE INDEX delivery_hook_expiry ON delivery_hooks(state,expires);
CREATE TRIGGER delivery_hook_disconnect AFTER UPDATE OF state ON delivery_connections
WHEN NEW.state<>'active' BEGIN
 UPDATE delivery_hooks SET state='removal_pending',lease=0 WHERE connection_id=NEW.id AND state<>'disabled';
END;

CREATE TABLE delivery_grants(
 connection_id TEXT PRIMARY KEY REFERENCES delivery_connections(id),
 grantor TEXT NOT NULL REFERENCES users(id),security_version INTEGER NOT NULL,
 connection_version INTEGER NOT NULL, generation TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
);
CREATE INDEX delivery_grant_actor ON delivery_grants(grantor,enabled);
CREATE INDEX delivery_sync_due ON delivery_jobs(kind,state,due,operation_id);
CREATE TRIGGER delivery_grant_connection AFTER UPDATE OF state,version ON delivery_connections BEGIN
 UPDATE delivery_grants SET enabled=0 WHERE connection_id=NEW.id;
END;
CREATE TRIGGER delivery_grant_account AFTER UPDATE OF security_version ON users
WHEN NEW.security_version<>OLD.security_version BEGIN
 UPDATE delivery_grants SET enabled=0 WHERE grantor=NEW.id;
END;
CREATE TRIGGER delivery_grant_archive AFTER UPDATE OF archived_at,kind ON organizations
WHEN NEW.archived_at IS NOT NULL OR NEW.kind='quarantine' BEGIN
 UPDATE delivery_grants SET enabled=0 WHERE connection_id IN (SELECT id FROM delivery_connections WHERE organization_id=NEW.id);
END;
CREATE TRIGGER delivery_revoke_members_DELETE AFTER DELETE ON members  BEGIN
 UPDATE delivery_grants SET enabled=0 WHERE grantor=OLD.user_id AND connection_id IN
 (SELECT id FROM delivery_connections WHERE project=OLD.project);
END;
CREATE TRIGGER delivery_revoke_members_UPDATE AFTER UPDATE ON members WHEN NEW.role NOT IN ('Owner') OR NEW.user_id<>OLD.user_id OR NEW.project<>OLD.project BEGIN
 UPDATE delivery_grants SET enabled=0 WHERE grantor=OLD.user_id AND connection_id IN
 (SELECT id FROM delivery_connections WHERE project=OLD.project);
END;
CREATE TRIGGER delivery_revoke_organization_members_DELETE AFTER DELETE ON organization_members  BEGIN
 UPDATE delivery_grants SET enabled=0 WHERE grantor=OLD.user_id AND connection_id IN
 (SELECT id FROM delivery_connections WHERE organization_id=OLD.organization_id);
END;
CREATE TRIGGER delivery_revoke_organization_members_UPDATE AFTER UPDATE ON organization_members WHEN NEW.role NOT IN ('Owner','Admin') OR NEW.user_id<>OLD.user_id OR NEW.organization_id<>OLD.organization_id BEGIN
 UPDATE delivery_grants SET enabled=0 WHERE grantor=OLD.user_id AND connection_id IN
 (SELECT id FROM delivery_connections WHERE organization_id=OLD.organization_id);
END;
CREATE VIEW delivery_authorized AS
 SELECT c.*,g.generation AS grant_generation FROM delivery_grants g
 JOIN delivery_connections c ON c.id=g.connection_id AND c.version=g.connection_version
 JOIN users u ON u.id=g.grantor AND u.security_version=g.security_version
 JOIN projects p ON p.token=c.project AND p.organization_id=c.organization_id
 JOIN organizations o ON o.id=p.organization_id AND o.archived_at IS NULL AND o.kind<>'quarantine'
 JOIN members m ON m.project=p.token AND m.user_id=u.id AND m.role='Owner'
 JOIN organization_members om ON om.organization_id=o.id AND om.user_id=u.id AND om.role IN ('Owner','Admin')
 WHERE g.enabled=1 AND c.state='active';

CREATE TABLE delivery_restore_intents(
 id TEXT PRIMARY KEY,organization_id TEXT NOT NULL REFERENCES organizations(id), project TEXT NOT NULL REFERENCES projects(token),
 provider TEXT NOT NULL CHECK(provider IN ('github','jira')), external_site TEXT NOT NULL,destination_id TEXT NOT NULL,
 requirement_id TEXT NOT NULL,approved_hash TEXT NOT NULL,operation_id TEXT NOT NULL,
 external_id TEXT,external_key TEXT,external_status TEXT,verified INTEGER,provenance TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('unverified','verified','uncertain','blocked')),
 UNIQUE(project,provider,external_site,destination_id,requirement_id),UNIQUE(project,operation_id)
);
CREATE TRIGGER delivery_restore_scope BEFORE INSERT ON delivery_restore_intents WHEN NOT EXISTS
 (SELECT 1 FROM projects WHERE token=NEW.project AND organization_id=NEW.organization_id)
 BEGIN SELECT RAISE(ABORT,'invalid restore scope'); END;
CREATE TRIGGER delivery_restore_insert AFTER INSERT ON delivery_restore_intents BEGIN
 UPDATE organizations SET generation=generation+1 WHERE id=NEW.organization_id;
END;
CREATE TRIGGER delivery_restore_update AFTER UPDATE ON delivery_restore_intents BEGIN
 UPDATE organizations SET generation=generation+1 WHERE id IN (OLD.organization_id,NEW.organization_id);
END;
CREATE TRIGGER delivery_restore_delete AFTER DELETE ON delivery_restore_intents BEGIN
 UPDATE organizations SET generation=generation+1 WHERE id=OLD.organization_id;
END;
CREATE VIEW delivery_archive AS
 SELECT l.id,c.organization_id,l.project,c.provider,c.external_site,c.destination_id,l.requirement_id,l.approved_hash,
 l.operation_id,l.external_id,l.external_key,l.external_status,l.verified,coalesce(r.provenance,l.project) provenance,
 CASE WHEN l.state='linked' AND l.external_id IS NOT NULL THEN 'unverified' ELSE 'uncertain' END state
 FROM delivery_links l JOIN delivery_connections c ON c.id=l.connection_id AND c.project=l.project
 LEFT JOIN delivery_restore_intents r ON r.project=l.project AND r.operation_id=l.operation_id
 UNION ALL SELECT * FROM delivery_restore_intents WHERE state<>'verified';
-- Any imported operation lacking a structured reservation is a legacy gap.
CREATE VIEW delivery_legacy AS
 SELECT a.project,json_extract(a.detail,'$.provider') provider,json_extract(a.detail,'$.site') site,
 json_extract(a.detail,'$.destination') destination FROM audit_events a
 WHERE a.action LIKE 'imported.%integration.%' AND a.resource_type='integration'
 AND (a.action LIKE '%.intent' OR a.action LIKE '%.linked' OR a.action LIKE '%.uncertain' OR a.action LIKE '%.reconcile' OR a.action LIKE '%.attached')
 AND NOT EXISTS(SELECT 1 FROM delivery_restore_intents r WHERE r.project=a.project
 AND r.operation_id=json_extract(a.detail,'$.operation') AND r.provider=json_extract(a.detail,'$.provider')
 AND r.destination_id=json_extract(a.detail,'$.destination') AND r.external_site=json_extract(a.detail,'$.site')
 AND r.requirement_id=json_extract(a.detail,'$.requirement'));
