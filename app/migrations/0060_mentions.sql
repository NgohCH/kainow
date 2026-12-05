-- @mentions in discussion and meeting messages (D164). A mention is a token in the message body; this table records
-- who each message has ever mentioned, and from which version, so an edit notifies only the people newly mentioned.
-- A mention never grants access: who may read the thread is still decided by its audience alone.
CREATE TABLE message_mentions (
  message_id     uuid        NOT NULL REFERENCES discussion_messages (id),
  user_id        uuid        NOT NULL REFERENCES users (id),
  first_version  integer     NOT NULL CHECK (first_version >= 1),
  created_at     timestamptz NOT NULL,
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX message_mentions_user_idx ON message_mentions (user_id);

-- The Notifications page's "Mentions" filter reads one person's notices of one kind, newest first.
CREATE INDEX notifications_user_kind_idx ON notifications (user_id, kind, created_at DESC);
