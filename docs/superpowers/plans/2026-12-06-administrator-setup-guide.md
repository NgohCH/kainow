# Administrator's setup guide (D173) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `#/setup-guide` page that walks the first Enterprise Administrator from Finish setup to go-live, from live data, with two lines only a person can confirm.

**Architecture:** A pure builder (`app/src/golive/setup-guide.ts`) turns plain inputs (the go-live checklist's `conditions()` and step rows, backup and storage signals, AI settings, the guide's own confirmations) into lines. `SetupGuideService` gathers those inputs and serves `GET /setup-guide` plus confirm/withdraw. The web page shows what the server returns; in-Kainow lines link to existing pages with `?from=setup-guide`, which shows a "Back to the setup guide" link.

**Tech Stack:** NestJS + pg (server, `node:test`), React + Vite (web, `node:test` on pure helpers), PostgreSQL migration.

**Spec:** `docs/superpowers/specs/2026-12-06-administrator-setup-guide-design.md`

## Global Constraints

- No real organisation name or domain anywhere: `example.org` and dummy names only.
- Commit as `255026049+NgohCH@users.noreply.github.com`; end commit messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit, push and PR only after the PO says yes to that step.
- Needs D171 (`firstBackupDue`, `registeredAt` in `app/src/ops/status.ts`; `firstBackupDueText` in `app/web/src/operations.ts`). If PR 65 is not in main, merge `origin/v01-backup-grace` into this branch first (its diff drops out of the PR once PR 65 merges).
- Migration `app/migrations/0064_setup_guide.sql` (0063 is D172's). Renumber if main has a 0064 when the branch is rebased.
- Only Active Enterprise Administrators: every route is 404 for anyone else (401 when signed out), as `/go-live`.
- No secret, path or connection string in any reply. Notes ≤ 200 characters, passed through `refuseSecretsIn`.
- Server tests: `cd app && npx tsc -p tsconfig.json && KAINOW_TEST_DATABASE_URL=postgres://postgres:test@localhost:<port>/kainow_test node --test --test-concurrency=1 dist/golive/<file>.js`. Ask which port is free; one test process per database.
- Web tests: `cd app/web && node --test src/*.test.ts src/ui/*.test.ts`.
- Accessibility: one `main`, one `h1`, stages as `h2`, state as a word, focus to the changed line after Confirm/Withdraw with a polite status.

## Review Focus

- **Checklist closed between load and Confirm:** POST returns 409 "The go-live checklist is closed." and the page reloads to "Kainow is live" (Task 2 test `confirm after close is refused`).
- **Protective read-only mode:** GET does not run `refreshChecklist`; POST is refused by the existing guard (Task 2 test `protective mode: GET works, confirm refused`).
- **A disabled Administrator's confirmation:** line still shows their name and date (Task 2 test `confirmation by a since-disabled admin keeps the name`).
- **Backups once succeeded, now overdue:** line 4 stays Done, line 5 becomes Not done, and `firstBackup` is null (Task 1 test `first backup done but schedule lapsed`).
- **Secret in a note:** refused with 400 and nothing stored (Task 2 test `note that looks like a secret is refused`).

---

### Task 1: Line definitions and the pure builder

**Files:**
- Create: `app/src/golive/setup-guide.ts`
- Test: `app/src/golive/setup-guide.test.ts`

**Interfaces:**
- Consumes: `FirstBackupDue` from `../ops/status`; `BackupStatus` from `../ops/status`; `StorageLevel` from `../ops/levels`.
- Produces:
  ```ts
  export type Stage = 'install' | 'fourteen_days' | 'in_kainow' | 'go_live';
  export type LineKind = 'auto' | 'checklist_confirm' | 'guide_confirm' | 'optional';
  export const CONFIRM_KEYS = ['key_copies', 'https'] as const;
  export type ConfirmKey = (typeof CONFIRM_KEYS)[number];
  export interface Confirmation { by: { id: string; name: string }; at: Date; note: string | null }
  export interface GuideInput {
    closedAt: Date | null;
    holds: Record<string, boolean>;                       // conditions() result
    steps: Record<string, { done: boolean; skipped: boolean }>; // golive_steps by key
    custodianRecorded: boolean;
    everSucceeded: boolean; backupStatus: BackupStatus; storageWorst: StorageLevel;
    firstBackup: FirstBackupDue;                           // from firstBackupDue(registeredAt, now)
    aiApprovedModel: boolean; aiLimitsSaved: boolean;
    confirmations: Partial<Record<ConfirmKey, Confirmation>>;
  }
  export interface GuideLine { key: string; stage: Stage; kind: LineKind; text: string; explanation: string;
    link: string; linkText: string; done: boolean; skipped: boolean;
    confirmedBy?: { id: string; name: string }; confirmedAt?: string; note?: string | null; missing?: string[]; waiting?: string }
  export interface GuideView { closedAt: string | null;
    firstBackup: { phase: 'quiet' | 'reminding' | 'overdue'; dueBy: string | null; daysLeft: number | null } | null;
    done: number; total: number; lines: GuideLine[] }
  export const LINES: readonly { key: string; stage: Stage; kind: LineKind; text: string; explanation: string; link: string; linkText: string }[];
  export function buildGuide(i: GuideInput): GuideView;
  export const GUIDE_MSG: { closed: 'The go-live checklist is closed.'; noteLong: 'A note can be at most 200 characters.'; already: 'This is already confirmed.'; notConfirmed: 'This is not confirmed.' };
  ```

`LINES`, in this order (keys fixed; text as given; explanations one sentence ≤ 160 characters, builder's wording in the go-live checklist's style; `link` starting `#/` is a page, otherwise an INSTALL.md section name):

| key | stage | kind | text | link | linkText |
|---|---|---|---|---|---|
| database_account | install | auto | Kainow runs on its own limited database account | INSTALL.md, the section on The database accounts | — |
| protected_key | install | auto | The protected key is installed on api and worker | INSTALL.md, the section on Protected key | — |
| key_copies | install | guide_confirm | Recovery copies of the protected key and the backup key are with the recovery custodian | INSTALL.md, the section on Recovery custodian | — |
| first_backup | fourteen_days | auto | The first backup succeeded | INSTALL.md, the section on Backups | — |
| schedule | fourteen_days | auto | Daily backups and the storage check run on schedule | INSTALL.md, the section on Backups | — |
| drill | fourteen_days | auto | A restore drill passed | INSTALL.md, the section on Backups | — |
| updater | fourteen_days | auto | The updater ran in the last 24 hours | INSTALL.md, the section on Updates | — |
| organisation | in_kainow | auto | Your organisation is registered | #/organisation | Open Organisation |
| second_admin | in_kainow | auto | A second Enterprise Administrator | #/people | Open Administrators |
| recovery | in_kainow | checklist_confirm | Recovery custodian recorded and recovery tested on the server | #/organisation | Open Organisation |
| mailbox | in_kainow | checklist_confirm | The Microsoft 365 sender mailbox, with an auto-reply | #/go-live | Open the go-live checklist |
| test_email | in_kainow | checklist_confirm | A test email arrived | #/deliveries | Open Email delivery |
| calendar | in_kainow | checklist_confirm | Working weekdays and this year's holidays | #/notifications-settings | Open Reminders and email |
| ai | in_kainow | auto | AI: an approved model and the spending limits | #/ai | Open AI |
| signin | in_kainow | optional | Microsoft sign-in (optional) | #/settings/sign-in | Open Sign-in |
| logos | in_kainow | optional | Logos (optional) | #/organisation | Open Organisation |
| storage | in_kainow | optional | Storage in SharePoint or OneDrive (optional) | #/storage | Open Storage |
| real_use | go_live | auto | A real department, real users and the first real project | #/go-live | Open the go-live checklist |
| https | go_live | guide_confirm | HTTPS works at Kainow's address, and the firewall and network are signed off | INSTALL.md, the section on What this does and does not protect | — |

The `ai` explanation must say it does not hold up go-live. The `recovery` line's `waiting` is `'Custodian recorded. Test recover-admin --dry-run on the server, then mark step 5 done on the go-live checklist.'` when `custodianRecorded && !steps.recovery.done`. Checklist-confirm lines that are not done carry `waiting: 'Mark it done on the go-live checklist once it is true.'` unless `recovery` set its own.

Done rules (spec table): `database_account`, `protected_key`, `organisation`, `second_admin` → `holds[key]`; `first_backup` → `everSucceeded`; `schedule` → `backupStatus === 'healthy' && storageWorst !== 'unknown'`; `drill` → `holds.backups`; `updater` → `holds.updates`; checklist_confirm and optional → `steps[key].done` (optional also copies `skipped`); `ai` → `aiApprovedModel && aiLimitsSaved`; `real_use` → all of `steps.department/users/project` done, `missing` = the names of those not done from `['a department', 'real users', 'the first project']`; guide_confirm → `confirmations[key]` present. `total` = lines with kind ≠ optional (16); `done` = those of them done. `firstBackup` = `null` when `everSucceeded`, else the three fields with `dueBy` as ISO.

- [ ] **Step 1: Write the failing tests** in `setup-guide.test.ts` (pure, no DB), with a `base(): GuideInput` where nothing is done:
  - `lines are the 19 keys in order` — `buildGuide(base()).lines.map(l => l.key)` equals the table's key column; `total === 16`; every explanation 1–160 chars.
  - `nothing done` — `done === 0`; every non-optional line `done === false`; `firstBackup.phase === 'quiet'`.
  - `schedule needs a healthy backup and a storage reading` — healthy + `'unknown'` → false; healthy + `'normal'` → true; `'last_failed'` + `'normal'` → false.
  - `first backup done but schedule lapsed` — `everSucceeded: true, backupStatus: 'target_exceeded', storageWorst: 'normal'` → `first_backup.done`, `!schedule.done`, `firstBackup === null`.
  - `real_use names what is missing` — only department done → `missing` deep-equals `['real users', 'the first project']`, not done.
  - `ai needs both` — model only → false; both → true.
  - `optional skipped counts as settled but not in total` — `steps.storage = { done: true, skipped: true }` → storage line `done && skipped`; `total` still 16.
  - `recovery waiting text` — `custodianRecorded: true` and recovery not done → `waiting` starts with `'Custodian recorded.'`.
  - `confirmation shown` — `confirmations.https` set → https line done, `confirmedBy.name`, `confirmedAt` ISO, `note`.
- [ ] **Step 2:** `cd app && npx tsc -p tsconfig.json && node --test dist/golive/setup-guide.test.js` → FAIL (module missing).
- [ ] **Step 3: Implement** `setup-guide.ts` as specified above.
- [ ] **Step 4:** same command → all PASS.
- [ ] **Step 5: Commit** `feat(golive): setup guide lines and builder (D173)` (after PO yes to committing).

### Task 2: Server: migration, service, routes

**Files:**
- Create: `app/migrations/0064_setup_guide.sql`, `app/src/golive/setup-guide.service.ts`, `app/src/golive/setup-guide.controller.ts`
- Modify: `app/src/golive/golive.module.ts` (add controller and service; `imports: [OpsModule]`), `app/src/ops/operations.service.ts` (add `setupSignals`)
- Test: `app/src/golive/setup-guide.http.test.ts`

**Interfaces:**
- Consumes: Task 1 (`buildGuide`, `CONFIRM_KEYS`, `GUIDE_MSG`, `GuideView`); `conditions`, `custodianRecorded`, `refreshChecklist` from `./checklist`; `firstBackupDue`, `registeredAt` from `../ops/status`; `writeAudit` from `../audit/audit`; `refuseSecretsIn` from `../common/reason`; `OperationsState.isProtective()`.
- Produces:
  - `OperationsService.setupSignals(now?: Date): Promise<{ everSucceeded: boolean; backupStatus: BackupStatus; storageWorst: StorageLevel }>` — reuses `backupSummary` and the private `storage`, with the same worst-level reduction as `banner`.
  - `GET /setup-guide` → `GuideView`.
  - `POST /setup-guide/confirmations/:key` body `{ note?: string }` → `GuideView` (200).
  - `POST /setup-guide/confirmations/:key/withdraw` → `GuideView` (200).
  - Audit actions `setup_guide.confirmed` and `setup_guide.withdrawn`, `subjectType: 'setup_guide'`, `subjectId: null`, `detail: { key, note }`.

Migration:
```sql
CREATE TABLE setup_guide_confirmations (
  key          text PRIMARY KEY CHECK (key IN ('key_copies', 'https')),
  confirmed_by uuid NOT NULL REFERENCES users (id),
  confirmed_at timestamptz NOT NULL,
  note         text CHECK (note IS NULL OR char_length(note) <= 200)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON setup_guide_confirmations TO kainow_app;
```
(Check how 0062/0063 grant to `kainow_app`; if `migrate` grants on every table after migrations (D170), drop the GRANT line.)

Service rules: admin check as `GoLiveService.admin`; GET runs `refreshChecklist` unless protective, then reads `golive_checklist.closed_at`, step rows, `conditions()`, `custodianRecorded`, `setupSignals`, `firstBackupDue(await registeredAt(pool), now)`, approved model (`SELECT 1 FROM ai_models WHERE state = 'approved'` — confirm the table/column used by `aiRule`'s `models.list()`), `ai_spend_settings` row, confirmations joined to `users.display_name`. When closed: return `{ closedAt, firstBackup: null, done, total, lines: [] }`. Confirm/withdraw in one transaction: lock `golive_checklist` `FOR UPDATE`; closed → 409 `GUIDE_MSG.closed`; unknown key → 404; confirm on existing row → 409 `already`; withdraw on none → 409 `notConfirmed`; write row and audit; return the view.

- [ ] **Step 1: Write the failing tests** (pattern of `golive.http.test.ts`, `admin@example.org`):
  - `only an Active Enterprise Administrator` — member gets 404 on all three routes; anonymous GET 401.
  - `a new installation` — GET 200; 19 lines; `organisation` done after registration seed; `first_backup` not done; `firstBackup.phase === 'quiet'` and `daysLeft === 14`; `database_account` done (tests run as `kainow_app`).
  - `confirm and withdraw record who, when, note, and audit` — confirm `https` with note `'Signed off by the network team'` → line done, `confirmedBy.name`, note; one `audit_events` row `setup_guide.confirmed`; withdraw → not done, audit `setup_guide.withdrawn`; second withdraw → 409.
  - `confirm twice is refused` → 409 `'This is already confirmed.'`.
  - `unknown key` → 404.
  - `note that looks like a secret is refused` — a note shaped like an API key (use the same sample `golive.http.test.ts` uses for its secret-note test) → 400; no row.
  - `note over 200 characters` → 400 `'A note can be at most 200 characters.'`.
  - `checklist-confirm lines follow the go-live ticks` — tick `calendar` via `POST /go-live/steps/calendar/tick` → guide `calendar` done.
  - `confirm after close is refused` — set `golive_checklist.closed_at` → POST 409 `'The go-live checklist is closed.'`; GET returns `lines: []` and `closedAt`.
  - `protective mode: GET works, confirm refused` — switch protective on the way existing tests do (find the helper in `protective.http.test.ts`) → GET 200, POST refused with the guard's status.
  - `confirmation by a since-disabled admin keeps the name` — second admin confirms, is disabled; GET still shows their name.
  - `ai line` — insert an approved model and an `ai_spend_settings` row (copy the seeds used in an existing AI test) → `ai.done`.
- [ ] **Step 2:** build and run `dist/golive/setup-guide.http.test.js` → FAIL (404 route).
- [ ] **Step 3: Implement** migration, `setupSignals`, service, controller, module wiring.
- [ ] **Step 4:** run the new test file, then `dist/golive/*.test.js` and `dist/ops/operations.http.test.js` → all PASS.
- [ ] **Step 5: Commit** `feat(golive): setup guide endpoint and confirmations (D173)`.

### Task 3: Web page and links into it

**Files:**
- Create: `app/web/src/setupGuide.ts`, `app/web/src/setupGuide.test.ts`, `app/web/src/views/SetupGuide.tsx`
- Modify: `app/web/src/App.tsx` (route `setup-guide` in `adminPage`; Onboarding `onFinished` → `go('#/setup-guide')`; back link before `{page}`; pass `setupGuide` into `access`), `app/web/src/ui/menu.ts` (+ `menu.test.ts`), `app/web/src/views/Projects.tsx` (banner link), `app/web/src/views/SettingsHub.tsx` (link), `app/web/src/ui/AppShell.tsx` if `access` is typed there.

**Interfaces:**
- Consumes: Task 2 JSON (`GuideView`, mirrored as web types); `firstBackupDueText` from `./operations.ts`; `useGoLiveSummary`; `parseRoute`.
- Produces (in `setupGuide.ts`):
  - types `GuideLine`, `GuideView`, `Stage` (same shapes as server, dates as ISO strings).
  - `STAGES: { stage: Stage; heading: string; intro: string }[]` — headings `'Install day: on the server'`, `'Within 14 days: backups and updates'`, `'In Kainow: you do these'`, `'Before go-live'`; intros: install and 14 days say "Ask whoever installed Kainow. Kainow checks these itself where it can."
  - `lineState(l: GuideLine): { meaning: Meaning; word: 'Done' | 'Not done' | 'Skipped' | 'Confirmed' | 'You confirm' }` — guide_confirm not done → `'You confirm'`, done → `'Confirmed'`.
  - `progressText(done: number, total: number): string` → `` `${done} of ${total} lines done` ``.
  - `withFrom(link: string): string` → `link + '?from=setup-guide'` for `#/` links.
  - `FROM_GUIDE = 'setup-guide'`; `showBackLink(hash: string): boolean` — `parseRoute(hash).query.get('from') === FROM_GUIDE`.
  - `confirmedText(l): string` → `` `Confirmed by ${name} on ${dayText(at)}` `` (reuse `dayText` from `golive.ts`).
  - Menu: `MenuContext.setupGuide?: boolean`; Administration group gets `{ href: '#/setup-guide', text: 'Setup guide' }` first when `ctx.isAdmin && ctx.setupGuide`; `'setup-guide'` is its own menu item, so add it to `OWN_ITEMS`, not `SETTINGS_PAGES`.

Page behaviour: `<main className="page golive-page">`, `PageHeader` title `Setup guide`, crumbs Settings; while `firstBackup` present, a `Box` with `firstBackupDueText('none', firstBackup)` (meaning `attention`, `failing` when overdue); a progress `StatTile` with `progressText`; one `section` per stage with `h2` and an `ol role="list"` of lines (Box per line as in `GoLive.tsx`: state word, explanation, link with visually-hidden ", for: <text>", or INSTALL text via `installText`, `waiting`, `missing` as "Still needed: …", `confirmedText`, note). Guide-confirm lines: **Confirm** opens a note form (same pattern as GoLive `Step`), **Withdraw** when done. After an action: `setData`, `golive-changed` event, polite status ("Confirmed." / "Withdrawn."), focus `#line-<key>`. Error: `role="alert"` and reload. Closed: `Box` "Kainow is live" with `closedText`, links to `#/go-live` and `#/admin/operations`. Back link in App: `{isAdmin && showBackLink(hash) && path !== '#/setup-guide' && <nav aria-label="Setup guide" className="guide-back"><a href="#/setup-guide">Back to the setup guide</a></nav>}`. Projects banner: append ` · <a href="#/setup-guide">Open the setup guide</a>`. Settings hub: under the Running Kainow heading, `<p><a href="#/setup-guide">Setup guide</a>: from setup to go-live, step by step.</p>` while the go-live summary is open.

- [ ] **Step 1: Write failing tests** in `setupGuide.test.ts`: `lineState` for each kind/state; `progressText(3, 16) === '3 of 16 lines done'`; `withFrom('#/people') === '#/people?from=setup-guide'` and INSTALL text unchanged; `showBackLink('#/people?from=setup-guide')` true, `'#/people'` false; `confirmedText` wording. In `ui/menu.test.ts`: Setup guide item present for admin with `setupGuide: true`, absent when false or not admin; `currentMenuHref('#/setup-guide')` is `'#/setup-guide'`.
- [ ] **Step 2:** `cd app/web && node --test src/*.test.ts src/ui/*.test.ts` → new tests FAIL.
- [ ] **Step 3: Implement** helpers, page, App/menu/Projects/SettingsHub changes; `npx tsc -p tsconfig.json --noEmit` (or the web build script) clean.
- [ ] **Step 4:** web tests all PASS; `npm run build` in `app/web` succeeds.
- [ ] **Step 5: Commit** `feat(web): setup guide page and links (D173)`.

### Task 4: Documents

**Files:** `docs/user-guide/quick-start-administrator.md` (section 1 step 3 now lands on the Setup guide; new short section "The Setup guide" before the go-live checklist section), `docs/user-guide/24-administrators.md` (a "Setup guide" section: what it shows, where state comes from, the two confirm lines, that it ends when the checklist closes), `PREFLIGHT.md` (one line under the headings of stages C and D: "In Kainow, **Setup guide** (side menu) shows these lines live."), decision register row **D173** (check D172/D173 are free; wording from the spec's Decisions and lines summary), `CHANGELOG.md`, `docs/user-guide/Kainow-User-Guide.pdf`.

- [ ] **Step 1:** edit the documents.
- [ ] **Step 2:** `cd docs/user-guide/build && npm run check` → passes (links and wording rules).
- [ ] **Step 3:** `npm run pdf` → PDF rebuilt.
- [ ] **Step 4: Commit** `docs: setup guide in the user guide, PREFLIGHT and register (D173)`.

### Task 5: Verify end to end

- [ ] **Step 1:** full server test run in the background on the agreed port: `node --test --test-concurrency=1 dist/**/*.test.js` (≈75 min; heartbeat every 30 min). Expected: no failures.
- [ ] **Step 2:** start the app locally, register an organisation as a new Administrator with `example.org`, press **Finish setup** → lands on **Setup guide**; open "Open Administrators" → Back link shown and returns; Confirm and Withdraw `https`, check focus and status; check keyboard-only and a screen-reader pass of headings/landmarks.
- [ ] **Step 3:** ask the PO for yes to push and open the PR; then watch CI until every check is green.
