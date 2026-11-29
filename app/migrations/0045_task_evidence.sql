-- Sub-project 11a.3 (D144, spec §7): evidence on a task.

-- A file uploaded as evidence becomes a source of kind 'evidence' through the notes import path. Like a plain note it
-- has no thread and takes the default Project-wide audience: the project's participants.
ALTER TABLE sources DROP CONSTRAINT sources_kind_check;
ALTER TABLE sources ADD CONSTRAINT sources_kind_check CHECK (kind IN ('notes', 'minutes', 'discussion', 'summary', 'evidence'));
ALTER TABLE sources DROP CONSTRAINT sources_linked_to_thread;
ALTER TABLE sources ADD CONSTRAINT sources_linked_to_thread CHECK (kind IN ('notes', 'summary', 'evidence') OR thread_id IS NOT NULL);

CREATE OR REPLACE FUNCTION sources_default_audience() RETURNS trigger AS $$
BEGIN
  IF NEW.audience_id IS NULL AND (NEW.kind NOT IN ('notes', 'evidence') OR NEW.thread_id IS NOT NULL) THEN
    RAISE EXCEPTION 'a % source linked to a thread must name its audience', NEW.kind USING ERRCODE = 'not_null_violation';
  END IF;
  IF NEW.audience_id IS NULL THEN
    NEW.audience_id := gen_random_uuid();
    INSERT INTO audiences (id, project_id, mode, created_at) VALUES (NEW.audience_id, NEW.project_id, 'project', NEW.created_at);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- One line of a task's Evidence list: a version of one of the project's sources, or one of its approved outputs.
-- Removing a line keeps the row (and the source); only the removal may be written, once.
CREATE TABLE task_evidence (
  id                 uuid        PRIMARY KEY,
  task_id            uuid        NOT NULL REFERENCES tasks (id),
  source_version_id  uuid        REFERENCES source_versions (id),
  output_id          uuid        REFERENCES outputs (id),
  added_by           uuid        NOT NULL REFERENCES users (id),
  added_at           timestamptz NOT NULL,
  removed_at         timestamptz,
  removed_by         uuid        REFERENCES users (id),
  CONSTRAINT task_evidence_one_target CHECK ((source_version_id IS NULL) <> (output_id IS NULL)),
  CONSTRAINT task_evidence_removed_together CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
CREATE INDEX task_evidence_task_idx ON task_evidence (task_id) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX task_evidence_version_once ON task_evidence (task_id, source_version_id) WHERE removed_at IS NULL AND source_version_id IS NOT NULL;
CREATE UNIQUE INDEX task_evidence_output_once ON task_evidence (task_id, output_id) WHERE removed_at IS NULL AND output_id IS NOT NULL;

CREATE FUNCTION task_evidence_only_removal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'task evidence is never deleted; it is removed' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.removed_at IS NOT NULL
     OR NEW.id <> OLD.id OR NEW.task_id <> OLD.task_id
     OR NEW.source_version_id IS DISTINCT FROM OLD.source_version_id OR NEW.output_id IS DISTINCT FROM OLD.output_id
     OR NEW.added_by <> OLD.added_by OR NEW.added_at <> OLD.added_at THEN
    RAISE EXCEPTION 'task evidence changes only by being removed, once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER task_evidence_only_removal BEFORE UPDATE OR DELETE ON task_evidence
  FOR EACH ROW EXECUTE FUNCTION task_evidence_only_removal();

-- A task's history records each line added and removed (no names: the history is read by everyone in the project).
ALTER TABLE task_events DROP CONSTRAINT task_events_kind_check;
ALTER TABLE task_events ADD CONSTRAINT task_events_kind_check CHECK (kind IN (
  'authorised', 'started', 'blocked', 'unblocked', 'completed', 'reopened',
  'amended', 'cancelled', 'review_required', 'deadline_reviewed', 'reconciled',
  'deleted', 'restored', 'assigned', 'shared_changed', 'evidence_added', 'evidence_removed'));
