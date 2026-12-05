# v0.1 stream 1: day-one corrections (D166) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every item in `docs/user-guide/build/differences.md` is fixed in the app or written into the documents, as section 11 of the design rules, so no screen contradicts itself.

**Architecture:** Small, independent corrections across `app/src` (NestJS) and `app/web/src` (React), each with a node:test test where the behaviour is testable (items 1, 5, 11, 13, 17, 25, 27, 31, 32, 34), then the documents. One migration, `0054_session_idle.sql`, for the idle timeout.

**Tech Stack:** NestJS + TypeScript, PostgreSQL 16, React + Vite, node:test (server: `node --test` on `dist/`; web: `npm test`, which is node --test, not vitest).

**Spec:** `docs/superpowers/specs/2026-12-05-v01-completeness-design.md` (sections 4, 11, 13, 14, 15).

## Global Constraints

- No real organisation name or domain anywhere; dummy names like `example.org`.
- Words in plain language, in the user guide's style. Quoted copy below is exact.
- WCAG 2.2 AA: every new control has a keyboard path and an accessible name; the warning dialog takes focus and returns it.
- Migration: only `0054`. No other number. Add it to `REAL_FILES` (or equivalent list) in `app/src/db/migrate.test.ts`.
- Server tests run against the stream's own database: `KAINOW_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55445/kainow_test`, one test process at a time, `node --test --test-concurrency=1 dist/...` after `npx tsc -p tsconfig.json` in `app/`. Never run the full server suite locally.
- Web: `cd app/web && npm test` and `npm run build`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never change git config.
- Shared files (decision register, Configuration Catalogue, `v0.1-known-issues.md` and its web copy, user guide index): add own rows only.
- Item 27 is ours; stream 2's milestone "Missed" builds on it. Leave the overdue rule in one helper so stream 2 can add a milestone branch.

## Calls made in this plan (recorded for the Product Owner)

1. **Idle timeout storage.** `sessions.last_active_at timestamptz NOT NULL DEFAULT now()` (migration 0054). The server refuses a session whose `last_active_at` is older than the idle limit, as it refuses an expired one.
2. **What counts as activity.** Only the person's own input in the browser (key, pointer, wheel, touch), sent as `POST /auth/activity` at most once a minute, plus sign-in itself. Background polling (bell, banner, threads) never keeps a session alive, so no request needs marking.
3. **Idle limit is config.** `AuthSettings.idleMinutes` (default 30, `DEFAULT_AUTH_SETTINGS`). It stays fixed in code like the other sign-in settings (item 2). The test harness `testing/http.ts` sets it to `0` (= off) because about 90 HTTP suites move the fake clock by hours; the idle tests turn it on explicitly.
4. **Warning across tabs.** Each tab sets its warning for 28 minutes after its own last activity; before showing it, the tab reads `GET /auth/session` (which never counts as activity) and reschedules if another tab kept the session alive.
5. **Session ended.** Any 401 from the API (idle, 12-hour maximum, revoked) makes the app show the sign-in page with "Your session ended. Sign in again to carry on." The address (hash) is kept, so signing in returns to the same page; a provider sign-in passes it as `returnTo`.
6. **Item 11 reject reason.** `extraction_items` has no reason column and no new migration is allowed, so the optional reason is kept in the `proposal.rejected` audit event's detail (`{ reason }`). The Reject button and the **r** key both open the same small form (Reason, optional, up to 500 characters; **Reject** and **Cancel**). Overruled in review: the reason is kept in `extraction_items.reject_reason` (migration 0054, quarantine-registered); audit detail holds only `withReason`.
7. **Item 32 who sees proposals.** Whoever the matrix allows `proposal.review` in that project (Owner and Sponsors, Planned or Active). A person's waiting proposal (`human_proposals`, `review_status = 'pending'`, live, no pending `authorise_proposal` request) is one row; an AI run's waiting proposals are one row per run. Pending change requests sharing a `batch_id` are one row ("<kind label>: N tasks"). Stream 2 adds import batches to the same grouping (one row per `import_batch_id`): noted in the side-session notes.
8. **Item 25 task name.** Approval rows whose target is a task read "<kind label>: <task title>" (the title through `shown()`, so a held task shows its label).
9. **Item 34 order.** The server orders `needsYou` by urgency group (Overdue, Review and decisions, Blocked, Due soon, matching `web/src/ui/attention.ts` `KIND_GROUP`), oldest first within a group, before Home takes its five. Reviews and the Needs you page keep their grouping as now.
10. **Item 31.** `GET /projects/:id/deadline-review` opens to the PM, Deputies, Owner and Sponsors and returns `mayPrepare`. Preparing (`POST`) stays with the PM and Deputies. The tab shows the waiting batches with **Approve all** to anyone who may approve them.
11. **Item 27.** The schedule row gains `overdueDays` (working days from the due date to today, by the project's calendar, at least 1) for an open task due before today. The Gantt label, the List view's Slack column and the task page show "Overdue by N working days" instead of any slack or "◆ Critical" text.
12. **Item 17.** A signed-in person on an address that matched no page they may open sees Home with the alert "You can't open that page. Ask the project's Project Manager if you need it." Home's own addresses (`#/`, empty, `#/signed-in…`, `#/sign-in…`) show no alert.

## Review Focus

- **Idle while typing a long message:** keystrokes inside a form are activity and keep the session; a person typing for 40 minutes is never signed out. (Task 2 test: `keydown` in a textarea calls the activity sender.)
- **Two tabs, one idle:** the idle tab must not sign the person out or warn while the other tab is in use. (Task 2 test on `nextIdleStep` with a later server deadline.)
- **The 12-hour maximum still wins** even with constant activity. (Task 1 test.)
- **A held (quarantined) task's title must not leak into Reviews' "Change a task: …" row**; it shows the held label. (Task 3 test.)
- **Overdue on a non-working day:** a task due Friday seen on Saturday reads "Overdue by 1 working day", never 0. (Task 5 test.)

---

### Task 1: Idle timeout on the server (item 1)

**Files:**
- Create: `app/migrations/0054_session_idle.sql`
- Modify: `app/src/config.ts` (`AuthSettings.idleMinutes`, default 30), `app/src/auth/auth.service.ts` (`resolveSession`, `touch`, `idleEndsAt`), `app/src/auth/auth.controller.ts`, `app/src/auth/session-start.ts` (set `last_active_at` at start), `app/src/testing/http.ts` (idleMinutes 0 unless `opts.idleMinutes`), `app/src/db/migrate.test.ts`
- Test: `app/src/auth/idle.http.test.ts`

**Interfaces:**
- Produces: `POST /auth/activity` → `204` (counts as activity; CSRF as any change); `GET /auth/session` → `{ idleEndsAt: string | null, endsAt: string }` (does not count as activity; `idleEndsAt` null when the limit is 0). `/auth/me` and `/auth/verify` replies gain `idleMinutes: number`.

- [ ] **Step 1: Write the failing tests** in `idle.http.test.ts` (start the app with `idleMinutes: 30`):
  - after sign-in, advance 29 min → `GET /auth/me` is 200; advance 2 more → 401.
  - `POST /auth/activity` at 25 min, then advance 25 → 200 (`/auth/me`).
  - `GET /auth/session` and other GETs do not extend: sign in, poll `GET /auth/session` every 10 min for 40 min → 401 at 31.
  - `GET /auth/session` returns `idleEndsAt` = last activity + 30 min.
  - 12-hour maximum: post activity every 20 min for 12 h 5 min → 401.
  - with `idleMinutes: 0`, advancing 3 h keeps the session.
- [ ] **Step 2:** `npx tsc -p tsconfig.json` and run the test; expect failures.
- [ ] **Step 3: Implement.** Migration: `ALTER TABLE sessions ADD COLUMN last_active_at timestamptz NOT NULL DEFAULT now();` with a header comment (D67, D166). `resolveSession` adds `AND ($3 = 0 OR s.last_active_at > $2 - make_interval(mins => $3))`. `touch(sessionId)` updates `last_active_at = clock()`. Register the session in quarantine registry only if that registry lists `sessions` columns (check `quarantine/registry.ts`).
- [ ] **Step 4:** Run the test and `dist/auth/*.test.js` + `dist/db/migrate.test.js`; expect PASS.
- [ ] **Step 5: Commit** `feat(auth): 30-minute idle timeout (D67, D166 item 1)`.

### Task 2: Idle warning and session-ended sign-in in the web app (item 1)

**Files:**
- Create: `app/web/src/idle.ts` (pure helpers), `app/web/src/idle.test.ts`, `app/web/src/views/IdleWarning.tsx`
- Modify: `app/web/src/api.ts` (on 401 from any path but `/auth/*`, call `onSessionEnded` listeners), `app/web/src/App.tsx` (activity watcher, warning, `sessionEnded` state passed to `SignIn` as `notice`)

**Interfaces:**
- Produces in `idle.ts`: `IDLE_WARNING_MS = 120_000`; `ACTIVITY_THROTTLE_MS = 60_000`; `nextIdleStep(now: number, idleEndsAt: number): { kind: 'wait'; at: number } | { kind: 'warn'; endsAt: number } | { kind: 'ended' }`; `createActivitySender(send: () => Promise<void>, now: () => number): { input(): void }` (sends at most once per throttle); `SESSION_ENDED = 'Your session ended. Sign in again to carry on.'`; `WARNING_TEXT = "You'll be signed out in 2 minutes."`; `STAY = 'Stay signed in'`. In `api.ts`: `onSessionEnded(cb: () => void): () => void`.

- [ ] **Step 1: Write failing tests** in `idle.test.ts`: `nextIdleStep` gives `wait` until 2 min before the end, `warn` inside the last 2 min, `ended` at/after the end; the sender sends once for many inputs within a minute and again after a minute; `SESSION_ENDED` and the warning copy are exact. In `api.test.ts`: a 401 on `/projects` calls the listener; a 401 on `/auth/verify` does not.
- [ ] **Step 2:** `npm test`; expect FAIL.
- [ ] **Step 3: Implement.** App: while signed in, listen (capture phase) for `keydown`, `pointerdown`, `wheel`, `touchstart` on `window` → sender; a timer loop: at `idleEndsAt − 2 min` read `GET /auth/session`, then `nextIdleStep`. `IdleWarning` is a modal `role="alertdialog"` with the text and a **Stay signed in** button (focus on the button, Escape = stay, focus returned afterwards), counting down in words each 15 s ("1 minute left"). Stay posts `/auth/activity`. On `ended` or a 401: `setUser(null)`, `setSessionEnded(true)`; `SignIn` shows `SESSION_ENDED` as `role="status"` above the form; the hash is left as it is (provider buttons already pass the current hash as `returnTo`; check and pass it if not).
- [ ] **Step 4:** `npm test` and `npm run build`; PASS.
- [ ] **Step 5: Commit** `feat(web): idle warning and sign-in after the session ends (D166 item 1)`.

### Task 3: Reviews and Needs you (items 25, 32, 34)

**Files:**
- Modify: `app/src/dashboards/personal.service.ts` (new `proposals()`, batch grouping and task names in `approvals()`, urgency sort), `app/src/home/home.service.ts` (nothing if the sort lives in personal.service), `app/web/src/dashboard.ts` (`NeedsYouKind` gains `'proposal'`), `app/web/src/ui/attention.ts` (`proposal: 'review'`)
- Test: `app/src/dashboards/personal.http.test.ts` (add cases), `app/web/src/` attention test if one exists

**Interfaces:**
- Produces: `NeedsYouKind` gains `'proposal'`; exported `URGENCY: Record<NeedsYouKind, 0|1|2|3>` in `personal.service.ts` mirroring the web's `KIND_GROUP` order (overdue 0; approval, minutes, question, deadline_review, proposal 1; blocked 2; copies, resources, due_soon, risk_review 3).

- [ ] **Step 1: Write failing tests:**
  - A Member proposes a task in an Active project → the Owner's `/dashboard/me` `needsYou` has `{ kind: 'proposal', label: 'Authorise a proposal: <text>', link: '#/projects/<id>/notes/<proposalId>' }` (match the link format `approvalLink` uses for `human_proposal`); the Member's own list does not; a Deputy's does not.
  - An AI run with two pending items → one row `Review 2 proposals from <note title>` linking `#/runs/<runId>`.
  - Once an `authorise_proposal` request is pending for it, the proposal row is gone and the approval row is there.
  - A pending `amend_task` → label `Change a task: <task title>`; for a held task the held label, never the title.
  - Three `reschedule_task` requests sharing a batch → one row `Reschedule a task: 3 tasks`.
  - Order: an overdue task due 10 days ago, then reviews from 20 days ago, then blocked, then due soon; Home's `list.needsYou` five (`/home`) start with the overdue one.
- [ ] **Step 2:** compile and run `dist/dashboards/personal.http.test.js`; FAIL.
- [ ] **Step 3: Implement** as in calls 7–9. Human proposal text through `shown('hp', 'human_proposal', 'text')` (or the existing held-label rule for proposals; check `shown`'s kinds). Exclude proposals with `held_case_id` per the existing live-record rule.
- [ ] **Step 4:** run the test plus `dist/home/home.http.test.js`; PASS. `npm test` in web.
- [ ] **Step 5: Commit** `fix(reviews): proposals, task names, batches and urgency in Needs you (D166 items 25, 32, 34)`.

### Task 4: Deadline review for Owners and Sponsors (items 14, 31)

**Files:**
- Modify: `app/src/changes/deadline.service.ts` (`view` allows PM, Deputy, Owner, Sponsor; returns `mayPrepare`), `app/web/src/views/DeadlineReview.tsx` (form only when `mayPrepare`; batches with **Approve all** as now), the project page's tab list if it hides the tab from Owners
- Test: the existing deadline review HTTP test file (find with `grep -rl deadline-review app/src --include=*.http.test.ts`)

- [ ] **Step 1: Failing test:** an Owner `GET /projects/:id/deadline-review` → 200 with `mayPrepare: false` and the marked tasks; `POST` → 403 with `NOT_A_REVIEWER`; the Owner approves the batch through `POST /changes/batch/:batchId/approve` → applied. A Member → 403.
- [ ] **Step 2–4:** implement, run, PASS; web `npm test`, build.
- [ ] **Step 5: Commit** `fix(deadline): Owners and Sponsors open the Deadline review tab to approve (D166 item 31)`.

### Task 5: Overdue instead of slack on the Gantt (item 27)

**Files:**
- Modify: `app/src/forecast/forecast.service.ts` (`ScheduleRow.overdueDays`), `app/web/src/dashboard.ts` (`ScheduleRow.overdueDays: number`), `app/web/src/ui/ganttLayout.ts` (new exported `slackLabel(r, criticalShown, today): string | null`), `app/web/src/views/TaskDetailParts.tsx`, `app/web/src/views/ScheduleList.tsx` (sort overdue first)
- Test: `app/web/src/ui/ganttLayout.test.ts`, the forecast schedule HTTP or unit test

**Interfaces:**
- Produces: `slackLabel(row: ScheduleRow, criticalShown: boolean, today: string): string | null` — "Overdue by N working days" when open and `dueOn < today`; else "◆ Critical" / "Can slip N working days" / null as now. Stream 2 adds its milestone branch here.

- [ ] **Step 1: Failing tests:** an open task due 2026-11-20 with `overdueDays: 11`, slack 30 → label `Overdue by 11 working days`, and `labels` contain no "Can slip"; a critical overdue task → overdue text, not "◆ Critical"; a completed late task → null. Server: a task due on a Friday, today Saturday, Mon–Fri calendar → `overdueDays: 1`.
- [ ] **Step 2–4:** implement (`overdueDays = open && dueOn < today ? Math.max(1, workingDaysBetween(cal, dueOn, today)) : 0`), run, PASS.
- [ ] **Step 5: Commit** `fix(gantt): an overdue task shows Overdue by N working days, not slack (D166 item 27)`.

### Task 6: Review keys and the reject form (item 11)

**Files:**
- Modify: `app/web/src/views/Review.tsx`, `app/web/src/reviewKeys.ts` (export `KEYS_HINT = 'Keys: j and k move, a opens Authorise, r rejects.'`), `app/src/extraction/extraction.controller.ts` and its service `review()` (optional `reason`, ≤ 500 chars, trimmed, into the audit detail)
- Test: `app/web/src/reviewKeys.test.ts`, the extraction review HTTP test

- [ ] **Step 1: Failing tests:** `KEYS_HINT` exact; server: reject with `reason: 'Duplicate of the earlier action'` → 200 and the `proposal.rejected` audit row's detail has it; a 501-character reason → 400.
- [ ] **Step 2–4:** implement: `rejecting` state; **r** and the Reject button open an inline form (`<form aria-label="Reject this proposal">`, a Reason textarea labelled "Reason (optional)", **Reject**, **Cancel**; focus to the textarea; Cancel and Escape return focus to the card). Run, PASS.
- [ ] **Step 5: Commit** `fix(review): r opens the reject form; the hint says what a and r do (D166 item 11)`.

### Task 7: Buttons shown only when allowed, and the refused-page message (items 13, 17)

**Files:**
- Modify: the views that show proposal buttons, evidence buttons and **New project** (find: `grep -rn "Propose\|evidence\|New project" app/web/src/views --include=*.tsx`); `app/web/src/App.tsx` and `app/web/src/views/Home.tsx` (prop `refused`); `app/web/src/route.ts` (export `isHomeAddress(path: string): boolean`)
- Test: `app/web/src/route.test.ts`, and a pure helper test for each permission rule added

- [ ] **Step 1: Failing tests:** `isHomeAddress('#/')`, `''`, `'#'`, `'#/signed-in?returnTo=x'`, `'#/sign-in?failed=x'` → true; `'#/settings'` → false; `REFUSED_PAGE = "You can't open that page. Ask the project's Project Manager if you need it."` exact. For the buttons, put each rule in a pure function in the view's helper module (for example `mayPropose(project, roles, meId, task)`), using the permission data the page already loads (project status, the viewer's roles, the matrix refusal flags the server already returns), and test: Member not assignee → no proposal or evidence buttons; any role outside Active → no proposal buttons; New project shown only when the server's project-create check would allow (use what `/projects` or `/auth/me` already tells; if nothing does, add `mayCreateProject` to the existing `/projects` reply and test it server-side).
- [ ] **Step 2–4:** implement; `App.tsx` final `else` passes `refused={!isHomeAddress(path)}`; Home shows the alert (`role="alert"`) above its content. Run, PASS, build.
- [ ] **Step 5: Commit** `fix(web): show only the buttons the server allows; say when a page can't be opened (D166 items 13, 17)`.

### Task 8: Wording and visibility fixes (items 3, 5, 16, 18, 26, 28, 29, 30, 33)

**Files and exact changes:**
- Item 3, `app/web/src/ui/settings.ts`: Approvals → "Who approves changes."; Access and records → "How long records are kept, and project access rules." (match what `#/access-settings` actually holds; read it); Resources and finance → "Resource types and finance rules."
- Item 5, `ProjectPage.tsx:1171` and `ProjectAccessPanels.tsx:308`: use the project's invitation validity setting (find where the project's settings expose it) → "It expires in N days." / "expires in N days" (`1 day` singular). Pure helper `expiryText(days: number): string` with a test.
- Item 16: risk Accept form marks the review date `required` and says "(required)" in its label.
- Item 18, `views/Customise.tsx`: the "Leadership card fields" fieldset renders only when the viewer holds Leadership (`hasGrant`, passed down as App does for the Leadership page).
- Item 26, `views/AnalysisStatus.tsx` / `discussion.ts`: while AI spending is not set up, the status reads "Blocked: AI spending is not set up." (find the field the status reply already carries; test the pure text helper).
- Item 28, `views/Leadership.tsx:227`: label "Missing roles, escalations or deadline reviews".
- Item 29, `views/DraftView.tsx:270`: the feedback button only for a version written by AI (find the version field that says who wrote it; the server's refusal text names the rule).
- Item 30, `views/ReportSecret.tsx:110`: "Reported. The item is held while the text is removed from every copy. The Administrators have been told, and so have you and any named holder." Check `app/src/quarantine` for exactly who is told at report time and word it to match.
- Item 33, `homeItems.ts:16`: description "Questions you asked that now have an answer for you to confirm."
- Test: update existing tests that assert old copy (`grep -rn` each old phrase in `app/web/src` and `app/src`); add tests for `expiryText` and the analysis text helper.

- [ ] **Step 1:** failing tests for `expiryText` (7 → "It expires in 7 days.", 1 → "It expires in 1 day.") and the blocked analysis text.
- [ ] **Step 2–4:** implement all; `npm test`, `npm run build`; PASS.
- [ ] **Step 5: Commit** `fix(web): day-one wording and visibility corrections (D166 items 3, 5, 16, 18, 26, 28, 29, 30, 33)`.

### Task 9: Documents (all 34 items, D166, section 15)

**Files:**
- Modify: `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (register row D166 only, after D165 or at the end of the D15x rows; leave D159–D165 rows to their streams), `docs/Kainow-V1.0-Product-Summary.md` (items 5, 7, 8, 10, 12, 22), `docs/Kainow-V1.0-Permission-Matrix.md` (items 6, 9 D72, 10, 15, 31), CS §4/§13 note that sign-in settings are fixed in v0.1 and the Administrator setting is deferred (item 2), CS §6 risk evidence note (item 16), D128 note (item 19), administrator rules (items 23, 24); user guide chapters that describe each changed screen (02 signing in: idle timeout, warning, unsaved text not kept; 03 home; 04 my tasks and reviews; 08 proposals and authorising: keys; 10 risks; 14 Gantt overdue; 15 people/invitations), `docs/user-guide/build/differences.md` (emptied to a title and one line pointing to D166 in the design and the register), `docs/release/v0.1-known-issues.md` and its web copy (find with `grep -rl "known issues" app/web/src docs/release`): add item 24 (Analytics drill-down) and any Docs item a tester may trip on (2, 4, 16 evidence, 21).
- [ ] **Step 1:** For each item 1–34, make the change section 11 names; for "Docs follow the app" items, make PS/PMx/CS say what the app does.
- [ ] **Step 2:** `grep -rn "seven days\|a approves\|With attention flags\|Questions waiting for your answer" docs app/web/src` returns nothing stale; the user guide build (check `docs/user-guide/build/` for a script) still runs if it is cheap; PDF regeneration is left to the release pass if it needs tools not installed (say so in the PR).
- [ ] **Step 3: Commit** `docs: day-one corrections written into the guide and specifications (D166)`.

### Task 10: Verify and open the PR

- [ ] `npx tsc -p tsconfig.json` clean; run each touched server test file one at a time against port 55445; `npm test` and `npm run build` in `app/web`.
- [ ] Push the branch, open a PR to main (body lists items by App/Docs, tests and counts, the calls above; ends with the Claude Code line). Do not merge.
