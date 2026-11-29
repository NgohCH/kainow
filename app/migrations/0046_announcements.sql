-- Sub-project 11a.3 (D144, spec §10): the announcements space on a parent project.

-- A thread on a parent is read by the shared leadership and by every Active Member of every open sub-project.
ALTER TABLE audiences DROP CONSTRAINT audiences_mode_check;
ALTER TABLE audiences ADD CONSTRAINT audiences_mode_check CHECK (mode IN ('project', 'restricted', 'parent_wide'));

-- A reply by a sub-project's Member (and any answer to it) stays within that sub-project: it is read by the parent's leadership and that
-- sub-project's Active Members only. NULL for every other message (the leadership's posts, and all ordinary threads).
ALTER TABLE discussion_messages ADD COLUMN reply_scope_project_id uuid REFERENCES projects (id);
CREATE INDEX discussion_messages_reply_scope_idx ON discussion_messages (thread_id, reply_scope_project_id)
  WHERE reply_scope_project_id IS NOT NULL;

-- AI analysis of the parent's space proposes shared items (spec §10): an authorised AI action proposal on a parent makes
-- a shared item, never a task. An item comes from one proposal at most: a people's one or an AI one.
ALTER TABLE shared_items ADD COLUMN origin_item_id uuid UNIQUE REFERENCES extraction_items (id);
ALTER TABLE shared_items ADD CONSTRAINT shared_items_one_origin CHECK (num_nonnulls(origin_proposal_id, origin_item_id) <= 1);
