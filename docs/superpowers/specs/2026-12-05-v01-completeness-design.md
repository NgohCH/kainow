# v0.1 completeness: seven project-management features and the day-one corrections

**Date:** 5 December 2026 · **Status:** design, for Product Owner approval
**Builds on:** D01–D157, especially D05 (assigning invites), D133 (follow-up tasks), D140 (Authorise several), D144 (sub-projects), D145 (Gantt, starts-after, Reschedule), D147/D148 (external partners), and D158 (the "External Partner" wording, being built now).
**Decisions proposed here:** D159 to D166.
**Configuration proposed here:** C129 to C132.

## 1. Why

v0.1.0 goes to testers at other organisations. The Product Owner wants their first impression to be a complete project tool, not a half-finished one. A project manager who opens Kainow and can't do these things will judge it incomplete before testing anything else:
- mark a milestone;
- bring in an existing task list;
- move ten tasks at once;
- set up a weekly report task;
- call a colleague into a discussion;
- record an estimate;
- capture what was learned at the end.

The same goes for screens that contradict themselves (section 11). These seven features and the corrections are therefore part of v0.1. Everything else a tester asks for goes to the feedback list.

## 2. Goals, non-goals, anti-goals

**Goals**
1. **Milestones.** A project manager can mark a task as a milestone and see it as ◆ on the Gantt, the timeline and leadership summaries.
2. **Effort estimates.** Every task can carry an estimate, and the totals are visible.
3. **Importing tasks.** In a project's first 24 hours, the Project Manager can import a task list from Excel or CSV as one proposal that the Owner or a Sponsor approves in one batch.
4. **Changing many tasks.** A Project Manager or Deputy can change the assignee, dates, or cancellation of up to 100 tasks as one batch of changes, approved once.
5. **Recurring tasks.** A repeating task is approved once as a series, and Kainow creates each copy ahead of its due date.
6. **@mentions.** People can @mention each other in discussion and meeting messages, and the person mentioned is told.
7. **Lessons learned.** A project records lessons learned (repeat or avoid), is prompted for them at closure, and can pass chosen lessons on to future projects of the same type.
8. **Day-one corrections.** Every item in `docs/user-guide/build/differences.md` is either fixed in the app or written into the documents, so no screen contradicts itself.

**Non-goals** (wait for tester feedback, as the Product Owner decided on 5 December 2026)
- Saved baselines, lags, dragging Gantt bars, resource levelling or booking, workload or capacity views, portfolio views beyond a parent project, and a public API.
- Time tracking. Estimates are planned effort only.
- Microsoft Teams messages. The bell and Notifications page stay as they are; nothing new is added to Needs you.
- Milestones as a separate record that groups tasks. A milestone is a marked task (Product Owner, 5 December 2026), unless testers say otherwise.
- Import from MS Project, and import after the first 24 hours.
- Recurrence, milestones and estimates in AI-extracted proposals. The AI proposes ordinary tasks as today; people add these properties when correcting a proposal.
- Milestones, estimates and recurrence on a parent project's shared items. Parent projects keep D144 as built.

**Anti-goals** (a failure even if it "works")
- **A task without approval.** Any path that creates a task, or changes an approved term, without the project's approval policy. That includes import, recurring copies and bulk change. Every task keeps an authoriser.
- **Lessons leaking.** A lesson from one project shown to someone in another project without a Project Manager, Owner or Sponsor choosing to pass it on. Lessons that name an external partner's work are no exception.
- **Disguised capacity reports.** Using estimates to judge whether a person is free or overloaded. The spec forbids inferring availability (Shared Resources rules, line 39). Totals are shown as totals, never as "over capacity".
- **Mentions that widen access.** A mention that lets someone see a thread they couldn't see before.
- **A silent import.** An import that drops or changes rows without showing the person which rows and why.

## 3. Decisions

| No. | Decision |
|---|---|
| D158 | (Being built separately.) "Outside member" becomes "external partner" in every word people read or hear. |
| D159 | **Milestones are marked tasks.** A top-level task may be marked as a milestone. It has one date (its due date), no planned start of its own and no subtasks. It shows as ◆. Marking or unmarking it is an approved change to the task. |
| D160 | **Effort estimates.** A task or subtask may carry an estimate in hours, entered as hours or working days (C129 hours per day). Changing an approved task's estimate is an ordinary approved change (`amend_task`), like its other terms. Totals are shown; nothing is inferred from them. |
| D161 | **Importing tasks within 24 hours.** For 24 hours after a project (or sub-project, or duplicate) is created, its Project Manager and Deputies may import tasks from .xlsx or .csv. An import becomes one proposal batch, which the Owner or a Sponsor authorises with one action. After 24 hours, import closes for that project for good. |
| D162 | **Changing many tasks at once.** A Project Manager or Deputy may select up to 100 open tasks and change, in one step: the assignee, the due date, the planned start (each set to a date or moved by ± N working days), or cancel them. This creates one `amend_task` or `cancel_task` request per task sharing one batch, with one reason, approved with one action (the Reschedule pattern, D145). |
| D163 | **Recurring tasks.** A proposal may repeat on a rule. Authorising it authorises the series. A daily job creates each copy as an authorised task, a set number of working days (C131) before it is due. Changing or stopping a series is an approved change to the series. |
| D164 | **@mentions in discussion.** A message in a discussion or meeting thread may @mention people who can read that thread. Each person mentioned gets a bell notification and a line in their action-item email. A mention never grants access. |
| D165 | **Lessons learned.** Anyone with a role in a project may record lessons while it is Planned, Active or Deferred, and during closure. Closing asks for lessons but doesn't require them. The Project Manager, Owner or a Sponsor may pass chosen lessons on. Passed-on lessons are shown when anyone creates a project of the same type. |
| D166 | **Day-one corrections.** For each item in `docs/user-guide/build/differences.md`, section 11 records whether the app or the documents change. |

## 4. Shared rules for all seven features

- **Approval.** Every new task and every change to an approved term goes through `ChangesService.submit` / `submitWithin` and the project's approval policy (`effectiveCount`, `approvalOutcome`). No feature writes `tasks` except through `RecordsService.insertTask` (and the series generator in section 8, which records the series' authoriser).
- **Project state.** Proposals can be made in Draft, Planned and Active. Authorising is allowed in Planned and Active only (matrix `proposal.review`). Changing an approved task (`amend_task`, `cancel_task`, and so the new milestone and estimate terms, many-task changes and series changes) stays **Active only**, as `kindAllowedIn` already rules; in Planned, milestones and estimates are set in the proposal. Deferred and Closed refuse new work as today.
- **Parents and sub-projects.** A parent project still takes no tasks (`NO_TASKS_ON_PARENT`), so import, recurrence, milestones and many-task changes are hidden there. A sub-project behaves like an ordinary project.
- **External partners (D147, D148, D158).** They may be assignees and may be mentioned. They see lessons only in their own projects. They never import, change many tasks, or pass lessons on, because those actions belong to the Project Manager, Deputies, Owner and Sponsors.
- **History.** Every action appears in the task's or project's history, and in the change history where approval is involved.
- **Accessibility (WCAG 2.2 AA).** Every new control has a keyboard path and an accessible name. ◆ is never the only signal: the text "Milestone" goes with it. The import preview is a real table with row headers.
- **Words.** Plain language, in the user guide's style. The exact messages are listed with each feature below; the builder may adjust words that aren't quoted.

## 5. Milestones (D159)

**Data**
- `tasks.is_milestone boolean NOT NULL DEFAULT false`, with these checks:
  - a milestone is top-level: `is_milestone` implies `depth = 0`;
  - it has no planned start of its own: `is_milestone` implies `planned_start IS NULL`.
- `human_proposals.is_milestone boolean NOT NULL DEFAULT false`.

**Behaviour**
- A milestone may not have subtasks. Proposing or adding one is refused: "A milestone has no subtasks. Make it an ordinary task first."
- **Proposing:** "Propose something" (kind action) gains a tick box **This is a milestone** ("A milestone marks a point in the project, such as a hand-over or a go-live. It has a date and no length.").
- **Changing:** `amend_task` gains the term `milestone: true|false`, refused while the task has subtasks.
- **Forecast and critical path:** a milestone is a zero-length task on its due date. It may start after other tasks, and other tasks may start after it. The critical path treats it as a zero-duration node, so its slack is computed normally.
- **Gantt (`ganttLayout.ts`, `Gantt.tsx`):**
  - a ◆ at the date, labelled "◆ Milestone · <title> · <date>";
  - the Bars and List views show "◆ Milestone" in the row;
  - a milestone past its date and not completed shows "Missed" rather than any slack figure (see also correction 27).
- **Project Overview:** "Next milestone: <title>, <date> (in N working days)", or "No milestones". Also "Missed milestones: N", which opens the filtered Work list.
- **Leadership summaries** (Consolidated Spec line 568): "milestones/review dates" now lists the next three milestones and any missed ones, each with its date and state.
- **Work tab:** a filter **Milestones only**.
- **Completing:** a milestone is completed like any task, by its assignee, with evidence when the project requires it.

## 6. Effort estimates (D160)

**Data**
- `tasks.effort_hours numeric(7,2) NULL CHECK (effort_hours > 0 AND effort_hours <= 9999)`.
- The same column on `human_proposals`.
- Subtasks in `proposed_subtasks` jsonb carry `effortHours`.

**Entering an estimate**
- **Input:** a field **Estimate** that accepts "6 h", "6", "1.5 d" or "1.5 days". A day is C129 hours (default 8). Stored in hours; shown as "1.5 d (12 h)".
- **Where:** proposals, the task page (as an `amend_task` term), import (section 7), and duplication (the estimate is copied).

**Totals**
- **On the task page:** "Estimate: 2 d. Subtasks: 1.5 d. Total: 3.5 d". Estimates for cancelled subtasks are excluded.
- **On the project Overview:** "Estimated effort: 42 d open · 18 d done · 6 tasks without an estimate".
- **On the People tab:** a column **Estimated open effort**, the sum of open tasks assigned to that person in this project. Its heading note says: "The total of estimates on their open tasks here. It doesn't show how busy someone is."
- **On the Gantt row label:** the estimate, when set.
- **Shown nowhere:** in any cross-project total per person, any "available", "over" or "capacity" wording, or any colour for a high total.
- **CSV export of tasks:** gains the columns `Milestone` and `Estimate (hours)`.

## 7. Importing tasks (D161)

**The window**
- It runs from `projects.created_at` until `created_at + 24 hours`. A duplicated project and a sub-project get their own window from their own creation. The window is the same whatever state the project is in (Draft included). Imports in Draft wait until the project is Planned or Active to be authorised.
- **New project page** (`web/src/views/Projects.tsx`, New project panel), placed above **Create project**, word for word:
  > **Importing tasks.** You can import tasks from a spreadsheet for 24 hours after you create this project. Imported tasks join the project's proposal and are approved together, in one batch, by the Owner or a Sponsor. After 24 hours, tasks are added only by proposing them one at a time.
- **The same box on the Duplicate project form**, with "after you create this project" replaced by "after the new project is created".
- **Work tab, while the window is open:** a button **Import tasks** and the line "Import closes in 17 h 40 min (at 14:05, 6 Dec)". This is shown only to the Project Manager and Deputies.
- **When the window closes:** the button disappears. The project's history records "The import window closed." when the first page load or the daily job notices it closed. The server refuses a late import: "Importing tasks is open for 24 hours after a project is created. Propose tasks one at a time instead."

**The file**
- **Format and limits:** .xlsx (first sheet) or .csv (UTF-8, comma), at most 2 MB and C130 rows (default 500).
- **Template:** **Download the template** gives an .xlsx with these headings and one example row:

  | Column | Required | Meaning |
  |---|---|---|
  | `Ref` | no | Your own reference for the row, used by "Subtask of" and "Starts after". Unique in the file. |
  | `Task` | yes | The title, up to the existing title limit. |
  | `Description` | no | |
  | `Subtask of` | no | The `Ref` of a top-level task in the same file. Two levels only, as today (`depth` 0–2 counts task, subtask and sub-subtask; follow the current rules for what may nest). |
  | `Assignee email` | yes | |
  | `Due date` | yes | `YYYY-MM-DD` or an Excel date. |
  | `Planned start` | no | Same format. Must not be after the due date. |
  | `Starts after` | no | `Ref`s, separated by `;`. At most C120 (20). No cycles. |
  | `Estimate` | no | As in section 6. |
  | `Milestone` | no | `yes` or empty. A milestone row may not have a planned start, and may not be "Subtask of" or have subtasks. |

- **Parsing:** use a maintained parser with a permissive licence (for example `exceljs`, MIT, for .xlsx; CSV by the same library or a small RFC 4180 reader). Add its licence to `app/assets/licences/` and the notices list, as for Vite in PR 53. Formulas are read as their stored values and never evaluated. Hidden sheets are ignored.

**The preview (nothing is saved until the person confirms)**
- A table of every row, showing the line number, a status of **Ready** or **Needs fixing**, and the reason. The reasons are:
  - "Due date missing"
  - "Not a date: 31/31/2026"
  - "Starts after a Ref that isn't in the file: B7"
  - "These rows start after each other in a circle: 4, 9, 12"
  - "This address is outside your organisation, and external partners aren't allowed"
  - "Planned start is after the due date"
  - "Milestones have no planned start"
  - "Ref used twice: A3"
- **Assignees:**
  - A project member's address is matched to them.
  - Any other eligible address is **Ready (will be invited as Member)**, following D05.
  - An external partner's address is **Ready (will be invited as an external partner)** when C123 is on, and **Needs fixing** when it is off.
- **Summary line:** "48 rows ready, 2 need fixing." The buttons are **Import the 48 ready rows** (the rows needing fixing are left out and listed again afterwards) and **Choose another file**.

**What the import creates**
- **Rows:** one `human_proposals` row (kind `action`) per top-level row, with its subtasks in `proposed_subtasks`. All the proposals share a new `import_batches` row, with these columns:
  - `id`
  - `project_id`
  - `file_name`
  - `row_count`
  - `imported_by`
  - `imported_at`
  - `skipped_rows jsonb`
- **Links:** `starts_after` holds proposal ids within the batch, resolved to task ids when authorised. A row may only start after rows in the same file. Links to existing tasks are made later through ordinary changes.
- **Repeat imports:** allowed while the window is open, each as a new batch.
- **Withdrawing:** the importer, Project Manager or Deputy may withdraw a whole batch before it is authorised ("Withdraw this import"). Single proposals in it may also be withdrawn or corrected as today.

**Authorising the batch**
- The Proposals tab shows "Imported from tasks.xlsx · 48 tasks · by <name>, <date>" with **Review import**. It opens the list in the existing Authorise several view (`AuthoriseSeveral.tsx`), pre-filled with the whole batch. The batch may hold more than `MAX_AUTHORISE_MANY` (100), because an import batch is authorised by batch id, not by a list.
- **The file's values are the terms.** Today a person's proposal stores owner and due date as free text, and the authoriser supplies the assignee and date when authorising. An imported proposal instead stores them structured: new nullable `human_proposals` columns `assignee_id`, `invite_email`, `due_on` (plus `effort_hours`, `is_milestone`, `planned_start`, which exist or are added in sections 5–6). The batch call takes only the batch id. The review view shows the rows read-only.
- **Correcting before approval.** The Project Manager, Owner or a Sponsor corrects a row the existing way ("Correcting a proposal"), which changes the stored terms. Any correction resets approvals already given to the batch: "This import changed after N approvals. It needs approving again." The approver may also **leave out** rows (they stay as pending proposals, to authorise or reject one at a time) and approve the rest.
- **One action**, `POST projects/:id/imports/:batchId/authorise` with `{ leaveOut: proposalId[] }`, authorises every remaining proposal in the batch in a single transaction, ordered so linked rows come after the rows they start after.
- **When the project needs two or three approvals,** each approver approves the batch once, as one `change_requests` batch (one `authorise_proposal` request per proposal sharing a `batch_id`). The tasks are created when the count is met. Each task's history names every approver.
- **When a row can't be authorised** (for example, its assignee's invitation can't be sent): that row stays pending and is listed with its reason. Every row that starts after it, directly or through other rows, also stays pending, listed as "Waits for row 4". The rest are created. This is D140, with links kept whole: no task is ever created with a link silently dropped. When the held row is authorised later, its waiting rows can be authorised with their links.
- Imported tasks then behave like any other task.

## 8. Recurring tasks (D163)

**Data**
- `task_series` with these columns:
  - `id`
  - `project_id`
  - `origin_proposal_id`
  - `title`
  - `description`
  - `assignee_id`
  - `effort_hours`
  - `rule jsonb`
  - `first_due date`
  - `until_on date NULL`
  - `max_count int NULL`
  - `lead_days smallint`
  - `status` (`active` / `stopped` / `finished`)
  - `authorised_by`
  - `authorised_at`
  - `stopped_by`, `stopped_at`, `stop_reason`
- `tasks.series_id uuid NULL REFERENCES task_series`.
- `human_proposals.recurrence jsonb NULL`.

**Rules** (`rule`)
- `{ "every": "week", "weekdays": [1..5] }`: weekly on chosen weekdays.
- `{ "every": "month", "day": 1..28 | "last_working_day" }`.
- `{ "every": "working_days", "n": 1..60 }`: every n working days.
- Exactly one end, shown in words in the form: either **Until** a date, or **For N times**, at most C132 (default 104).
- **Non-working days** come from the organisation's calendar. A due date that lands on a non-working day moves to the working day before it.

**Proposing and authorising**
- "Propose something" (kind action) gains **Repeats** (off by default). Turning it on shows the rule, the end and **Create each copy N working days before it's due** (C131, default 5).
- Recurring tasks can't be milestones, can't have subtasks and can't start after other tasks. This keeps the series simple. Testers may ask for more.
- Authorising the proposal creates the `task_series` row and immediately creates the first copy, if it falls within the lead time.

**Creating the copies**
- A daily job runs as a new pg-boss queue `QUEUES.seriesDaily`, at 02:45 UTC+8 with `retryLimit: 0`, registered like `storageDaily` in `src/worker/schedules.ts`. For each `active` series in an Active or Planned project, it creates every copy whose due date is within `lead_days` working days and that doesn't yet exist.
- Each copy:
  - is inserted through `RecordsService.insertTask`;
  - has `series_id`, the series' assignee and estimate, and `authorised_by` / `authorised_at` from the series;
  - has its history saying "Created from the repeating task '<title>', approved by <name> on <date>".
- A copy is never created twice (unique `(series_id, due_on)`).
- **Who the series authoriser is.** The series keeps the id of the change request that authorised it (`authorised_change_id`), so a copy's history names every approver under a two- or three-approval policy. `authorised_by` on each copy is the approver who completed the count.
- **When the assignee can no longer take tasks** (their role ended, was revoked or is on hold, or they are an external partner and C123 is now off): the job creates no copy, records "Skipped the copy due <date>: <name> can no longer be assigned tasks here" in the series history, and sends the Project Manager and Deputies one bell notification per series per day. The series stays active, so the next copies come once someone changes the assignee with `amend_series`.
- **Missed copies:** while the project is Deferred or Closed, or protective mode is on, nothing is created. When the job runs again, copies whose due date has already passed are **not** made up for. The series history says "Skipped 3 copies while the project was Deferred".
- When the end is reached, the series becomes `finished`.

**Changing a series**
- New change kinds:
  - `amend_series`: assignee, estimate, rule, end, lead days, title or description. Applies to copies not yet created; existing copies are untouched.
  - `stop_series`: needs a reason. No more copies; existing copies stay.
- Both are approved like other changes. The task page of a copy shows **Part of a repeating task: every Monday, until 30 Jun 2027** with a link to the series. The series panel lives on the Work tab, under **Repeating tasks**.

## 9. Changing many tasks at once (D162)

- **Selecting:** the Work tab's list view gains tick boxes and **Change selected (N)**. This is shown to the Project Manager and Deputies, while the project is Active. At most 100 tasks; finished and cancelled tasks can't be ticked.
- **What can change** (one of these per batch):
  - **Assignee**: a member, or an eligible address, which is invited as in D05.
  - **Due date**: set to a date, or move by ± N working days.
  - **Planned start**: set to a date, or move by ± N working days.
  - **Cancel**: each task's subtasks are cancelled with it, as the `cancel_task` "cancel" choice.
- **Reason:** one reason for the whole batch, required.
- **Checking first:** the form checks each task before sending and lists those that will be left out, with the reason. The reasons are:
  - "Has a change waiting already" (because of the one-open-request-per-target index);
  - "Planned start would be after the due date";
  - "Milestones have no planned start";
  - "Finished".
- **Sending:** **Send N changes for approval** writes one `amend_task` or `cancel_task` request per task with a shared `batch_id`, in one transaction, as `RescheduleService.submit` does.
- **Approving:** the existing `POST changes/batch/:batchId/approve` approves them together. Reviews and Needs you show the batch as one row: "Change 12 tasks: due date +5 working days · <reason>".
- **Status is not included.** A task's status is moved by its assignee (user guide chapter 7), and is not an approved term. Testers may ask for a bulk status change.

## 10. @mentions (D164) and lessons learned (D165)

### @mentions

- **Where:** discussion and meeting threads (`discussion_messages`, bodies in `message_versions`). Not in notes, minutes, task descriptions or proposals in v0.1.
- **Typing:** typing `@` in the message box opens a list of the people who can read this thread: the audience members, or everyone in the project when the audience mode is `project`. It is filtered as you type and usable from the keyboard (arrow keys, Enter, Escape).
- **Storage:** a chosen person is stored in the body as `@[Display name](person:<uuid>)`, a token the server validates on save. A plain "@word" that isn't a token is just text.
- **Display:** a token is shown with `PersonName`, so an external partner shows as "Jane Tan · External Partner · partnerco.example".
- **Validation on save:** a token for someone who can't read the thread is refused: "<name> can't see this thread. Add them to its audience first, or remove the mention." At most 20 mentions per message.
- **Notification:**
  - When the message is published, each person mentioned, except the author, gets a bell notification of a new kind `mentioned`: "<author> mentioned you in '<thread title>'", linking to the message.
  - It also goes into their action-item email according to their email preferences (`summaries.ts`: `triggerSummary`, `linkFor`, `emailLine`).
  - **Editing** a message notifies only the people newly mentioned.
  - **Hidden or deleted** messages send nothing more.
- **Searching for mentions:** Notifications has a filter **Mentions**.
- **Not in v0.1:** @everyone and @role.

### Lessons learned

**Data:** `lessons` with these columns:
- `id`
- `project_id`
- `kind` (`repeat` / `avoid`)
- `text` (1–2000)
- `link_kind` (`task` / `risk` / `decision` / NULL) and `link_id`
- `added_by`, `added_at`
- `edited_at`
- `deleted_at`, `deleted_by`
- `passed_on_by`, `passed_on_at` (NULL unless passed on)
- `stage_template_id` (the project's type at the time it was passed on)

**Recording and editing**
- **Where:** a new **Lessons** section on the project Overview, under its own heading.
- **Who and when:** anyone with a role may add a lesson while the project is Planned, Active or Deferred, or while it is being closed. Authors edit or delete their own; the Project Manager and Deputies may delete any, with a reason.
- **After closing:** lessons can be added and edited for 30 days. After that they are read-only. Archive keeps them.

**At closure**
- `Closing.tsx` gains a step **Lessons learned**, before the outcome is confirmed:
  > What should the next project repeat, and what should it avoid? You can skip this, but lessons help whoever runs the next project like this one.
- It lists the lessons so far, with **Add a lesson**, and has **Continue without lessons** (recorded in history as "Closed without lessons").

**Passing lessons on**
- **Who and how:** the Project Manager, Owner or a Sponsor may tick lessons and choose **Pass on to future projects**, with the confirmation: "These lessons will be shown, with this project's name, to anyone who creates a project of the type '<type>'. Don't pass on anything confidential."
- **Withdrawing:** passing a lesson on can be undone by the same roles.
- **Who can't:** external partners can't pass lessons on.
- **On the New project page:** when a type is chosen, a box **Lessons from earlier <type> projects** shows up to 10 passed-on lessons, newest first. Each shows its kind, its text and "from <project name>, closed <month year>", with **Show all (N)**. The box shows nothing else of the source project: no links and no people.

## 11. Day-one corrections (D166)

Each item from `docs/user-guide/build/differences.md` and what changes. "App" means the app is fixed and the guide is updated to match. "Docs" means the app is kept and the guide, Product Summary, Permission Matrix or Consolidated Spec is changed to say what the app does. After this work, `differences.md` is emptied, keeping a line that points to D166.

| # | Item | Change |
|---|---|---|
| 1 | No idle timeout or warning | **App**: 30-minute idle timeout (D67), with a warning 2 minutes before ("You'll be signed out in 2 minutes. Stay signed in"). The 12-hour maximum is kept. When the session ends, any action leads to the sign-in page with "Your session ended. Sign in again to carry on." and returns to the same page afterwards. Unsaved form text is not kept in v0.1; the guide says so. |
| 2 | Sign-in settings fixed in code | **Docs**: they stay fixed for v0.1. The spec notes the Administrator setting is deferred. |
| 3 | Settings hub promises things that don't exist | **App**: box text says only what the pages hold. |
| 4 | Lockout never stated | **Docs**: deliberate; already explained. No change. |
| 5 | "Expires in seven days" | **App**: uses the project's setting ("It expires in N days"), in both places (`ProjectPage.tsx`, `ProjectAccessPanels.tsx`). |
| 6 | Revoking invitations | **Docs** follow the app. |
| 7 | Missing-role flag only in Active | **Docs** follow the app. |
| 8 | Seven-person count | **Docs** follow the app. |
| 9 | Delegated closure | **Docs**: the Permission Matrix gets D72. |
| 10 | Planned → Active | **Docs** follow the app. |
| 11 | "a approves" | **App**: hint reads "a opens Authorise, r rejects". **r** opens the reject form with its reason field instead of rejecting at once. |
| 12 | Any assignee moves their own task | **Docs** follow the app. |
| 13 | Buttons shown, then refused | **App**: proposal buttons, evidence buttons and New project are shown only to people the server allows, using the same permission data the page already loads. |
| 14 | "Approve all" only on the PM's tab | **App**: see 31. |
| 15 | Questions | **Docs** follow the app. |
| 16 | Risks | **App**: the review date is marked required when accepting. **Docs**: no evidence attachment on resolving in v0.1. |
| 17 | Refused page shows Home silently | **App**: Home shows "You can't open that page. Ask the project's Project Manager if you need it." |
| 18 | Leadership card fields shown to everyone | **App**: shown only to Leadership holders. |
| 19 | Colour scheme on My profile | **Docs** follow the app. |
| 20 | Home lists current projects only | **Docs** follow the app. |
| 21 | Deputy's AI meter | **Docs** follow the app. |
| 22 | Email provider set at installation | **Docs** follow the app. |
| 23 | Fallback AI models per project | **Docs** follow the app. |
| 24 | Analytics drill-down | **Docs** and a known-issues line. |
| 25 | Reviews leaves out a Member's waiting proposal; "Change a task" row has no task name | **App**: both fixed. |
| 26 | Analysis status while AI spending is not set up | **App**: "Blocked: AI spending is not set up." |
| 27 | Overdue task "Can slip 30 working days" | **App**: an overdue task shows "Overdue by N working days" and no slack. |
| 28 | "With attention flags 0" | **App**: label reads "Missing roles, escalations or deadline reviews: 0". |
| 29 | Feedback offered on human versions | **App**: shown only on AI-written versions. |
| 30 | "Reported." wording | **App**: says who was actually told. |
| 31 | Owner's "Review a deadline" link is refused | **App**: Owners and Sponsors can open the Deadline review tab to approve, including **Approve all**. Preparing a review stays with the Project Manager and Deputies. |
| 32 | New proposals missing from Reviews and Needs you | **App**: pending proposals appear in Reviews and Needs you for the Owner and Sponsors. Import batches and many-task batches appear as one row each. |
| 33 | "Questions for me" described wrongly | **App**: description reads "Questions you asked that now have an answer for you to confirm". |
| 34 | Needs you shows oldest, not most urgent | **App**: Home's five are the most urgent (Overdue, then Review and decisions, then Blocked, then Due soon), oldest first within each group. |

## 12. Configuration

| No. | Setting | Default | Who changes it |
|---|---|---|---|
| C129 | Hours in a working day, for estimates | 8 (1–24) | Enterprise Administrator |
| C130 | Most rows in one task import | 500 (1–2000) | Enterprise Administrator |
| C131 | Working days before its due date that a repeating task's copy is created | 5 (0–30), per series | Whoever proposes the series |
| C132 | Most copies in one repeating task | 104 | Fixed in v0.1 |

C125–C128 are taken already (sign-in connections and others), so these start at C129.

## 13. How the work is split (four parallel sessions)

**Sequencing.** All four start from `main` after the D158 rename PR is merged, because it touches about 90 files across the web views and documents.

| Stream | Scope | Decisions | Migrations reserved | Main areas |
|---|---|---|---|---|
| 1 Day-one corrections | Section 11 | D166 | `0054` (only if the idle timeout needs a column) | `auth/`, `web/views/Review.tsx`, `Home`, `Settings`, `DeadlineReview.tsx`, `Gantt` labels, docs |
| 2 Task features | Sections 5–9, built in this order: milestones, estimates, import, many-task changes, recurring | D159–D163 | `0055`–`0059` | `records/`, `changes/`, `forecast/`, `projects/` (New project, Duplicate), `worker/`, `web/views/Work…`, `Gantt`, `AuthoriseSeveral`, docs chapters 5, 7–9, 14 |
| 3 @mentions | Section 10 (mentions) | D164 | `0060` | `discussion/`, `notifications/`, `web/views/Thread…`, `Notifications.tsx`, docs chapters 12, 21 |
| 4 Lessons learned | Section 10 (lessons) | D165 | `0061` | `projects/`, `changes/closure*`, `web/views/Closing.tsx`, the Overview, the New project panel, docs chapters 5, 19 |

**Rules for running in parallel**
- **Migrations:** each stream uses only its reserved numbers. The runner applies any not yet applied, in order, so streams may merge in any order. `migrate.test.ts` lists migration names: expect a one-line merge conflict there and keep every line.
- **Overlap between streams 2 and 4** is the New project panel in `Projects.tsx`: stream 2 adds the import notice and stream 4 adds the lessons box. Stream 4 puts its box in a separate component (`NewProjectLessons.tsx`) and adds only one line to `Projects.tsx`.
- **Overlap between streams 1 and 2** is the Gantt slack label (item 27). Stream 1 owns item 27. Stream 2's "Missed" label for milestones builds on whichever merges first.
- **Shared files:** the decision register, the Configuration Catalogue, `v0.1-known-issues.md` (and its web copy) and the user guide index are shared. Each stream adds its own rows only, so conflicts are additive.
- **Each stream** is its own branch and PR, with its own tests (server node:test, web `npm test`, build) and a full CI run. A stream merges only with the Product Owner's yes.

**After all four merge:** one pass of the browser matrix and accessibility checks (`tests/browsers`, `tests/a11y`) over the new screens. Then rc.1 continues as in the 11b runbook.

## 14. Testing (what each stream must prove)

- **Milestones:**
  - can't have subtasks or a planned start;
  - critical path through a milestone;
  - ◆ plus text on all three views;
  - "Missed" when past and open.
- **Estimates:**
  - parsing "1.5 d" with C129 = 7.5;
  - totals exclude cancelled work;
  - no cross-project per-person total anywhere (grep test on the views).
- **Import:**
  - the window boundary at exactly 24 h, using the server's clock;
  - every preview reason;
  - a circular "Starts after";
  - external addresses with C123 on and off;
  - Draft import authorised after Planned;
  - a batch over 100 rows authorised in one action;
  - two-approval policy;
  - one failing row leaves the rest created;
  - formulas not evaluated;
  - the 2 MB and C130 limits.
- **Many-task changes:**
  - tasks with an open request are skipped and listed;
  - one batch approval creates every change;
  - cancel cascades to subtasks;
  - limit of 100;
  - refused for Members.
- **Recurring tasks:**
  - each rule type;
  - non-working-day shift;
  - lead days;
  - no duplicates when the job runs twice;
  - no catch-up after Deferred;
  - `amend_series` changes only future copies;
  - `stop_series`;
  - protective mode;
  - the end condition sets `finished`.
- **@mentions:**
  - token validation;
  - a mention of a non-reader is refused;
  - an external partner is mentioned and labelled;
  - an edit notifies only new mentions;
  - the email line;
  - keyboard selection in the list.
- **Lessons learned:**
  - who may add, edit and delete;
  - the 30-day edit limit after closing;
  - the closure step can be skipped and is recorded;
  - passing on and withdrawing;
  - the New project box shows only passed-on lessons of the same type, and no links or people;
  - external partners can't pass on.
- **Corrections:** a test per App item where the behaviour is testable (1, 5, 11, 13, 17, 25, 27, 31, 32, 34).

## 15. Documents to update

- **User guide:** chapters 5, 7, 8, 9, 12, 14, 19, 21 and 24, the quick starts, the glossary, and "rules you will meet". Regenerate `Kainow-User-Guide.pdf` and the screenshots that change.
- **Specifications:**
  - the Consolidated Spec (register D159–D166);
  - the Product Summary (section 15, "Outside V1.0", loses milestones, import and so on, where they were implied);
  - the Configuration Catalogue (C129–C132);
  - the Permission Matrix (import, change many, pass on lessons);
  - the Invitation rules (import invites).
- **Release:** `v0.1-known-issues.md` (both copies): anything left as Docs in section 11 that a tester might trip on.

## 16. Left to the builders

- Exact layout of new controls, within the existing design system.
- The exact parser library, subject to its licence and an audit with no high-severity advisories.
- Index choices and query shapes, subject to the existing speed aims. Import of 500 rows must finish authorising in under 10 s on the load-test machine.
- Wording that isn't quoted here, in the guide's style.

## 17. Calls made by the designer (for the Product Owner to check)

1. Changes to approved tasks stay Active-only, as today; in Planned, milestones and estimates go in the proposal (section 4).
2. An import's values are final terms; approvers correct rows the existing way or leave rows out, and any correction resets the batch's approvals (section 7).
3. A row that starts after a held row is held with it, never created with its link dropped (section 7).
4. A repeating task whose assignee can no longer take tasks skips its copy and tells the Project Manager; the series isn't stopped (section 8).
5. Changing an estimate needs approval like other task terms (D160).
6. Lessons can be added and edited for 30 days after closing (section 10).
7. Bulk status changes are left out: status belongs to the assignee (section 9).
8. Mentions only in discussion and meeting threads for v0.1 (section 10).
9. App or documents, for each of the 34 day-one items (section 11).
10. Settings numbered C129–C132, because C125–C128 are taken.
