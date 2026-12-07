-- Project setup guide (D172). A project can be created through a step-by-step setup guide; its Project Manager finishes
-- or hides the guide, and the first of the two stands. A Project Manager may also ask for an Owner or a Sponsor to be
-- appointed (the request names a suggested person, never an account); requests are kept, and a withdrawn one keeps its row.
-- Length limits let a cleaned value through (the form of 0061), so a quarantine sweep never fails on them.

ALTER TABLE projects
  ADD COLUMN setup_guided    boolean     NOT NULL DEFAULT false,
  ADD COLUMN setup_closed_at timestamptz,
  ADD COLUMN setup_closed_by uuid        REFERENCES users (id),
  ADD COLUMN setup_closed_how text       CHECK (setup_closed_how IN ('finished', 'hidden')),
  ADD CONSTRAINT projects_setup_closed_whole CHECK (
    (setup_closed_at IS NULL AND setup_closed_by IS NULL AND setup_closed_how IS NULL)
    OR (setup_closed_at IS NOT NULL AND setup_closed_by IS NOT NULL AND setup_closed_how IS NOT NULL)
  );

CREATE TABLE project_role_requests (
  id               uuid        PRIMARY KEY,
  project_id       uuid        NOT NULL REFERENCES projects (id),
  role             text        NOT NULL CHECK (role IN ('owner', 'sponsor')),
  requested_by     uuid        NOT NULL REFERENCES users (id),
  suggested_name   text        CHECK (suggested_name IS NULL OR char_length(suggested_name) <= 200 OR strpos(suggested_name, '[credential removed]') > 0),
  suggested_email  text        CHECK (suggested_email = lower(btrim(suggested_email))),
  note             text        CHECK (note IS NULL OR char_length(note) <= 1000 OR strpos(note, '[credential removed]') > 0),
  created_at       timestamptz NOT NULL,
  withdrawn_at     timestamptz,
  withdrawn_by     uuid        REFERENCES users (id),
  CONSTRAINT project_role_requests_withdrawn_whole CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL))
);
CREATE INDEX project_role_requests_project ON project_role_requests (project_id, created_at);
