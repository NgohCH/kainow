-- Sub-project 11a.4 (D145, spec §6 and §10): a version number per project for the schedule (forecast) cache.
-- Forecasts are worked out on request and cached per project, version and day (UTC+8); they are never stored as dates.
-- Every change that can move a forecast raises the version, whichever code path makes it (the API, the fan-out worker,
-- the deadline-review function or a data fix), so a cached forecast is never served after its inputs changed.
ALTER TABLE projects ADD COLUMN schedule_version bigint NOT NULL DEFAULT 0;

-- Cases are looked up by the tasks they hold when their state changes.
CREATE INDEX tasks_held_case_idx ON tasks (held_case_id) WHERE held_case_id IS NOT NULL;

-- Tasks: one raise per statement and project. An UPDATE raises only when a scheduling input changed: dates, status,
-- completion, deletion (and restoring), or a hold (which changes who may see the task).
CREATE FUNCTION kainow_schedule_tasks_inserted() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET schedule_version = schedule_version + 1 WHERE id IN (SELECT DISTINCT project_id FROM new_rows);
  RETURN NULL;
END
$$;
CREATE FUNCTION kainow_schedule_tasks_updated() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET schedule_version = schedule_version + 1
   WHERE id IN (
     SELECT n.project_id FROM new_rows n JOIN old_rows o ON o.id = n.id
      WHERE (o.planned_start, o.due_on, o.status, o.completed_at, o.deleted_at, o.held_case_id, o.project_id)
            IS DISTINCT FROM (n.planned_start, n.due_on, n.status, n.completed_at, n.deleted_at, n.held_case_id, n.project_id)
     UNION
     SELECT o.project_id FROM new_rows n JOIN old_rows o ON o.id = n.id WHERE o.project_id IS DISTINCT FROM n.project_id);
  RETURN NULL;
END
$$;
CREATE FUNCTION kainow_schedule_rows_removed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET schedule_version = schedule_version + 1 WHERE id IN (SELECT DISTINCT project_id FROM old_rows);
  RETURN NULL;
END
$$;
CREATE TRIGGER tasks_schedule_inserted AFTER INSERT ON tasks
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION kainow_schedule_tasks_inserted();
CREATE TRIGGER tasks_schedule_updated AFTER UPDATE ON tasks
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION kainow_schedule_tasks_updated();
CREATE TRIGGER tasks_schedule_deleted AFTER DELETE ON tasks
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION kainow_schedule_rows_removed();

-- "Starts after" links are only ever added or removed.
CREATE TRIGGER task_start_links_schedule_inserted AFTER INSERT ON task_start_links
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION kainow_schedule_tasks_inserted();
CREATE TRIGGER task_start_links_schedule_deleted AFTER DELETE ON task_start_links
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION kainow_schedule_rows_removed();

-- The calendar: a project's holidays and its own working days, or the organisation's (which every project may use).
CREATE FUNCTION kainow_schedule_holiday_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  p uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.project_id IS DISTINCT FROM NEW.project_id THEN
    UPDATE projects SET schedule_version = schedule_version + 1 WHERE OLD.project_id IS NULL OR id = OLD.project_id;
  END IF;
  UPDATE projects SET schedule_version = schedule_version + 1 WHERE p IS NULL OR id = p;
  RETURN NULL;
END
$$;
CREATE TRIGGER holidays_schedule_changed AFTER INSERT OR UPDATE OR DELETE ON holidays
  FOR EACH ROW EXECUTE FUNCTION kainow_schedule_holiday_changed();

CREATE FUNCTION kainow_schedule_project_calendar_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET schedule_version = schedule_version + 1 WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.project_id ELSE NEW.project_id END;
  RETURN NULL;
END
$$;
CREATE TRIGGER project_notification_settings_schedule_inserted AFTER INSERT OR DELETE ON project_notification_settings
  FOR EACH ROW EXECUTE FUNCTION kainow_schedule_project_calendar_changed();
CREATE TRIGGER project_notification_settings_schedule_updated AFTER UPDATE ON project_notification_settings
  FOR EACH ROW WHEN ((OLD.day_counting, OLD.weekdays) IS DISTINCT FROM (NEW.day_counting, NEW.weekdays))
  EXECUTE FUNCTION kainow_schedule_project_calendar_changed();

CREATE FUNCTION kainow_schedule_every_project() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET schedule_version = schedule_version + 1;
  RETURN NULL;
END
$$;
CREATE TRIGGER notification_settings_schedule_updated AFTER UPDATE ON notification_settings
  FOR EACH ROW WHEN ((OLD.day_counting, OLD.weekdays) IS DISTINCT FROM (NEW.day_counting, NEW.weekdays))
  EXECUTE FUNCTION kainow_schedule_every_project();

-- A case changing state (held -> cleaned, released) changes who may see the tasks it holds, without touching `tasks`.
-- Possible-copy masking changes only how a title is written; titles are read fresh on every request, so it needs none.
CREATE FUNCTION kainow_schedule_case_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE projects SET schedule_version = schedule_version + 1
   WHERE id IN (SELECT DISTINCT t.project_id FROM tasks t WHERE t.held_case_id = NEW.id);
  RETURN NULL;
END
$$;
CREATE TRIGGER quarantine_cases_schedule_changed AFTER UPDATE ON quarantine_cases
  FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state)
  EXECUTE FUNCTION kainow_schedule_case_changed();
