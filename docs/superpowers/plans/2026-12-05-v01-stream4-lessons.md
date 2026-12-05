# Stream 4: lessons learned (D165) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project records lessons learned (repeat or avoid), is asked for them at closure, and its Project Manager, Owner or a Sponsor can pass chosen lessons on to people creating a project of the same type.

**Architecture:** One migration (`0061_lessons.sql`) adds `lessons` and `lesson_events`. A `LessonsService` + `LessonsController` in `app/src/projects/` own every rule; `finaliseClosure` (`app/src/changes/closure.ts`) records "Closed without lessons" inside the Close transaction. The web gets a pure helper module `web/src/lessons.ts` (tested with node:test), a `Lessons.tsx` section used on the Overview and in the Closing step, and `NewProjectLessons.tsx` added to the New project panel with one line.

**Tech Stack:** NestJS + pg (server, node:test HTTP tests on a real PostgreSQL 16), React 19 + Vite (web, node:test on pure modules).

**Spec:** `docs/superpowers/specs/2026-12-05-v01-completeness-design.md`, section 10 "Lessons learned", D165, sections 2 (anti-goals), 4, 13, 14, 15.

## Global Constraints

- Migration number `0061` only. "Project type" = `projects.stage_template_id`.
- No real organisation name or domain anywhere (tests use `example.org`, `partnerco.example`).
- Plain language in the user guide's style; WCAG 2.2 AA (every control has a keyboard path and accessible name; kind shown as text, never colour alone).
- Anti-goal: a lesson is never shown outside its project unless a Project Manager, Owner or Sponsor passed it on; the New project box shows no links and no people.
- External partners (`users.outside`) never pass lessons on; they see lessons only in their own projects.
- Quoted copy, word for word:
  - Closing step: "What should the next project repeat, and what should it avoid? You can skip this, but lessons help whoever runs the next project like this one."
  - Pass-on confirmation: "These lessons will be shown, with this project's name, to anyone who creates a project of the type '<type>'. Don't pass on anything confidential."
  - History line: "Closed without lessons".
  - New project box heading: "Lessons from earlier <type> projects"; each lesson "from <project name>, closed <month year>"; "Show all (N)".

## Calls made by the builder (for the Product Owner to check)

1. **"Closed without lessons" is recorded by the server at Close**, inside the Close transaction, when the project has no live lesson. **Continue without lessons** on the Closing page only moves past the step. So the record exists exactly when a project really closed without lessons, however it was closed.
2. **Editing a passed-on lesson withdraws its passing on** (history says so). The person who passed it on approved the old words; new words must be passed on again.
3. **Deleting**: an author deletes their own without a reason; the Project Manager or a Deputy deleting someone else's must give one. Deleting a passed-on lesson removes it from the New project box.
4. **States**: adding, editing and deleting are allowed while Planned, Active or Deferred, and for 30 days (server clock, `interval '30 days'`) after the latest move to Closed. Not in Draft, not after the 30 days, not while archived. Passing on and withdrawing are allowed in every state, including after the 30 days and when archived, because they change who sees a lesson, not the lesson.
5. **A project with no type** (`stage_template_id` NULL) can't pass lessons on: "This project has no type, so its lessons can't be passed on."
6. **Source not closed yet**: a lesson passed on from a project that isn't Closed shows "from <project name>" without "closed <month year>".
7. **Who sees the New project box**: anyone who may create a project (signed in, not an external partner, matching `POST /projects`). It lists lessons passed on with the chosen type's id, newest pass-on first, not deleted. Retired types still match by id.
8. **Links**: a lesson may link one live task, risk or decision of the same project. The link shows only on the project's own Lessons section.
9. **Readers**: the project's Lessons section is shown to everyone who may view the project (roles and Audit/Oversight grant holders, read-only for grants).
10. **History** lives in `lesson_events` (kinds `added`, `edited`, `deleted`, `passed_on`, `withdrawn`, `closed_without_lessons`), shown under the Lessons section. No separate audit rows.
11. Duplicating a project copies no lessons (the new project gets them through passing on, like anyone else).

## Review Focus

1. A grant holder or someone outside the project asks for `/projects/:id/lessons` → 404/read-only, never the text. (Task 2 test "outsiders and grant holders".)
2. The passed-on box is asked with another type's id, or with a type id that doesn't exist → only that type's lessons / an empty list, never a 500. (Task 2 test "passed-on lessons".)
3. A lesson passed on, then deleted or its project's text cleaned by quarantine → it leaves the box (deleted) / the cleaned text shows (registry). (Task 2 test + registry entry.)
4. Two people pass on and withdraw the same lesson at once → the project row is locked, last action wins, history in order. (Locking in Task 2; no separate test.)
5. Text over 2000 characters, empty or whitespace text, unknown kind → 400 with a plain message. (Task 2 test "validation".)

---

### Task 1: Migration 0061 and the registries

**Files:**
- Create: `app/migrations/0061_lessons.sql`
- Modify: `app/src/db/migrate.test.ts` (REAL_FILES gains `'0061_lessons.sql'`)
- Modify: `app/src/quarantine/registry.ts` (TEXT_COLUMNS: `lessons.text`, `lesson_events.reason`; NO_USER_TEXT: `lessons.kind`, `lessons.link_kind`, `lesson_events.kind`)
- Modify: `app/src/analytics/catalogue.ts` (group `lesson_events`, area 'Projects', six kinds)
- Modify: `app/src/projects/duplicate.http.test.ts` (NEVER_COPIED gains `'lesson_events', 'lessons'`)

**Interfaces — Produces:**
- `lessons(id uuid PK, project_id uuid NOT NULL → projects, kind text CHECK IN ('repeat','avoid'), text text CHECK 1–2000 chars and not blank, link_kind text NULL CHECK IN ('task','risk','decision'), link_id uuid NULL, CHECK ((link_kind IS NULL) = (link_id IS NULL)), added_by → users, added_at timestamptz, edited_at, deleted_at, deleted_by, passed_on_by, passed_on_at, stage_template_id → stage_templates NULL, CHECK passed_on_by/passed_on_at/stage_template_id all NULL or all set)`; index `(project_id)`, partial index `(stage_template_id, passed_on_at DESC) WHERE passed_on_at IS NOT NULL AND deleted_at IS NULL`.
- `lesson_events(id uuid PK, project_id, lesson_id NULL → lessons, kind CHECK IN ('added','edited','deleted','passed_on','withdrawn','closed_without_lessons'), actor_id → users, at, reason text NULL)`.

- [ ] Step 1: write the migration; add the lines above.
- [ ] Step 2: `npx tsc -p tsconfig.json`; run `dist/db/migrate.test.js`, `dist/quarantine/registry.db.test.js`, `dist/analytics/catalogue.db.test.js` against the stream's own database. Expected: pass.
- [ ] Step 3: commit.

### Task 2: LessonsService, controller and closure hook

**Files:**
- Create: `app/src/projects/lessons.ts` (pure rules), `app/src/projects/lessons.service.ts`, `app/src/projects/lessons.controller.ts`, `app/src/projects/lessons.http.test.ts`
- Modify: `app/src/projects/projects.module.ts`, `app/src/changes/closure.ts` (`finaliseClosure`)

**Interfaces — Produces (HTTP):**
- `GET /projects/:id/lessons` → `{ lessons: LessonView[], history: Array<{ kind, at, actor, lessonId, reason }>, may: { add: boolean; passOn: boolean; deleteAny: boolean }, openUntil: string | null, typeName: string | null }` where `LessonView = { id, kind, text, link: { kind, id, title } | null, addedBy: { id, displayName, outside, outsideDomain }, addedAt, editedAt, passedOn: { by, at } | null, mine: boolean }`.
- `POST /projects/:id/lessons` `{ kind, text, linkKind?, linkId? }` → 201 `{ lesson }`.
- `POST /projects/:id/lessons/:lessonId/edit` `{ kind?, text? }` → 200 (author only).
- `POST /projects/:id/lessons/:lessonId/delete` `{ reason? }` → 200.
- `POST /projects/:id/lessons/pass-on` `{ lessonIds: string[] }` and `POST /projects/:id/lessons/withdraw` `{ lessonIds }` → 200.
- `GET /lessons/passed-on?type=<templateId>&all=1` (`@NotForOutside`) → `{ total: number, lessons: Array<{ id, kind, text, projectName, closedOn: string | null }> }`, 10 unless `all=1`.
- `lessons.ts`: `lessonWindow(status: ProjectStatus, closedAt: Date | null, archived: boolean, now: Date): { open: boolean; until: Date | null }`, `readLessonText(v: unknown): string`, `LESSON_MESSAGES`.
- `finaliseClosure` inserts one `lesson_events` row `closed_without_lessons` when no live lesson exists.

Tests (`lessons.http.test.ts`), each its own `test`:
- who may add, edit and delete: Member adds (201); grant holder 403; non-member 404; another Member's edit 403; author edits; PM deletes another's without a reason 400, with one 200; Deputy likewise; Draft refused 409.
- the 30-day edit limit: Closed with the closed transition 29 days back → add 201; 31 days back → 409 "Lessons can be added or changed for 30 days after the project closes."
- closure step recorded: Close with no lessons writes `closed_without_lessons` and GET history shows it; Close with a lesson writes none.
- passing on and withdrawing: Owner passes on → `passed_on_*` and `stage_template_id` set, history `passed_on`; Member 403; editing a passed-on lesson clears it; withdraw clears it.
- external partners can't pass on: an `outside` Member is refused 403; `GET /lessons/passed-on` refused for them.
- the New project box: lessons of another project, same type, passed on → listed with projectName, kind, text, closedOn; not passed on, deleted, or another type → absent; body has no `addedBy`, `link`, `passedOnBy` keys; 12 passed on → 10 and total 12, `all=1` → 12.
- validation: blank text, 2001 chars, unknown kind, link to another project's task → 400/404.

- [ ] Step 1: write the tests. Step 2: compile and run, expect failures. Step 3: implement. Step 4: run `node --test --test-concurrency=1 dist/projects/lessons.http.test.js` and `dist/changes/closure.http.test.js`, expect pass. Step 5: commit.

### Task 3: Web

**Files:**
- Create: `app/web/src/lessons.ts`, `app/web/src/lessons.test.ts`, `app/web/src/views/Lessons.tsx`, `app/web/src/views/NewProjectLessons.tsx`
- Modify: `app/web/src/views/ProjectPage.tsx` (one line: `<LessonsSection project={project} />` on the Overview before History), `app/web/src/views/Closing.tsx` (a **Lessons learned** step before the Close form), `app/web/src/views/Projects.tsx` (one line under the type preview), `app/web/package.json` only if the test glob misses the new file (it doesn't: `src/*.test.ts`).

**Interfaces — Produces:** `lessons.ts`: `KIND_LABEL: Record<'repeat'|'avoid', string>` ("Repeat", "Avoid"), `passOnConfirmation(typeName: string): string`, `fromLine(projectName: string, closedOn: string | null): string` ("from X, closed March 2027"), `historyLine(e): string`.

- [ ] Step 1: tests for the three helpers (exact quoted copy). Step 2: implement. Step 3: `npm test` and `npm run build` in `app/web`. Step 4: commit.

### Task 4: Documents

- Modify: `docs/user-guide/05-projects.md` (the New project box), `docs/user-guide/19-project-lifecycle.md` (Lessons section and the closing step), `docs/user-guide/glossary.md` (**Lesson learned**, **Pass on**), `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (D165 row with the builder's calls), `docs/Kainow-V1.0-Permission-Matrix.md` (rows: record/edit/delete lessons; pass on lessons).
- [ ] Commit.
