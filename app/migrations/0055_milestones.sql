-- Milestones (D159): a task that marks a moment, not a stretch of work. Top level, no planned start, no subtasks.
ALTER TABLE tasks ADD COLUMN is_milestone boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD CONSTRAINT tasks_milestone_top_level CHECK (NOT is_milestone OR depth = 0);
ALTER TABLE tasks ADD CONSTRAINT tasks_milestone_no_start CHECK (NOT is_milestone OR planned_start IS NULL);

ALTER TABLE human_proposals ADD COLUMN is_milestone boolean NOT NULL DEFAULT false;
ALTER TABLE human_proposals ADD CONSTRAINT human_proposals_milestone_action CHECK (NOT is_milestone OR kind = 'action');
