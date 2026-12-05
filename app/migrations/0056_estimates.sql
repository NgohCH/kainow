-- Effort estimates (D160): hours planned for a task, never time spent and never a capacity figure.
ALTER TABLE tasks ADD COLUMN effort_hours numeric(7,2) CHECK (effort_hours > 0 AND effort_hours <= 9999);
ALTER TABLE human_proposals ADD COLUMN effort_hours numeric(7,2) CHECK (effort_hours > 0 AND effort_hours <= 9999);

-- The organisation's task settings (C129, C130): one row (id is always true), changed by the Enterprise Administrator with a reason.
CREATE TABLE task_settings (
  id              boolean PRIMARY KEY DEFAULT true CHECK (id),
  hours_per_day   numeric(4,2) NOT NULL DEFAULT 8 CHECK (hours_per_day >= 1 AND hours_per_day <= 24),
  import_max_rows integer      NOT NULL DEFAULT 500 CHECK (import_max_rows >= 1 AND import_max_rows <= 2000),
  updated_by      uuid REFERENCES users (id),
  updated_at      timestamptz
);
INSERT INTO task_settings (id) VALUES (true);
