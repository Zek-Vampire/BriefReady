-- Atomically invalidate semantic evidence snapshots whenever source evidence
-- or its provenance changes, including writes made by upload/extraction routes.
ALTER TABLE projects ADD COLUMN evidence_generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE semantic_runs ADD COLUMN evidence_generation INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER IF NOT EXISTS evidence_generation_sources_insert AFTER INSERT ON sources BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=NEW.project;
END;
CREATE TRIGGER IF NOT EXISTS evidence_generation_sources_update AFTER UPDATE ON sources BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=OLD.project OR token=NEW.project;
END;
CREATE TRIGGER IF NOT EXISTS evidence_generation_sources_delete AFTER DELETE ON sources BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=OLD.project;
END;

CREATE TRIGGER IF NOT EXISTS evidence_generation_versions_insert AFTER INSERT ON source_versions BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=NEW.project;
END;
CREATE TRIGGER IF NOT EXISTS evidence_generation_versions_update AFTER UPDATE ON source_versions BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=OLD.project OR token=NEW.project;
END;
CREATE TRIGGER IF NOT EXISTS evidence_generation_versions_delete AFTER DELETE ON source_versions BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=OLD.project;
END;

CREATE TRIGGER IF NOT EXISTS evidence_generation_extractions_insert AFTER INSERT ON source_extractions BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1
  WHERE token=(SELECT project FROM source_versions WHERE id=NEW.version);
END;
CREATE TRIGGER IF NOT EXISTS evidence_generation_extractions_update AFTER UPDATE ON source_extractions BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1
  WHERE token IN (SELECT project FROM source_versions WHERE id=OLD.version OR id=NEW.version);
END;
CREATE TRIGGER IF NOT EXISTS evidence_generation_extractions_delete AFTER DELETE ON source_extractions BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1
  WHERE token=(SELECT project FROM source_versions WHERE id=OLD.version);
END;

CREATE TRIGGER IF NOT EXISTS evidence_generation_segments_insert AFTER INSERT ON source_segments BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=(
    SELECT v.project FROM source_versions v JOIN source_extractions e ON e.version=v.id WHERE e.id=NEW.extraction);
END;
CREATE TRIGGER IF NOT EXISTS evidence_generation_segments_update AFTER UPDATE ON source_segments BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token IN (
    SELECT v.project FROM source_versions v JOIN source_extractions e ON e.version=v.id WHERE e.id IN (OLD.extraction,NEW.extraction));
END;
CREATE TRIGGER IF NOT EXISTS evidence_generation_segments_delete AFTER DELETE ON source_segments BEGIN
  UPDATE projects SET evidence_generation=evidence_generation+1 WHERE token=(
    SELECT v.project FROM source_versions v JOIN source_extractions e ON e.version=v.id WHERE e.id=OLD.extraction);
END;
