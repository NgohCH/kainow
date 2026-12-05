-- Batches of changes (call 10): one line naming a many-task change or an import batch, shown with its requests
-- ("Import from tasks.xlsx · 48 tasks"). An import's batch id is its import_batches id, which is also every one of its
-- requests' change_requests.batch_id. Project-scoped history; a duplicate of the project starts without it.
CREATE TABLE change_batches (
  id         uuid        PRIMARY KEY,
  project_id uuid        NOT NULL REFERENCES projects (id),
  kind       text        NOT NULL CHECK (kind IN ('bulk', 'import')),
  label      text        NOT NULL,
  reason     text,
  created_by uuid        NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL
);
CREATE INDEX change_batches_project_idx ON change_batches (project_id, created_at);

-- A withdrawal's or a correction's reason, typed by a person, kept beside the project's history line (the detail
-- stays counts and ids only).
ALTER TABLE project_events ADD COLUMN reason text;
