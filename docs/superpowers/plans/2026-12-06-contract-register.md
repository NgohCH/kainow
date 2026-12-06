# Stream 5: the contract register (D167–D169) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An optional, organisation-level contract register: categories and access groups set up by the Enterprise Administrator, contracts and obligations kept by handlers, reminders by a daily job, one report page with CSV, and an optional Contract section on each project that reads the register live.

**Architecture:** One migration (`0062_contracts.sql`). A new server module `app/src/contracts/` owns every rule: settings, access resolution (pure function + one SQL loader), the Administrator service, the contract/obligation service, the report and CSV, the project link service, the daily job and the leaving hook. Hooks into existing code are one-liners: `disableAccount`, project create (sub-project default), project close, `registerSchedules`, `Relevance`. The web gets pure helper modules (tested with node:test) and views for the Administrator page, the report, the contract page and the project Contract section.

**Tech Stack:** NestJS + pg (node:test HTTP/DB tests on real PostgreSQL 16), pg-boss, React 19 + Vite.

**Spec:** `docs/superpowers/specs/2026-12-05-contract-register-design.md` (authoritative; section 22 overrides anything earlier that reads differently).

## Global Constraints

- Migration `0062_contracts.sql` only; append `'0062_contracts.sql'` to REAL_FILES in `app/src/db/migrate.test.ts`.
- No real organisation names or domains: tests use `example.org`, `partnerco.example`, counterparties "Vendor A", "University X", "Landlord B".
- Register Off (C133, default) → every contract route answers **404** (`NotFoundException`), except the Administrator's settings GET/PUT. Nothing runs in the daily job.
- External partners (`users.outside`) never hold contract access: adding one to a group → 400 "External partners can't hold contract access."; every contract route refuses them as if absent (404); they never see a project's Contract section.
- Access is computed on every request from current rows and `users.status = 'active'`; never cached in the session.
- The Enterprise Administrator sees no contract content unless their own groups give a right.
- Notice wording carries only the contract number, title, obligation title and dates; never value, amount, counterparty, notes or document reference. Example: "C-0142 Cloud ERP licence: notice deadline in 30 days (2 Feb 2027)". Dates in words via `dayWords` (`app/src/series/rules.ts`).
- Days are calendar days (spec 22.7). Today = `todayUtc8(now)` (`app/src/projects/membership.ts`).
- Contract numbers: `C-` + number padded to 4 digits (`C-0001`), from a Postgres sequence `contract_number_seq`; never reused.
- Nothing is deleted: drafts withdrawn, contracts closed, obligations cancelled, members/rights/links ended with `removed_at`/`unlinked_at`. `contract_events`, `contract_admin_events`, `project_contract_changes` are append-only (`kainow_append_only()` trigger, as in 0030).
- Reasons via `readReason` (`app/src/common/reason.ts`), audit via `writeAudit` (`app/src/audit/audit.ts`), ids via `uuidv7`.
- Only `GET /contracts/export.csv` carries `@AllowedWhenProtective` (it writes the `contracts.exported` audit row).
- Plain language in the user guide's style; WCAG 2.2 AA: every control keyboard-reachable with an accessible name; the project Contract section is a `<button aria-expanded>` disclosure; status shown as text, never colour alone.
- Commits as `255026049+NgohCH@users.noreply.github.com`, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Tests: `KAINOW_TEST_DATABASE_URL=postgres://kainow:kainow@localhost:55449/kainow_test`; server: `cd app && npx tsc -p tsconfig.json && node --test --test-concurrency=1 dist/<path>.test.js` one file at a time, one test process per DB; web: `cd app/web && npm test`.

## Calls made by the builder (for the Product Owner to check)

1. **Disabled accounts keep their listed group membership** (design §7: "even though its group membership is still listed… shown as 'Account disabled'"), and access ends because access checks `status = 'active'`. `disableAccount` gains the "needs a new PIC" hook only.
2. **Administrator routes for categories and groups also answer 404 while the register is Off** (design §5 "every contract route"). Only the settings box works while Off, so the Administrator turns it On first, then sets up.
3. **Repeat rules for obligations are contract-specific**: weekly, monthly on a day (1–28 or last day), yearly; calendar days, no working-day shift (legal dates, §22.7). Same JSON shape as D163 (`{ rule, end }`), end optional (`until` or `count`, ≤ 104).
4. **Automatic renewal length**: when the term's end + 1 day falls on the same day of the month as its start, the new term is the same number of whole months; otherwise the same number of days.
5. **Overdue notices to handlers** use their own key, first sent on the first run on or after the C137th day overdue, then in step with the 7-day overdue cycle.
6. **Which contracts are reminded**: status `pending_conditions`, `active`, `expired` or `terminated` (obligations stay owed after an end). Draft, Closed and Withdrawn never.
7. **Link requests from a project** answer the same `202 { status: 'requested' }` whether or not the reference matched.
8. **Contract emails** have relevance kind `contracts`; dropped when the register is Off, the person is not Active, or none of the listed items is still open and visible to them.

## Review Focus

1. A Read holder removed from their group, or disabled, opens `#/contracts/<id>` a second later → 404 (Task 2 test "removed member", Task 5 test "leaving").
2. A category's Financial mark is turned off → a holder of "all Financial categories" loses that category at once on list, page and CSV (Task 2 test "financial unmarked", Task 5 test "financial scope").
3. A project member (not a contract person) reads the project's Contract section → summary only: no `value`, `amount`, `notes`, `documentRef` keys anywhere in the JSON (Task 6 test "project summary has no secret keys").
4. The daily job runs twice the same day, or after a 10-day outage → each reminder at most once; after >7 days late, only overdue/expired (Task 7 tests "rerun" and "catch up").
5. A link request with an unknown reference and one with a known reference → byte-identical responses (Task 6 test "request gives nothing away").

---

### Task 1: Migration 0062, registries and the Administrator action

**Files:**
- Create: `app/migrations/0062_contracts.sql`
- Modify: `app/src/db/migrate.test.ts` (REAL_FILES), `app/src/projects/duplicate.http.test.ts` (NEVER_COPIED gains `'contract_link_requests', 'contract_project_links', 'project_contract_changes', 'project_contract_settings'` — keep the list sorted where it is sorted), `app/src/quarantine/registry.ts`, `app/src/analytics/catalogue.ts`, `app/src/auth/permissions.ts` (add `'contracts.manage'` to ACTIONS)

**Interfaces — Produces (tables, all `id uuid PRIMARY KEY` unless said):**
- `contract_settings` single row (`id boolean PRIMARY KEY DEFAULT true CHECK (id)`, inserted): `enabled boolean NOT NULL DEFAULT false`, `obligation_days int[] NOT NULL DEFAULT '{30,7,1}'`, `notice_days int[] NOT NULL DEFAULT '{90,30,7}'`, `expiring_days int NOT NULL DEFAULT 90 CHECK 7–365`, `overdue_handler_days int NOT NULL DEFAULT 7 CHECK 1–60`, `updated_by uuid → users NULL`, `updated_at timestamptz NULL`. CHECK arrays: 1–3 elements each 1–365.
- `contract_categories`: `name text` (1–100, not blank), `description text NULL` (≤500), `financial boolean NOT NULL DEFAULT false`, `status text CHECK IN ('active','retired') DEFAULT 'active'`, `created_by`, `created_at`. Unique index on `lower(name) WHERE status = 'active'`.
- `contract_groups`: `name text` (1–100), unique `lower(name)`, `created_by`, `created_at`.
- `contract_group_members`: `group_id → contract_groups`, `user_id → users`, `added_by`, `added_at`, `removed_by NULL`, `removed_at NULL`; unique `(group_id, user_id) WHERE removed_at IS NULL`; index `(user_id) WHERE removed_at IS NULL`.
- `contract_group_rights`: `group_id`, `scope text CHECK IN ('category','financial','all')`, `category_id → contract_categories NULL`, `level text CHECK IN ('read','handle')`, `added_by/added_at`, `removed_by/removed_at`; CHECK `(scope = 'category') = (category_id IS NOT NULL)`; unique `(group_id, scope, coalesce(category_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE removed_at IS NULL` (one live right per scope; changing level replaces it).
- `CREATE SEQUENCE contract_number_seq;`
- `contracts`: `number int NOT NULL UNIQUE`, `reference text NULL` (1–100) unique on `lower(reference) WHERE reference IS NOT NULL`, `title` (1–200), `category_id`, `counterparty` (1–200), `department_id → departments NULL`, `owner_id → users`, `pic_id → users`, `term_kind CHECK IN ('fixed','open','one_off')`, `start_on date NOT NULL`, `end_on date NULL` (required when fixed, `>= start_on`), `review_on date NULL`, `signed_on date NULL`, `renewal text NULL CHECK IN ('none','auto','decision')` (NOT NULL exactly when fixed), `notice_days int NULL CHECK 1–3650` (only when fixed), `conditional boolean NOT NULL DEFAULT false`, `value_amount numeric(18,2) NULL CHECK >= 0`, `value_currency text NULL` (both or neither), `document_ref text NULL` (≤300), `notes text NULL` (≤2000), `status text CHECK IN ('draft','pending_conditions','active','expired','terminated','closed','withdrawn') DEFAULT 'draft'`, `status_reason text NULL`, `closing_note text NULL` (≤2000), `term_no int NOT NULL DEFAULT 1`, `created_by`, `created_at`, `updated_at`. Text CHECKs use the 0039 form (`char_length(x) <= N OR strpos(x, '[credential removed]') > 0`). Indexes: `(category_id, status)`, `(owner_id)`, `(pic_id)`, `(end_on) WHERE status IN ('active','pending_conditions')`.
- `contract_terms`: `contract_id`, `term_no int`, `start_on`, `end_on NULL`, `value_amount NULL`, `value_currency NULL`, `document_ref NULL`, `kind CHECK IN ('initial','renewal','automatic')`, `actor_id NULL` (null = Kainow), `at`, `reason NULL`; unique `(contract_id, term_no)`. Append-only.
- `contract_obligations`: `contract_id`, `type CHECK IN ('payment','stamp_duty','deliverable','condition','review','renewal_decision','notice','other')`, `title` (1–200), `due_on date`, `pic_id → users`, `amount numeric(18,2) NULL`, `currency NULL` (both or neither; only for payment/stamp_duty), `repeat jsonb NULL`, `series_id uuid NOT NULL` (= id of the first occurrence), `occurrence_no int NOT NULL DEFAULT 1`, `auto boolean NOT NULL DEFAULT false` (Kainow-made renewal decision), `term_no int NULL` (for auto), `status CHECK IN ('open','done','waived','cancelled') DEFAULT 'open'`, `done_on date NULL`, `note text NULL` (≤2000), `evidence_ref text NULL` (≤300), `reason text NULL`, `created_by NULL`, `created_at`, `closed_by NULL`, `closed_at NULL`. Unique `(series_id) WHERE status = 'open'` (one open occurrence). Indexes `(contract_id, status, due_on)`, `(pic_id) WHERE status = 'open'`, `(due_on) WHERE status = 'open'`.
- `project_contract_settings`: `project_id uuid PRIMARY KEY → projects`, `required boolean NOT NULL DEFAULT false`.
- `project_contract_changes`: `project_id`, `actor_id`, `at`, `reason text NULL`, `previous jsonb NULL`, `next jsonb NOT NULL`. Append-only. Index `(project_id, at)`.
- `contract_project_links`: `project_id → projects`, `contract_id → contracts`, `relation CHECK IN ('delivers','prerequisite')`, `linked_by`, `linked_at`, `unlinked_by NULL`, `unlinked_at NULL`, `unlink_reason NULL`; unique `(project_id) WHERE unlinked_at IS NULL`; index `(contract_id) WHERE unlinked_at IS NULL`.
- `contract_link_requests`: `project_id`, `reference text` (1–100), `relation`, `contract_id NULL`, `status CHECK IN ('open','confirmed','declined','withdrawn') DEFAULT 'open'`, `requested_by`, `requested_at`, `decided_by NULL`, `decided_at NULL`, `reason NULL`; unique `(project_id) WHERE status = 'open'`; index `(contract_id) WHERE status = 'open'`.
- `contract_events`: `seq bigint GENERATED ALWAYS AS IDENTITY`, `contract_id`, `obligation_id NULL`, `kind text` (see catalogue below), `actor_id NULL`, `at`, `reason NULL`, `detail jsonb NULL` (`{ previous, next }` for edits). Append-only. Index `(contract_id, at, seq)`.
- `contract_admin_events`: `seq` identity, `kind text`, `actor_id`, `at`, `reason NULL`, `subject_type CHECK IN ('settings','category','group','member','right')`, `subject_id uuid NULL`, `previous jsonb NULL`, `next jsonb NULL`. Append-only.
- `contract_notice_keys`: `key text PRIMARY KEY`, `at timestamptz NOT NULL`, `sent boolean NOT NULL` (false = skipped by catch-up).
- `contract_handler_gaps`: `category_id`, `opened_at`, `closed_at NULL`; unique `(category_id) WHERE closed_at IS NULL`.

- Catalogue (`catalogue.ts`): audit actions `contract_settings.changed`, `contracts.exported`, `contract_category.created`, `contract_category.changed`, `contract_group.created`, `contract_group.changed`, `contract_group.member_added`, `contract_group.member_removed`, `contract_group.right_added`, `contract_group.right_removed`; event group `contract_events` (area 'Contracts' or the closest existing area the test accepts) kinds `created, edited, signed, conditions_met, renewed, renewed_automatically, expired, terminated, closed, withdrawn, linked, unlinked, link_requested, link_confirmed, link_declined, obligation_added, obligation_edited, obligation_done, obligation_waived, obligation_cancelled, obligation_repeated`; group `contract_admin_events` kinds `settings_changed, category_created, category_changed, group_created, group_changed, member_added, member_removed, right_added, right_removed`. Match whatever subject/actor forms the existing `group()` callers use.
- Quarantine registry: every text column of the org-level tables (`contract_*` except link requests, `contracts.*`, `contract_obligations.*`, `contract_terms.*`, `contract_events.*`, `contract_admin_events.*`, `contract_notice_keys.key`, settings) → `NO_USER_TEXT` with `ORG` (enums with `ENUM`); `contract_link_requests` → `TABLES` with project scope `t.project_id ${P}`, text `['reference', 'reason']`; `project_contract_changes` → `TABLES`, text `['reason']`, json `['previous','next']`; `contract_project_links.unlink_reason` → `TABLES` project scope.

- [ ] **Step 1:** Add `'0062_contracts.sql'` to REAL_FILES and the four tables to NEVER_COPIED; write the migration.
- [ ] **Step 2:** Run `migrate.test.js`, `quarantine/registry.test.js` (and any registry db test), `analytics/catalogue.db.test.js`, `auth/permissions.test.js`; fix registrations until all pass. Expected: PASS.
- [ ] **Step 3:** Commit `feat(contracts): migration 0062, contract tables and registries (D167-D169)`.

### Task 2: Settings and access resolution — visibility-matrix tests first

**Files:**
- Create: `app/src/contracts/settings.ts`, `app/src/contracts/access.ts`, `app/src/contracts/access.test.ts` (pure), `app/src/contracts/access.db.test.ts`

**Interfaces — Produces:**
```ts
// settings.ts
export interface ContractSettings { enabled: boolean; obligationDays: number[]; noticeDays: number[]; expiringDays: number; overdueHandlerDays: number }
export const CONTRACT_DEFAULTS: ContractSettings; // false, [30,7,1], [90,30,7], 90, 7
export function validateContractSettings(v: unknown): { ok: true; value: ContractSettings } | { ok: false; message: string };
export async function loadContractSettings(db: Pool | PoolClient, lock?: boolean): Promise<ContractSettings>;
export async function requireRegisterOn(db: Pool | PoolClient): Promise<ContractSettings>; // throws NotFoundException when Off
// access.ts
export type Level = 'read' | 'handle';
export interface RightRow { scope: 'category' | 'financial' | 'all'; categoryId: string | null; level: Level }
export interface CategoryRow { id: string; financial: boolean }
export function effectiveLevels(rights: RightRow[], categories: CategoryRow[]): Map<string, Level>; // strongest per category
export interface ContractPeople { categoryId: string; ownerId: string; picId: string; obligationPicIds: string[] }
export type Visibility = { kind: 'full'; level: Level | null } | { kind: 'summary' } | null;
export function visibilityOf(userId: string, levels: Map<string, Level>, c: ContractPeople): Visibility;
// full when levels has the category (level = that) or user is owner/PIC (level = levels.get ?? null); summary when user is a PIC of any obligation; else null.
export interface Viewer { userId: string; active: boolean; outside: boolean; levels: Map<string, Level>; anyRight: boolean }
export async function loadViewer(db: Pool | PoolClient, userId: string): Promise<Viewer>;
// rights from live memberships (removed_at NULL) of live rights (removed_at NULL), only when users.status='active' AND NOT outside; else empty levels.
export function handles(v: Viewer, categoryId: string): boolean;
```
Error messages (exact): validation — "Reminder days must be 1 to 3 different whole numbers from 1 to 365.", "The expiring window must be 7 to 365 days.", "Overdue days before handlers are told must be 1 to 60."

- [ ] **Step 1: Write the failing visibility-matrix tests (pure)** in `access.test.ts`, one test per row of design §17, using a fixture of categories `moa` (not financial), `soft` (financial), `corp`:
  - Handle holder on `moa` → `full`/`handle` on a `moa` contract, `null` on `soft`.
  - Read holder on `moa` → `full`/`read`.
  - all-scope Read → `full` on all three.
  - financial-scope Read → `full` on `soft`; with `soft.financial = false` → `null`.
  - strongest wins: Read on all + Handle on `moa` → `handle` on `moa`, `read` on `corp`.
  - owner, PIC with no rights → `full` with `level: null`.
  - obligation PIC → `summary`.
  - unrelated user, Administrator with no group → `null`.
- [ ] **Step 2: Write the failing DB tests** in `access.db.test.ts` (fresh schema + migrations, rows inserted by SQL): `loadViewer` for a member of a live group right → level; after `removed_at` set on the membership → empty; after `users.status = 'disabled'` → empty; outside user in a group → empty; removed right → empty; financial mark flipped → level appears/disappears without any other change.
- [ ] **Step 3:** Run both; expected FAIL (module missing).
- [ ] **Step 4:** Implement `settings.ts` and `access.ts`.
- [ ] **Step 5:** Run both; expected PASS. Commit `feat(contracts): settings and access resolution, visibility matrix tests (D168)`.

### Task 3: The Administrator service — settings, categories, groups, members, rights, history

**Files:**
- Create: `app/src/contracts/admin.service.ts`, `app/src/contracts/admin.controller.ts`, `app/src/contracts/contracts.module.ts` (register in `app/src/app.module.ts`), `app/src/contracts/admin.http.test.ts`

**Interfaces — Consumes:** Task 2. **Produces (routes, all `@RequireAction('contracts.manage')`):**
- `GET /admin/contracts/settings` → `{ settings, defaults, openCounts: { contracts, obligations } }` (works while Off).
- `PUT /admin/contracts/settings` `{ settings: Partial<ContractSettings>, reason }` → saved settings; one transaction; `contract_admin_events` kind `settings_changed` with previous/next; audit `contract_settings.changed` with `detail: { fields }`; 400 "Nothing to change." when equal.
- Below: 404 while Off.
- `GET /admin/contracts` → `{ categories: [{id,name,description,financial,status}], groups: [{ id, name, members: [{ userId, name, email, accountDisabled }], rights: [{ id, scope, categoryId, level }] }], history: [...latest 200 admin events with actor name] }`.
- `POST /admin/contracts/categories` `{ name, description?, financial, reason }`; `PATCH /admin/contracts/categories/:id` `{ name?, description?, financial?, status?: 'active'|'retired', reason }` (restore = status active; a clash with an active name → 409 "A category with this name already exists.").
- `POST /admin/contracts/groups` `{ name, reason }`; `PATCH /admin/contracts/groups/:id` `{ name, reason }`.
- `POST /admin/contracts/groups/:id/members` `{ userId, reason }` → refuses an outside user (400 "External partners can't hold contract access."), a non-active user (400 "Only active users from the organisation can hold contract access."), an existing member (409); `POST /admin/contracts/groups/:id/members/:userId/remove` `{ reason }`.
- `POST /admin/contracts/groups/:id/rights` `{ scope, categoryId?, level, reason }` (replaces a live right on the same scope/category: old row `removed_at`, new row); `POST /admin/contracts/groups/:id/rights/:rightId/remove` `{ reason }`.
- Every change: reason required, `contract_admin_events` row with previous/next, matching audit action from Task 1.

- [ ] **Step 1:** Write failing HTTP tests: settings On/Off with reason and history (and openCounts); 404 for `/admin/contracts` while Off; non-admin → 403; category create/duplicate name/retire/restore/financial flip recorded with reason; outside user refused with the exact message; disabled member listed with `accountDisabled: true`; right replace; every change makes one admin event and one audit row.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(contracts): Administrator settings, categories, groups and rights (D168, C133-C137)`.

### Task 4: Contracts and obligations

**Files:**
- Create: `app/src/contracts/rules.ts` (pure: numbers, terms, notice deadline, repeat, renewal length), `app/src/contracts/rules.test.ts`, `app/src/contracts/contracts.service.ts`, `app/src/contracts/contracts.controller.ts`, `app/src/contracts/contracts.http.test.ts`

**Interfaces — Produces:**
```ts
// rules.ts
export const contractNo = (n: number): string; // 1 → 'C-0001', 12345 → 'C-12345'
export function noticeDeadline(endOn: string | null, noticeDays: number | null): string | null;
export type Repeat = { rule: { every: 'week' } | { every: 'month'; day: number | 'last' } | { every: 'year' }; end?: { until: string } | { count: number } };
export function readRepeat(v: unknown): Repeat | null; // 400 with plain messages; count 1–104
export function nextOccurrence(r: Repeat, firstDue: string, due: string, occurrenceNo: number): string | null; // null when the end is reached
export function renewedEnd(startOn: string, endOn: string): string; // Call 4
export function renewalDecisionDue(endOn: string, noticeDays: number | null): string; // notice deadline, else end - 30
export const OPEN_FOR_REMINDERS = ['pending_conditions', 'active', 'expired', 'terminated'] as const;
```
Routes (`@AnySignedInUser() @NotForOutside()` is NOT used — outsiders must get 404, so the service refuses outside viewers with 404; every route first calls `requireRegisterOn`):
- `POST /contracts` (handle on the chosen **active** category) → `{ id, number }`; status `draft`; term 1 row `initial`; event `created`. Owner/PIC must be active, not outside (400 "The owner must be an active user from the organisation." / "The PIC must…"). Currency must be enabled (`loadResourceSettings(...).enabledCurrencies`). Reference clash → 409 "Another contract already has this reference."
- `PATCH /contracts/:id` `{ ...fields, reason? }` (handle; not closed/withdrawn). After draft, event `edited` with `{previous,next}` of changed fields; reason required (400 "Give a reason for the change (up to 1,000 characters).") when owner, PIC, any date or value changes. Moving to another category needs handle on both.
- `POST /contracts/:id/sign` `{ signedOn }` (draft only) → `pending_conditions` if conditional else `active`; creates the Kainow renewal-decision obligation when fixed and (`renewal = 'decision'` or `notice_days` set), `auto: true`, `term_no`, PIC = contract PIC; event `signed`.
- `POST /contracts/:id/renew` `{ endOn, valueAmount?, valueCurrency?, documentRef?, reason }` (fixed, active/expired) → `term_no + 1`, term row `renewal`, status `active`, open auto renewal-decision obligation of the old term cancelled ("Replaced by the renewal") and a new one made when the rule applies; event `renewed`.
- `POST /contracts/:id/terminate` `{ reason }` (active/pending) → `terminated`; `/close` `{ reason, closingNote? }` (only expired, terminated, or one_off whose `start_on < today`) → `closed`; `/withdraw` `{ reason }` (draft) → `withdrawn`. Each event with reason.
- `POST /contracts/:id/obligations` (handle) `{ type, title, dueOn, picId?, amount?, currency?, repeat? }`; `PATCH /contracts/:id/obligations/:oid` (handle, open only); `POST …/:oid/cancel` `{ reason }` (handle); `POST …/:oid/done` `{ doneOn, note?, evidenceRef? }` (handle, contract owner, or obligation PIC); `POST …/:oid/waive` `{ reason }` (handle). Done/waived on a repeating one inserts the next occurrence (same series, `occurrence_no + 1`, due from `nextOccurrence`), event `obligation_repeated`. When the contract is `pending_conditions` and no `condition` obligation stays open → `active`, event `conditions_met`, bell notice to the owner "C-0001 <title>: conditions met, now Active" (kind `contract_reminder`, via Task 7's `writeContractNotice` — until Task 7 exists, write the notifications row inline with the same columns and refactor in Task 7).
- Refusals: no full access → 404 (`"Not found."` the same as a nonexistent id); full access without handle → 403 "Only a handler of this category can do this."
- Lock the contract row `FOR UPDATE` in every write.

- [ ] **Step 1:** Write failing `rules.test.ts`: `contractNo`, `noticeDeadline('2027-03-31', 57) = '2027-02-02'`, `renewedEnd('2026-04-01','2027-03-31') = '2028-03-31'`, `renewedEnd('2026-04-03','2026-05-12')` = +40 days, monthly `last` across February, yearly from 29 Feb → 28 Feb, count end returns null after the last, `renewalDecisionDue` with and without notice.
- [ ] **Step 2:** Write failing HTTP tests: create/edit with reason rules; sign → active / pending; condition done → active + owner notice; repeating obligation creates exactly one next open occurrence; renew keeps number and adds a term; close refused for active; withdraw; obligation PIC may mark done but not edit (403); Read holder may not write (403); reader of another category → 404; register Off → 404 on every route.
- [ ] **Step 3:** Run; FAIL. **Step 4:** Implement. **Step 5:** Run; PASS. Commit `feat(contracts): contracts, terms and obligations (D167)`.

### Task 5: The report, the contract page, CSV and the menu flag

**Files:**
- Create: `app/src/contracts/report.service.ts`, `app/src/contracts/report.controller.ts` (or routes in `contracts.controller.ts`), `app/src/contracts/visibility.http.test.ts`

**Interfaces — Produces:**
- `GET /contracts/me` → `{ enabled: boolean, show: boolean, mayExport: boolean, handles: string[] }` (answers while Off with `enabled: false, show: false`; outside → all false). `show`: any right, or owner/PIC of a contract not closed/withdrawn, or PIC of an open obligation.
- `GET /contracts?view=all|expiring|overdue|pending|closed&category=&status=open|all|<status>&owner=&pic=&department=&q=` → `{ counts: { open, expiring, overdue, pending }, rows: Row[], categories, people, departments }`, where
  `Row = { id, number, title, category, counterparty, owner, pic, department, nextAction: { title, dueOn, overdueDays } | null, endOn, noticeDeadline, status, expiring: boolean, startsLater: boolean, access: 'full' | 'summary', value?: { amount, currency } | null }`. `value` key present only on `full` rows. Summary rows: only contracts where the viewer is PIC of an obligation and has no full access; their `nextAction` is the viewer's own earliest open obligation; department omitted. Default `status=open` (not closed/withdrawn). `expiring`: active and (`end_on` or notice deadline) within `expiringDays` of today. Sort by next action due, then number. One SQL query with the visible-ids CTE; target < 1 s at 2,000 contracts / 20,000 obligations (index use only).
- `GET /contracts/export.csv` (same params; `@AllowedWhenProtective`) → `toCsv` of exactly the table columns (No., Title, Category, Counterparty, Owner, PIC, Next action, Due, Ends, Notice deadline, Status, Value) — Value blank on summary rows; refused 403 "Only members of a contract access group can export the register." when `anyRight` is false; audit `contracts.exported` `{ filters, rows }`.
- `GET /contracts/:id` → full: every field, `term history`, obligations (open first, then by due), linked projects `{ projectId, name, relation }`, open link requests (handlers only), events with actor names, `mayHandle`, `mayMarkDone` per obligation. Summary: only `{ id, number, title, category, counterparty, status, startOn, endOn, owner, pic, access: 'summary', obligations: [only the viewer's own, in full] }`. Neither → 404.

- [ ] **Step 1: Write the failing HTTP visibility matrix** in `visibility.http.test.ts`: one fixture (categories MOA&MOU, Software licences [financial], Corporate; groups Legal [all/read], Leadership [all/read], Finance [financial/read], MOA desk [MOA/handle]; users handler, reader, allHolder, cfo, owner, pic, obligationPic, projectMember, partner (outside), admin (no group), stranger). For each user assert exactly which contract ids appear on `GET /contracts`, which `GET /contracts/:id` answer full/summary/404, which rows and columns `export.csv` has (or 403), and that summary JSON has none of the keys `value`, `valueAmount`, `amount`, `notes`, `documentRef`, `terms` anywhere (recursive check; counterparty IS in the summary, §22.1). Then flip Software's financial mark off: cfo loses it everywhere. Remove reader from Legal → 404 on next request; disable allHolder → 401/404. Register Off → 404 on list, page and CSV.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run; PASS.
- [ ] **Step 5:** Commit `feat(contracts): report page, contract page and CSV with the visibility matrix (D167, D168)`.

### Task 6: A project's contract

**Files:**
- Create: `app/src/contracts/projects.service.ts`, `app/src/contracts/projects.controller.ts`, `app/src/contracts/projects.http.test.ts`
- Modify: `app/src/projects/projects.service.ts` (create: call `initProjectContract`), the project-close path (where status becomes `closed`; `app/src/changes/closure.ts` `finaliseClosure`), `app/src/projects/duplicate.http.test.ts` (assert nothing copied — already covered by NEVER_COPIED)

**Interfaces — Produces:**
```ts
export async function initProjectContract(c: PoolClient, projectId: string, parentId: string | null, input: unknown, actorId: string, at: Date): Promise<void>;
// input: { required?: boolean } — absent → parent's setting for a sub-project, else false; writes project_contract_settings and a project_contract_changes row (reason NULL) when required is true. No-op when the register is Off.
export async function onProjectClosed(c: PoolClient, projectId: string, at: Date): Promise<void>;
// for a live 'prerequisite' link on an open contract: bell notice to the owner "Project <name>, a prerequisite for C-0150, is closed."
```
Routes (project ones use `ProjectAccess.context` for reading; PM or Deputy = roles `pm`/`deputy` — check `ProjectRole` names; 404 while Off; outsiders 404):
- `GET /projects/:id/contract` → `{ required, mayEdit, section: null | { inherited: boolean, relation, contract: Summary & { nextObligation: { title, dueOn } | null, canOpen: boolean } } , request: null | { id, reference, relation, requestedAt, notFoundYet: boolean } }`. `section` null when not required; inherited from the parent when the project has no live link of its own and its parent has one (§22.6). `notFoundYet`: open request older than 30 days with no match.
- `PUT /projects/:id/contract/settings` `{ required, reason }` (PM/Deputy, open project) → change row with reason.
- `POST /projects/:id/contract/requests` `{ reference, relation }` (PM/Deputy) → **always** `202 { status: 'requested' }`; matched against `contracts.number` (`C-0001` form or digits) and `lower(reference)`; when matched, bell + email to the category's active Handle holders "Link requested: <project name> asks to link C-0001 <title>" with link `#/contracts/<id>`; 409 when an open request or live link exists already ("This project already has a contract or a request.").
- `POST /projects/:id/contract/requests/:rid/withdraw` (PM/Deputy).
- `POST /projects/:id/contract/unlink` `{ reason }` (PM, or handler).
- `GET /contracts/link-targets` (any handler) → active, non-closed projects `{ id, name }` (status in planned/active/deferred); `GET /contracts/handled` → contracts the viewer handles `{ id, number, title }` for the project-side picker.
- `POST /contracts/:id/links` `{ projectId, relation }` (handle) → link; if the project's setting is Not required, set Required with a `project_contract_changes` row (actor = handler, reason "Linked to C-0001"); events `linked` on the contract; 409 when the project already has a live link.
- `POST /contracts/link-requests/:rid/confirm` and `/decline` `{ reason }` (handle on the matched contract) → confirm links (as above); decline tells the requester by bell "Your request to link a contract to <project name> was declined." (the reason stays on the request, not in the notice).
- Summary keys exactly: `id, number, title, category, counterparty, relation, status, startOn, endOn, owner, pic` (+ `nextObligation`, `canOpen`). `canOpen` true when the viewer has full access.

- [ ] **Step 1:** Write failing HTTP tests: settings default Not required, set Required with reason; section hidden when Not required and the link kept; handler links from the contract page and the project flips to Required with history; "project summary has no secret keys" (recursive key check for `value`, `amount`, `notes`, `documentRef`, `valueAmount`); external partner on the project → 404; "request gives nothing away": unknown and known references give identical status and body; confirm creates the link, decline tells the requester; withdraw; 30-day `notFoundYet`; sub-project defaults to parent's setting and shows "inherited"; sub-project set Not required hides it; closing a prerequisite project tells the owner; register Off → 404.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement (one-line hooks in create and close). **Step 4:** Run these plus `projects/duplicate.http.test.js`, and the project create/close test files touched; PASS.
- [ ] **Step 5:** Commit `feat(contracts): a project's contract, links and requests (D169)`.

### Task 7: Reminders, the daily job, emails and leaving

**Files:**
- Create: `app/src/contracts/notices.ts`, `app/src/contracts/daily.ts`, `app/src/contracts/leaving.ts`, `app/src/contracts/daily.db.test.ts`, `app/src/contracts/leaving.db.test.ts`
- Modify: `app/src/email/relevance.ts` (new variant), `app/src/worker/queues.ts` (`contractsDaily: 'contracts.daily'`, and the same queue-policy list as `seriesDaily`), `app/src/worker/schedules.ts` (`contracts?: { daily(): Promise<unknown> }`, `45 8 * * *`, tz UTC8, `expireInSeconds: 4h`, `retryLimit: 0`, skipped whole in protective mode, failure logs `CONTRACTS_DAILY_FAILED = 'The daily contract reminders failed; they will run again tomorrow.'`), `app/src/worker/main.ts`, `app/src/users/disable.ts` (one call), `app/src/worker/schedules.test.ts` if it lists schedules

**Interfaces — Produces:**
```ts
// notices.ts
export interface ContractNotice { userId: string; kind: 'contract_reminder' | 'contract_overdue'; urgent: boolean; summary: string; contractId: string; obligationId: string | null }
export async function writeContractNotice(c: PoolClient, n: ContractNotice, now: Date): Promise<void>; // notifications row: project_id NULL, email_off true, link '#/contracts/<id>'
export async function sendContractEmails(c: PoolClient, byUser: Map<string, ContractNotice[]>, appUrl: string, now: Date): Promise<number>; // one "Contracts" email per person: subject "Contracts: N reminders", body lines = summaries + link; relevance { kind: 'contracts', userId, items: [{ contractId, obligationId }] }, scope 'account'
export async function handleHolders(db, categoryId): Promise<string[]>; // active, not outside, live member of a live handle right covering it
export async function fireOnce(c, key: string, sent: boolean, now): Promise<boolean>; // INSERT … ON CONFLICT DO NOTHING; true when new
// daily.ts
export async function runContractsDaily(deps: { pool: Pool; appUrl: string }, now: Date): Promise<{ notices: number; emails: number }>;
// leaving.ts
export async function onContractPersonDisabled(c: PoolClient, userId: string, now: Date): Promise<void>;
```
- `Relevance` gains `{ kind: 'contracts'; userId: string; items: Array<{ contractId: string; obligationId: string | null }> }`; `stillRelevant`: register On, user active and not outside, and at least one item where the contract is not draft/closed/withdrawn, the obligation (if any) is open, and the user still has full or (obligation-PIC) summary access.
- Daily order, in one advisory-locked run, nothing when Off: (1) status changes: active/pending fixed contracts with `end_on < today` → `renewal = 'auto'`: new term (`renewedEnd`), term row `automatic`, event `renewed_automatically`, next renewal-decision obligation if the rule applies; else `expired`, event `expired`, key `c:<id>:expired:<term>` to owner, PIC, handlers. (2) Obligation due: for each open obligation of a contract in `OPEN_FOR_REMINDERS`, thresholds `obligationDays`; the smallest n with `due - n <= today < due` fires `ob:<id>:due:<n>` when `today - (due - n) <= 7` (else skipped, `sent=false`); larger n keys recorded skipped. To obligation PIC and owner. Wording "C-0142 Cloud ERP licence: Stamp duty due in 7 days (9 Dec 2026)". (3) Overdue: `d = today - due ≥ 1`, cycle `k = floor((d-1)/7)`, key `ob:<id>:overdue:<k>` to PIC + owner (urgent, `contract_overdue`); when `d ≥ overdueHandlerDays`, key `ob:<id>:overdue:<k>:h` to handlers. Wording "…: Stamp duty overdue by 3 days (due 2 Dec 2026)". (4) Notice deadline (`noticeDeadline`), expiry (renewal ≠ auto, `end_on`), automatic renewal coming (renewal = auto, `end_on`): thresholds `noticeDays`, same smallest-n/7-day-late rule, keys `c:<id>:notice:<term>:<n>`, `c:<id>:expiry:<term>:<n>`, `c:<id>:autorenew:<term>:<n>`; recipients per design §10. (5) Handler gaps: categories with contracts in `OPEN_FOR_REMINDERS` and no handle holder → open a `contract_handler_gaps` row and `notifyAdmins` once ("Contracts in <category> have no active handler."); close the row when a holder exists. (6) Emails: one per person for everything fired this run.
- `onContractPersonDisabled`: for each contract (not closed/withdrawn) where the user is owner or PIC, or that has an open obligation with that PIC: notice "C-0142 needs a new PIC" (or "…needs a new owner" when owner) to the category's handle holders (excluding the user); when none, `notifyAdmins` with the same summary and link `#/contracts/<id>`. Runs only when the register is On.

- [ ] **Step 1:** Write failing DB tests with a fixed clock: each row of design §10 fires once on its day (rerun same day → no new notifications); a 10-day outage → only overdue/expired fire ("catch up"); draft and closed contracts never fire; register Off → nothing; protective → `contractsDailyHandler` does not call `daily` (unit, like `seriesDailyHandler`); expired vs auto-renew on the day after `end_on`; email body contains none of the value, counterparty, notes or document reference strings; stale email dropped by `stillRelevant` after the obligation is done; handler gap notifies admins once per episode; `disableAccount` → handlers told, or admins when no handler.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run these plus `worker/schedules.test.js`, `email/dispatcher.test.js`, `users/*.http.test.js` that disable accounts; PASS.
- [ ] **Step 5:** Commit `feat(contracts): daily reminders, contract emails and leaving (D167)`.

### Task 8: Web — Administrator settings and the contract access page

**Files:**
- Create: `app/web/src/contracts.ts` (pure helpers + types shared by Tasks 8–10), `app/web/src/contracts.test.ts`, `app/web/src/views/ContractAdmin.tsx`, `app/web/src/views/ContractRegisterBox.tsx`
- Modify: `app/web/src/views/AccessSettings.tsx` (adds the box), `app/web/src/App.tsx` (admin page `contract-admin` in the `adminPage` regex and route), the Settings hub / admin menu where the other admin pages are listed

**Interfaces — Produces (`contracts.ts`):** `contractNo(n)`, `parseDaysList(text): number[] | string` (error text from Task 2), `scopeLabel(scope, categoryName)` ("All categories", "All Financial categories", "<name>"), `levelLabel` ("Handle", "Read"), `offWarning(counts)` → "Turning the register Off stops reminders for N open contracts and M open obligations. Nothing is deleted."
- Box "Contract register": On/Off radio, the four C134–C137 values, reason, Save; confirmation with `offWarning` when turning Off. When On, link "Set up categories and groups" → `#/contract-admin`.
- Contract access page: categories table (add, rename, description, Financial tick box, Retire/Restore), groups (add, rename), members (add from people picker of active org users, remove; disabled shown "Account disabled"), rights (scope + level, remove), history list. Every change asks for a reason.

- [ ] **Step 1:** Failing `contracts.test.ts` for the helpers. **Step 2:** Implement helpers and views. **Step 3:** `cd app/web && npm test` and `npm run build` PASS. **Step 4:** Commit `feat(web): contract register settings and access page (D168)`.

### Task 9: Web — the Contracts report and the contract page

**Files:**
- Create: `app/web/src/views/Contracts.tsx`, `app/web/src/views/ContractPage.tsx`, `app/web/src/views/ContractForms.tsx`
- Modify: `app/web/src/contracts.ts` (+ tests: `filtersFromHash`/`hashFromFilters` keep filters in the address, `nextActionText(row)` → "Stamp duty (overdue 3 d)", `endsText(row)` → "31 Mar 27 / 02 Feb 27", `startsText` → "Starts 1 Mar 2027"), `app/web/src/App.tsx` (routes `#/contracts`, `#/contracts/<uuid>`), the main menu (AppShell) item "Contracts" shown when `GET /contracts/me` says `show`
- Report per design §11 layout: view buttons (All, Expiring in 90 days [uses the setting], Obligations overdue, Pending conditions, Closed), filters, search, counts line, table (Value column only when any row has `value`), Export CSV only when `mayExport`.
- Contract page: fields, status with "Expiring"/"Starts …" text, actions by permission (Edit, Mark signed, Renew, Terminate, Close, Withdraw, Add obligation, Link a project), obligations (open first) with Done/Waive/Cancel/Edit, terms history, linked projects, open link requests (Confirm/Decline), history. Summary view shows only the summary and the person's own obligations. New contract form reachable from the report for handlers.

- [ ] **Step 1:** Failing helper tests. **Step 2:** Implement. **Step 3:** `npm test`, `npm run build` PASS. **Step 4:** Commit `feat(web): contracts report and contract page (D167)`.

### Task 10: Web — the project Contract section, setting, New project step and Propose as task

**Files:**
- Create: `app/web/src/views/ProjectContract.tsx`
- Modify: `app/web/src/views/ProjectPage.tsx` (Overview: section after Lessons), `app/web/src/views/ProjectSettings.tsx` ("Contract management" Not required/Required with reason), `app/web/src/views/Projects.tsx` (New project: optional Contract step with the Required choice; a handler picks a contract, anyone else enters a reference; after create, call the link/request routes), `app/web/src/contracts.ts` (+ tests: `sectionOpen(stored)` default true; storage key `kainow.contractSection.<projectId>`)
- Section: `<button aria-expanded>` heading "Contract", collapsed state remembered per person (localStorage, try/catch); content: relationship, summary, next obligation, owner, PIC, "From the parent project" when inherited, "Link requested" / "Not found yet: check the reference with your contract team", "No contract linked yet" + **Request link** form (reference + relationship), Withdraw, Unlink (reason), **Propose as task** for PM/Deputy that opens the normal task proposal form prefilled with the next obligation's title and due date (find how the existing propose form is opened and pass the prefill). Hidden for external partners and when the register is Off (404 → render nothing).

- [ ] **Step 1:** Failing helper tests. **Step 2:** Implement. **Step 3:** `npm test`, `npm run build` PASS. **Step 4:** Commit `feat(web): a project's Contract section (D169)`.

### Task 11: Documents

**Files:** `docs/user-guide/26-contracts.md` (new chapter for handlers, readers, owners, PICs and Administrators), `docs/user-guide/README.md` (list it), `docs/user-guide/glossary.md` (contract, obligation, handler, contract access group, notice deadline), `docs/user-guide/18-project-settings.md` and `05-projects.md` (Contract management, Contract section), `docs/user-guide/24-administrators.md` (setup), `docs/Kainow-V1.0-Permission-Matrix.md` (new section 12, rows of design §15), `docs/Kainow-V1.0-Configuration-Catalogue.md` (C133–C137), `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (D167–D169 in number order), `docs/Kainow-V1.0-Intent-Card.md` (scope note: contract management joins V1.0; procurement and accounting stay outside). Include the builder's calls above where the docs describe that behaviour. Do not regenerate the PDF.

- [ ] **Step 1:** Write. **Step 2:** Commit `docs(contracts): user guide chapter, glossary, matrix, configuration and decisions (D167-D169)`.

### Task 12: Full-CI pitfalls, final review, PR

- [ ] Run each, one at a time: `projects/duplicate.http.test.js`, `ops/protective.http.test.js`, `quarantine/registry*.test.js`, `analytics/catalogue.db.test.js`, `db/migrate.test.js`, `auth/permissions*.test.js`, plus every `contracts/*.test.js`; `cd app/web && npm test && npm run build`. All PASS.
- [ ] Whole-branch review; fix findings; push; open PR to main (not merged, no auto-merge).
