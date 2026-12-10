-- Contract bulk upload (contract bulk upload design §9, §10): one row per saved file, and the contracts it brought in.
-- last_event_seq is the highest contract_events.seq the upload wrote (set once its contracts are in): an undo is refused
-- when a person has changed one of them since. Length limits let a cleaned value through, as in 0062.
CREATE TABLE contract_uploads (
  id                uuid        PRIMARY KEY,
  file_name         text        NOT NULL CHECK (btrim(file_name) <> '' AND (char_length(file_name) <= 300 OR strpos(file_name, '[credential removed]') > 0)),
  contract_count    int         NOT NULL CHECK (contract_count >= 0),
  obligation_count  int         NOT NULL CHECK (obligation_count >= 0),
  uploaded_by       uuid        NOT NULL REFERENCES users (id),
  uploaded_at       timestamptz NOT NULL,
  last_event_seq    bigint,
  undone_by         uuid        REFERENCES users (id),
  undone_at         timestamptz,
  undo_reason       text        CHECK (undo_reason IS NULL OR char_length(undo_reason) <= 2000 OR strpos(undo_reason, '[credential removed]') > 0),
  CONSTRAINT contract_uploads_undone_whole CHECK ((undone_at IS NULL) = (undone_by IS NULL) AND (undone_at IS NULL) = (undo_reason IS NULL))
);

ALTER TABLE contracts ADD COLUMN upload_id uuid REFERENCES contract_uploads (id);
CREATE INDEX contracts_upload ON contracts (upload_id) WHERE upload_id IS NOT NULL;

-- 'before': the time from the effective date to the day before the current term, for a contract already renewed when it
-- came in ("Before Kainow").
ALTER TABLE contract_terms DROP CONSTRAINT contract_terms_kind_check;
ALTER TABLE contract_terms ADD CONSTRAINT contract_terms_kind_check CHECK (kind IN ('initial', 'renewal', 'automatic', 'before'));

-- A withdrawn contract keeps its reference but no longer reserves it.
DROP INDEX contracts_reference;
CREATE UNIQUE INDEX contracts_reference ON contracts (lower(reference)) WHERE reference IS NOT NULL AND status <> 'withdrawn';
