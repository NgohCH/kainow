# Outside members and Microsoft/Google sign-in Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admit people from other organisations as outside Members of projects, and sign people in with Microsoft (staff: the organisation's tenant) or Google/Microsoft (outside members), keeping emailed codes only for setup and recovery.

**Architecture:** A new `users.outside` mark, set when an account is made, drives three things: role refusals at every appointment point, a server-side wall on organisation-wide routes, and an "Outside" label in the web app. Sign-in gains an OpenID Connect path (`openid-client` 6.9.1, authorisation code + PKCE) beside the existing code path. Both paths end in one shared session-start function. Provider accounts are linked to Kainow accounts in `user_identities`. Connection secrets are sealed with the protected key, like the storage secret.

**Tech Stack:** NestJS 12, node:test, PostgreSQL 16, pg-boss, React 19/Vite, `openid-client` 6.9.1 (with `jose`, `oauth4webapi`), Playwright (a11y and browser smoke in `tests/`).

**Spec:** `docs/superpowers/specs/2026-11-30-v1-outside-members-and-sign-in-design.md` (approved 30 November 2026). Section numbers below (§n) refer to it. Read it before any task.

## Global Constraints

- No real organisation name or domain anywhere. Use `example.org` for the organisation and `partnerco.example` / `gmail.example` for outsiders in tests and docs.
- Migration number: **0051** (latest on main is 0050). Before creating it, check `git fetch && git ls-tree origin/main app/migrations/`. If 11a.5 has landed a 0051, take the next free number and rename references.
- Decisions D147 to D151 and settings C123 to C125. D146 and C122 belong to 11a.5.
- Exact pinned dependency: `"openid-client": "6.9.1"` in `app/package.json` (no caret), and `npm install` updates `package-lock.json`.
- Plain-language messages, copied verbatim from the spec:
  - Non-Member role for an outsider: "Outside members can only be Members."
  - Staff via Google or a foreign tenant: "Use your organisation's Microsoft account."
  - Failed provider sign-in: "Kainow could not sign you in with that account. Use the Microsoft or Google account for the address you were invited on, or ask the person who invited you."
  - Invitation refused while the switch is Off: "That address is not in an eligible organisation domain. Outside members are not allowed in this organisation."
  - Switch On refused: "Set up Google sign-in, or Microsoft sign-in for other organisations, first."
  - Sharing notice: "**This project includes outside members.** People from other organisations will be able to read this. Choose Restricted if they should not."
  - Invite form notice: "**This person is outside your organisation.** They will join as an outside Member: they see this project like any Member and nothing else in Kainow."
  - First-sign-in notice: "Please make sure your Microsoft or Google account has 2-step verification turned on. It protects this project's information."
- Every setting change needs a reason and is audited with previous and new values, never a secret.
- The web is styled only with tokens from `app/web/src/styles.css`. WCAG 2.2 AA: the "Outside" label is text, never colour alone.
- Own test database only: `KAINOW_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/kainow_test_external` and `KAINOW_TEST_PG_DOCKER=kainow-testdb`. Never use `kainow_test_home`, `kainow_a11y_home` or `kainow_browsers_home`.
- Never touch processes 7688, 26964 or 38892, or port 3410.
- Single-file test runs during tasks. The full server suite (~2.5 h) runs once, in Task 14, in the background.
- Run a single server test with `cd app && npx tsc -p tsconfig.json && node --test dist/<path>.test.js`, and web tests with `cd app/web && node --test src/<file>.test.ts`.

## Review Focus

1. **A provider account that claims someone else's address.** A Microsoft account from another tenant whose `email` equals an invited vendor's address must not link without the emailed proof. Test in Task 5: `a foreign-tenant Microsoft account cannot link without the emailed proof`.
2. **Lock-out.** Turning everyday codes Off, removing the Microsoft connection, and turning the outside switch On when no outsider-capable provider exists must each be refused. Tests in Task 4.
3. **A replayed or stale callback.** Reusing a `state`, a request older than 10 minutes, or a wrong nonce must each fail with the plain refusal and start no session. Test in Task 5: `a callback can be used once and only within ten minutes`.
4. **An outside member reaching an organisation-wide list through a path the menu hides.** The wall suite in Task 8 calls every route in spec Appendix A.2 directly.
5. **An outside member reaching a non-Member role through a path other than the invite form** (resend of an old role invitation, a grant request, appointment by id). Task 7 has one test per entry point in spec A.5.

---

### Task 1: Records and the dependency

**Files:**
- Create: `app/migrations/0051_outside_members_sign_in.sql`
- Modify: `app/package.json`, `app/package-lock.json`
- Test: `app/src/db/outside-members-migration.test.ts`

**Interfaces:**
- Produces these tables and columns, used by every later task:
  - `users.outside boolean NOT NULL DEFAULT false`
  - `sessions.method text NOT NULL DEFAULT 'email_code' CHECK (method IN ('email_code','microsoft','google'))`
  - `user_identities(id uuid pk, user_id uuid → users, provider text CHECK IN ('microsoft','google'), issuer text, subject text, tenant_id text NULL, email_at_link text, linked_at timestamptz, last_used_at timestamptz NULL, unlinked_at timestamptz NULL, unlinked_by uuid NULL → users, unlink_reason text NULL)`
    - unique partial index `(provider, issuer, subject) WHERE unlinked_at IS NULL`
    - unique partial index `(user_id, provider) WHERE unlinked_at IS NULL`
  - `oidc_requests(id uuid pk, state_hash text UNIQUE, nonce text, code_verifier text, provider text, purpose text CHECK IN ('sign_in','link','test'), return_to text, user_id uuid NULL, created_at timestamptz, used_at timestamptz NULL)`
  - `sign_in_settings(id boolean pk DEFAULT true CHECK (id))`, one row inserted, with:
    - `microsoft_tenant_id`, `microsoft_client_id`: text NULL
    - `microsoft_accepts_other_orgs boolean DEFAULT false`
    - `microsoft_secret_ciphertext/nonce/tag/key_id` and `google_client_id`, `google_secret_*`: NULL
    - `email_codes_everyday boolean DEFAULT true`, `outside_members_allowed boolean DEFAULT false`
    - `updated_by uuid NULL`, `updated_at timestamptz NULL`
  - `sign_ins(id uuid pk, user_id uuid → users, method text, second_check_reported boolean NULL, at timestamptz)` with index `(user_id, at DESC)`
  - `link_codes(id, user_id, provider, issuer, subject, tenant_id, code_hash, attempts, expires_at, consumed_at, created_at)`: the same rules as `login_codes`, plus the pending identity

- [ ] **Step 1: Write the failing test.** The test runs migrations on the test database and asserts:
  - every table and column above exists;
  - `sign_in_settings` has exactly one row with `email_codes_everyday = true` and `outside_members_allowed = false`;
  - inserting two live `user_identities` rows with the same (provider, issuer, subject) fails with a unique violation.
- [ ] **Step 2:** Run the test and confirm it fails (relation does not exist).
- [ ] **Step 3:** Write the migration and add `"openid-client": "6.9.1"`; run `npm install` in `app/`.
- [ ] **Step 4:** Run the test and confirm it passes; `npx tsc -p tsconfig.json` is clean.
- [ ] **Step 5:** Commit: `feat(auth): records for outside members and provider sign-in (0051)`.

### Task 2: The outside mark on accounts and sessions

**Files:**
- Create: `app/src/people/outside.ts`, `app/src/people/outside.test.ts`
- Modify:
  - `app/src/auth/tokens.ts` (`AuthUser.outside: boolean`)
  - `app/src/auth/auth.service.ts` (`findUser`, `resolveSession`, `toAuthUser` read `outside`; `accountForInvitee` sets it)
  - `app/src/records/records.service.ts:272` (an account made for an assignee invitation sets it)
  - `app/src/auth/auth.controller.ts` (`/auth/me` returns `user.outside`)

**Interfaces:**
- Produces:
  - `isOrganisationAddress(db: Pool | PoolClient, email: string): Promise<boolean>`: true when the domain is a live `eligible_domains` row.
  - `outsideForNewAccount(db, email): Promise<boolean>`: the negation, used wherever an account is inserted for an invitation.
  - `async function assertNotOutside(db: Pool | PoolClient, userId: string): Promise<void>`: throws `ForbiddenException('Outside members can only be Members.')` when `users.outside`.
  - `AuthUser.outside`.

- [ ] **Step 1: Failing tests** in `outside.test.ts`:
  - `an account made for an invitation to partnerco.example is outside`;
  - `an account made for an invitation to example.org is not`;
  - `adding partnerco.example as a domain later does not change the existing account` (§4.1);
  - `assertNotOutside throws the exact message for an outside user`.
  - Extend `auth.http.test.ts` with `/auth/me reports outside: false for the Administrator`.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement. Keep the `accountForInvitee` eligible-domain join for now; Task 6 widens it.
- [ ] **Step 4:** Run and confirm they pass.
- [ ] **Step 5:** Commit: `feat(people): the outside mark on accounts (D147)`.

### Task 3: One session start, method recorded

**Files:**
- Create: `app/src/auth/session-start.ts`
- Modify: `app/src/auth/auth.service.ts` (`verifyCode` uses it)
- Test: `app/src/auth/session-start.test.ts`

**Interfaces:**
- Produces: `startSession(c: PoolClient, user: { id: string; status: string }, method: 'email_code' | 'microsoft' | 'google', secondCheckReported: boolean | null, now: Date, sessionHours: number): Promise<{ token: string; expiresAt: Date; sessionId: string }>`. It:
  - makes an Invited account Active and clears `failed_code_attempts`;
  - inserts the session with `method`;
  - inserts a `sign_ins` row;
  - writes `auth.signed_in` with `detail: { method }`.
- Produces: `AuthService.sessionMethod(sessionId: string): Promise<string>`.

- [ ] **Step 1: Failing test:** `a code sign-in records method email_code and a sign_ins row with second_check_reported null`.
- [ ] **Step 2:** Run and confirm it fails.
- [ ] **Step 3:** Move the session part of `verifyCode` into `startSession`; behaviour is otherwise identical.
- [ ] **Step 4:** Run `session-start.test`, `auth.service.test` and `auth.http.test`: all pass.
- [ ] **Step 5:** Commit: `refactor(auth): one session start for every sign-in method`.

### Task 4: Sign-in settings, the outside switch and their safeguards

**Files:**
- Create:
  - `app/src/auth/sign-in-settings.service.ts`
  - `app/src/auth/sign-in-settings.controller.ts`
  - `app/src/auth/sign-in-secret.ts` (seal and open, connection ids `'signin-microsoft'` and `'signin-google'`, reusing `sealStorageSecret`/`openStorageSecret` shapes from `app/src/storage/secret.ts`)
- Modify:
  - `app/src/auth/auth.module.ts`
  - `app/src/settings-summary/*` (a "Sign-in" box: Set up / Not set up / Failing, and "Outside members: Allowed / Not allowed")
- Test: `app/src/auth/sign-in-settings.http.test.ts`

**Interfaces:**
- Routes (all `@RequireAction('organisation.manage')`, reasons required, audited as `sign_in_settings.changed` with changed keys and no secret):
  - `GET /admin/sign-in` returns:
    `{ microsoft: { tenantId, clientId, acceptsOtherOrganisations, hasSecret, redirectUri }, google: { clientId, hasSecret, redirectUri }, emailCodesEveryday, outsideMembersAllowed }`
    with `redirectUri = ${appUrl}/api/auth/oidc/<provider>/callback`.
  - `PUT /admin/sign-in/microsoft` `{ tenantId, clientId, acceptsOtherOrganisations, reason }`
  - `PUT /admin/sign-in/microsoft/secret` `{ clientSecret, reason }`
  - `DELETE /admin/sign-in/microsoft` `{ reason }`
  - The same three for `google`, with `clientId` only.
  - `PUT /admin/sign-in/email-codes` `{ everyday: boolean, reason }`
  - `GET /admin/outside-members/preview`, returning `{ activeOrScheduled: number, openInvitations: number }`
  - `PUT /admin/outside-members` `{ allowed: boolean, reason }`
- Produces:
  - `SignInSettingsService.current(): Promise<SignInSettings>`
  - `outsiderProviderReady(s): boolean`: Google set up, or Microsoft set up with `acceptsOtherOrganisations`
  - `microsoftReady(s): boolean`
  - `providerSecret(provider): string`: opened with the protected key, never logged.

- [ ] **Step 1: Failing tests:**
  - `turning everyday codes Off is refused unless Microsoft is set up and this session signed in with Microsoft`. Use a session row with `method = 'microsoft'` to pass.
  - `removing Microsoft is refused while everyday codes are Off`.
  - `Allow outside members On is refused with "Set up Google sign-in, or Microsoft sign-in for other organisations, first." until Google or Microsoft-with-others is set up`.
  - `removing the last outsider-capable connection is refused while outside members are allowed`.
  - `secrets are never returned and the audit row holds no secret`.
  - `a Member gets 403`.
  - `the preview counts Active/Scheduled outside memberships and open outside invitations`.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement. The tenant ID and client IDs must match a GUID-or-Google-client-id shape, checked loosely: non-empty, at most 200 characters, no whitespace.
- [ ] **Step 4:** Run and confirm they pass.
- [ ] **Step 5:** Commit: `feat(auth): sign-in settings and the outside-members switch (D148, D149, C123-C125)`.

### Task 5: OpenID Connect sign-in, linking and the phone check

**Files:**
- Create:
  - `app/src/auth/oidc/providers.ts`: discovery and `Configuration` per provider
  - `app/src/auth/oidc/oidc.service.ts`: start, callback, link rules
  - `app/src/auth/oidc/oidc.controller.ts`
  - `app/src/auth/oidc/second-check.ts`: `amr` reading
  - `app/src/testing/fake-oidc.ts`: an in-process OpenID provider for tests
- Modify: `app/src/auth/auth.module.ts` (`register({ codeSender, oidcIssuers? })`), `app/src/app.module.ts` (pass through `AppOptions.oidcIssuers`), `app/src/config.ts`
- Test:
  - `app/src/auth/oidc/second-check.test.ts`
  - `app/src/auth/oidc/link-rules.test.ts`
  - `app/src/auth/oidc/oidc.http.test.ts`

**Interfaces:**
- Consumes: `startSession` (Task 3), `SignInSettingsService` (Task 4), `outsideForNewAccount` (Task 2).
- `OIDC_ISSUERS` injection token: `{ microsoft: (tenant: string) => string; google: string }`.
  - Production: `https://login.microsoftonline.com/${tenant}/v2.0` (tenant = the configured tenant ID, or `common` when accepting other organisations) and `https://accounts.google.com`.
  - Tests inject the fake provider's URLs.
  - `config.ts` also reads `KAINOW_DEV_OIDC_ISSUER`, accepted only when `appUrl` is a loopback URL (same rule as the `log` email provider at `config.ts:86`); used by the a11y and browser runs.
- Routes (`@Public()`, `@BeforeSetup()`, `@AllowedWhenProtective()`, rate-limited like `request-code`):
  - `GET /auth/oidc/:provider/start?purpose=sign_in|test&returnTo=<hash route>` returns a 302 to the provider. It stores an `oidc_requests` row, keeping a SHA-256 of `state`, plus the nonce and PKCE verifier.
    - `purpose=test` requires a signed-in Administrator.
    - `returnTo` must start with `#/`.
  - `GET /auth/oidc/:provider/callback` returns a 302 to `${appUrl}/#/signed-in` on success, or to `${appUrl}/#/sign-in?failed=<reason>` with reason ∈ `account | staff_use_microsoft | link_code | expired`.
  - `POST /auth/oidc/link-code` `{ code }`, for the one-time address proof. It returns `{ user, csrfToken }` and sets the cookie like `/auth/verify`.
- Rules, implemented in `oidc.service.ts` and pinned by tests:
  - **Request lifetime:** 10 minutes, single use.
  - **Scope:** `openid email profile`. For Google, also send `claims={"id_token":{"amr":{"essential":true}}}`. No provider tokens are stored.
  - **Microsoft issuer:** the token's issuer must equal `https://login.microsoftonline.com/${tid}/v2.0`. With `acceptsOtherOrganisations` Off, `tid` must equal the configured tenant. With `common`, `openid-client`'s fixed-issuer check needs the template `{tenantid}` substituted: build the expected issuer from the token's `tid` before validation, and test both a matching and a mismatched `iss`.
  - **Finding the account:**
    1. Look for a live `user_identities` row for (provider, issuer, subject); Microsoft subject = `oid`, issuer includes `tid`.
    2. If none, use the token's address: Microsoft `email`, or `preferred_username` when `tid` is the organisation's tenant; Google `email`. Lower-case it, then match an existing account or an open invitation (creating the Invited account as `accountForInvitee` does, with `outside` from `outsideForNewAccount`).
  - **Organisation accounts (`outside = false`):** only Microsoft from the configured tenant. Otherwise refuse with `staff_use_microsoft`.
  - **Outside accounts:** Google needs `email_verified === true` to link directly. Microsoft from the organisation's tenant is refused for an outsider (`account`). Any other Microsoft account links only after the emailed proof: send a `link_codes` code to the Kainow address (the D66 rules: 10 minutes, 5 attempts, through `CodeSender.send`), redirect with `failed=link_code`, and the web asks for the code.
  - **Account status:** disabled, locked, or setup-lapsed accounts are refused (`account`). Outside accounts while `outside_members_allowed` is Off may still sign in if they already hold a membership; only new admission is gated (Task 6).
  - **Second check:** `secondCheckReported(claims): boolean | null` is true when `amr` includes `mfa`, or includes two distinct factor kinds among `pwd`, `otp`, `sms`, `tel`, `hwk`, `swk`, `fido`, `face`, `fpt`; false when `amr` is present without either; null when it is absent.
  - **Test purpose:**
    - Microsoft: behaves as `sign_in` for the signed-in Administrator. It must resolve to the same user, otherwise `account`, and links if needed. The new session has `method = 'microsoft'`.
    - Google: verifies the token, returns `#/settings/sign-in?googleTest=ok&address=<email>`, and links and starts nothing.
  - **Audit:** every refusal is written as `auth.sign_in_failed` with `detail: { method, reason }`, never the address.

- [ ] **Step 1: Failing tests:**
  - `second-check.test`: `mfa` → true; `["pwd","otp"]` → true; `["pwd"]` → false; no `amr` → null.
  - `link-rules.test` (pure function `decideLink(account, token, settings)`):
    - staff + Google → `staff_use_microsoft`;
    - staff + foreign tid → `staff_use_microsoft`;
    - outsider + Google with `email_verified` → link;
    - outsider + Google without it → `account`;
    - outsider + foreign Microsoft → `needs_proof`;
    - outsider + personal Microsoft (tid `9188040d-6c67-4c5b-b112-36a304b66dad`) → `needs_proof`.
  - `oidc.http.test` with `fake-oidc.ts`:
    - `staff sign in with Microsoft from the organisation's tenant and get a session with method microsoft`;
    - `a foreign-tenant Microsoft account cannot link without the emailed proof`, then links with it;
    - `a linked account signs in again without proof`;
    - `a callback can be used once and only within ten minutes`;
    - `a wrong nonce is refused`;
    - `a mismatched issuer is refused`;
    - `a disabled account is refused`;
    - `an open invitation to an outside address creates an outside Invited account at first Google sign-in`;
    - `Google test links nothing and starts no session`;
    - `a refusal audit row holds no address`.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement. `fake-oidc.ts` serves:
  - discovery, JWKS (signing with `jose`'s `generateKeyPair('RS256')`), `/authorize` and `/token`;
  - `/authorize` auto-approves an identity chosen by a `login_hint` of the form `<sub>|<email>|<tid>|<amr csv>|<email_verified>` and redirects back with a code;
  - an exported helper `fakeOidc.start(): Promise<{ issuer(tenant?: string): string; stop(): Promise<void> }>`.
- [ ] **Step 4:** Run and confirm they pass.
- [ ] **Step 5:** Commit: `feat(auth): sign in with Microsoft or Google, with linking and the phone check (D149-D151)`.

### Task 6: Emailed-code rules, outside invitations and acceptance

**Files:**
- Modify:
  - `app/src/auth/auth.service.ts` (`requestCode`, `accountForInvitee`)
  - `app/src/projects/invitations.service.ts` (`invite` :155, `issueMemberInvitation` :199, `accept` :280, `resend` :233, `queueEmail` :123)
  - `app/src/projects/holds.service.ts:118`
  - `app/src/golive/checklist.ts` and a new migration fragment in 0051 for the step
- Test:
  - extend `auth.service.test.ts`, `invitations` http tests (the file holding `invite`/`accept` tests)
  - `golive.http.test.ts`, `checklist.db.test.ts`

**Interfaces:**
- Consumes: `isOrganisationAddress`, `SignInSettingsService.current()`.
- Produces: `admissionCheck(c, email, role): Promise<'organisation' | 'outside'>`. It throws the switch-Off message when the address is outside and the switch is Off, and `Outside members can only be Members.` when the address is outside and the role ≠ `member`.

- [ ] **Step 1: Failing tests:**
  - `request-code sends nothing to an outside account or an outside invitee, with the same ok answer`.
  - `with everyday codes Off, request-code sends a code only to an open setup or recovery link`.
  - `inviting partnerco.example as Member is refused with the switch Off and accepted with it On`.
  - `inviting an outsider as deputy_pm is refused with "Outside members can only be Members."`.
  - `resending an outside invitation after the switch is turned Off is refused`.
  - `assigning a task to an outside address invites them as Member when the switch is On`.
  - `an open outside invitation cannot be accepted after the switch is turned Off`.
  - `accept by an outsider checks the switch, the account and the role, not the domain`.
  - `restoring an outside member's held membership works with the switch Off`.
  - `the invitation email to an outside address says "Sign in with a Microsoft or Google account that uses this email address."`.
  - Go-live: `the signin step is position 2, ticks itself when Microsoft is set up and everyday codes are Off`; `updates is now step 14`, updating the existing assertion at `checklist.db.test.ts:43`.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement:
  - The go-live step: key `signin`, mode `auto`, link `#/settings/sign-in`, text "Set up Microsoft sign-in and turn off everyday emailed codes", explanation "Staff sign in with your organisation's Microsoft account; emailed codes then remain only for setup and recovery."
  - In migration 0051, shift positions ≥ 2 up by one, in descending order to respect the unique constraint, then insert `('signin', 2)`.
- [ ] **Step 4:** Run and confirm they pass.
- [ ] **Step 5:** Commit: `feat(invitations): admit outside members as Members while allowed (D147, D148)`.

### Task 7: Role refusals, changing the mark and unlinking

**Files:**
- Modify the A.5 entry points:
  - `memberships.service.ts` (`insertAppointment` :140)
  - `invitations.service.ts` (`handover` :313)
  - `grants.service.ts` (`request` :78)
  - `leadership/grants.service.ts:92`
  - `quarantine/security.service.ts:212`
  - `storage/admins.service.ts:103`
  - `resources/settings.service.ts:137`
  - `sub-projects.service.ts` (`markLead` :110)
- Modify `users/users.service.ts` and `users/users.controller.ts`, adding:
  - `PUT /users/:id/outside` `{ outside: boolean, reason }`
  - `DELETE /users/:id/identities/:provider` `{ reason }`
  - `GET /users` gains `outside`, `lastSignInAt`, `lastSecondCheck` and `identities: [{ provider, linkedAt }]`
- Test: `app/src/people/outside-roles.http.test.ts`, extend `users.http.test.ts`

**Interfaces:**
- Consumes: `assertNotOutside` (Task 2).
- In `insertAppointment`, any role other than `member` calls `assertNotOutside` on the target. Every other listed entry point calls it on its target before writing.

- [ ] **Step 1: Failing tests** (one per entry point, each expecting 403 "Outside members can only be Members."):
  - appoint as pm, deputy_pm, owner and sponsor;
  - handover;
  - Audit grant request and Oversight grant request;
  - leadership grant;
  - security reviewer designation;
  - storage Administrator;
  - resource catalogue maintainer;
  - mark as sub-project lead;
  - mark change:
    - `changing a person to outside is refused while they hold a Deputy role, naming the role`;
    - `changing to organisation is refused when their domain is not approved`;
    - `a mark change ends sessions and unlinks providers`;
  - `unlinking ends that person's sessions and their next sign-in links again`;
  - `GET /users shows outside, last sign-in and phone check`.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement. Note: there is no email-change implementation in the code today (D70 is not built), so the spec's "an email change unlinks" has nothing to hook into. Record this in the PR description.
- [ ] **Step 4:** Run and confirm they pass.
- [ ] **Step 5:** Commit: `feat(people): outside members hold only the Member role (D147)`.

### Task 8: The walls on organisation-wide routes

**Files:**
- Modify:
  - `app/src/auth/access.ts`: add the `NotForOutside()` decorator (metadata key `kainow:not-for-outside`)
  - `app/src/auth/auth.guard.ts`: after resolving the session, refuse 403 when the marker is set and `auth.user.outside`
  - apply the decorator to every A.2 route: `GET /departments`, `PUT /me/department`, `GET /stage-templates`, `GET /resources/catalogue`, `POST /projects`, `POST /projects/:id/duplicate`, the sub-project create route, `GET /ai/usage/mine`, and `GET /report-types` unless the Member output-submission form uses it (check `web/src/views/OutputPage.tsx` and `ProjectOutputs.tsx`; record the finding in the commit message)
  - `projects.service.ts` `assertMayCreate`: explicit `outside` refusal "Outside members cannot create projects."
- Test: `app/src/people/outside-walls.http.test.ts`

**Interfaces:**
- Produces: `NotForOutside()`, used again by Task 9.

- [ ] **Step 1: Failing tests.** Fixture: an outside member who is a Member of project P (a sub-project of parent Q), plus another project R.
  - Each A.2 route → 403.
  - `GET /projects` lists P and Q's name only.
  - `GET /search?q=<R's name>` finds nothing from R.
  - `GET /dashboard/me`, `GET /notifications` and `GET /email-preferences` name only P (and Q's name).
  - `GET /projects/R` → 404.
  - `GET /me/profile` works.
  - Each A.1 route group answers 403 or 404 (one representative per controller listed in A.1).
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run and confirm they pass.
- [ ] **Step 5:** Commit: `feat(people): outside members see only their projects (D147)`.

### Task 9: Person fields carry the mark

**Files:**
- Create: `app/src/people/person-sql.ts`
- Modify: the services whose project-scoped responses name people. At least:
  - project memberships and invitations (`projects.service.ts`, `invitations.service.ts:399`)
  - task assignees (records list, the task page, board boxes)
  - discussion authors (threads, meetings)
  - proposal and approval history
  - audience pickers (`discussion/audiences*`)
  - output contributors
  - project `GET /projects/:id` gains `includesOutsideMembers: boolean`: Scheduled or Active outside membership, or an open outside invitation.
- Also (spec §8.4): wherever Analytics counts people (`app/src/analytics/*`), outside members are a separate count `outsideMembers`, never mixed into staff counts. If Analytics counts no people today, record that in the commit message and change nothing.
- Also: the People tab's member rows gain `secondCheck: 'confirmed' | 'not_reported' | null` (from the latest `sign_ins` row with method ≠ `email_code`).
- Test: `app/src/people/person-fields.http.test.ts`

**Interfaces:**
- Produces:
  - `personSql(alias: string): string`, a SQL fragment selecting `<alias>.outside AS "outside"` and `CASE WHEN <alias>.outside THEN split_part(<alias>.email,'@',2) END AS "outsideDomain"`;
  - the TypeScript type `PersonMark = { outside: boolean; outsideDomain: string | null }`, added beside every `displayName` in the listed responses.

- [ ] **Step 1: Failing tests:**
  - `the project's people list marks the outside member with partnerco.example`;
  - `a task assigned to them carries outside and outsideDomain`;
  - `a thread message by them carries the mark`;
  - `includesOutsideMembers is true once an outside invitation is open`;
  - `secondCheck reads confirmed after a Google sign-in with amr mfa`.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement. Grep `displayName` in `app/src` services feeding the project views listed in spec A.7, and add `personSql` there.
- [ ] **Step 4:** Run and confirm they pass.
- [ ] **Step 5:** Commit: `feat(people): people in projects carry the outside mark`.

### Task 10: Web: sign-in page, link code and first-sign-in notice

**Files:**
- Modify: `app/web/src/App.tsx` (`SignIn` :71-171, the routes `#/signed-in` and `#/sign-in?failed=`), `app/web/src/views/Setup.tsx`, `app/web/src/views/Invitation.tsx`
- Create: `app/web/src/signIn.ts` (pure helpers) and `app/web/src/signIn.test.ts`
- Use: `app/web/src/styles.css` tokens only.

**Interfaces:**
- Consumes:
  - `GET /auth/sign-in-options`, a new public route added in this task to `oidc.controller.ts`, returning `{ microsoft: boolean, google: boolean, emailCodes: boolean }` (`emailCodes` is the everyday flag);
  - the routes from Task 5.
- Produces:
  - `failureMessage(reason: string): string`, returning the exact spec copy;
  - `signInChoices(options, context: 'normal' | 'setup' | 'recovery' | 'invitation')`, returning the buttons in order: Microsoft, Google (if set up), emailed code (only if `emailCodes`, or in a setup/recovery context).

- [ ] **Step 1: Failing tests** in `signIn.test.ts`:
  - `failureMessage('account')` equals the spec's text;
  - `staff_use_microsoft` maps to "Use your organisation's Microsoft account.";
  - choices hide Google when not set up;
  - choices hide the emailed code when everyday codes are Off, except in setup and recovery.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement:
  - The buttons are links to `/api/auth/oidc/<provider>/start?purpose=sign_in&returnTo=...`, with the providers' own wording ("Sign in with Microsoft", "Sign in with Google").
  - The `link_code` failure shows a six-digit code form posting to `/auth/oidc/link-code`.
  - After the first sign-in of an outside member (`/auth/me` `outside: true` and no earlier notice; stored in preferences as `notices.secondCheck`), show the first-sign-in notice once.
- [ ] **Step 4:** Run the tests and `cd app/web && npm run build`; both pass.
- [ ] **Step 5:** Commit: `feat(web): sign in with Microsoft or Google`.

### Task 11: Web: outside members' menu, the label and the notices

**Files:**
- Create: `app/web/src/ui/PersonName.tsx`, `app/web/src/person.ts`, `app/web/src/person.test.ts`
- Modify:
  - `app/web/src/ui/menu.ts:70-96` (hide the Organisation and Administration groups and "New project" for `outside`)
  - `app/web/src/views/Projects.tsx` (no new-project form for outside)
  - `MyProfile.tsx` (no department for outside)
  - the views naming people in projects: `ProjectPage.tsx`, `Work.tsx`, `BoardBoxes`, `TaskDetailParts`, `Thread`, `AudiencePanel.tsx`, `ProjectAccessPanels.tsx`, `OutputPage.tsx`, `SummaryView.tsx`, `SubProjects`
  - the invite form (in `ProjectAccessPanels.tsx`): the invite-form notice, and only Member offered for an outside address (an address is outside when its domain is not in `GET /organisation/branding`'s domain list; if that list is not public, add `outsideAddress: boolean` to a new `POST /projects/:id/invitations/check` that returns it)
  - the sharing notice on: publish notes or minutes, start a meeting, start a thread, share an AI answer, approve a shareable summary for the whole project, set an output Project-wide, approve submitted minutes (when `includesOutsideMembers`)
  - the People tab: "Phone check: confirmed at last sign-in" / "Phone check: not reported"

**Interfaces:**
- Consumes: `PersonMark` fields (Task 9) and `/auth/me` `outside` (Task 2).
- Produces:
  - `personLabel(p: { displayName: string } & PersonMark): string`, returning `"Jane Tan · Outside · partnerco.example"`;
  - `<PersonName person={...} />`: visible text "Name · Outside · domain", with the accessible name "Jane Tan, outside member, partnerco.example".

- [ ] **Step 1: Failing tests:**
  - `person.test.ts`: `personLabel` for staff is the name alone; for outside, the exact text; the accessible text is exact.
  - The `menu.ts` test (existing `ui/menu.test.ts` if present, else new): `an outside member's menu has Work and their projects only`.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test` and `npm run build` in `app/web`; both pass.
- [ ] **Step 5:** Commit: `feat(web): outside members are labelled and see only their projects`.

### Task 12: Web: Sign-in settings and Administrator screens

**Files:**
- Create: `app/web/src/views/SignInSettings.tsx` (`#/settings/sign-in`), `app/web/src/signInSettings.ts`, `app/web/src/signInSettings.test.ts`
- Modify:
  - the Settings hub (Security group box)
  - `AccessSettings.tsx` (the "Outside members" box with the Off preview)
  - `People.tsx` (the Administrators and people page: the Outside mark with Change, the linked accounts with Unlink, last sign-in, phone check)

**Interfaces:**
- Consumes: the Task 4 and Task 7 routes.
- Produces: `connectionState(s): 'Set up' | 'Not set up' | 'Failing'` and `switchOffSummary(preview): string`, which returns "n outside members keep their place; m open invitations will stop working."

- [ ] **Step 1: Failing tests:** `connectionState` cases; `switchOffSummary` exact text for 0, 1 and several.
- [ ] **Step 2:** Run and confirm they fail.
- [ ] **Step 3:** Implement:
  - The page follows the D128 pattern: "At a glance" first, then Microsoft, Google, and Everyday emailed codes, each in its own box with Change.
  - Secret fields are `type="password"` and `autocomplete="off"`, and are never prefilled.
  - Each shows its redirect address with a Copy button.
  - Test buttons open `/api/auth/oidc/<provider>/start?purpose=test&returnTo=#/settings/sign-in`.
  - The Off-codes control explains why it is disabled when the session is not a Microsoft one: "Sign in with Microsoft first, so we know it works for you."
- [ ] **Step 4:** Run `npm test` and `npm run build`; both pass.
- [ ] **Step 5:** Commit: `feat(web): sign-in settings and the outside-members switch`.

### Task 13: Documents

**Files:**
- Modify:
  - `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (§2 principles and Outside V1.0, §4, §13 rows, register rows D147-D151 in the D145 style with "Scope change", builder's calls and a link to the spec)
  - `docs/Kainow-V1.0-Intent-Card.md` (principle 4, Outside V1.0)
  - `docs/Kainow-V1.0-Product-Summary.md` (§3, §5, §6, §15)
  - `docs/Kainow-V1.0-Sign-in-Access-Requests-and-Account-Lifecycle-Rules.md` (§2, §10)
  - `docs/Kainow-V1.0-Invitation-and-Membership-Lifecycle-Rules.md` (§2, §4)
  - `docs/Kainow-V1.0-Permission-Matrix.md`
  - `docs/Kainow-V1.0-Configuration-Catalogue.md` (C123-C125)
  - `INSTALL.md`: registering Kainow in Microsoft Entra (single- or multi-tenant, the redirect URI, Conditional Access requiring MFA for the Kainow app, a separate registration recommended) and a Google OAuth client
- Test: none (documents). Check with `grep -n "D147\|D151\|C125" docs/*.md`.

- [ ] **Step 1:** Write the changes, superseding the statements listed in spec §11.
- [ ] **Step 2:** Run the grep; each ID appears in the register and the catalogue.
- [ ] **Step 3:** Commit: `docs: outside members and Microsoft/Google sign-in (D147-D151, C123-C125)`.

### Task 14: Accessibility, browser smoke and the full verification

**Files:**
- Modify:
  - `tests/a11y/audit.mjs` and `walkthrough.mjs`: add the sign-in page (Microsoft, Google and code choices), the link-code form, the Sign-in settings page, the Access settings Outside box, and an outside member's Home, project, Work tab and menu, plus the sharing notice. All at 1200 and 375 px, Light and Dark.
  - `tests/browsers/smoke.mjs`: add "sign in through the fake provider, invite an outside member, accept as them, see only their project".
- The runs start the fake provider with `KAINOW_DEV_OIDC_ISSUER` and a loopback `appUrl` (Task 5).

- [ ] **Step 1:** Run the a11y audit on the branch with a database of its own (for example `kainow_a11y_external`). Expected: 0 violations and 0 browser faults; fix any findings in the owning task's files and commit.
- [ ] **Step 2:** Run the browser smoke in Chrome, Edge, Firefox and WebKit (`tests/browsers/README.md`). Expected: every step passes; record versions in `docs/operations/browser-matrix.md`.
- [ ] **Step 3:** Run `cd app/web && npm test && npm run build`. Expected: pass.
- [ ] **Step 4:** Run the full server suite **in the background**, once (`cd app && npm test` with the env above), posting a heartbeat every 30 minutes. Expected: 0 failures.
- [ ] **Step 5:** Commit any fixes, then open the PR (Task 15 of the build process: whole-branch review first).
