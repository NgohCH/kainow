# Sub-projects (11a.3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A parent project holds sub-projects that share its Owner, Sponsor and Project Manager. Each sub-project has its own members and walls. The parent defines shared items that reach every sub-project, and it shows their combined progress.

**Architecture:**
- Each sub-project is a real `projects` row with `parent_id`, so every existing project path keeps working for it.
- The shared leadership holds real memberships in each sub-project, marked `from_parent`. They change only from the parent, in one transaction.
- A shared item is a `shared_items` row on the parent. Every sub-project has a task copy linked by `tasks.shared_item_id`. Changes to the common part fan out through a new job queue, per sub-project, with progress recorded.
- A sub-project member reaches the parent only through a narrow "child member" context, which allows three actions.

**Tech Stack:** NestJS/TypeScript API (`app/src`), PostgreSQL 16 migrations (`app/migrations`), pg-boss worker, React 19 web (`app/web/src`, no CSS framework), node:test, Playwright audit and smoke scripts.

**Spec:** `docs/superpowers/specs/2026-11-26-v1-sub-projects-11a3-design.md` (approved 26 November 2026). The Gantt chart (11a.4) is a separate plan that comes after this one.

**Code map:** `.superpowers/sdd/2026-11-26-v1-sub-projects-11a3/code-map.md` (git-ignored). It lists files, line numbers, helpers and test patterns for every area below. Read the sections your task names.

## Global Constraints

- **Walls.** No permission, audience or lifecycle rule becomes wider for an ordinary project. A member of one sub-project never sees anything of another, not even its name, on any read path.
- **Approvals.** Every date and status change keeps today's approvals. The only new approval-free action is the first assignee of a shared copy, given by the sub-project lead or the Project Manager (PO decision, 26 Nov 2026).
- **Replies.** A reply in the parent's announcements is seen only by the shared leadership and the replier's own sub-project (PO decision, 26 Nov 2026).
- **Limits.** One level of nesting only. At most 300 sub-projects per parent (C118) and 500 live shared items per parent (C119).
- **Migrations.** Numbered from 0042, one per task as named. Any new column that can hold typed text uses the `[credential removed]` length pattern and is registered in `src/quarantine/registry.ts`.
- **New task queries** use `liveRecordSql` / `unheldRecordSql` (`src/history/deleted-sql.ts`).
- **Leadership changes** across sub-projects happen in one transaction. Shared-item changes go per sub-project through the queue, each sub-project all or nothing.
- **Content rules.**
  - No real organisation name or domain anywhere. Dummy data uses "Example Organisation" and `example.org`.
  - Colour is never the only signal. No sideways page scroll at 375 px. Text contrast at least 4.5:1, edges at least 3:1, in every scheme, Light and Dark.
  - Dates in UTC+8. Every existing `#/…` address keeps working.
- **Records.** Decision D144. Catalogue C118 and C119. 11a.4 takes D145. Check main again before merging.
- **Server tests:** `cd app && npx tsc -p tsconfig.json && node --test --test-concurrency=1 dist/<path>.test.js`
  - Use `KAINOW_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/kainow_test_sp11` and `KAINOW_TEST_PG_DOCKER=kainow-testdb`.
  - One test process at a time. Never another session's database.
  - Before a full or worker test run, drop any leftover `pgboss` schema.
- **Web tests:** `cd app/web && npm test && npm run build`.
- **Browser checks:** Playwright headless against the builder's own API on port 3417, no stubbed replies. Never the browser pane, and never the demo on :3410.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Writing:** documents and screen text are in plain language for a non-technical Product Owner.

## Review Focus

1. **Sibling leak through a shared path.** A member of Programme A who searches, opens Home, reads a digest, exports or asks the AI must never meet Programme B's name, tasks, evidence or replies. Task 3 owns the sibling-wall suite, and every later task adds its surface to it.
2. **Leadership removed on the parent while a sub-project is mid-change.** Revocation must reach every sub-project in the same transaction, so no sub-project keeps a removed leader. Task 2 owns this test.
3. **An unassigned shared copy reaching code that assumes an assignee:** boards, My tasks, digests, reminders, exports, the task page. Each must show "Not assigned" and not fail. Task 4 owns this test.
4. **A fan-out interrupted part-way.** For example, a sub-project with a required-role vacancy refuses. The parent must show "Applied to n of m", name the refusing sub-project and retry it when it clears, with no duplicate copies. Task 4 owns this test.
5. **A parent with 300 sub-projects.** The Projects list, `/dashboard/me` and search must not load each project one query at a time. Task 3 owns the query-count test, and Task 9 owns the timed load.

---

### Task 1: Parent projects and sub-projects (server)

**Files:**
- Create: `app/migrations/0042_sub_projects.sql`, `app/src/projects/sub-projects.service.ts`, `app/src/projects/sub-projects.controller.ts`, `app/src/projects/sub-projects.http.test.ts`
- Modify:
  - `app/src/projects/projects.service.ts` (create, render, transition, archive)
  - `app/src/projects/lifecycle.ts`
  - `app/src/projects/membership.ts` (`requiredRolesCheck`)
  - `app/src/projects/matrix.ts` and `matrix.test.ts`
  - `app/src/app.module.ts`

**Interfaces:**
- Produces:
  - Columns: `projects.is_parent boolean NOT NULL DEFAULT false` and `projects.parent_id uuid NULL REFERENCES projects(id)`.
    - CHECK: not both a parent and a child.
    - Unique index: `(parent_id, lower(name)) WHERE parent_id IS NOT NULL`.
  - `requiredRolesCheck(rows, today, mode, opts?: { parent?: boolean })`: with `parent: true` the Member clause is skipped.
  - Matrix action `subproject.create` (pm, states planned and active).
  - `POST /projects` accepts `isParent?: boolean`.
  - `POST /projects/:id/sub-projects {name, purpose?}` returns 201 `{id}`.
  - `GET /projects/:id` gains `isParent`, `parent: {id, name} | null` and `subProjectCount`.
  - `SubProjectsService.create(user, parentId, input)`, which copies the parent's stages (starting in the first), holidays, required approvals, notification and output settings, the same way `DuplicateService.write` does (code map §1).
  - `ProjectsService.transitionWithin(c, ctx, request, user, at)`: the old body of `transition`, reusable for cascades.

- [ ] **Step 1: Write the failing tests** in `sub-projects.http.test.ts`, using `startTestApp`, `seedUser` and `seedProject` (code map §1, Test pattern):
  - `a parent becomes Planned with only its leadership (no Member)`.
  - `an ordinary project still needs a Member who is not the Project Manager`.
  - `only the parent's PM creates a sub-project, only while the parent is Planned or Active (403 / 409 otherwise)`.
  - `a sub-project copies stages, holidays, required approvals, notification and output settings`.
  - `a sub-project name is unique per parent ignoring case (409 NAME_TAKEN)`.
  - `a sub-project cannot be made a parent, and a parent cannot be given a parent (400 ONE_LEVEL)`.
  - `the 301st sub-project is refused (409 TOO_MANY_SUB_PROJECTS)`.
  - `deferring the parent defers each Active sub-project with the parent's reason in its own project_transitions; Draft and Planned ones keep their state`.
  - `a sub-project cannot move forward while its parent is Deferred (409 PARENT_DEFERRED)`.
  - `resuming the parent resumes no sub-project`.
  - `the parent cannot close while a sub-project is Draft, Planned or Active (409 SUB_PROJECTS_OPEN)`.
  - `archiving is refused while any sub-project is not Closed; archiving a parent archives every sub-project`.
  - `isParent cannot be changed by edit`.
- [ ] **Step 2:** Run the tests and confirm they fail.
- [ ] **Step 3: Implement.**
  - Migration 0042 holds the columns, CHECK and index above.
  - Thread `{parent: project.is_parent}` through every caller of `requiredRolesCheck` (code map §1 lists them).
  - Put the parent rules in `transition`, using `transitionWithin` per sub-project inside the parent's transaction, with every sub-project's row locked.
  - Error codes: `TOO_MANY_SUB_PROJECTS` 409, `ONE_LEVEL` 400, `PARENT_DEFERRED` 409, `SUB_PROJECTS_OPEN` 409, `NAME_TAKEN` 409.
  - Add `subproject.create` to `matrix.test.ts`.
- [ ] **Step 4:** Run the new file, `projects/*.test.js`, `lifecycle.test.js` and `matrix.test.js`, and confirm they pass.
- [ ] **Step 5:** Commit: `feat(projects): parent projects and sub-projects (D144)`.

### Task 2: Shared leadership and the sub-project lead (server)

**Files:**
- Create: `app/migrations/0043_shared_leadership.sql`, `app/src/projects/shared-leadership.ts`, `app/src/projects/shared-leadership.http.test.ts`
- Modify:
  - `app/src/projects/memberships.service.ts`
  - `app/src/projects/invitations.service.ts`
  - `app/src/projects/sub-projects.service.ts`
  - `app/src/projects/access.service.ts` and `access-sql.ts`
  - `app/src/projects/membership.ts` (`separationCheck` use)
  - `app/src/projects/grants.service.ts`

**Interfaces:**
- Produces:
  - Columns: `memberships.from_parent uuid NULL REFERENCES memberships(id)` (the parent membership this copy follows) and `memberships.is_lead boolean NOT NULL DEFAULT false`.
    - Partial unique index: one lead per project.
    - CHECK: a lead is `deputy_pm` and `from_parent IS NULL`.
  - `syncLeadership(c, parentId, actorId, reason, at): Promise<void>`: makes every sub-project's `from_parent` copies match the parent's pm, owner, sponsor and deputy_pm memberships (dates, revocation, hold), writing `membership_events` per sub-project.
    - Called inside the same transaction by every membership change on a parent (appoint, accept, extend, dates, revoke, hold, restore, handover).
    - Called by `SubProjectsService.create`.
  - Refusal `MANAGED_FROM_PARENT` 409: any membership change in a sub-project on a `from_parent` row.
  - `POST /projects/:id/sub-projects/:subId/lead {membershipId | null}`: the parent's PM only. The membership must be an active local `deputy_pm` of that sub-project.
  - `effectiveLead(ctx)`: the lead's user, or the parent's PM when there is none. `ProjectContext` gains `parentId` and `leadUserId`.
  - **Grant inheritance.** In `ProjectAccess.load`, `visibleProjectIds` and `grantGivesAccessSql`, an approved Audit or Oversight grant on a parent gives the same access to each of its sub-projects. A grant on a sub-project gives access to that one only.
  - **Separation.** `checkMembershipsAfter` on a parent also runs `separationCheck` per sub-project with the leadership's new rows. It refuses with `SEPARATION_IN_SUB_PROJECT` 409, naming the count of sub-projects affected; the names are visible to the leadership anyway.

- [ ] **Step 1: Write the failing tests:**
  - `appointing a parent's Owner gives the same Owner membership in every sub-project in one transaction`.
  - `revoking the parent's PM revokes it in all 3 sub-projects; a failure in one rolls back all (fault injected through a deferred trigger in the test)`.
  - `a from_parent membership cannot be revoked, extended or held inside a sub-project (409 MANAGED_FROM_PARENT)`.
  - `a new sub-project starts with the leadership`.
  - `a parent Audit grant opens every sub-project read-only; a sub-project grant opens only that one`.
  - `only the parent's PM marks the lead; the lead must be a local Deputy`.
  - `effectiveLead falls back to the parent's PM`.
  - `combining PM and Owner on the parent is refused while a sub-project has 7 or more people`.
- [ ] **Step 2:** Run the tests and confirm they fail.
- [ ] **Step 3: Implement** with `MembershipsService.insertAppointment` and the private helpers. Lock every sub-project's project row in the parent's transaction.
- [ ] **Step 4:** Run the new file plus `projects/*.http.test.js`, and confirm they pass.
- [ ] **Step 5:** Commit: `feat(projects): leadership shared from the parent; sub-project lead`.

### Task 3: The walls: child-member access and the sibling-wall suite (server)

**Files:**
- Create: `app/src/projects/sub-project-walls.http.test.ts`
- Modify:
  - `app/src/projects/access.service.ts`
  - `app/src/projects/matrix.ts`
  - `app/src/projects/projects.service.ts` (`list` batched)
  - `app/src/search/*` (`readable` batched)
  - `app/src/dashboards/personal.service.ts`
  - `app/src/analytics/scope.ts`
  - leadership project ids (code map §6)

**Interfaces:**
- Produces:
  - `ProjectAccess.load` returns a context with `childMemberOf: string[]` (the sub-project ids through which the user reaches a parent) and `roles: []` when the user's only link to a parent is an active membership in one of its sub-projects.
  - `CHILD_MEMBER_ACTIONS = ['parent.view', 'announcement.read', 'announcement.reply']`. `authorize` allows only these for such a context; anything else gets 404, as today.
  - `GET /projects/:id` for a child member returns only `{id, name, isParent, status}` and the shared items' common part (Task 4 fills that in).
  - `visibleProjectIds` includes a parent for its sub-projects' members. Callers that list content keep filtering on `canReadContent`, which stays false for a child member.
  - `ProjectsService.list` and `SearchService.readable` load contexts in one batch (`buildProjectContext` / `loadProjectContexts` pattern).
  - Analytics and leadership counts treat the parent as a grouping: units of work are sub-projects and ordinary projects, and a parent is not counted as a project.

- [ ] **Step 1: Write the failing tests.**
  - **Sibling-wall suite.** Seed a parent with sub-projects A and B, a marker word per item and a Member of A. For each surface, first show the marker in B to B's member, then assert A's member never sees it. Surfaces: `GET /projects`, `GET /projects/:id` (404 for B), search, `/dashboard/me` (Home, My tasks, Needs you, Reviews, menu list), the records list, the task page, history, digest content (built directly), CSV export, AI material.
  - `a child member reads the parent's name and nothing else of it (no members, no settings, no sub-project names)`.
  - `GET /projects for a leader of a parent with 50 sub-projects runs a bounded number of queries` (counter as in Task 1 of 11a.2: `dashboards` query-count test).
  - `analytics project counts do not count a parent`.
- [ ] **Step 2:** Run the tests and confirm they fail.
- [ ] **Step 3:** Implement. Keep `canReadContent` false for child-member contexts.
- [ ] **Step 4:** Run the new file plus `dashboards/leaks.http.test.js`, `history/leaks.http.test.js`, `projects/scoping.http.test.js` and `search/*.http.test.js`, and confirm they pass.
- [ ] **Step 5:** Commit: `feat(projects): walls between sub-projects; child members reach only the parent's name`.

### Task 4: Shared items and their copies (server)

**Files:**
- Create:
  - `app/migrations/0044_shared_items.sql`
  - `app/src/shared-items/shared-items.service.ts`, `shared-items.controller.ts`, `fan-out.ts`, `fan-out.worker.ts`
  - `app/src/shared-items/shared-items.http.test.ts` and `fan-out.test.ts`
- Modify:
  - `app/src/records/records.service.ts` (createFrom branch; `taskViews` LEFT JOIN)
  - `app/src/changes/handlers.ts`, `task-handlers.ts` and `rules.ts`
  - every `JOIN users u ON u.id = t.assignee_id` (grep; code map §11.1)
  - `app/src/worker/registrations.ts` and `queues.ts`
  - `app/src/quarantine/registry.ts`
  - `app/src/projects/sub-projects.service.ts` (new and Draft→Planned sub-projects receive items)

**Interfaces:**
- Produces:
  - `shared_items`: id, parent_id, title, description, due_on, stage_id NULL, removed_at, removed_reason, origin_proposal_id, authorised_by, authorised_at.
  - `tasks.shared_item_id uuid NULL` and `tasks.own_dates boolean NOT NULL DEFAULT false`.
  - `tasks.assignee_id` loses NOT NULL, with CHECK `assignee_id IS NOT NULL OR (shared_item_id IS NOT NULL AND status = 'not_started')`.
  - Unique `(project_id, shared_item_id)`.
  - `shared_item_fanouts`: id, shared_item_id, change kind, sub_project_id, state `pending | applied | refused`, reason, attempts, updated_at.
  - New `task_events` kinds `assigned` and `shared_changed`.
  - New `change_requests` kinds `amend_shared_item`, `remove_shared_item` and `set_own_dates`, with target kind `shared_item`. The CHECKs are rebuilt as 0031 did.
  - **On a parent**, `POST /projects/:id/proposals {kind:'action'}` makes a shared-item proposal. When it is authorised (`createFrom` parent branch, no assignee):
    - a `shared_items` row is inserted;
    - one `pending` fan-out row is created per Planned or Active sub-project;
    - a job is queued.
  - **Fan-out job:** per sub-project, one transaction that inserts or updates the copy.
    - Copy terms: title, description, due date unless `own_dates`, and stage.
    - Removal cancels copies that are not Completed, with the reason.
    - A sub-project that refuses (`MISSING_ACCOUNTABILITY`, Deferred, Closed) is marked `refused` with the reason and retried when it changes state or its memberships change.
  - `GET /projects/:id/shared-items` returns items with progress `{applied, refused:[{subProjectId, name, reason}], pending}` (sub-project names only for the leadership).
  - `POST /records/tasks/:id/assign {assigneeId | inviteEmail}`: only when `assignee_id IS NULL`, by the effective lead or the parent's PM. It records an `assigned` event and needs no approval. Later changes stay `amend_task`.
  - `set_own_dates` on a copy is approved by the sub-project's Owner or Sponsor and sets `own_dates`. A later parent date change skips that copy and lists it on the parent as "Own dates: review".
  - A child member's `GET /projects/:parentId` includes the shared items' common part.

- [ ] **Step 1: Write the failing tests:**
  - `authorising a shared item on a parent creates one unassigned copy per Planned or Active sub-project, none in Draft`.
  - `a Draft sub-project that moves to Planned receives every live shared item`.
  - `a sub-project created later receives every live shared item at its current common part`.
  - `amending the common part updates every copy except Completed, Cancelled and own-dates ones; each copy's history shows shared_changed`.
  - `removing cancels copies not Completed, with the reason`.
  - `a sub-project missing an Owner is refused, named with its reason, and receives the item when the vacancy clears; no duplicate copy`.
  - `the lead assigns the first assignee without approval; a second change needs amend_task`.
  - `an unassigned copy cannot be started (409 NOT_ASSIGNED) and shows "Not assigned" in the records list, My tasks, task page, digest and CSV export without error`.
  - `own dates survive a parent date change and are listed for review`.
  - `the 501st live shared item is refused (409 TOO_MANY_SHARED_ITEMS)`.
  - **Pure tests** in `fan-out.test.ts`: the plan of changes per copy state.
- [ ] **Step 2:** Run the tests and confirm they fail.
- [ ] **Step 3:** Implement. Follow the storage outbox pattern for the queue (code map §7). Change every assignee INNER JOIN to LEFT JOIN, so it reads as "Not assigned".
- [ ] **Step 4:** Run the new files plus `records/*.http.test.js`, `changes/*.http.test.js`, `digests/*.test.js`, `exports*.test.js` and the sibling-wall suite extended with shared-item copies. Confirm they pass.
- [ ] **Step 5:** Commit: `feat(shared-items): items shared from a parent to every sub-project`.

### Task 5: Evidence on tasks (server)

**Files:**
- Create: `app/migrations/0045_task_evidence.sql`, `app/src/records/evidence.service.ts`, `app/src/records/evidence.http.test.ts`
- Modify:
  - `app/src/records/records.controller.ts` and `records.service.ts` (`getTask`)
  - `app/src/projects/matrix.ts` and its test
  - `app/src/notes/*` (import path)
  - `app/src/assist/material.ts`
  - the search view migration
  - `app/src/quarantine/registry.ts`

**Interfaces:**
- Produces:
  - `task_evidence`: id, task_id, source_version_id NULL, output_id NULL, added_by, added_at, removed_at, removed_by. Exactly one target.
  - `sources.kind` gains `'evidence'`, with the CHECK, the `sources_default_audience` trigger and `listedSourceSql` widened.
  - Matrix action `evidence.add`: the task's assignee, pm, deputy_pm, owner and sponsor, in active.
  - `POST /records/tasks/:id/evidence {sourceVersionId | outputId}` and `POST /records/tasks/:id/evidence/upload` (multipart, today's formats and 10 MiB limit, credential check).
  - `POST /records/tasks/:id/evidence/:evidenceId/remove`.
  - `getTask` returns `evidence: [{id, label | null, readable: boolean}]`. An unreadable line has `label: null` and shows "Evidence you cannot open".
  - `evidenceCount(taskIds)` for the grid.

- [ ] **Step 1: Write the failing tests:**
  - `a Member assignee uploads evidence; it becomes an Evidence source readable by the sub-project's participants`.
  - `that Member still cannot import an ordinary note (403)`.
  - `a line pointing at a restricted source shows only "Evidence you cannot open" to a reader outside its audience`.
  - `removal is recorded and the source is kept`.
  - `a credential in an uploaded file is held as today`.
  - Extend the sibling-wall suite: A's member never sees B's evidence or its count.
- [ ] **Step 2:** Run the tests and confirm they fail.
- [ ] **Step 3:** Implement through the existing import path.
- [ ] **Step 4:** Run the new file plus `notes/*.http.test.js`, `assist/*.http.test.js` and the sibling-wall suite, and confirm they pass.
- [ ] **Step 5:** Commit: `feat(records): evidence on tasks`.

### Task 6: Announcements space on the parent (server)

**Files:**
- Create: `app/migrations/0046_announcements.sql`, `app/src/discussion/announcements.http.test.ts`
- Modify:
  - `app/src/discussion/*` (thread create, post, `messageViews`)
  - `app/src/discussion/audience.ts`
  - the search view
  - `app/src/assist/material.ts`
  - the passage index
  - `app/src/analysis/*` (a parent's proposals become shared-item proposals)

**Interfaces:**
- Produces:
  - `discussion_messages.reply_scope_project_id uuid NULL`: set to the replier's sub-project when a child member replies on a parent.
  - A message with a scope is visible only to the parent's leadership and to that sub-project's active members, in `messageViews`, search, AI material and passages.
  - `audiences.mode` gains `'parent_wide'`, readable by the leadership and every active member of every open sub-project. It is used only by threads on a parent.
  - New threads on a parent: leadership only (`announcement.post`: pm, deputy_pm, owner and sponsor of the parent).
  - Replies: leadership, or child members through `announcement.reply`.

- [ ] **Step 1: Write the failing tests:**
  - `a Member of A reads the leadership's post and replies`.
  - `a Member of B never sees A's reply, its author or its existence (thread reply count included)`.
  - `the leadership sees every reply, labelled with the sub-project`.
  - `a child member cannot start a thread (403)`.
  - `search and AI answers on B never return A's reply`.
  - `AI analysis of the parent's space proposes shared items, never sub-project tasks`.
- [ ] **Step 2:** Run the tests and confirm they fail.
- [ ] **Step 3:** Implement. Make the scope filter one SQL twin used by every reader.
- [ ] **Step 4:** Run the new file plus `discussion/*.http.test.js`, `search/*`, `assist/*` and the sibling-wall suite, and confirm they pass.
- [ ] **Step 5:** Commit: `feat(discussion): announcements on a parent; replies stay within a sub-project`.

### Task 7: Combined views, exports, digests and reviews (server)

**Files:**
- Create: `app/src/projects/parent-views.service.ts`, `parent-views.controller.ts`, `parent-views.ts` (pure sorting and paging), `parent-views.test.ts`, `parent-views.http.test.ts`
- Modify:
  - `app/src/outputs/*` (exports, status report)
  - `app/src/digests/*`
  - `app/src/dashboards/personal.service.ts` (reviews and Needs you grouped under the parent)

**Interfaces:**
- Produces:
  - `GET /projects/:id/grid?page=&sort=name|progress|overdue|blocked|dueSoon|activity&dir=asc|desc&states=&statuses=` returns `{subProjects:[{id,name,state,progress,overdue,blocked,dueSoon,lastActivity}] (10 per page), page, pages, rows:[{sharedItemId,title,stage,due,cells:[{subProjectId,taskId,status,labels,evidenceCount}]}], local:[{subProjectId,counts}]}`.
    - Default sort: overdue descending, then name.
    - Leadership only.
  - `GET /projects/:id/sub-projects` (same sort and paging, plus lead and vacancy) and `GET /projects/:id/overview` (totals; budget and resources for the leadership only).
  - CSV exports `grid` and `sub-projects` under D106 roles. A Status report output across sub-projects. No evidence content, notes or local titles.
  - Digest: the leadership gets one digest per parent covering its sub-projects, not one per sub-project.
  - `/dashboard/me` Reviews and Needs you items carry `parent: {id, name}`, so the web groups them under the parent.

- [ ] **Step 1: Write the failing tests:**
  - **Pure:** sorting by each field and direction, paging (10 per page), and progress as the % of shared copies Completed among those not Cancelled.
  - **HTTP:**
    - `the grid shows each copy's status and labels, never local titles`;
    - `a Member of a sub-project gets 404 on the grid`;
    - `CSV holds the grid without evidence names`;
    - `the leadership receives one digest for a parent with 3 sub-projects`;
    - `Reviews group under the parent`.
- [ ] **Step 2:** Run the tests and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the new files plus `digests/*`, `outputs/*`, `dashboards/*` and the sibling-wall suite, and confirm they pass.
- [ ] **Step 5:** Commit: `feat(projects): grid, sub-projects table and overview on a parent`.

### Task 8: Web

**Files:**
- Create:
  - `app/web/src/views/ParentGrid.tsx`, `SubProjects.tsx`, `SharedItems.tsx`, `Announcements.tsx`
  - `app/web/src/ui/parentGrid.ts` and its test
  - `app/web/src/views/Evidence.tsx`
- Modify:
  - `app/web/src/ui/projectTabs.ts` (`PROJECT_ADDRESS` gains `grid|sub-projects|shared-items|announcements`)
  - `ProjectPage.tsx`
  - the Projects list (`Projects.tsx`, `groupProjects`)
  - the side menu data
  - the create-project form (checkbox "Parent of sub-projects")
  - the task page and side panel ("Not assigned", Assign, Own dates, Evidence)
  - `BoardBoxes.tsx` and `board.ts` (unassigned copies)
  - `Home.tsx` (Needs you and Reviews grouped under the parent)

**Interfaces:**
- Consumes: the endpoints of Tasks 1–7.
- Produces:
  - **Parent tabs:** Overview, Grid, Sub-projects, Shared items, Announcements, Timeline, Settings.
  - **Sub-project header:** the parent's name, linked for the leadership only.
  - **Grid:** a real table with row and column headers, 10 sub-projects per page with page buttons, and the sort and direction selects.
    - At 375 px: one sub-project at a time with a picker showing progress and overdue count.
    - Cells show status with symbol and word, plus labels.
  - **Projects list:** a parent shows its sub-project count, with its sub-projects folded under it.
  - **Side menu:** a parent for the leadership; the person's own sub-project for its members.

- [ ] **Step 1: Write the failing pure tests** in `parentGrid.test.ts`:
  - page and sort state from the address;
  - the cell label list (symbol and word for each status);
  - picker counts;
  - Projects-list grouping of sub-projects under a parent;
  - the menu list for a leader versus a member.
- [ ] **Step 2:** Run `npm test` and confirm the new tests fail.
- [ ] **Step 3:** Implement. Use only existing tokens from `styles.css` (no new colours).
- [ ] **Step 4:** Run `npm test && npm run build` and confirm they pass.
- [ ] **Step 5:** Commit: `feat(web): parent project tabs, grid, sub-projects, shared items, announcements, evidence`.

### Task 9: Audit, smoke, load and records

**Files:**
- Modify:
  - `tests/a11y/audit.mjs` and `walkthrough.mjs`
  - `tests/browsers/smoke.mjs`
  - `app/src/loadtest/*` (300-sub-project seed)
  - `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (D144 after D143; line 41 scope note)
  - `docs/Kainow-V1.0-Configuration-Catalogue.md` (C118, C119 after C117)
  - `docs/Kainow-V1.0-Intent-Card.md` line 43 and `docs/Kainow-V1.0-Product-Summary.md` line 280 (portfolio planning no longer wholly outside; Gantt left to 11a.4)
  - the user guides that describe projects

- [ ] **Step 1: Accessibility audit.** Cover the parent tabs, the grid (pages, sort, picker), a sub-project page with the parent name, the task page with "Not assigned", Assign, evidence and own dates, and the announcements with a scoped reply. Check at 1200 and 375 px, Light and Dark, with 0 violations and no sideways scroll.
- [ ] **Step 2: Browser smoke.** Add steps: create a parent, add 2 sub-projects, authorise a shared item, see it in both sub-projects, assign it, and open the grid. Run in Chrome, Edge, Firefox and WebKit.
- [ ] **Step 3: Load.** On the builder's own server and database, seed 300 sub-projects with 500 shared items. Measure:
  - the grid's page reply (aim under 2 s);
  - authorising one shared item until fan-out completes (aim 30 s, with progress shown meanwhile);
  - the leader's `/dashboard/me` and `GET /projects`.
  Write the figures into D144.
- [ ] **Step 4: Records.** Write D144 in plain language: the scope change, the walls, the PO's two decisions, the rulings in spec §15 and the measured figures. Write C118 (300 sub-projects per parent) and C119 (500 shared items per parent), and amend the scope lines.
- [ ] **Step 5: Final checks.** Run `npm test && npm run build`, then the server suite for the touched directories.
- [ ] **Step 6:** Commit: `test+docs: sub-projects audited and recorded (D144, C118, C119)`.
