-- Outside members and Microsoft/Google sign-in (spec 2026-11-30). Records only; the rules live in the application.

ALTER TABLE users    ADD COLUMN outside boolean NOT NULL DEFAULT false;
ALTER TABLE sessions ADD COLUMN method  text    NOT NULL DEFAULT 'email_code'
  CHECK (method IN ('email_code', 'microsoft', 'google'));

-- A provider account linked to a user. Unlinking keeps the row (history) and frees the subject and the slot.
CREATE TABLE user_identities (
  id             uuid PRIMARY KEY,
  user_id        uuid        NOT NULL REFERENCES users (id),
  provider       text        NOT NULL CHECK (provider IN ('microsoft', 'google')),
  issuer         text        NOT NULL,
  subject        text        NOT NULL,
  tenant_id      text,
  email_at_link  text        NOT NULL,
  linked_at      timestamptz NOT NULL DEFAULT now(),
  last_used_at   timestamptz,
  unlinked_at    timestamptz,
  unlinked_by    uuid        REFERENCES users (id),
  unlink_reason  text
);
CREATE UNIQUE INDEX user_identities_live_subject ON user_identities (provider, issuer, subject) WHERE unlinked_at IS NULL;
CREATE UNIQUE INDEX user_identities_live_user    ON user_identities (user_id, provider)          WHERE unlinked_at IS NULL;

-- One row per provider redirect in flight. Only hashes of the state and of the browser-binding cookie are stored.
CREATE TABLE oidc_requests (
  id             uuid PRIMARY KEY,
  state_hash     text        NOT NULL UNIQUE,
  browser_hash   text        NOT NULL,
  nonce          text        NOT NULL,
  code_verifier  text        NOT NULL,
  provider       text        NOT NULL CHECK (provider IN ('microsoft', 'google')),
  purpose        text        NOT NULL CHECK (purpose IN ('sign_in', 'link', 'test')),
  return_to      text        NOT NULL,
  user_id        uuid        REFERENCES users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  used_at        timestamptz
);

-- The single settings row (id is always true). Secrets are stored encrypted, as in ai_connection_keys.
CREATE TABLE sign_in_settings (
  id                            boolean PRIMARY KEY DEFAULT true CHECK (id),
  microsoft_tenant_id           text,
  microsoft_client_id           text,
  microsoft_accepts_other_orgs  boolean NOT NULL DEFAULT false,
  microsoft_secret_ciphertext   bytea,
  microsoft_secret_nonce        bytea,
  microsoft_secret_tag          bytea,
  microsoft_secret_key_id       text,
  google_client_id              text,
  google_secret_ciphertext      bytea,
  google_secret_nonce           bytea,
  google_secret_tag             bytea,
  google_secret_key_id          text,
  email_codes_everyday          boolean NOT NULL DEFAULT true,
  outside_members_allowed       boolean NOT NULL DEFAULT false,
  updated_by                    uuid REFERENCES users (id),
  updated_at                    timestamptz
);
INSERT INTO sign_in_settings (id) VALUES (true);

CREATE TABLE sign_ins (
  id                     uuid PRIMARY KEY,
  user_id                uuid        NOT NULL REFERENCES users (id),
  method                 text        NOT NULL CHECK (method IN ('email_code', 'microsoft', 'google')),
  second_check_reported  boolean,
  at                     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sign_ins_user_idx ON sign_ins (user_id, at DESC);

-- Like login_codes, plus the provider identity waiting to be linked.
CREATE TABLE link_codes (
  id           uuid PRIMARY KEY,
  user_id      uuid        NOT NULL REFERENCES users (id),
  provider     text        NOT NULL CHECK (provider IN ('microsoft', 'google')),
  issuer       text        NOT NULL,
  subject      text        NOT NULL,
  tenant_id    text,
  code_hash    text        NOT NULL,
  second_check_reported boolean,
  -- The page the sign-in was started from (an invitation, say), to return to once the code is typed.
  return_to    text,
  attempts     integer     NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX link_codes_open_idx ON link_codes (user_id, created_at DESC) WHERE consumed_at IS NULL;

-- The go-live step "signin" goes in at position 2, after the organisation step; later steps move down one place.
-- One row at a time, highest first, so the unique position is never held twice.
DO $$
DECLARE p smallint;
BEGIN
  FOR p IN SELECT position FROM golive_steps WHERE position >= 2 ORDER BY position DESC LOOP
    UPDATE golive_steps SET position = position + 1 WHERE position = p;
  END LOOP;
END $$;
INSERT INTO golive_steps (key, position) VALUES ('signin', 2);
