-- Extend the workspace snapshot generation to every durable project record
-- in the documented archive boundary. Operational/security state and
-- regenerable vector caches remain excluded from that boundary.

CREATE TRIGGER IF NOT EXISTS workspace_generation_source_events_insert AFTER INSERT ON source_events BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_source_events_update AFTER UPDATE ON source_events BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_source_events_delete AFTER DELETE ON source_events BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;

CREATE TRIGGER IF NOT EXISTS workspace_generation_project_repairs_insert AFTER INSERT ON project_repairs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_project_repairs_update AFTER UPDATE ON project_repairs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_project_repairs_delete AFTER DELETE ON project_repairs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;

CREATE TRIGGER IF NOT EXISTS workspace_generation_work_items_insert AFTER INSERT ON work_items BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_work_items_update AFTER UPDATE ON work_items BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_work_items_delete AFTER DELETE ON work_items BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_work_versions_insert AFTER INSERT ON work_versions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT p.organization_id FROM projects p JOIN work_items w ON w.project=p.token WHERE w.id=NEW.item);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_work_versions_update AFTER UPDATE ON work_versions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT p.organization_id FROM projects p JOIN work_items w ON w.project=p.token WHERE w.id IN (OLD.item,NEW.item));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_work_versions_delete AFTER DELETE ON work_versions BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT p.organization_id FROM projects p JOIN work_items w ON w.project=p.token WHERE w.id=OLD.item);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_activity_insert AFTER INSERT ON activity BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_activity_update AFTER UPDATE ON activity BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_activity_delete AFTER DELETE ON activity BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_notices_insert AFTER INSERT ON notices BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_notices_update AFTER UPDATE ON notices BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_notices_delete AFTER DELETE ON notices BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;

CREATE TRIGGER IF NOT EXISTS workspace_generation_document_store_insert AFTER INSERT ON document_store BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_document_store_update AFTER UPDATE ON document_store BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_document_store_delete AFTER DELETE ON document_store BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_document_chunks_insert AFTER INSERT ON document_chunks BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT p.organization_id FROM projects p JOIN document_store d ON d.project=p.token WHERE d.key=NEW.key);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_document_chunks_update AFTER UPDATE ON document_chunks BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT p.organization_id FROM projects p JOIN document_store d ON d.project=p.token WHERE d.key IN (OLD.key,NEW.key));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_document_chunks_delete AFTER DELETE ON document_chunks BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT p.organization_id FROM projects p JOIN document_store d ON d.project=p.token WHERE d.key=OLD.key);
END;

CREATE TRIGGER IF NOT EXISTS workspace_generation_analysis_runs_insert AFTER INSERT ON analysis_runs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_analysis_runs_update AFTER UPDATE ON analysis_runs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_analysis_runs_delete AFTER DELETE ON analysis_runs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_findings_insert AFTER INSERT ON findings BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_findings_update AFTER UPDATE ON findings BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_findings_delete AFTER DELETE ON findings BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_runs_insert AFTER INSERT ON semantic_runs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_runs_update AFTER UPDATE ON semantic_runs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_runs_delete AFTER DELETE ON semantic_runs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_pairs_insert AFTER INSERT ON semantic_pairs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_pairs_update AFTER UPDATE ON semantic_pairs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_pairs_delete AFTER DELETE ON semantic_pairs BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_reviews_insert AFTER INSERT ON semantic_pair_reviews BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=NEW.project);
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_reviews_update AFTER UPDATE ON semantic_pair_reviews BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id IN (SELECT organization_id FROM projects WHERE token IN (OLD.project,NEW.project));
END;
CREATE TRIGGER IF NOT EXISTS workspace_generation_semantic_reviews_delete AFTER DELETE ON semantic_pair_reviews BEGIN
  UPDATE organizations SET generation=generation+1 WHERE id=(SELECT organization_id FROM projects WHERE token=OLD.project);
END;
