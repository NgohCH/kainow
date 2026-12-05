-- Idle timeout (D67, D166 item 1): a session also ends after 30 minutes (the default) without activity.
-- last_active_at is set when the session starts and by POST /auth/activity; ordinary requests never move it.
ALTER TABLE sessions ADD COLUMN last_active_at timestamptz NOT NULL DEFAULT now();
-- D166 item 11: the optional reason a reviewer gives when rejecting an AI proposal (their own typed text, so it is quarantine-registered).
ALTER TABLE extraction_items ADD COLUMN reject_reason text CHECK (reject_reason IS NULL OR (char_length(reject_reason) >= 1 AND (char_length(reject_reason) <= 500 OR strpos(reject_reason, '[credential removed]') > 0)));
