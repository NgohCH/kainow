-- The Administrator's setup guide (D173): the two lines only a person can confirm. One row per confirmed line; withdrawing
-- removes it. Every confirm and withdraw is also in the audit trail. kainow_app gets its rights from migrate (D170).
CREATE TABLE setup_guide_confirmations (
  key          text PRIMARY KEY CHECK (key IN ('key_copies', 'https')),
  confirmed_by uuid NOT NULL REFERENCES users (id),
  confirmed_at timestamptz NOT NULL,
  note         text CHECK (note IS NULL OR char_length(note) <= 200)
);
