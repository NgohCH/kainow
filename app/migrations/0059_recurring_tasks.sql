-- Recurring tasks (D163): one authorised proposal makes a series; a daily job and the authorising click make its copies
-- through the one task writer. A series is project-scoped; a duplicate of the project copies only proposals, never tasks,
-- so it starts without series or their history.
CREATE TABLE task_series (
  id                   uuid        PRIMARY KEY,
  project_id           uuid        NOT NULL REFERENCES projects (id),
  origin_proposal_id   uuid        REFERENCES human_proposals (id),
  title                text        NOT NULL,
  description          text,
  assignee_id          uuid        NOT NULL REFERENCES users (id),
  -- The pending invitation of an assignee invited by email: every copy made while it is pending carries it.
  invitation_id        uuid        REFERENCES invitations (id),
  effort_hours         numeric(7,2) CHECK (effort_hours > 0 AND effort_hours <= 9999),
  rule                 jsonb       NOT NULL,
  first_due            date        NOT NULL,
  until_on             date,
  max_count            integer     CHECK (max_count BETWEEN 1 AND 104),
  lead_days            smallint    NOT NULL CHECK (lead_days BETWEEN 0 AND 30),
  -- The latest due date already dealt with (a copy made, or a missed one passed over): copies after it are still to come.
  last_due             date,
  status               text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'stopped', 'finished')),
  authorised_by        uuid        NOT NULL REFERENCES users (id),
  authorised_at        timestamptz NOT NULL,
  -- The request that authorised it: a copy's history names every approver of it (spec §8).
  authorised_change_id uuid        REFERENCES change_requests (id),
  stopped_by           uuid        REFERENCES users (id),
  stopped_at           timestamptz,
  stop_reason          text,
  CONSTRAINT task_series_one_end CHECK ((until_on IS NULL) <> (max_count IS NULL)),
  CONSTRAINT task_series_stop_complete CHECK ((status = 'stopped') = (stopped_by IS NOT NULL AND stopped_at IS NOT NULL))
);
CREATE INDEX task_series_project_idx ON task_series (project_id, status);
CREATE UNIQUE INDEX task_series_origin_idx ON task_series (origin_proposal_id) WHERE origin_proposal_id IS NOT NULL;

ALTER TABLE tasks ADD COLUMN series_id uuid REFERENCES task_series (id);
-- The date the series scheduled the copy for; a copy rescheduled later keeps it, so it never blocks another copy.
ALTER TABLE tasks ADD COLUMN series_on date;
ALTER TABLE tasks ADD CONSTRAINT tasks_series_on_complete CHECK ((series_id IS NULL) = (series_on IS NULL));
-- A copy is never made twice.
CREATE UNIQUE INDEX tasks_series_on_idx ON tasks (series_id, series_on) WHERE series_id IS NOT NULL;

ALTER TABLE human_proposals ADD COLUMN recurrence jsonb;

-- What happened to a series: copies made or skipped, amended, stopped.
CREATE TABLE series_events (
  id        uuid        PRIMARY KEY,
  series_id uuid        NOT NULL REFERENCES task_series (id),
  kind      text        NOT NULL,
  note      text,
  detail    jsonb       NOT NULL DEFAULT '{}',
  actor_id  uuid        REFERENCES users (id),
  at        timestamptz NOT NULL
);
CREATE INDEX series_events_series_idx ON series_events (series_id, at);

-- change_requests: kinds amend_series and stop_series, and target task_series. Rebuilt as the union of the values the
-- database holds now and the new ones (as 0044 did).
DO $$
DECLARE
  col    text;
  extra  text[];
  con    record;
  vals   text[];
BEGIN
  FOREACH col IN ARRAY ARRAY['kind', 'target_kind'] LOOP
    extra := CASE col WHEN 'kind' THEN ARRAY['amend_series', 'stop_series'] ELSE ARRAY['task_series'] END;
    vals := ARRAY[]::text[];
    FOR con IN
      SELECT c.conname, pg_get_constraintdef(c.oid) AS def
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.conrelid = 'change_requests'::regclass AND c.contype = 'c' AND cardinality(c.conkey) = 1 AND a.attname = col
    LOOP
      vals := vals || ARRAY(SELECT m[1] FROM regexp_matches(con.def, '''([^'']+)''', 'g') AS m);
      EXECUTE format('ALTER TABLE change_requests DROP CONSTRAINT %I', con.conname);
    END LOOP;
    IF cardinality(vals) = 0 THEN
      RAISE EXCEPTION 'change_requests has no CHECK on %', col;
    END IF;
    vals := ARRAY(SELECT DISTINCT v FROM unnest(vals || extra) AS v ORDER BY v);
    EXECUTE format('ALTER TABLE change_requests ADD CONSTRAINT %I CHECK (%I IN (%s))',
                   'change_requests_' || col || '_check', col,
                   (SELECT string_agg(quote_literal(v), ', ') FROM unnest(vals) AS v));
  END LOOP;
END;
$$;
