-- v0.1 hardening (review M6, M8): the worker's heartbeat, and two backup facts.

-- ---------------------------------------------------------------------------
-- The worker's heartbeat (M8): each worker process upserts its row every minute. The API and the worker's own sweep read
-- the newest beat; none for over 5 minutes is a stale worker (Operations page, /admin/health, one urgent notice per
-- episode through ops_alerts). The id is the process's own key (host and process id), never a secret.
-- ---------------------------------------------------------------------------
CREATE TABLE worker_heartbeats (
  id          text        PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 200),
  version     text        NOT NULL CHECK (length(version) BETWEEN 1 AND 100),
  started_at  timestamptz NOT NULL,
  beat_at     timestamptz NOT NULL
);
CREATE INDEX worker_heartbeats_beat_idx ON worker_heartbeats (beat_at DESC);

-- ---------------------------------------------------------------------------
-- Backups (M6):
--   files_failed         source files that could not be copied. The run still succeeds (degraded): its database part
--                        was dumped, read back and checked, so it stays restorable and drillable. NULL before 0052.
--   live_database_bytes  pg_database_size at the backup, which restore uses to size its free-space check (the encrypted
--                        dump in database_bytes is far smaller than the database it restores into).
-- ---------------------------------------------------------------------------
ALTER TABLE backup_runs
  ADD COLUMN files_failed        integer CHECK (files_failed >= 0),
  ADD COLUMN live_database_bytes bigint  CHECK (live_database_bytes >= 0);
