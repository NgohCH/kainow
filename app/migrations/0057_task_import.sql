-- Task import (D161): a spreadsheet of tasks becomes human proposals, one batch per file. A batch is project-scoped;
-- a duplicate of the project gets its own window and history, so neither table is copied.
CREATE TABLE import_batches (
  id              uuid        PRIMARY KEY,
  project_id      uuid        NOT NULL REFERENCES projects (id),
  file_name       text        NOT NULL,
  row_count       integer     NOT NULL CHECK (row_count >= 0),
  imported_by     uuid        NOT NULL REFERENCES users (id),
  imported_at     timestamptz NOT NULL,
  skipped_rows    jsonb       NOT NULL DEFAULT '[]',
  status          text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'withdrawn', 'done')),
  approvals_reset integer     NOT NULL DEFAULT 0 CHECK (approvals_reset >= 0)
);
CREATE INDEX import_batches_project_idx ON import_batches (project_id, imported_at);

ALTER TABLE human_proposals
  ADD COLUMN import_batch_id uuid REFERENCES import_batches (id),
  ADD COLUMN import_line     integer,
  ADD COLUMN import_ref      text,
  ADD COLUMN assignee_id     uuid REFERENCES users (id),
  ADD COLUMN invite_email    text,
  ADD COLUMN due_on          date;
CREATE INDEX human_proposals_import_idx ON human_proposals (import_batch_id) WHERE import_batch_id IS NOT NULL;

-- review_status gains 'withdrawn' (the whole batch was taken back); a withdrawn proposal records who and when, like the others.
DO $$
DECLARE
  con record;
BEGIN
  FOR con IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
     WHERE c.conrelid = 'human_proposals'::regclass AND c.contype = 'c' AND cardinality(c.conkey) = 1 AND a.attname = 'review_status'
  LOOP
    EXECUTE format('ALTER TABLE human_proposals DROP CONSTRAINT %I', con.conname);
  END LOOP;
END;
$$;
ALTER TABLE human_proposals DROP CONSTRAINT human_proposals_review_complete;
ALTER TABLE human_proposals ADD CONSTRAINT human_proposals_review_status_check
  CHECK (review_status IN ('pending', 'approved', 'rejected', 'withdrawn'));
ALTER TABLE human_proposals ADD CONSTRAINT human_proposals_review_complete CHECK (
  (review_status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
  OR (review_status <> 'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
);

-- What happened to a project as a whole (the import window closing, so far).
CREATE TABLE project_events (
  id         uuid        PRIMARY KEY,
  project_id uuid        NOT NULL REFERENCES projects (id),
  kind       text        NOT NULL,
  detail     jsonb       NOT NULL DEFAULT '{}',
  actor_id   uuid        REFERENCES users (id),
  at         timestamptz NOT NULL
);
CREATE INDEX project_events_project_idx ON project_events (project_id, at);
CREATE UNIQUE INDEX project_events_import_window_closed_idx ON project_events (project_id) WHERE kind = 'import_window_closed';
