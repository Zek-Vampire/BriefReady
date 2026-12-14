CREATE TABLE delivery_connections(
 id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects(token),organization_id TEXT NOT NULL REFERENCES organizations(id),
 provider TEXT NOT NULL CHECK(provider IN ('github','jira')),external_site TEXT NOT NULL,destination_id TEXT NOT NULL,
 installation TEXT NOT NULL,label TEXT NOT NULL,site_url TEXT NOT NULL,issue_type TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('active','paused','reauth','disconnected')),version INTEGER NOT NULL DEFAULT 1,
 created_by TEXT NOT NULL REFERENCES users(id),created INTEGER NOT NULL,updated INTEGER NOT NULL,
 webhook_id TEXT,webhook_expires INTEGER,
 UNIQUE(provider,external_site,destination_id), UNIQUE(id,project)
);
CREATE INDEX delivery_project ON delivery_connections(project,organization_id);
CREATE TRIGGER delivery_scope BEFORE INSERT ON delivery_connections WHEN NOT EXISTS
 (SELECT 1 FROM projects WHERE token=NEW.project AND organization_id=NEW.organization_id)
 BEGIN SELECT RAISE(ABORT,'invalid scope'); END;
CREATE TRIGGER delivery_scope_fixed BEFORE UPDATE OF project,organization_id,provider,external_site,destination_id,id ON delivery_connections
 BEGIN SELECT RAISE(ABORT,'immutable scope'); END;
CREATE TRIGGER delivery_org_fixed BEFORE UPDATE OF organization_id ON projects WHEN NEW.organization_id IS NOT OLD.organization_id AND EXISTS
 (SELECT 1 FROM delivery_connections WHERE project=OLD.token)
 BEGIN SELECT RAISE(ABORT,'connected project'); END;
CREATE TABLE delivery_credentials(
 connection_id TEXT PRIMARY KEY REFERENCES delivery_connections(id),sealed TEXT NOT NULL,expires INTEGER NOT NULL,lease INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE delivery_oauth(
 digest TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects(token),actor TEXT NOT NULL REFERENCES users(id),session TEXT NOT NULL,
 provider TEXT NOT NULL CHECK(provider IN ('github','jira')),expires INTEGER NOT NULL,consumed INTEGER NOT NULL DEFAULT 0 CHECK(consumed IN (0,1)),sealed TEXT
);
CREATE INDEX delivery_oauth_expiry ON delivery_oauth(expires);
CREATE TABLE delivery_links(
 id TEXT PRIMARY KEY,project TEXT NOT NULL,connection_id TEXT NOT NULL,requirement_id TEXT NOT NULL,
 approved_hash TEXT NOT NULL,operation_id TEXT NOT NULL UNIQUE,snapshot TEXT NOT NULL,
 external_id TEXT,external_key TEXT,external_url TEXT,external_status TEXT,external_updated TEXT,verified INTEGER,
 state TEXT NOT NULL CHECK(state IN ('pending','linked','uncertain','cancelled')),created INTEGER NOT NULL,updated INTEGER NOT NULL,
 FOREIGN KEY(connection_id,project) REFERENCES delivery_connections(id,project),
 UNIQUE(connection_id,requirement_id),UNIQUE(connection_id,external_id)
);
CREATE TRIGGER delivery_basis BEFORE UPDATE OF id,project,connection_id,requirement_id,approved_hash,operation_id,snapshot ON delivery_links
 BEGIN SELECT RAISE(ABORT,'immutable approval'); END;
CREATE TABLE delivery_jobs(
 operation_id TEXT PRIMARY KEY REFERENCES delivery_links(operation_id),digest TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('create','sync','reconcile')),
 state TEXT NOT NULL CHECK(state IN ('queued','sending','linked','retryable','uncertain','failed','cancelled')),
 actor TEXT REFERENCES users(id),session TEXT,attempt INTEGER NOT NULL DEFAULT 0,due INTEGER NOT NULL,
 lease INTEGER NOT NULL DEFAULT 0,nonce TEXT,dirty INTEGER NOT NULL DEFAULT 0,started INTEGER NOT NULL
);
CREATE INDEX delivery_due ON delivery_jobs(state,due);
CREATE TABLE delivery_receipts(
 connection_id TEXT NOT NULL REFERENCES delivery_connections(id),delivery TEXT NOT NULL,digest TEXT NOT NULL,received INTEGER NOT NULL,
 PRIMARY KEY(connection_id,delivery), UNIQUE(connection_id,digest)
);
CREATE INDEX delivery_received ON delivery_receipts(received);
CREATE TABLE delivery_events(
 id TEXT PRIMARY KEY,connection_id TEXT NOT NULL REFERENCES delivery_connections(id),actor TEXT REFERENCES users(id),
 action TEXT NOT NULL,operation_id TEXT,external_id TEXT,previous TEXT,status TEXT,approved_hash TEXT,at INTEGER NOT NULL
);
CREATE INDEX delivery_history ON delivery_events(connection_id,at,id);
CREATE INDEX delivery_quota ON delivery_events(action,at,actor);
CREATE TRIGGER delivery_no_edit BEFORE UPDATE ON delivery_events BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER delivery_no_delete BEFORE DELETE ON delivery_events BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER delivery_generation AFTER INSERT ON delivery_events BEGIN
 UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM delivery_connections WHERE id=NEW.connection_id);
END;
CREATE INDEX delivery_installation ON delivery_connections(provider,installation,state);
CREATE INDEX delivery_link_page ON delivery_links(project,id);
CREATE INDEX delivery_connection_events ON delivery_events(connection_id,operation_id);
