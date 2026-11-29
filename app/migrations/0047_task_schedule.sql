-- Sub-project 11a.4 (D145, spec §4): a task's planned start and its "starts after" links.

-- A planned start is optional and never after the due date. Every path that moves the due date either refuses a date
-- before the start or clears the start (plan call 4), so this CHECK never fails in normal use.
ALTER TABLE tasks ADD COLUMN planned_start date;
ALTER TABLE tasks ADD CONSTRAINT tasks_start_not_after_due CHECK (planned_start IS NULL OR planned_start <= due_on);

-- What a person proposes: the authoriser may override both. The links are task ids, checked when authorised.
ALTER TABLE human_proposals ADD COLUMN planned_start date;
ALTER TABLE human_proposals ADD COLUMN starts_after uuid[] NOT NULL DEFAULT '{}';

-- "Finish, then start": task_id starts after after_task_id finishes. Both are tasks of project_id (checked in code, as is
-- the limit of 20 per task, C120, and the refusal of loops). Deleting a task keeps its links; readers show the target
-- as deleted. The follow-up link (tasks.follows_task_id, D133) is a different relation and is unchanged.
CREATE TABLE task_start_links (
  task_id        uuid        NOT NULL REFERENCES tasks (id),
  after_task_id  uuid        NOT NULL REFERENCES tasks (id),
  project_id     uuid        NOT NULL REFERENCES projects (id),
  added_by       uuid        NOT NULL REFERENCES users (id),
  added_at       timestamptz NOT NULL,
  PRIMARY KEY (task_id, after_task_id),
  CONSTRAINT task_start_links_not_self CHECK (task_id <> after_task_id)
);
CREATE INDEX task_start_links_project_idx ON task_start_links (project_id);
CREATE INDEX task_start_links_after_idx ON task_start_links (after_task_id);
