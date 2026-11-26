-- Sub-project 11a.3 (D144): a parent project holds sub-projects, one level deep.

-- Marked at creation and never changed afterwards. Existing projects are ordinary ones.
ALTER TABLE projects ADD COLUMN is_parent boolean NOT NULL DEFAULT false;

-- The parent of a sub-project; set at creation and never changed (no moving to another parent).
ALTER TABLE projects ADD COLUMN parent_id uuid REFERENCES projects (id);

-- One level only: a parent has no parent, and a sub-project is never a parent.
ALTER TABLE projects ADD CONSTRAINT projects_one_level CHECK (NOT (is_parent AND parent_id IS NOT NULL));

-- A sub-project's name is unique among its parent's sub-projects, ignoring case. Also finds a parent's sub-projects.
-- A name holding the credential marker is left out (11a.1 §11), so cleaning two names to the same text never fails.
CREATE UNIQUE INDEX projects_sub_project_name ON projects (parent_id, lower(name))
  WHERE parent_id IS NOT NULL AND strpos(name, '[credential removed]') = 0;
