-- Milestones (D159): a task that marks a moment, not a stretch of work. Top level, no planned start, no subtasks.
ALTER TABLE tasks ADD COLUMN is_milestone boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD CONSTRAINT tasks_milestone_top_level CHECK (NOT is_milestone OR depth = 0);
ALTER TABLE tasks ADD CONSTRAINT tasks_milestone_no_start CHECK (NOT is_milestone OR planned_start IS NULL);

ALTER TABLE human_proposals ADD COLUMN is_milestone boolean NOT NULL DEFAULT false;
ALTER TABLE human_proposals ADD CONSTRAINT human_proposals_milestone_action CHECK (NOT is_milestone OR kind = 'action');

-- The schedule version also moves when a task becomes or stops being a milestone (it changes the task's length).
CREATE OR REPLACE FUNCTION kainow_schedule_tasks_updated() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET schedule_version = schedule_version + 1
   WHERE id IN (
     SELECT n.project_id FROM new_rows n JOIN old_rows o ON o.id = n.id
      WHERE (o.planned_start, o.due_on, o.status, o.completed_at, o.deleted_at, o.held_case_id, o.project_id, o.is_milestone)
            IS DISTINCT FROM (n.planned_start, n.due_on, n.status, n.completed_at, n.deleted_at, n.held_case_id, n.project_id, n.is_milestone)
     UNION
     SELECT o.project_id FROM new_rows n JOIN old_rows o ON o.id = n.id WHERE o.project_id IS DISTINCT FROM n.project_id);
  RETURN NULL;
END
$$;
