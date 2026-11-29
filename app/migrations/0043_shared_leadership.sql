-- Sub-project 11a.3 (D144): the leadership shared from the parent project, and the sub-project lead.

-- A sub-project's copy of one of its parent's leadership memberships (Project Manager, Owner, Sponsor, Deputy).
-- Copies are written and changed only from the parent, never inside the sub-project. Local memberships have none.
ALTER TABLE memberships ADD COLUMN from_parent uuid REFERENCES memberships (id);
-- One copy of a parent membership per sub-project.
CREATE UNIQUE INDEX memberships_from_parent_once ON memberships (project_id, from_parent) WHERE from_parent IS NOT NULL;
CREATE INDEX memberships_from_parent ON memberships (from_parent) WHERE from_parent IS NOT NULL;

-- The sub-project lead: one Deputy Project Manager invited to the sub-project itself, marked by the parent's
-- Project Manager. A lead is never one of the parent's Deputies.
ALTER TABLE memberships ADD COLUMN is_lead boolean NOT NULL DEFAULT false;
ALTER TABLE memberships ADD CONSTRAINT memberships_lead_is_local_deputy CHECK (NOT is_lead OR (role = 'deputy_pm' AND from_parent IS NULL));
CREATE UNIQUE INDEX memberships_one_lead ON memberships (project_id) WHERE is_lead;
