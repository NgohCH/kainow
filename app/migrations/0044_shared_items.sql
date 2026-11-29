-- Sub-project 11a.3 (D144): items shared from a parent project to every sub-project, and their copies.

-- A shared item: the common part, owned by the parent (spec §6). Each sub-project holds a task copy of it. The stage
-- orders the grid and the shared-items list; copies have no stage of their own.
CREATE TABLE shared_items (
  id                  uuid        PRIMARY KEY,
  parent_id           uuid        NOT NULL REFERENCES projects (id),
  title               text        NOT NULL CONSTRAINT shared_items_title_check CHECK (
                                    btrim(title) <> '' AND (char_length(title) <= 2000 OR strpos(title, '[credential removed]') > 0)),
  description         text        CONSTRAINT shared_items_description_check CHECK (
                                    description IS NULL
                                    OR (btrim(description) <> '' AND (char_length(description) <= 4000 OR strpos(description, '[credential removed]') > 0))),
  due_on              date        NOT NULL,
  stage_id            uuid        REFERENCES project_stages (id),
  -- Removal is approved on the parent with a reason; the item is kept so its copies' histories still point at it.
  removed_at          timestamptz,
  removed_reason      text        CONSTRAINT shared_items_removed_reason_check CHECK (
                                    removed_reason IS NULL
                                    OR (btrim(removed_reason) <> '' AND (char_length(removed_reason) <= 1000 OR strpos(removed_reason, '[credential removed]') > 0))),
  origin_proposal_id  uuid        UNIQUE REFERENCES human_proposals (id),
  authorised_by       uuid        NOT NULL REFERENCES users (id),
  authorised_at       timestamptz NOT NULL,
  CONSTRAINT shared_items_removed_together CHECK ((removed_at IS NULL) = (removed_reason IS NULL))
);
CREATE INDEX shared_items_parent_idx ON shared_items (parent_id, due_on);

-- A task copy of a shared item. Its own dates (spec §6): a sub-project's approved start or due date that later parent
-- date changes do not override.
ALTER TABLE tasks ADD COLUMN shared_item_id uuid REFERENCES shared_items (id);
ALTER TABLE tasks ADD COLUMN own_dates boolean NOT NULL DEFAULT false;
-- What the fan-out last wrote to a copy's title and description: a keyed HMAC (server secret) of that text, never the
-- text or a plain hash (it may hold a credential). A copy whose text still matches holds the parent's text and takes
-- its changes; one that does not was cleaned in its own sub-project and keeps that cleaning.
ALTER TABLE tasks ADD COLUMN shared_title_digest text;
ALTER TABLE tasks ADD COLUMN shared_description_digest text;
-- One copy of a shared item per sub-project, ever: a repeated or retried fan-out never makes a second.
CREATE UNIQUE INDEX tasks_shared_item_once ON tasks (project_id, shared_item_id) WHERE shared_item_id IS NOT NULL;
-- A copy is a top-level task with no proposal of its own (the proposal is the parent's).
ALTER TABLE tasks ADD CONSTRAINT tasks_copies_are_top_level CHECK (
  shared_item_id IS NULL OR (depth = 0 AND origin_item_id IS NULL AND origin_proposal_id IS NULL));

-- A copy arrives with no assignee ("Not assigned") and cannot be started until the sub-project gives it one. A copy
-- removed on the parent before anyone was assigned is cancelled with no assignee.
ALTER TABLE tasks ALTER COLUMN assignee_id DROP NOT NULL;
ALTER TABLE tasks ADD CONSTRAINT tasks_assignee_or_unassigned_copy CHECK (
  assignee_id IS NOT NULL OR (shared_item_id IS NOT NULL AND status IN ('not_started', 'cancelled')));

-- A task's history gains the first assignment of a copy and the parent's changes to the common part.
ALTER TABLE task_events DROP CONSTRAINT task_events_kind_check;
ALTER TABLE task_events ADD CONSTRAINT task_events_kind_check CHECK (kind IN (
  'authorised', 'started', 'blocked', 'unblocked', 'completed', 'reopened',
  'amended', 'cancelled', 'review_required', 'deadline_reviewed', 'reconciled',
  'deleted', 'restored', 'assigned', 'shared_changed'));

-- The fan-out of a shared item to its sub-projects, one row per item and sub-project: the latest change to send
-- (pending), made (applied), refused there with its reason, waiting with its reason, or not applied with its reason
-- (copy_cleaned: the copy's wording was cleaned in its sub-project and keeps that cleaning). A refused row is retried when
-- that sub-project changes state or its memberships change. A waiting row is retried when what it waits for ends: its
-- copy restored or released from review (copy_deleted, copy_held), or the item's own text cleaned or released
-- (item_held: flagged text is never copied). `sent_at` makes the pending rows the job queue's outbox: the one-minute
-- tick sends a job for every item with unsent rows, and sends again rows sent long ago that never ended.
CREATE TABLE shared_item_fanouts (
  id              uuid        PRIMARY KEY,
  shared_item_id  uuid        NOT NULL REFERENCES shared_items (id),
  sub_project_id  uuid        NOT NULL REFERENCES projects (id),
  change_kind     text        NOT NULL CHECK (change_kind IN ('create', 'amend', 'remove')),
  state           text        NOT NULL CHECK (state IN ('pending', 'applied', 'refused', 'waiting', 'not_applied')),
  reason          text        CHECK (reason IN ('missing_accountability', 'draft', 'deferred', 'closed', 'copy_held', 'copy_deleted', 'item_held',
                                                'copy_cleaned')),
  attempts        integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sent_at         timestamptz,
  updated_at      timestamptz NOT NULL,
  CONSTRAINT shared_item_fanouts_reason_when_refused CHECK ((state IN ('refused', 'waiting', 'not_applied')) = (reason IS NOT NULL)),
  CONSTRAINT shared_item_fanouts_once UNIQUE (shared_item_id, sub_project_id)
);
CREATE INDEX shared_item_fanouts_unsent_idx ON shared_item_fanouts (updated_at, id) WHERE state = 'pending' AND sent_at IS NULL;
CREATE INDEX shared_item_fanouts_sub_project_idx ON shared_item_fanouts (sub_project_id, state);

-- ---------------------------------------------------------------------------
-- change_requests: kinds amend_shared_item, remove_shared_item and set_own_dates, and target shared_item. The lists are
-- rebuilt as the union of the values the database holds now and the new ones (as 0031 did).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  col    text;
  extra  text[];
  con    record;
  vals   text[];
BEGIN
  FOREACH col IN ARRAY ARRAY['kind', 'target_kind'] LOOP
    extra := CASE col WHEN 'kind' THEN ARRAY['amend_shared_item', 'remove_shared_item', 'set_own_dates'] ELSE ARRAY['shared_item'] END;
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
