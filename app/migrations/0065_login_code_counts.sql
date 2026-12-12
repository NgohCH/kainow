-- Emailed codes are now counted per account per hour (pentest P3): at most four in any hour. The open-code index skips
-- used codes, so counting them needs an index over all of an account's codes by time.
CREATE INDEX login_codes_user_created_idx ON login_codes (user_id, created_at DESC);
