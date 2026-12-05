-- Idle timeout (D67, D166 item 1): a session also ends after 30 minutes (the default) without activity.
-- last_active_at is set when the session starts and by POST /auth/activity; ordinary requests never move it.
ALTER TABLE sessions ADD COLUMN last_active_at timestamptz NOT NULL DEFAULT now();
