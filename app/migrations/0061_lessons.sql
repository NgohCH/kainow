-- Lessons learned (D165, v0.1 completeness design §10). A project records what the next project should repeat or
-- avoid. Its Project Manager, Owner or a Sponsor may pass chosen lessons on: a passed-on lesson is shown, with this
-- project's name and nothing else of it, to anyone creating a project of the same type (the type it had when passed on).
-- Length limits let a cleaned value through (the form of 0039), so a quarantine sweep never fails on them.

CREATE TABLE lessons (
  id                 uuid        PRIMARY KEY,
  project_id         uuid        NOT NULL REFERENCES projects (id),
  kind               text        NOT NULL CHECK (kind IN ('repeat', 'avoid')),
  text               text        NOT NULL CHECK (btrim(text) <> '' AND (char_length(text) <= 2000 OR strpos(text, '[credential removed]') > 0)),
  link_kind          text        CHECK (link_kind IN ('task', 'risk', 'decision')),
  link_id            uuid,
  added_by           uuid        NOT NULL REFERENCES users (id),
  added_at           timestamptz NOT NULL,
  edited_at          timestamptz,
  deleted_at         timestamptz,
  deleted_by         uuid        REFERENCES users (id),
  passed_on_by       uuid        REFERENCES users (id),
  passed_on_at       timestamptz,
  stage_template_id  uuid        REFERENCES stage_templates (id),
  CONSTRAINT lessons_link_whole CHECK ((link_kind IS NULL) = (link_id IS NULL)),
  CONSTRAINT lessons_deleted_whole CHECK ((deleted_at IS NULL) = (deleted_by IS NULL)),
  -- Passed on means all three are set; withdrawing clears all three.
  CONSTRAINT lessons_passed_on_whole CHECK (
    (passed_on_by IS NULL AND passed_on_at IS NULL AND stage_template_id IS NULL)
    OR (passed_on_by IS NOT NULL AND passed_on_at IS NOT NULL AND stage_template_id IS NOT NULL)
  )
);
CREATE INDEX lessons_project ON lessons (project_id, added_at);
CREATE INDEX lessons_passed_on ON lessons (stage_template_id, passed_on_at DESC) WHERE passed_on_at IS NOT NULL AND deleted_at IS NULL;

-- The lessons' history, and "Closed without lessons" (lesson_id NULL), written when a project closes with none.
CREATE TABLE lesson_events (
  id          uuid        PRIMARY KEY,
  -- Insertion order: several lines may share one moment (an edit that also stops passing a lesson on).
  seq         bigint      GENERATED ALWAYS AS IDENTITY,
  project_id  uuid        NOT NULL REFERENCES projects (id),
  lesson_id   uuid        REFERENCES lessons (id),
  kind        text        NOT NULL CHECK (kind IN ('added', 'edited', 'deleted', 'passed_on', 'withdrawn', 'closed_without_lessons')),
  actor_id    uuid        NOT NULL REFERENCES users (id),
  at          timestamptz NOT NULL,
  reason      text        CHECK (reason IS NULL OR char_length(reason) <= 2000 OR strpos(reason, '[credential removed]') > 0),
  CONSTRAINT lesson_events_lesson CHECK ((kind = 'closed_without_lessons') = (lesson_id IS NULL))
);
CREATE INDEX lesson_events_project ON lesson_events (project_id, at, seq);
