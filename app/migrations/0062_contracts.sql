-- Contract register (D167-D169, contract register design §16). Off by default (contract_settings.enabled).
-- Organisation-level: contracts, categories, groups and their rights. Only the project settings, the project links and
-- the link requests belong to a project. Nothing is deleted: rows end with removed_at / unlinked_at / a status.
-- Length limits let a cleaned value through (the form of 0039), so a quarantine sweep never fails on them.

CREATE TABLE contract_settings (
  id                    boolean     PRIMARY KEY DEFAULT true CHECK (id),
  enabled               boolean     NOT NULL DEFAULT false,
  obligation_days       int[]       NOT NULL DEFAULT '{30,7,1}',
  notice_days           int[]       NOT NULL DEFAULT '{90,30,7}',
  expiring_days         int         NOT NULL DEFAULT 90 CHECK (expiring_days BETWEEN 7 AND 365),
  overdue_handler_days  int         NOT NULL DEFAULT 7 CHECK (overdue_handler_days BETWEEN 1 AND 60),
  updated_by            uuid        REFERENCES users (id),
  updated_at            timestamptz,
  CONSTRAINT contract_settings_obligation_days CHECK (
    cardinality(obligation_days) BETWEEN 1 AND 3 AND 1 <= ALL (obligation_days) AND 365 >= ALL (obligation_days)),
  CONSTRAINT contract_settings_notice_days CHECK (
    cardinality(notice_days) BETWEEN 1 AND 3 AND 1 <= ALL (notice_days) AND 365 >= ALL (notice_days))
);
INSERT INTO contract_settings (id) VALUES (true);

CREATE TABLE contract_categories (
  id           uuid        PRIMARY KEY,
  name         text        NOT NULL CHECK (btrim(name) <> '' AND (char_length(name) <= 100 OR strpos(name, '[credential removed]') > 0)),
  description  text        CHECK (description IS NULL OR char_length(description) <= 500 OR strpos(description, '[credential removed]') > 0),
  financial    boolean     NOT NULL DEFAULT false,
  status       text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_by   uuid        NOT NULL REFERENCES users (id),
  created_at   timestamptz NOT NULL
);
CREATE UNIQUE INDEX contract_categories_name_active ON contract_categories (lower(name)) WHERE status = 'active';

CREATE TABLE contract_groups (
  id          uuid        PRIMARY KEY,
  name        text        NOT NULL CHECK (btrim(name) <> '' AND (char_length(name) <= 100 OR strpos(name, '[credential removed]') > 0)),
  created_by  uuid        NOT NULL REFERENCES users (id),
  created_at  timestamptz NOT NULL
);
CREATE UNIQUE INDEX contract_groups_name ON contract_groups (lower(name));

CREATE TABLE contract_group_members (
  id          uuid        PRIMARY KEY,
  group_id    uuid        NOT NULL REFERENCES contract_groups (id),
  user_id     uuid        NOT NULL REFERENCES users (id),
  added_by    uuid        NOT NULL REFERENCES users (id),
  added_at    timestamptz NOT NULL,
  removed_by  uuid        REFERENCES users (id),
  removed_at  timestamptz,
  CONSTRAINT contract_group_members_removed_whole CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
CREATE UNIQUE INDEX contract_group_members_live ON contract_group_members (group_id, user_id) WHERE removed_at IS NULL;
CREATE INDEX contract_group_members_user ON contract_group_members (user_id) WHERE removed_at IS NULL;

CREATE TABLE contract_group_rights (
  id           uuid        PRIMARY KEY,
  group_id     uuid        NOT NULL REFERENCES contract_groups (id),
  scope        text        NOT NULL CHECK (scope IN ('category', 'financial', 'all')),
  category_id  uuid        REFERENCES contract_categories (id),
  level        text        NOT NULL CHECK (level IN ('read', 'handle')),
  added_by     uuid        NOT NULL REFERENCES users (id),
  added_at     timestamptz NOT NULL,
  removed_by   uuid        REFERENCES users (id),
  removed_at   timestamptz,
  CONSTRAINT contract_group_rights_category CHECK ((scope = 'category') = (category_id IS NOT NULL)),
  CONSTRAINT contract_group_rights_removed_whole CHECK ((removed_at IS NULL) = (removed_by IS NULL))
);
-- One live right per scope; changing the level replaces it.
CREATE UNIQUE INDEX contract_group_rights_live ON contract_group_rights
  (group_id, scope, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE removed_at IS NULL;

CREATE SEQUENCE contract_number_seq;

CREATE TABLE contracts (
  id               uuid          PRIMARY KEY,
  number           int           NOT NULL UNIQUE,
  reference        text          CHECK (reference IS NULL OR (btrim(reference) <> '' AND (char_length(reference) <= 100 OR strpos(reference, '[credential removed]') > 0))),
  title            text          NOT NULL CHECK (btrim(title) <> '' AND (char_length(title) <= 200 OR strpos(title, '[credential removed]') > 0)),
  category_id      uuid          NOT NULL REFERENCES contract_categories (id),
  counterparty     text          NOT NULL CHECK (btrim(counterparty) <> '' AND (char_length(counterparty) <= 200 OR strpos(counterparty, '[credential removed]') > 0)),
  department_id    uuid          REFERENCES departments (id),
  owner_id         uuid          NOT NULL REFERENCES users (id),
  pic_id           uuid          NOT NULL REFERENCES users (id),
  term_kind        text          NOT NULL CHECK (term_kind IN ('fixed', 'open', 'one_off')),
  start_on         date          NOT NULL,
  end_on           date,
  review_on        date,
  signed_on        date,
  renewal          text          CHECK (renewal IN ('none', 'auto', 'decision')),
  notice_days      int           CHECK (notice_days BETWEEN 1 AND 3650),
  conditional      boolean       NOT NULL DEFAULT false,
  value_amount     numeric(18,2) CHECK (value_amount >= 0),
  value_currency   text          CHECK (value_currency IS NULL OR (btrim(value_currency) <> '' AND (char_length(value_currency) <= 10 OR strpos(value_currency, '[credential removed]') > 0))),
  document_ref     text          CHECK (document_ref IS NULL OR char_length(document_ref) <= 300 OR strpos(document_ref, '[credential removed]') > 0),
  notes            text          CHECK (notes IS NULL OR char_length(notes) <= 2000 OR strpos(notes, '[credential removed]') > 0),
  status           text          NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_conditions', 'active', 'expired', 'terminated', 'closed', 'withdrawn')),
  status_reason    text          CHECK (status_reason IS NULL OR char_length(status_reason) <= 2000 OR strpos(status_reason, '[credential removed]') > 0),
  closing_note     text          CHECK (closing_note IS NULL OR char_length(closing_note) <= 2000 OR strpos(closing_note, '[credential removed]') > 0),
  term_no          int           NOT NULL DEFAULT 1,
  created_by       uuid          NOT NULL REFERENCES users (id),
  created_at       timestamptz   NOT NULL,
  updated_at       timestamptz   NOT NULL,
  CONSTRAINT contracts_fixed_end CHECK (term_kind <> 'fixed' OR end_on IS NOT NULL),
  CONSTRAINT contracts_end_after_start CHECK (end_on IS NULL OR end_on >= start_on),
  CONSTRAINT contracts_renewal_fixed CHECK ((term_kind = 'fixed') = (renewal IS NOT NULL)),
  CONSTRAINT contracts_notice_fixed CHECK (notice_days IS NULL OR term_kind = 'fixed'),
  CONSTRAINT contracts_value_whole CHECK ((value_amount IS NULL) = (value_currency IS NULL))
);
CREATE UNIQUE INDEX contracts_reference ON contracts (lower(reference)) WHERE reference IS NOT NULL;
CREATE INDEX contracts_category_status ON contracts (category_id, status);
CREATE INDEX contracts_owner ON contracts (owner_id);
CREATE INDEX contracts_pic ON contracts (pic_id);
CREATE INDEX contracts_end ON contracts (end_on) WHERE status IN ('active', 'pending_conditions');

CREATE TABLE contract_terms (
  id              uuid          PRIMARY KEY,
  contract_id     uuid          NOT NULL REFERENCES contracts (id),
  term_no         int           NOT NULL,
  start_on        date          NOT NULL,
  end_on          date,
  value_amount    numeric(18,2) CHECK (value_amount >= 0),
  value_currency  text          CHECK (value_currency IS NULL OR char_length(value_currency) <= 10 OR strpos(value_currency, '[credential removed]') > 0),
  document_ref    text          CHECK (document_ref IS NULL OR char_length(document_ref) <= 300 OR strpos(document_ref, '[credential removed]') > 0),
  kind            text          NOT NULL CHECK (kind IN ('initial', 'renewal', 'automatic')),
  actor_id        uuid          REFERENCES users (id),
  at              timestamptz   NOT NULL,
  reason          text          CHECK (reason IS NULL OR char_length(reason) <= 2000 OR strpos(reason, '[credential removed]') > 0),
  CONSTRAINT contract_terms_value_whole CHECK ((value_amount IS NULL) = (value_currency IS NULL))
);
CREATE UNIQUE INDEX contract_terms_number ON contract_terms (contract_id, term_no);

CREATE TABLE contract_obligations (
  id             uuid          PRIMARY KEY,
  contract_id    uuid          NOT NULL REFERENCES contracts (id),
  type           text          NOT NULL CHECK (type IN ('payment', 'stamp_duty', 'deliverable', 'condition', 'review', 'renewal_decision', 'notice', 'other')),
  title          text          NOT NULL CHECK (btrim(title) <> '' AND (char_length(title) <= 200 OR strpos(title, '[credential removed]') > 0)),
  due_on         date          NOT NULL,
  pic_id         uuid          NOT NULL REFERENCES users (id),
  amount         numeric(18,2) CHECK (amount >= 0),
  currency       text          CHECK (currency IS NULL OR char_length(currency) <= 10 OR strpos(currency, '[credential removed]') > 0),
  repeat         jsonb,
  series_id      uuid          NOT NULL,
  occurrence_no  int           NOT NULL DEFAULT 1,
  auto           boolean       NOT NULL DEFAULT false,
  term_no        int,
  status         text          NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'waived', 'cancelled')),
  done_on        date,
  note           text          CHECK (note IS NULL OR char_length(note) <= 2000 OR strpos(note, '[credential removed]') > 0),
  evidence_ref   text          CHECK (evidence_ref IS NULL OR char_length(evidence_ref) <= 300 OR strpos(evidence_ref, '[credential removed]') > 0),
  reason         text          CHECK (reason IS NULL OR char_length(reason) <= 2000 OR strpos(reason, '[credential removed]') > 0),
  created_by     uuid          REFERENCES users (id),
  created_at     timestamptz   NOT NULL,
  closed_by      uuid          REFERENCES users (id),
  closed_at      timestamptz,
  CONSTRAINT contract_obligations_amount_whole CHECK ((amount IS NULL) = (currency IS NULL)),
  CONSTRAINT contract_obligations_amount_type CHECK (amount IS NULL OR type IN ('payment', 'stamp_duty'))
);
-- One open occurrence per series.
CREATE UNIQUE INDEX contract_obligations_open_series ON contract_obligations (series_id) WHERE status = 'open';
CREATE INDEX contract_obligations_contract ON contract_obligations (contract_id, status, due_on);
CREATE INDEX contract_obligations_pic ON contract_obligations (pic_id) WHERE status = 'open';
-- Every obligation of a PIC, any status: who sees a contract's summary (report page, contract page).
CREATE INDEX contract_obligations_pic_contract ON contract_obligations (pic_id, contract_id);
CREATE INDEX contract_obligations_due ON contract_obligations (due_on) WHERE status = 'open';

-- A project's contract setting, its history, its links and requests to link.
CREATE TABLE project_contract_settings (
  project_id  uuid    PRIMARY KEY REFERENCES projects (id),
  required    boolean NOT NULL DEFAULT false
);

CREATE TABLE project_contract_changes (
  id          uuid        PRIMARY KEY,
  project_id  uuid        NOT NULL REFERENCES projects (id),
  actor_id    uuid        NOT NULL REFERENCES users (id),
  at          timestamptz NOT NULL,
  reason      text        CHECK (reason IS NULL OR char_length(reason) <= 2000 OR strpos(reason, '[credential removed]') > 0),
  previous    jsonb,
  next        jsonb       NOT NULL
);
CREATE INDEX project_contract_changes_project ON project_contract_changes (project_id, at);

CREATE TABLE contract_project_links (
  id             uuid        PRIMARY KEY,
  project_id     uuid        NOT NULL REFERENCES projects (id),
  contract_id    uuid        NOT NULL REFERENCES contracts (id),
  relation       text        NOT NULL CHECK (relation IN ('delivers', 'prerequisite')),
  linked_by      uuid        NOT NULL REFERENCES users (id),
  linked_at      timestamptz NOT NULL,
  unlinked_by    uuid        REFERENCES users (id),
  unlinked_at    timestamptz,
  unlink_reason  text        CHECK (unlink_reason IS NULL OR char_length(unlink_reason) <= 2000 OR strpos(unlink_reason, '[credential removed]') > 0),
  CONSTRAINT contract_project_links_unlinked_whole CHECK ((unlinked_at IS NULL) = (unlinked_by IS NULL))
);
CREATE UNIQUE INDEX contract_project_links_live ON contract_project_links (project_id) WHERE unlinked_at IS NULL;
CREATE INDEX contract_project_links_contract ON contract_project_links (contract_id) WHERE unlinked_at IS NULL;

CREATE TABLE contract_link_requests (
  id            uuid        PRIMARY KEY,
  project_id    uuid        NOT NULL REFERENCES projects (id),
  reference     text        NOT NULL CHECK (btrim(reference) <> '' AND (char_length(reference) <= 100 OR strpos(reference, '[credential removed]') > 0)),
  relation      text        NOT NULL CHECK (relation IN ('delivers', 'prerequisite')),
  contract_id   uuid        REFERENCES contracts (id),
  status        text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'confirmed', 'declined', 'withdrawn')),
  requested_by  uuid        NOT NULL REFERENCES users (id),
  requested_at  timestamptz NOT NULL,
  decided_by    uuid        REFERENCES users (id),
  decided_at    timestamptz,
  reason        text        CHECK (reason IS NULL OR char_length(reason) <= 2000 OR strpos(reason, '[credential removed]') > 0)
);
CREATE UNIQUE INDEX contract_link_requests_open ON contract_link_requests (project_id) WHERE status = 'open';
CREATE INDEX contract_link_requests_contract ON contract_link_requests (contract_id) WHERE status = 'open';

-- The contract's history, and the register's own (Administrator) history. Append-only.
CREATE TABLE contract_events (
  id             uuid        PRIMARY KEY,
  seq            bigint      GENERATED ALWAYS AS IDENTITY,
  contract_id    uuid        NOT NULL REFERENCES contracts (id),
  obligation_id  uuid        REFERENCES contract_obligations (id),
  kind           text        NOT NULL CHECK (kind IN (
    'created', 'edited', 'signed', 'conditions_met', 'renewed', 'renewed_automatically', 'expired', 'terminated', 'closed',
    'withdrawn', 'linked', 'unlinked', 'link_requested', 'link_confirmed', 'link_declined', 'obligation_added',
    'obligation_edited', 'obligation_done', 'obligation_waived', 'obligation_cancelled', 'obligation_repeated')),
  actor_id       uuid        REFERENCES users (id),
  at             timestamptz NOT NULL,
  reason         text        CHECK (reason IS NULL OR char_length(reason) <= 2000 OR strpos(reason, '[credential removed]') > 0),
  detail         jsonb
);
CREATE INDEX contract_events_contract ON contract_events (contract_id, at, seq);

CREATE TABLE contract_admin_events (
  id            uuid        PRIMARY KEY,
  seq           bigint      GENERATED ALWAYS AS IDENTITY,
  kind          text        NOT NULL CHECK (kind IN (
    'settings_changed', 'category_created', 'category_changed', 'group_created', 'group_changed', 'member_added',
    'member_removed', 'right_added', 'right_removed')),
  actor_id      uuid        NOT NULL REFERENCES users (id),
  at            timestamptz NOT NULL,
  reason        text        CHECK (reason IS NULL OR char_length(reason) <= 2000 OR strpos(reason, '[credential removed]') > 0),
  subject_type  text        NOT NULL CHECK (subject_type IN ('settings', 'category', 'group', 'member', 'right')),
  subject_id    uuid,
  previous      jsonb,
  next          jsonb
);

-- Reminder keys: each reminder at most once (false = skipped by catch-up). Handler gaps: a category with no handler.
CREATE TABLE contract_notice_keys (
  key   text        PRIMARY KEY,
  at    timestamptz NOT NULL,
  sent  boolean     NOT NULL
);

CREATE TABLE contract_handler_gaps (
  id           uuid        PRIMARY KEY,
  category_id  uuid        NOT NULL REFERENCES contract_categories (id),
  opened_at    timestamptz NOT NULL,
  closed_at    timestamptz
);
CREATE UNIQUE INDEX contract_handler_gaps_open ON contract_handler_gaps (category_id) WHERE closed_at IS NULL;

CREATE TRIGGER contract_events_append_only BEFORE UPDATE OR DELETE ON contract_events
  FOR EACH ROW EXECUTE FUNCTION kainow_append_only();
CREATE TRIGGER contract_events_no_truncate BEFORE TRUNCATE ON contract_events
  FOR EACH STATEMENT EXECUTE FUNCTION kainow_append_only();
CREATE TRIGGER contract_admin_events_append_only BEFORE UPDATE OR DELETE ON contract_admin_events
  FOR EACH ROW EXECUTE FUNCTION kainow_append_only();
CREATE TRIGGER contract_admin_events_no_truncate BEFORE TRUNCATE ON contract_admin_events
  FOR EACH STATEMENT EXECUTE FUNCTION kainow_append_only();
CREATE TRIGGER project_contract_changes_append_only BEFORE UPDATE OR DELETE ON project_contract_changes
  FOR EACH ROW EXECUTE FUNCTION kainow_append_only();
CREATE TRIGGER project_contract_changes_no_truncate BEFORE TRUNCATE ON project_contract_changes
  FOR EACH STATEMENT EXECUTE FUNCTION kainow_append_only();
CREATE TRIGGER contract_terms_append_only BEFORE UPDATE OR DELETE ON contract_terms
  FOR EACH ROW EXECUTE FUNCTION kainow_append_only();
CREATE TRIGGER contract_terms_no_truncate BEFORE TRUNCATE ON contract_terms
  FOR EACH STATEMENT EXECUTE FUNCTION kainow_append_only();
