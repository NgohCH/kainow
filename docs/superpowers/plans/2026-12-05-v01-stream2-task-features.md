# v0.1 stream 2 — task features (D159–D163) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add milestones, effort estimates, importing tasks in a project's first 24 hours, changing many tasks at once and recurring tasks to Kainow, each through the existing approval policy.

**Architecture:** Every new task still comes from `RecordsService.insertTask`, reached through an `authorise_proposal`, `amend_task`, `cancel_task` or new `amend_series`/`stop_series` change request (`ChangesService.submit` / `submitWithin`). New server code lives in focused modules: `src/records/estimate.ts`, `src/records/task-summary.ts`, `src/imports/`, `src/changes/bulk-change.service.ts`, `src/series/`. The web gets matching pure helpers (tested with node:test) and small view components.

**Tech Stack:** NestJS + TypeScript (`app/`), PostgreSQL 16 migrations (`app/migrations/`), pg-boss worker, React + Vite (`app/web/`), node:test on both sides, `exceljs` (MIT) for .xlsx.

**Spec:** `docs/superpowers/specs/2026-12-05-v01-completeness-design.md`, sections 4–9, 12–15 and 17. Read §4 and the section of the feature you build before you start a task.

## Global Constraints

- Every task keeps an authoriser. No feature writes `tasks` except through `RecordsService.insertTask` (the series job passes the series' authoriser as the user).
- Proposals in Draft, Planned, Active. Authorising in Planned and Active only. `amend_task`, `cancel_task`, `amend_series`, `stop_series` and many-task changes: Active only (`kindAllowedIn`).
- Parent projects take no tasks: import, recurrence, milestones and many-task changes are hidden there and refused (`NO_TASKS_ON_PARENT`).
- External partners may be assignees; they never import or change many tasks.
- Migrations: only `0055`–`0059`. Add each to `REAL_FILES` in `app/src/db/migrate.test.ts`.
- No real organisation name or domain anywhere: test data uses `example.test`-style domains already in the tests.
- Plain language, the user guide's style. Quoted messages below are exact.
- WCAG 2.2 AA: every new control has a keyboard path and an accessible name; ◆ always goes with the word "Milestone"; the import preview is a `<table>` with row headers (`<th scope="row">`).
- Estimates are never a capacity or availability judgement: no cross-project per-person total, no "available", "over", "capacity" or "busy" judgement wording, no colour for a high total.
- Server compile: `cd app && npx tsc -p tsconfig.json`. Server tests: `cd app && KAINOW_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55446/kainow_test node --test --test-concurrency=1 dist/<path>.test.js`, one process at a time, only the files you touched. Never the full suite. Web: `cd app/web && npm test` and `npm run build`.
- Commit with the repo's git config; end every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One commit (or a few) per task.

## Calls made by the builder (recorded for the Product Owner)

1. **Migrations:** `0055_milestones`, `0056_estimates` (with the C129/C130 settings row), `0057_task_import`, `0058_change_batches`, `0059_recurring_tasks`.
2. **C129/C130 storage:** a single-row table `task_settings (id boolean PK true, hours_per_day numeric(4,2) 1–24 default 8, import_max_rows int 1–2000 default 500, updated_by, updated_at)`, changed by the Enterprise Administrator at `PUT /admin/task-settings` (`organisation.manage`), with a reason, audited as `task_settings.changed`, like the sign-in settings row.
3. **Estimate input on the API** is a number of hours (`effortHours`); the web parses "6 h", "1.5 d" itself. Imports parse the text on the server. Hours are rounded to 2 decimals.
4. **Import nesting:** "Subtask of" may name only a top-level row (one level, as proposals carry subtasks today). Only top-level rows may have "Starts after". Other cases are **Needs fixing** with "Subtask of must name a top-level row: B7" and "Only top-level rows can start after other rows".
5. **Correcting imported rows:** human proposals have no correction today. An imported row is corrected with a new `POST proposals/:id/correct { terms, reason }` (Project Manager, Owner, Sponsor: matrix `proposal.edit`), allowed only on pending imported rows. It writes a `project_events` line and supersedes the batch's pending `authorise_proposal` requests (the approvals reset).
6. **Withdrawing:** `human_proposals.review_status` gains `'withdrawn'`. "Withdraw this import" withdraws every pending row of the batch; a single imported row may be withdrawn with `POST proposals/:id/withdraw { reason }` by the importer, PM or Deputy.
7. **Import authorising is one transaction** with a savepoint per row, so one failing row never undoes the others and 500 rows stay under 10 s. The import batch id is also the `change_requests.batch_id`.
8. **Imported proposals' links** hold proposal ids of the same batch. They resolve to tasks (`tasks.origin_proposal_id`) only when the row's task is created. A row whose predecessor has no task yet is refused with "Waits for row N".
9. **Project history:** a new table `project_events (id, project_id, kind, detail jsonb, actor_id NULL, at)` holds "The import window closed.", imports, withdrawals and corrections. The Overview History box lists it.
10. **Batches of changes:** a new table `change_batches (id, project_id, kind 'bulk'|'import', label, reason, created_by, created_at)` gives a many-task or import batch its one-line label ("Change 12 tasks: due date +5 working days"). `RequestView` gains `batchLabel`. Needs you shows one item per labelled batch. Stream 1 (item 32) may build on this.
11. **Recurring first due date** is the authorised due date of the proposal. An "Until" end that would give more than C132 (104) copies is refused: "A repeating task can make at most 104 copies. Choose an earlier end date."
12. **Series record:** authorising a recurring proposal returns `{ kind: 'series', id }` (with `firstTaskId` when the first copy was made). `existingRecord` also finds a series by `origin_proposal_id`.
13. **CSV export column names** follow the export's existing lower-case style: `milestone` (`yes`/`no`) and `estimate (hours)`.
14. **Milestone "Missed" label** comes from a separate helper (`milestoneLabel`) that `ganttLayout` checks first. That keeps it independent of stream 1's overdue wording (item 27).
15. **Bell notification** for a skipped series copy: notification kind `series_copy_skipped`, at most one per series per day to each PM and Deputy.

## Review Focus

1. **An import row that names an assignee whose account is disabled, or who is already an expired Member.** Expect **Needs fixing** with the same words `RecordsService.assignee` uses, never a server error at authorising. *Test in Task 7.*
2. **A spreadsheet with blank trailing rows, a header row in another order, or headings in another case.** Expect blank rows ignored (not counted against C130), headings matched case-insensitively in any order, and an unknown heading ignored. *Test in Task 6.*
3. **A many-task due-date shift that crosses a holiday or weekend.** Expect working days counted with the project's own calendar, never calendar days. *Test in Task 9.*
4. **A recurring job run on a day the project is Deferred, then Active again.** Expect the past copies skipped and named in the series history, and the next future copy made once. *Test in Task 12.*
5. **Marking a task that has a planned start as a milestone.** Expect the change refused with "Milestones have no planned start" unless the same change clears the start, never a database CHECK error (500). *Test in Task 2.*

---

## Feature 1 — Milestones (D159)

### Task 1: Milestone data and proposing

**Files:**
- Create: `app/migrations/0055_milestones.sql`
- Modify: `app/src/db/migrate.test.ts` (REAL_FILES), `app/src/records/human-proposal.ts`, `app/src/records/records.service.ts` (`propose`, `insertTask`, `createFrom`, `proposals`, `taskViews`), `app/src/changes/handlers.ts` (`AUTHORISE_TERMS` gains `isMilestone`)
- Test: `app/src/records/milestones.http.test.ts`

**Interfaces:**
- Produces: `MILESTONE_NO_SUBTASKS = 'A milestone has no subtasks. Make it an ordinary task first.'`, `MILESTONE_NO_START = 'Milestones have no planned start'` (exported from `app/src/records/milestone.ts`, with `checkMilestone(t: { isMilestone: boolean; depth: number; plannedStart: string | null; hasSubtasks: boolean }): void` throwing a 409 `ConflictException`).
- `insertTask`'s `t` gains `isMilestone?: boolean`, `effortHours?: number | null`, `seriesId?: string | null` (the last two are written in Tasks 4 and 11; add the parameters now, default null/false).
- Task views (`taskViews`, so `GET projects/:id/records` and `GET records/tasks/:id`) gain `isMilestone: boolean`. Proposals list rows gain `isMilestone`.

- [ ] **Step 1: Migration.** `tasks.is_milestone boolean NOT NULL DEFAULT false` with `CHECK (NOT is_milestone OR depth = 0)` and `CHECK (NOT is_milestone OR planned_start IS NULL)`; `human_proposals.is_milestone boolean NOT NULL DEFAULT false` with `CHECK (NOT is_milestone OR kind = 'action')`. Add to REAL_FILES.
- [ ] **Step 2: Failing tests** in `milestones.http.test.ts` (seed with `seedWorkingProject`/`seedProject`, sign in as PM and Owner as other http tests do):
  - `proposing an action with isMilestone and authorising it makes a milestone task` → `GET records/tasks/:id` has `task.isMilestone === true`.
  - `a milestone proposal with a planned start is refused` → 409, message `Milestones have no planned start`.
  - `a milestone proposal is refused for a decision` → 400.
  - `authorising a milestone with subtasks is refused` → 409, `A milestone has no subtasks. Make it an ordinary task first.`
- [ ] **Step 3: Run** `npx tsc -p tsconfig.json && node --test --test-concurrency=1 dist/records/milestones.http.test.js` → FAIL.
- [ ] **Step 4: Implement.** `propose()` reads `input.isMilestone === true`; refused with a planned start or for a non-action. `createFrom` takes the authoriser's `body.isMilestone` when given, else the proposal's; calls `checkMilestone` before `insertTask` (subtasks from `body.subtasks`). `insertTask` writes `is_milestone`. On a parent, a milestone is refused with `NO_TASKS_ON_PARENT`'s neighbour wording "A parent project's shared items cannot be milestones." (400).
- [ ] **Step 5: Run** → PASS. **Commit** `feat(milestones): mark a proposed task as a milestone (D159)`.

### Task 2: Changing the milestone mark, and no subtasks under one

**Files:**
- Modify: `app/src/changes/task-handlers.ts` (amend validate/apply; addSubtask refusal)
- Test: `app/src/records/milestones.http.test.ts` (extend)

**Interfaces:**
- Consumes: `checkMilestone`, `MILESTONE_NO_SUBTASKS`, `MILESTONE_NO_START` (Task 1).
- Produces: `amend_task` term `milestone: boolean`. `NOTHING_CHANGED` wording gains "the milestone mark" and "the estimate" (Task 4 adds the estimate): `'Change at least one of the wording, the description, the assignee, the due date, the planned start, the tasks it starts after, the milestone mark or the estimate.'`

- [ ] **Step 1: Failing tests:**
  - `amend_task milestone:true on a top-level task without subtasks is approved and marks it` (Active project, Owner approves).
  - `amend_task milestone:true on a task with subtasks is refused` → 409 `MILESTONE_NO_SUBTASKS`.
  - `amend_task milestone:true on a subtask is refused` → 409 `A subtask cannot be a milestone.`
  - `amend_task milestone:true on a task with a planned start is refused unless plannedStart:null is in the same change` → first 409 `MILESTONE_NO_START`, second approved and the start cleared (Review Focus 5).
  - `addSubtask on a milestone is refused` → 409 `MILESTONE_NO_SUBTASKS`.
  - `amend_task plannedStart on a milestone is refused` → 409 `MILESTONE_NO_START`.
  - History: the `amended` event detail has `milestone: { from: false, to: true }`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** in validate (check against `target.is_milestone`, the subtask count, and the start after the change) and apply (`is_milestone` in the UPDATE; detail key `milestone`). **Step 4: Run** → PASS, then also run `dist/changes/task-changes.http.test.js`. **Commit** `feat(milestones): change the milestone mark through amend_task`.

### Task 3: Milestones in the forecast, Gantt, Overview, leadership, Work filter

**Files:**
- Modify: `app/src/forecast/forecast.ts` (`ScheduleTask.isMilestone`, zero duration), `app/src/forecast/forecast.service.ts` (`tasksSql` reads `is_milestone`, `effort_hours`; schedule reply rows carry `isMilestone`, `effortHours`), `app/web/src/dashboard.ts` (`ScheduleRow` gains `isMilestone: boolean; effortHours: number | null`), `app/web/src/ui/ganttLayout.ts`, `app/web/src/views/Gantt.tsx`, `app/web/src/views/ScheduleList.tsx`, `app/web/src/ui/timelineBars.ts` + `app/web/src/ui/TimelineBars.tsx`, `app/src/leadership/summary.service.ts`, `app/src/leadership/leadership-fields.ts` (if fields are listed there), `app/web/src/views/Leadership.tsx` (where nextDates show), `app/web/src/views/Work.tsx` (filter), `app/web/src/views/ProjectPage.tsx` (Overview line)
- Create: `app/src/records/task-summary.ts` (`TaskSummaryService`), route in `app/src/records/records.controller.ts`, `app/web/src/milestones.ts`
- Test: `app/src/forecast/forecast.test.ts` (extend), `app/src/records/task-summary.http.test.ts`, `app/web/src/ui/ganttLayout.test.ts` (extend), `app/web/src/milestones.test.ts`, `app/src/leadership/*.http.test.ts` (extend the existing summary test)

**Interfaces:**
- Produces (server): `GET projects/:id/task-summary` → `{ hoursPerDay: number; milestones: { next: { id, title, dueOn, workingDaysAway } | null; missed: number }; effort: { openHours: number; doneHours: number; withoutEstimate: number; byPerson: Array<{ userId: string; openHours: number }> } }` (the `effort` part is filled in Task 5; return zeros until then). Same participants as `project.view`; counts only visible (live, not held) tasks.
- Produces (web): `milestoneLabel(row: { isMilestone: boolean; status: string; dueOn: string }, today: string): 'Missed' | null`; `milestoneText(title, dueOn) → '◆ Milestone · <title> · <date>'` (date formatted with the app's existing date formatter); `nextMilestoneLine(summary) → 'Next milestone: <title>, <date> (in N working days)' | 'No milestones'`; `missedMilestonesLine(n) → 'Missed milestones: N'`.
- Leadership summary `nextDates` gains `milestones: Array<{ title, dueOn, state: 'upcoming' | 'missed' }>`: the next three open milestones and every missed one.

- [ ] **Step 1: Failing forecast tests** (`forecast.test.ts`, pure): `a milestone is zero-length on its due date` (forecastStart = forecastFinish = dueOn, durationDays 0); `a task starting after a milestone starts the next working day`; `critical path through a milestone` — A (3 days) → M (milestone) → B, with M on the chain to the project finish: M `critical === true`, `slack === 0`; with M off the chain, slack computed normally (> 0); `a milestone after a late task moves to the predecessor's finish day`.
- [ ] **Step 2: Implement** in `forecastProject`: a milestone's duration is 0, its own start and finish are its due date, and pushed by predecessors its finish is the latest predecessor finish (same day, not the next). Run `dist/forecast/forecast.test.js` and `dist/forecast/schedule.http.test.js` → PASS.
- [ ] **Step 3: Failing web tests** (`ganttLayout.test.ts`, `milestones.test.ts`): a milestone row's labels start with `◆ Milestone`, plus the title and date; an open milestone past its date shows `Missed` and no `Can slip` text; a completed milestone past its date shows no `Missed`; `ScheduleList` text and timeline bars carry "◆ Milestone" (assert on the pure layout output that both views use: `ganttLayout` rows and `barsLayout` items gain `milestone: boolean` and `labelPrefix: '◆ Milestone'`).
- [ ] **Step 4: Implement** the web helpers and views. Gantt draws a diamond (rotated square, `aria-hidden`) at the due date, with the visible text label. `ganttLayout` calls `milestoneLabel` first and, when it says `Missed`, uses that instead of any slack or overdue text. Run `cd app/web && npm test` → PASS.
- [ ] **Step 5: Task summary + Overview.** Failing http test `task-summary gives the next milestone and the missed count` (clock at Mon 9 Nov 2026: one milestone due 2026-11-13 → `workingDaysAway: 4`; one open milestone due 2026-11-02 → `missed: 1`; a completed past one not counted). Implement with `loadEffective(...).cal` and `workingDaysBetween`. The Overview shows `nextMilestoneLine` and `missedMilestonesLine` as a link to the Work tab with the filter set (`?filter=missed-milestones`).
- [ ] **Step 6: Work filter.** A select or chip **Milestones only** in the Tasks section, plus the `missed-milestones` filter from the URL. Its filtering function is pure in `app/web/src/milestones.ts` (`filterTasks(tasks, filter, today)`) and tested.
- [ ] **Step 7: Leadership.** Extend the existing leadership summary http test: a project with milestones lists the next three and the missed ones with their date and state. Render them in the leadership card under the existing "milestones/review dates" field.
- [ ] **Step 8: Run** the touched server tests and `npm test`, `npm run build` in `app/web`. **Commit** `feat(milestones): show milestones on the Gantt, Overview, leadership and Work tab`.

## Feature 2 — Effort estimates (D160)

### Task 4: Estimate data, settings row, parsing, proposing and changing

**Files:**
- Create: `app/migrations/0056_estimates.sql`, `app/src/records/estimate.ts`, `app/src/organisation/task-settings.ts` (load/validate), `app/src/organisation/task-settings.service.ts`, `app/src/organisation/task-settings.controller.ts` (register in the organisation module), `app/web/src/estimate.ts`, `app/web/src/views/TaskSettings.tsx` (linked from `SettingsHub.tsx` and the route table)
- Modify: `app/src/records/human-proposal.ts`, `records.service.ts` (`propose`, `createFrom` incl. subtasks, `insertTask`, `taskViews`, `getTask`), `app/src/changes/handlers.ts` (`AUTHORISE_TERMS` gains `effortHours`), `app/src/changes/task-handlers.ts` (amend term `effortHours`, `addSubtask.effortHours`), `app/src/projects/duplicate.service.ts` (copy the estimate into the proposal; subtasks' `effortHours` in `proposed_subtasks`), `app/web/src/views/HumanProposals.tsx`, `app/web/src/views/ChangeForms.tsx` (AmendForm field **Estimate**), `app/web/src/views/AuthoriseForm.tsx` (shows/overrides), `app/src/quarantine/registry.ts` only if its test demands the new table be listed
- Test: `app/src/records/estimate.test.ts`, `app/web/src/estimate.test.ts`, `app/src/records/estimates.http.test.ts`, `app/src/organisation/task-settings.http.test.ts`, extend `app/src/projects/duplicate.http.test.ts`

**Interfaces:**
- Produces (server and web, same behaviour): `parseEstimate(text: string, hoursPerDay: number): { hours: number } | { error: string }` — accepts `"6 h"`, `"6h"`, `"6"`, `"1.5 d"`, `"1.5d"`, `"1.5 days"`, `"1 day"`, `"6 hours"`; blank → error `'Write an estimate in hours or days, such as 6 h or 1.5 d.'`; result must be > 0 and ≤ 9999 hours else `'An estimate must be more than 0 and at most 9999 hours.'`; rounded to 2 decimals. `formatEstimate(hours: number, hoursPerDay: number): string` → `"1.5 d (12 h)"`; under one day `"6 h"`. `readEffortHours(v: unknown): number | null` (server; null/'' → null; else number in range or 400 with the message above).
- `loadTaskSettings(db): Promise<{ hoursPerDay: number; importMaxRows: number }>`; `GET /admin/task-settings`, `PUT /admin/task-settings { hoursPerDay, importMaxRows, reason }` (`@RequireAction('organisation.manage')`). `GET projects/:id/records` and `GET records/tasks/:id` replies gain `hoursPerDay`.
- Task views gain `effortHours: number | null`.

- [ ] **Step 1: Migration** `0056_estimates.sql`: `tasks.effort_hours numeric(7,2) NULL CHECK (effort_hours > 0 AND effort_hours <= 9999)`, the same on `human_proposals`; `task_settings` (call 2) seeded with one row. REAL_FILES.
- [ ] **Step 2: Failing unit tests** for `parseEstimate`/`formatEstimate` on both sides, including `parseEstimate('1.5 d', 7.5)` → `{ hours: 11.25 }` and `formatEstimate(11.25, 7.5)` → `'1.5 d (11.25 h)'`; `'0'` and `'10000 h'` refused; `'abc'` refused.
- [ ] **Step 3: Failing http tests:** propose with `effortHours: 12` → task has `effortHours: 12` after authorising; subtask `effortHours` kept; `amend_task { effortHours: 16 }` approved changes it, history detail `effortHours: { from: 12, to: 16 }`; `effortHours: null` removes it; `effortHours: 0` → 400; duplicate a project → the proposal carries the estimate; task-settings: EA reads and changes (reason required), a PM gets 403, `hoursPerDay: 25` → 400.
- [ ] **Step 4: Implement**, then run all the touched test files → PASS. Web: an **Estimate** text field (label "Estimate", hint "In hours or days, such as 6 h or 1.5 d") in Propose something, AmendForm and the subtask rows of AuthoriseForm, parsed with `parseEstimate` and sent as `effortHours`; the parse error shown next to the field (`aria-describedby`). TaskSettings page: two number fields and a reason, in the same layout as `AccessSettings.tsx`.
- [ ] **Step 5: Commit** `feat(estimates): record an estimate on a task, in hours or days (D160)`.

### Task 5: Estimate totals and exports

**Files:**
- Modify: `app/src/records/task-summary.ts` (effort part), `app/web/src/views/TaskDetailParts.tsx` (task page line), `app/web/src/views/ProjectPage.tsx` (Overview line; People column), `app/web/src/ui/ganttLayout.ts` (row label), `app/src/outputs/exports.ts` (`EXPORT_COLUMNS.tasks` gains `milestone`, `estimate (hours)`), `app/web/src/estimate.ts`
- Test: `app/src/records/task-summary.http.test.ts`, `app/web/src/estimate.test.ts`, `app/web/src/noCapacity.test.ts` (new), extend the tasks export test in `app/src/analytics/export.http.test.ts` or `app/src/outputs/*` (whichever covers `EXPORT_COLUMNS.tasks`)

**Interfaces:**
- Produces (web): `taskEstimateLine(task: { effortHours: number | null }, subtasks: Array<{ effortHours: number | null; status: string }>, hoursPerDay: number): string | null` → `'Estimate: 2 d. Subtasks: 1.5 d. Total: 3.5 d'` (cancelled subtasks left out; null when no estimate at all); `overviewEffortLine(effort, hoursPerDay) → 'Estimated effort: 42 d open · 18 d done · 6 tasks without an estimate'`. `PEOPLE_EFFORT_NOTE = "The total of estimates on their open tasks here. It doesn't show how busy someone is."`.
- Totals use day-only text in these lines (`formatDays(hours, hoursPerDay)` → `"3.5 d"`).

- [ ] **Step 1: Failing tests:** `task-summary` effort: open = sum over open tasks (not completed, not cancelled), done = completed, cancelled excluded everywhere, `withoutEstimate` counts open top-level and subtasks without one; `byPerson` sums open tasks per assignee **in this project only**. Web: `taskEstimateLine` excludes a cancelled subtask. Export: the tasks CSV has the two new columns, `yes`/`no` and the hours.
- [ ] **Step 2: Failing grep test** `noCapacity.test.ts`: reads every file in `app/web/src/views/` and `app/web/src/ui/` and asserts that no line containing `effort` or `estimate` (case-insensitive) also contains `capacity`, `available`, `overloaded`, `over capacity` or `busy` — except the exact `PEOPLE_EFFORT_NOTE` sentence. It also asserts that no view fetches a per-person total across projects (no `effort` in `MyTasks.tsx`, `Home.tsx`, `Resources.tsx`, `ResourcesReport.tsx`).
- [ ] **Step 3: Implement** and render: task page line under the due date; Overview line; People tab column **Estimated open effort** with its heading note shown as visible text under the heading (not a tooltip only); Gantt row label adds the estimate when set (`formatEstimate`). Run tests → PASS, `npm run build`.
- [ ] **Step 4: Commit** `feat(estimates): show estimate totals without judging capacity`.

## Feature 3 — Importing tasks within 24 hours (D161)

### Task 6: Import data, parser and file rules

**Files:**
- Create: `app/migrations/0057_task_import.sql`, `app/src/imports/parse.ts` (file → raw rows), `app/src/imports/csv.ts` (RFC 4180 reader), `app/src/imports/rows.ts` (raw rows → checked rows, pure), `app/assets/licences/exceljs-MIT.txt`
- Modify: `app/package.json` (+ lock: `exceljs`), `app/Dockerfile` (notices list: `"file:exceljs|MIT=/app/assets/licences/exceljs-MIT.txt"` or the same form PR 53 used for Vite), `app/src/projects/matrix.ts` + `app/src/projects/matrix.test.ts` (new action `task.import`: roles `pm`, `deputy_pm`; states OPEN; refusal "Only the Project Manager or a Deputy can import tasks, and not while the project is Deferred or Closed.")
- Test: `app/src/imports/csv.test.ts`, `app/src/imports/parse.test.ts`, `app/src/imports/rows.test.ts`

**Interfaces:**
- Migration: `import_batches (id, project_id, file_name text, row_count int, imported_by, imported_at, skipped_rows jsonb NOT NULL DEFAULT '[]', status text 'pending'|'withdrawn'|'done' DEFAULT 'pending', approvals_reset int NOT NULL DEFAULT 0)`; `human_proposals` gains `import_batch_id uuid NULL REFERENCES import_batches`, `import_line int NULL`, `import_ref text NULL`, `assignee_id uuid NULL REFERENCES users`, `invite_email text NULL`, `due_on date NULL`; `review_status` CHECK gains `'withdrawn'` (rebuild `human_proposals_review_complete` so withdrawn also needs reviewed_by/at); `project_events (id uuid PK, project_id, kind text, detail jsonb, actor_id uuid NULL, at timestamptz)` with a unique partial index on `(project_id) WHERE kind = 'import_window_closed'`.
- `readImportFile(file: { originalname: string; buffer: Buffer }, maxRows: number): Promise<{ headings: string[]; rows: Array<{ line: number; cells: Record<string, string> }> } | { error: string }>`. `.xlsx`: the first **visible** worksheet; a formula cell gives its stored `result` (never evaluated); an Excel date gives `YYYY-MM-DD`. `.csv`: UTF-8 (BOM stripped), comma. Over 2 MB → `'The file is larger than 2 MB.'`; more than `maxRows` non-blank rows → `'The file has more than N rows. Split it, or ask an Enterprise Administrator about the limit.'`; any other extension → `'Choose an .xlsx or .csv file.'`. Headings matched case-insensitively, trimmed, in any order; unknown headings ignored; blank rows skipped and not counted (Review Focus 2). `line` is the spreadsheet row number.
- `IMPORT_HEADINGS = ['Ref', 'Task', 'Description', 'Subtask of', 'Assignee email', 'Due date', 'Planned start', 'Starts after', 'Estimate', 'Milestone']`.
- `checkRows(rows, ctx: { hoursPerDay: number; resolveAssignee: (email: string) => AssigneeCheck }): CheckedRow[]` where `AssigneeCheck = { kind: 'member'; userId: string } | { kind: 'invite'; email: string; outside: boolean } | { kind: 'refused'; reason: string }` and `CheckedRow = { line; ref: string | null; title; description; parentRef: string | null; email; dueOn; plannedStart; startsAfterRefs: string[]; effortHours: number | null; isMilestone: boolean; status: 'ready' | 'needs_fixing'; reasons: string[]; note: string | null }` (`note`: `'Ready (will be invited as Member)'` or `'Ready (will be invited as an external partner)'`).
- Exact reasons: "Due date missing", "Not a date: <value>", "Starts after a Ref that isn't in the file: <ref>", "These rows start after each other in a circle: <lines comma-separated>", "This address is outside your organisation, and external partners aren't allowed", "Planned start is after the due date", "Milestones have no planned start", "Ref used twice: <ref>", plus "Task missing", "Assignee email missing", "Subtask of must name a top-level row: <ref>", "Only top-level rows can start after other rows", "A milestone can't be a subtask or have subtasks", "A row can start after at most 20 rows", "Estimate: <parseEstimate error>", "Milestone must be yes or empty". A row that is a subtask of a row needing fixing also needs fixing: "Its task needs fixing (row N)". A row starting after a row that needs fixing: "Starts after a row that needs fixing (row N)".

- [ ] **Step 1: Add `exceljs`**, run `npm audit --omit=dev` in `app/` and confirm no high-severity advisory from it (record the result in the commit message). Copy its LICENSE to `app/assets/licences/exceljs-MIT.txt`; add the notices line to the Dockerfile in the same form as Vite's.
- [ ] **Step 2: Migration** and REAL_FILES; matrix row and `matrix.test.ts`.
- [ ] **Step 3: Failing tests:** csv quoting (`"a, b"`, `""` escape, newline inside quotes, CRLF, BOM); xlsx built in the test with exceljs: a formula cell `=1+1` with stored result 2 reads `"2"`, and one with no stored result reads `""` (not evaluated); a hidden first sheet is skipped; an Excel date serial reads `2026-12-10`; 2 MB + 1 byte refused; C130 + 1 rows refused, C130 rows plus blank rows accepted; `checkRows` produces every reason above (one test each), a circle of rows 4, 9, 12 gives "These rows start after each other in a circle: 4, 9, 12" on each of them, `'31/31/2026'` gives "Not a date: 31/31/2026".
- [ ] **Step 4: Implement** → PASS. **Commit** `feat(import): read task lists from .xlsx and .csv (D161)`.

### Task 7: Import window, preview and creating the batch

**Files:**
- Create: `app/src/imports/imports.service.ts`, `app/src/imports/imports.controller.ts`, `app/src/imports/imports.module.ts` (register in `app.module.ts`), `app/src/imports/window.ts`, `app/src/imports/template.ts`
- Modify: `app/src/records/human-proposal.ts` (`NewHumanProposal` gains `importBatchId`, `importLine`, `importRef`, `assigneeId`, `inviteEmail`, `dueOn`, `isMilestone`, `effortHours`, structured `proposedSubtasks` entries `{ title, description, due, dueOn, assigneeId?, inviteEmail?, effortHours? }`)
- Test: `app/src/imports/imports.http.test.ts`

**Interfaces:**
- `importWindow(project: { createdAt: Date }, now: Date): { open: boolean; closesAt: Date }` — open while `now < createdAt + 24 h` (exactly 24 h is closed).
- `IMPORT_CLOSED = 'Importing tasks is open for 24 hours after a project is created. Propose tasks one at a time instead.'`
- `noteWindowClosed(db, projectId, now): Promise<void>` — inserts the `project_events` line kind `import_window_closed` ("The import window closed.") once (ON CONFLICT DO NOTHING).
- Routes (all `@AnySignedInUser()`, access via `ProjectAccess`):
  - `GET projects/:id/imports/window` → `{ open, closesAt, mayImport }` (`mayImport` = open, the matrix allows `task.import`, not a parent). Calls `noteWindowClosed` when closed.
  - `GET projects/:id/imports/template` → `.xlsx` with `IMPORT_HEADINGS` and one example row (an example address on `example.test`).
  - `POST projects/:id/imports/preview` (multipart `file`) → `{ rows: CheckedRow[]; ready: number; needsFixing: number; summary: '<n> rows ready, <m> need fixing.' }`. Writes nothing.
  - `POST projects/:id/imports` (multipart `file`) → re-reads and re-checks the file, then in one transaction: an `import_batches` row, one `human_proposals` row (kind `action`) per ready top-level row with its ready subtasks in `proposed_subtasks`, `starts_after` = proposal ids of the rows it starts after (ids chosen before inserting), `skipped_rows` = the rows needing fixing (`{ line, reasons }`), a `change_batches` row is **not** made here (Task 8 does it when authorising), a `project_events` line kind `import` (`{ batchId, fileName, rows }`). Returns `{ batchId, created: n, skipped: CheckedRow[] }`.
- Both POSTs: refused 409 `IMPORT_CLOSED` after the window; 403 for Members and external partners (matrix); 409 `NO_TASKS_ON_PARENT` on a parent; 400 on file errors (Task 6 messages).
- Assignee resolution for preview (`resolveAssignee`): a project person → member; an address of an existing disabled account → refused with "That account is disabled; an Administrator must enable it first."; an existing user with a Member appointment that can't be renewed → refused with the `RecordsService.assignee` wording; an address that `outsideForNewAccount` (or the existing user's `outside`) marks outside → invite with `outside: true` when `outsideMembersAllowed(db)`, else refused with "This address is outside your organisation, and external partners aren't allowed"; anything else → invite as Member.

- [ ] **Step 1: Failing tests** (`imports.http.test.ts`, the fake clock set to the project's `created_at`):
  - window boundary: preview allowed at 23 h 59 min 59 s; refused with `IMPORT_CLOSED` at exactly 24 h (advance `t.clock`); the window is the same in Draft; a duplicated project and a sub-project get their own window (create them through their routes after the original's window closed: import allowed).
  - `GET window` after closing records "The import window closed." once (call twice, one `project_events` row).
  - preview: every reason reaches the reply; external address with C123 on → `note: 'Ready (will be invited as an external partner)'`, with C123 off → needs fixing; disabled account → needs fixing (Review Focus 1).
  - import: 48 ready + 2 needing fixing → 48 proposals in one batch, `skipped_rows` has 2, a subtask lands in `proposed_subtasks`, links hold proposal ids.
  - Member → 403; Owner → 403 (import is PM and Deputies only); parent → 409.
- [ ] **Step 2: Implement** → PASS. **Commit** `feat(import): preview and import a task list in the first 24 hours`.

### Task 8: Authorising, correcting and withdrawing an import batch

**Files:**
- Create: `app/migrations/0058_change_batches.sql` (table from call 10; done here because import authorising is its first user), `app/src/imports/authorise.ts`
- Modify: `app/src/changes/changes.service.ts` (add `approveWithin(c, user, requestId, version, later)` used by `approve`; `RequestView.batchLabel`), `app/src/changes/handlers.ts` (`authoriseProposalHandler`: an imported proposal takes its terms from its own row — `importedTerms(c, proposalId)` — never from the client; validate checks everything except links, apply resolves links and refuses "Waits for row N"), `app/src/records/records.service.ts` (`createFrom` writes `is_milestone`, `effort_hours` from the proposal for imported rows and its subtasks' assignees/dates from `proposed_subtasks`; `proposals()` returns `importBatchId`, `importLine`, the structured terms), `app/src/imports/imports.service.ts`, `app/src/imports/imports.controller.ts`
- Test: `app/src/imports/authorise.http.test.ts`

**Interfaces:**
- `GET projects/:id/imports` → `Array<{ id, fileName, rowCount, importedBy, importedAt, status, pending: number, created: number, waiting: number, skippedRows, approvalsReset: number, approvals: number, required: number, mayAuthorise, mayWithdraw }>`.
- `POST projects/:id/imports/:batchId/authorise { leaveOut: string[] }` (Owner/Sponsor; `proposal.review`) → `{ results: Array<{ proposalId, line, outcome: 'created' | 'waiting' | 'held' | 'left_out'; reason?: string; taskId?: string }> }`. One transaction; topological order by links (ties by line); a SAVEPOINT per row; a row that fails is `held` with its refusal; every row that starts after a held or left-out row, directly or through others, is `held` with "Waits for row N" and not tried. For each row: a pending `authorise_proposal` request for it → `approveWithin`; none → `submitWithin(..., { approveNow: true })` with `batchId` = the import batch id. Emails (`deliver`) run after commit. A `change_batches` row (kind `import`, label `'Import from <file> · <n> tasks'`) is made on the first call.
- `POST projects/:id/imports/:batchId/withdraw { reason }` (importer, PM, Deputy) → rows `withdrawn`, pending requests `withdrawn`, batch `withdrawn`, project event.
- `POST proposals/:id/correct { terms: { title?, description?, assigneeId?, inviteEmail?, dueOn?, plannedStart?, effortHours?, isMilestone? }, reason }` (`proposal.edit`; imported pending rows only, else 409 "Only an imported proposal waiting for approval can be corrected here.") → stores the terms, project event `import_row_corrected`, and — when the batch has pending requests with approvals — sets them `superseded`, increments `approvals_reset`; the reply carries `notice: 'This import changed after N approvals. It needs approving again.'` (N = approvals set aside).
- `POST proposals/:id/withdraw { reason }` (importer, PM, Deputy; pending imported rows only).

- [ ] **Step 1: Failing tests:**
  - a 120-row batch is authorised in one call (over `MAX_AUTHORISE_MANY`), every task created, links resolved to task ids, and the call takes under 10 s (assert elapsed < 10000 ms, measured, not mocked).
  - two-approval policy: the first Owner's call leaves every row `waiting`, no task; the Sponsor's call creates them all; each task's history (`GET records/tasks/:id` → `history` + authorised) names both approvers.
  - one failing row (its invitation address now belongs to a disabled account) is `held` with that reason; the row that starts after it is `held` "Waits for row 4"; the rest are created. Later, after enabling the account, authorising again creates both with their link.
  - `leaveOut` rows stay pending and their dependants are held.
  - Draft: authorising refused while Draft; after the project moves to Planned (its existing route), authorising works.
  - a correction after one approval (two-approval policy) supersedes the request and returns the notice with N = 1.
  - withdraw: rows withdrawn; authorising afterwards finds nothing (`results: []`).
  - a Member cannot authorise (403) or correct (403).
- [ ] **Step 2: Implement** → PASS. Also run `dist/records/authorise.http.test.js`, `dist/records/human-proposals.http.test.js`, `dist/changes/changes.http.test.js`. **Commit** `feat(import): approve an imported batch with one action`.

### Task 9: Import screens and the New project notice

**Files:**
- Create: `app/web/src/imports.ts` (pure: window text, summary, results text), `app/web/src/views/ImportTasks.tsx` (upload, preview table, confirm), `app/web/src/views/ImportBatches.tsx` (Proposals tab rows, Review import)
- Modify: `app/web/src/views/Work.tsx` (button and closing line, PM and Deputies only, while open), `app/web/src/views/ProjectProposals.tsx` (render `ImportBatches`; `HumanProposals` leaves out imported rows), `app/web/src/views/AuthoriseSeveral.tsx` (a `batch` mode: read-only rows, a **Leave out** tick box per row, one button **Authorise N tasks** calling the batch route, results listed with their reasons), `app/web/src/views/Projects.tsx` (the notice above **Create project**), `app/web/src/views/DuplicateProject.tsx` (the notice), `app/web/src/views/ProjectPage.tsx` (Overview History lists `project_events` — add them to the project reply in `projects.service.ts` or read `GET projects/:id/events`; pick the existing history source and extend it)
- Test: `app/web/src/imports.test.ts`

**Interfaces:**
- `IMPORT_NOTICE_NEW = 'You can import tasks from a spreadsheet for 24 hours after you create this project. Imported tasks join the project\'s proposal and are approved together, in one batch, by the Owner or a Sponsor. After 24 hours, tasks are added only by proposing them one at a time.'` shown as `<p><strong>Importing tasks.</strong> …</p>`; `IMPORT_NOTICE_DUPLICATE` = the same with "after you create this project" replaced by "after the new project is created".
- `windowLine(closesAt: Date, now: Date): string` → `'Import closes in 17 h 40 min (at 14:05, 6 Dec)'` (UTC+8 time, as the app shows times).
- `batchLine(b) → 'Imported from tasks.xlsx · 48 tasks · by <name>, <date>'`.

- [ ] **Step 1: Failing tests** for `windowLine` (17 h 40 min case; under 1 h shows `'Import closes in 25 min (at …)'`), `batchLine`, the notice texts (exact strings above).
- [ ] **Step 2: Implement.** In `Projects.tsx` add **only** the notice block (stream 4 adds one line for `NewProjectLessons.tsx` nearby — keep the edit small and self-contained). Preview table: `<table>` with caption "Rows in <file>", columns Line (`<th scope="row">`), Task, Status, Reason; summary line; buttons **Import the 48 ready rows** and **Choose another file**; after importing, the rows left out are listed again. Template link **Download the template**.
- [ ] **Step 3: Run** `npm test` and `npm run build` → PASS. **Commit** `feat(import): import screens, batch review and the New project notice`.

## Feature 4 — Changing many tasks at once (D162)

### Task 10: Many-task changes

**Files:**
- Create: `app/src/changes/bulk-change.service.ts`, `app/src/changes/bulk-change.ts` (pure: the per-task plan), `app/web/src/bulkChange.ts`, `app/web/src/views/ChangeSelected.tsx`
- Modify: `app/src/changes/changes.controller.ts` (routes), `app/src/changes/changes.module.ts`, `app/src/projects/matrix.ts` + test (action `task.bulk_change`: roles `pm`, `deputy_pm`; states `['active']`; refusal "Only the Project Manager or a Deputy can change many tasks at once, and only while the project is Active."), `app/src/changes/changes.service.ts` (`batchLabel` from `change_batches`), `app/src/dashboards/personal.service.ts` (Needs you: requests sharing a labelled batch become one item, linking to the project's Reviews), `app/web/src/views/Work.tsx` (tick boxes in the list view, **Change selected (N)**), the web Reviews list where requests are listed (`Reviews.tsx`/`ChangeRequest.tsx`: one row per labelled batch with **Approve all** calling `POST changes/batch/:batchId/approve`)
- Test: `app/src/changes/bulk-change.test.ts`, `app/src/changes/bulk-change.http.test.ts`, `app/web/src/bulkChange.test.ts`

**Interfaces:**
- `MAX_BULK = 100`. Change shapes: `{ kind: 'assignee'; assigneeId?: string; inviteEmail?: string } | { kind: 'due' | 'start'; set?: string; shift?: number } | { kind: 'cancel' }` (`shift` an integer, ± working days, non-zero, |n| ≤ 260).
- `planBulk(tasks, change, cal): Array<{ taskId; ok: true; terms } | { taskId; ok: false; reason }>` — pure; reasons exactly "Has a change waiting already", "Planned start would be after the due date", "Milestones have no planned start", "Finished". Shifts use `addWorkingDays`/`stepBackWorking` with the project's calendar (Review Focus 3). A start shift on a task without a planned start is left out with "Has no planned start to move".
- `POST projects/:id/bulk-changes/check { taskIds, change }` → `{ lines: Array<{ taskId, title, ok, reason? }> }`, also running each kept task's handler `validate` in a rolled-back savepoint so other refusals (a shared copy's common part, a deadline review date) show with their own words.
- `POST projects/:id/bulk-changes { taskIds, change, reason }` → one transaction: plans again, then one `amend_task` (or `cancel_task` with every unfinished subtask `'cancel'`) per kept task via `submitWithin`, all with one new `batchId`, reason on each; a `change_batches` row kind `bulk` with `bulkLabel(change, n)`; returns `{ batchId, sent: n, leftOut: [...] }`. More than 100 ids → 400 "Choose at most 100 tasks."; reason missing → 400 "A reason is required."; nothing left to send → 409 "None of the chosen tasks can be changed this way."
- `bulkLabel(change, n)` → `'Change 12 tasks: due date +5 working days'`, `'Change 3 tasks: assignee to <name>'`, `'Change 4 tasks: planned start set to 10 Dec 2026'`, `'Cancel 5 tasks'`. Reviews and Needs you show `'<label> · <reason>'`.

- [ ] **Step 1: Failing unit tests** (`planBulk`): each reason; a due shift of +5 over a weekend and a holiday lands on the right working day; a due set before the planned start → "Planned start would be after the due date"; start on a milestone → "Milestones have no planned start".
- [ ] **Step 2: Failing http tests:** tasks with an open request are left out and listed; send + one `POST changes/batch/:batchId/approve` by the Owner applies every change; cancel cascades to subtasks (all cancelled); 101 ids → 400; a Member → 403, an Owner → 403; a Planned project → 409; an assignee change to a new eligible address invites them as Member (D05) once approved; `GET changes?status=pending` views carry `batchLabel`; the Needs you list has one item for the batch.
- [ ] **Step 3: Implement** server, then web: list view tick boxes (finished and cancelled rows have no tick box; a header tick box "Select all open tasks shown"; disabled past 100 with the text "You can change at most 100 tasks at once"); **Change selected (N)** opens `ChangeSelected` with a choice of Assignee / Due date / Planned start / Cancel, the value fields, **Reason**, **Check**, the left-out list, then **Send N changes for approval**. All controls labelled; the form keeps focus order and returns focus to the button when closed (`useReturnFocus`).
- [ ] **Step 4: Run** server tests touched, `npm test`, `npm run build` → PASS. **Commit** `feat(changes): change up to 100 tasks at once, approved as one batch (D162)`.

## Feature 5 — Recurring tasks (D163)

### Task 11: Series data, rules and authorising a recurring proposal

**Files:**
- Create: `app/migrations/0059_recurring_tasks.sql`, `app/src/series/rules.ts` (pure), `app/src/series/series.service.ts`, `app/src/series/series.module.ts`, `app/src/series/series-handlers.ts`, `app/src/series/series.controller.ts`
- Modify: `app/src/records/human-proposal.ts` (`recurrence`), `records.service.ts` (`propose` validates recurrence; `createFrom` creates the series when the proposal repeats; `existingRecord`/`recordsOfProposals` also look in `task_series`; `RecordKind` gains `'series'`), `app/src/changes/handlers.ts` (pass the request id to `createFrom` so the series keeps `authorised_change_id`), `app/src/changes/rules.ts` + `changes.service.ts` (kinds `amend_series`, `stop_series`, Active only; target kind `task_series` in `TARGET_KINDS`, `TARGET_SQL`, `NOUN` "repeating task")
- Test: `app/src/series/rules.test.ts`, `app/src/series/series.http.test.ts`

**Interfaces:**
- Migration: `task_series` (spec §8 columns plus `authorised_change_id uuid NULL REFERENCES change_requests`, `last_due date NULL`, `lead_days smallint CHECK 0–30`, `max_count int CHECK 1–104`, `status` CHECK, exactly one of `until_on`/`max_count`); `tasks.series_id uuid NULL REFERENCES task_series` with a unique index `(series_id, due_on) WHERE series_id IS NOT NULL`; `human_proposals.recurrence jsonb NULL`; `series_events (id, series_id, kind, note, detail jsonb, actor_id NULL, at)`; `change_requests` kind CHECK gains `amend_series`, `stop_series` and target_kind CHECK gains `task_series` (rebuild both by the 0050 union pattern); notifications kind `series_copy_skipped` if `notifications.kind` is constrained anywhere.
- `type Rule = { every: 'week'; weekdays: number[] } | { every: 'month'; day: number | 'last_working_day' } | { every: 'working_days'; n: number }`; `type End = { until: string } | { count: number }`; `type Recurrence = { rule: Rule; end: End; leadDays: number }`.
- `readRecurrence(v: unknown): Recurrence` (400 messages: "Choose the days of the week it repeats on.", "Choose a day of the month from 1 to 28, or the last working day.", "Choose how many working days apart, from 1 to 60.", "Choose one end: until a date, or a number of times.", "A repeating task can make at most 104 copies.", "Create each copy 0 to 30 working days before it's due.").
- `dueDates(rule: Rule, firstDue: string, end: End, cal: Calendar, limit = 104): string[]` — every due date in order, each moved to the working day before when it falls on a non-working day, de-duplicated; count-limited by `end.count` or `until`; `firstDue` is the first.
- `copiesDue(series, cal, today): { make: string[]; missed: string[] }` — `make`: dates not yet past and within `leadDays` working days of today (`today <= due && workingDaysBetween(today, due) <= leadDays`), after `last_due`; `missed`: dates after `last_due` that are already before today.
- `describeRule(rule, end)` (web, `app/web/src/series.ts`) → `'every Monday, until 30 Jun 2027'`, `'every Monday and Thursday, 10 times'`, `'monthly on day 1, until …'`, `'monthly on the last working day, …'`, `'every 3 working days, …'`.
- Proposing with `recurrence` (kind action only): refused with `isMilestone` ("A repeating task can't be a milestone."), subtasks ("A repeating task can't have subtasks."), `startsAfter` ("A repeating task can't start after other tasks."); on a parent 409.
- Authorising: creates `task_series` (title, description, assignee, effort, rule, first_due = the authorised `dueOn`, end, lead days, `authorised_by` = the approver who completed the count, `authorised_change_id` = the request id), then makes the copies due now (`SeriesService.makeCopies(c, series, ctx, at)`), each through `insertTask` with `seriesId`, the series' assignee and estimate, `user` = the series authoriser, history note `"Created from the repeating task '<title>', approved by <names> on <date>"` (every approver of `authorised_change_id`).

- [ ] **Step 1: Failing rule tests:** weekly Mon+Thu; monthly day 31 is refused (1–28), `last_working_day` in a month ending on a Saturday gives the Friday; every 3 working days skips a holiday; a weekly Monday that is a holiday moves to the Friday before; `until` with more than 104 dates refused; `count: 5` gives 5; `copiesDue` with lead 5.
- [ ] **Step 2: Failing http tests:** propose with recurrence and authorise → a series with one copy if within the lead time, `GET records/tasks/:copy` shows `series` info; with the first due beyond the lead time no task yet and `{ kind: 'series' }` returned; refusals for milestone, subtasks, starts-after; two-approval policy → the copy's history names both approvers.
- [ ] **Step 3: Implement** → PASS. **Commit** `feat(series): approve a repeating task once as a series (D163)`.

### Task 12: The daily job, changing and stopping a series, screens

**Files:**
- Modify: `app/src/worker/queues.ts` (`seriesDaily: 'series.daily'`, in the stately list), `app/src/worker/schedules.ts` (schedule `'45 2 * * *'` tz UTC8, `retryLimit: 0`, `expireInSeconds: 4*60*60`, skipped in protective mode like `storageDaily`; `ScheduleDeps.series.daily`), `app/src/worker/main.ts`, `app/src/worker/queues.test.ts`, `app/src/worker/schedules.test.ts`, `app/src/series/series.service.ts` (`runDaily(now)`), `app/src/series/series-handlers.ts`, `app/src/series/series.controller.ts`, `app/src/records/records.service.ts` (`getTask` → `series: { id, title, description: string } | null`), the import window note (`noteWindowClosed` for projects created in the last 8 days whose window closed) also runs from this job, `app/web/src/views/HumanProposals.tsx` (**Repeats**), `app/web/src/views/RepeatingTasks.tsx` (new; Work tab section **Repeating tasks**: list, **Change** (amend_series form) and **Stop** (reason)), `app/web/src/views/TaskDetailParts.tsx` (**Part of a repeating task: <describeRule>** with a link to the series panel), `app/web/src/series.ts`
- Test: `app/src/series/daily.http.test.ts`, `app/src/series/series-changes.http.test.ts`, `app/web/src/series.test.ts`

**Interfaces:**
- `runDaily(now: Date): Promise<{ made: number; skipped: number }>` — for each `active` series whose project is Active or Planned and not a parent: `copiesDue`; `missed` dates are not made and give one series event "Skipped N copies while the project was <Deferred|Closed>" (or "…while protective mode was on" when the job notices it was skipped, use "Skipped N copies that were already past due"); `make` dates → `insertTask` with `ON CONFLICT (series_id, due_on) DO NOTHING` semantics (check first, and the unique index guards a race); assignee no longer assignable (not `isActiveIn`, or outside and C123 off) → no copy, event "Skipped the copy due <date>: <name> can no longer be assigned tasks here", one `series_copy_skipped` bell notification per series per day to each PM and Deputy; when the end is reached → `finished` (event "Finished: the last copy was made."). Updates `last_due`. Projects Deferred/Closed are not touched (their missed dates are counted when the job next runs on an Active project). Protective mode: the worker skips the whole run.
- `amend_series` terms `{ assigneeId?|inviteEmail?, effortHours?, recurrence?, title?, description?, reason }` (refused with `NOTHING_CHANGED`-style "Change at least one of the assignee, the estimate, the rule, the end, the lead time, the title or the description."); `stop_series` `{ reason }` (required). `mayPropose`: PM, Deputy, Owner, Sponsor. Apply: update the series only (copies already made untouched); `stop_series` → `stopped`, `stopped_by/at`, `stop_reason`; series events.
- `GET projects/:id/series` → `[{ id, title, assignee, effortHours, rule, end, leadDays, status, describe: string, nextDue, history: [...], changeWaiting, mayChange }]`.

- [ ] **Step 1: Failing tests:** each rule type through the job across two weeks (advance `t.clock`, call `runDaily` directly via the app's `SeriesService`); lead days respected; running the job twice makes no duplicates; Deferred for a week then Active → no catch-up, history "Skipped 3 copies while the project was Deferred"; protective mode on → the worker handler does nothing (unit-test the handler with a fake `protective()`); `amend_series` changes the assignee for copies not yet made, existing copies unchanged; `stop_series` → no more copies; the `count` end sets `finished`; an assignee whose membership ended → skipped, event, one notification per day per PM/Deputy (run twice the same day: still one); `queues.test.ts`/`schedules.test.ts` list the new queue and schedule.
- [ ] **Step 2: Implement** server → PASS. Web: **Repeats** (a switch, off by default) in Propose something with Rule (Weekly + weekday tick boxes / Monthly + day or last working day / Every N working days), End (Until a date / For N times), **Create each copy N working days before it's due** (default 5), the rule summary in words (`describeRule`) shown live; the milestone tick box, subtasks and starts-after are disabled with a note while Repeats is on. Work tab **Repeating tasks** section and task page line. `series.test.ts` covers `describeRule`.
- [ ] **Step 3: Run** touched tests, `npm test`, `npm run build`. **Commit** `feat(series): create repeating copies daily, change and stop a series`.

## Documents and wrap-up

### Task 13: Documents

**Files:**
- Modify: `docs/user-guide/05-projects.md` (import notice, 24-hour window), `07-tasks-and-subtasks.md` (milestones, estimates, repeating tasks), `08-proposals-and-authorising.md` (reviewing an import, correcting and leaving out rows), `09-changing-approved-work.md` (changing many tasks, changing and stopping a series, the milestone and estimate terms), `14-timeline-and-gantt.md` (◆ Milestone, Missed, estimate on the row), `24-administrators.md` (task settings C129, C130), `glossary.md` (milestone, estimate, import batch, repeating task), `rules-you-will-meet.md` (the quoted refusals), `quick-start-project-manager.md`; `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (rows D159–D163), `docs/Kainow-V1.0-Configuration-Catalogue.md` (C129–C132), `docs/Kainow-V1.0-Permission-Matrix.md` (import tasks; change many tasks), `docs/Kainow-V1.0-Invitation-and-Membership-Lifecycle-Rules.md` (import invites), `docs/Kainow-V1.0-Product-Summary.md` §15 (remove milestones, import, recurring, estimates where listed as outside V1.0), `docs/release/v0.1-known-issues.md` and its web copy (anything a tester may trip on: e.g. the PDF screenshots not yet regenerated if that is so)

- [ ] **Step 1:** Write each section in the guide's style (short sentences, bold control names, quoted messages exactly as the app shows them). Add only this stream's rows to the shared register, catalogue and known-issues files.
- [ ] **Step 2:** Regenerate `Kainow-User-Guide.pdf` with the repo's existing build script under `docs/user-guide/build/` if it runs offline; otherwise add a known-issues line saying the PDF lags the Markdown chapters.
- [ ] **Step 3: Commit** `docs: milestones, estimates, import, many-task changes and repeating tasks (D159–D163)`.

### Task 14: Final checks, push and PR

- [ ] **Step 1:** `cd app && npx tsc -p tsconfig.json` (clean); every server test file touched or created in Tasks 1–12, one at a time, against port 55446; `cd app/web && npm test && npm run build`.
- [ ] **Step 2:** Whole-branch review (subagent-driven-development's final reviewer).
- [ ] **Step 3:** `git fetch origin && git merge origin/main` if main moved (never rebase); keep both sides of additive conflicts (`migrate.test.ts`, register, catalogue, known issues).
- [ ] **Step 4:** Push the branch; open a PR to `main` with what changed, tests run with counts, and known issues; end the body with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Do not merge.
