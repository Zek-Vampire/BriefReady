CREATE TABLE IF NOT EXISTS semantic_budget_reservations (
  scope TEXT NOT NULL,
  reservation_id TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY(scope,reservation_id)
);
CREATE INDEX IF NOT EXISTS semantic_budget_window ON semantic_budget_reservations(scope,created);
