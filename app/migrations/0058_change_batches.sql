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

-- import_batches.approvals_reset (0057) holds the total number of approvals set aside by corrections to the batch
-- (each correction adds the distinct approvers whose approvals it set aside), not a count of corrections.
COMMENT ON COLUMN import_batches.approvals_reset IS 'Total approvals set aside by corrections (distinct approvers per correction, added up); not a count of resets.';

-- A task page names every approver of the request that made it: authorised requests are found by their target.
CREATE INDEX change_requests_authorise_target_idx ON change_requests (target_id) WHERE kind = 'authorise_proposal';
