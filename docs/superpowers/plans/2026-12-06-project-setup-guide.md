# Project setup guide (D172) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A four-step setup guide for new Project Managers (define, responsibility, first commitments, review), with a skip path, plus a request that asks the Administrators (or the Owner) for an Owner or Sponsor.

**Architecture:** The guide is a full page like Duplicate project (`#/projects/new/setup`, `#/projects/<id>/setup?step=N`) built from the existing New project, invite and propose code paths. The server adds one table (`project_role_requests`), four columns on `projects`, two endpoints for requests, one for closing setup, a `guided` flag on create, `hasBeenProjectManager` on `GET /projects`, and a Needs you kind `role_request`.

**Tech Stack:** NestJS + PostgreSQL (`app/`), React + Vite (`app/web`), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-06-project-setup-guide-design.md`

## Global Constraints

- No real organisation name or domain anywhere: tests and docs use `example.org`, `partnerco.example`, dummy names.
- Commit as `255026049+NgohCH@users.noreply.github.com`; commit, push, PR only with the Product Owner's yes.
- WCAG 2.2: every field labelled; one `<main>`; after each step's save, focus moves to the outcome (next step's `h2`, or the `role="alert"` error).
- Authorisation unchanged: the guide only calls existing create / invite / propose endpoints; nothing is authorised in Draft.
- Who appoints: Owner ← Enterprise Administrator; Sponsor ← Administrator or Owner; Deputy, Member ← PM, Owner or Sponsor.
- Owner/Sponsor explanation copy (used in step 2 and on the People tab, exactly):
  "**Owner:** accountable for the project; there is one at a time. Appointed by an Enterprise Administrator." /
  "**Sponsor:** backs the project; there may be several. Appointed by an Enterprise Administrator or the Owner." /
  "Both review and authorise proposals and changes. The project needs at least one of them before it can be Planned."
- Step 3 explanation copy: "These become proposals. Nothing is a task until the Owner or a Sponsor authorises it, and that can happen only once the project is Planned or Active."
- Decision number D172; migration `0063_project_setup.sql`.
- Server tests: `cd app && npx tsc -p tsconfig.json && KAINOW_TEST_DATABASE_URL=… node --test --test-concurrency=1 dist/<file>.js`; one test process per database. Web: `cd app/web && node --test src/*.test.ts src/ui/*.test.ts`.

## Review Focus

1. A Sponsor request when an unrelated Sponsor invitation was sent earlier (before the request) — must stay **waiting**; only invitations/memberships created at or after the request count. (Task 2 test.)
2. An Administrator in no project at all gets the `role_request` item (the dashboard's no-projects early return). (Task 3 test.)
3. Leaving the guide after step 1 and coming back via the Overview resumes at the right step, not step 1 (no second project created). (Task 4 `resumeStep` tests; Task 6 uses it.)
4. A suggested email with capitals/spaces is stored lower-cased and trimmed; an empty string means none. (Task 2 test.)
5. An Administrator who is also the project's Owner sees a Sponsor request once, not twice. (Task 3 test.)

---

### Task 1: Schema, quarantine registry, setup flag on create

**Files:**
- Create: `app/migrations/0063_project_setup.sql`
- Modify: `app/src/quarantine/registry.ts` (add after the contract entries ~line 710)
- Modify: `app/src/projects/projects.service.ts` (`create`, `insertNew`, `list`, `render`)
- Create: `app/src/projects/setup.http.test.ts`

**Interfaces:**
- Produces: table `project_role_requests (id uuid pk, project_id uuid → projects, role text CHECK IN ('owner','sponsor'), requested_by uuid → users, suggested_name text NULL, suggested_email text NULL CHECK (suggested_email = lower(btrim(suggested_email))), note text NULL, created_at timestamptz, withdrawn_at timestamptz NULL, withdrawn_by uuid NULL, CHECK ((withdrawn_at IS NULL) = (withdrawn_by IS NULL)))`, index `(project_id, created_at)`. Length checks in the 0061 form (`char_length(x) <= N OR strpos(x, '[credential removed]') > 0`): name 200, note 1000.
- Produces: `projects.setup_guided boolean NOT NULL DEFAULT false`, `setup_closed_at timestamptz`, `setup_closed_by uuid → users`, `setup_closed_how text CHECK IN ('finished','hidden')`, whole-check that the three closed columns are all null or all set.
- Produces: `POST /projects` accepts `guided?: boolean` (400 "Say whether the project is created through the setup guide." when not boolean; 400 "The setup guide is for projects that are not parents of sub-projects." with `isParent`). Audit `project.created` detail gains `guided: true` when set.
- Produces: `GET /projects` reply gains `hasBeenProjectManager: boolean` (any `memberships` row with `role = 'pm'` for the user, revoked included).
- Produces: project detail gains `setup: { guided: boolean; closed: null | 'finished' | 'hidden' }`.
- Produces: `POST /projects/:id/setup` `{ how: 'finished' | 'hidden' }` → 200 `{ setup }`; PM only (403 "Only the Project Manager can finish or hide the setup."); 400 "Say whether the setup is finished or hidden." for any other `how`; idempotent once closed (keeps the first close). Audit `project.setup.closed` `{ how }`. Add the route to `ProjectsController`.

- [ ] **Step 1:** Write `setup.http.test.ts` (seed admin with `allowExampleDomain`, pm/ann users): (a) `POST /projects` with `guided: true` → detail `setup` is `{ guided: true, closed: null }`; without it `{ guided: false, closed: null }`; (b) `guided: true, isParent: true` → 400 with the message above; (c) `hasBeenProjectManager` false for a new user, true after creating a project, still true after that membership is revoked; (d) `POST /projects/:id/setup {how:'hidden'}` by ann (member) → 403, by pm → 200 `closed: 'hidden'`, again with `finished` → still `hidden`; (e) audit row `project.setup.closed` written once.
- [ ] **Step 2:** Build and run it; expect failures (unknown column / missing field).
- [ ] **Step 3:** Write the migration (with a header comment naming D172), the registry entry `{ table: 'project_role_requests', project: \`t.project_id ${P}\`, text: ['suggested_name', 'suggested_email', 'note'] }` with a comment, and the service/controller changes.
- [ ] **Step 4:** Run `setup.http.test.js`, `quarantine/registry.db.test.js`, `db/migrate.test.js`, `projects/projects.http.test.js`; expect PASS.
- [ ] **Step 5:** Commit (with the Product Owner's yes) `feat(projects): setup state, guided create and PM history (D172)`.

### Task 2: Role requests (server)

**Files:**
- Create: `app/src/projects/role-requests.ts` (pure: `RoleRequestState`, `requestLabel`, message constants)
- Create: `app/src/projects/role-requests.service.ts`, `app/src/projects/role-requests.controller.ts`
- Modify: `app/src/projects/projects.module.ts` (register), `app/src/projects/projects.service.ts` (`render` adds `roleRequests`)
- Create: `app/src/projects/role-requests.test.ts`, `app/src/projects/role-requests.http.test.ts`

**Interfaces:**
- Produces (pure): `type RoleRequestState = 'waiting' | 'invited' | 'met' | 'withdrawn'`; `requestLabel(role: 'owner' | 'sponsor', name: string | null, email: string | null): string` → `"Appoint an Owner: suggested Jane Tan (jane@example.org)"`, `"Appoint a Sponsor: suggested jane@example.org"`, `"Appoint a Sponsor: suggested Jane Tan"`, `"Appoint an Owner"`.
- Produces (SQL helper, exported from the service file): `roleRequestStateSql(alias: string): string` — a CASE over the request row: withdrawn → `'withdrawn'`; a `memberships` row in the project with that role and an `invitations`/`membership_events` appointment at or after `created_at` (use `membership_events.kind = 'appointed' AND at >= r.created_at` joined to memberships of that project and role) → `'met'`; an `invitations` row (project, role, `status = 'invited'`, `expires_at > now`, `issued_at >= r.created_at`) → `'invited'`; else `'waiting'`. Pass "now" as a parameter so the test clock works.
- Produces endpoints:
  - `POST /projects/:id/role-requests` `{ role, suggestedName?, suggestedEmail?, note? }` → 201 `{ request: RoleRequestView }`. Allowed for `pm` or `deputy_pm` holders while Draft/Planned/Active. Messages: 403 "Only the Project Manager or a Deputy can ask for an Owner or Sponsor."; 409 "Ask for an Owner or Sponsor while the project is Draft, Planned or Active."; 409 for a sub-project, the existing text "A sub-project's Project Manager, Owner and Sponsors are the parent project's. Appoint them on the parent project."; 409 "This project already has an Owner." (owner membership active or scheduled, or a waiting owner invitation); 409 "An Owner has already been asked for." / "A Sponsor has already been asked for." (a request of that role in state waiting or invited); 400 "Choose Owner or Sponsor."; 400 "Enter a work email address, or leave it empty." (shape check only); 400 "Keep the name under 200 characters." / "Keep the note under 1000 characters.". Audit `project.role_request.raised` `{ role }`.
  - `POST /role-requests/:id/withdraw` → 200; the requester or the project's PM; 404 for anyone who cannot see the project; 403 "Only the person who asked, or the Project Manager, can withdraw this request."; 409 "This request is already closed." when not waiting/invited. Audit `project.role_request.withdrawn`.
- Produces: detail field `roleRequests: RoleRequestView[]` (states waiting and invited only), present only for admin or `pm`/`deputy_pm`/`owner`/`sponsor`; `RoleRequestView = { id, role, suggestedName, suggestedEmail, note, requestedBy: { displayName }, createdAt, state }`.

- [ ] **Step 1:** `role-requests.test.ts`: `requestLabel` for the four cases above.
- [ ] **Step 2:** `role-requests.http.test.ts` (Draft project with pm, deputy, ann member; admin): deputy raises an owner request → 201, detail shows it `waiting` to pm, absent from ann's detail; second owner request → 409; ann → 403; suggested email `' Jane@Example.org '` stored `jane@example.org`, `''` stored null; admin invites an owner → state `invited`; the invitee declines → `waiting` again; admin invites again and it is accepted → request gone from detail (`met`); sponsor: a sponsor invitation issued **before** the request leaves it `waiting` (Review Focus 1); withdraw by ann → 403, by pm → 200, then again → 409; Active project with an owner → owner request 409 "This project already has an Owner."; sub-project → 409 with the parent text.
- [ ] **Step 3:** Run; expect FAIL.
- [ ] **Step 4:** Implement (follow `lessons.service.ts` for the transaction, `access.load`, `UUID` checks and audit).
- [ ] **Step 5:** Run both tests plus `projects.http.test.js`; expect PASS.
- [ ] **Step 6:** Commit `feat(projects): ask the Administrators for an Owner or Sponsor (D172)`.

### Task 3: Needs you item `role_request`

**Files:**
- Modify: `app/src/dashboards/personal.service.ts` (`NeedsYouKind`, `URGENCY.role_request = 1`, new private `roleRequests(user, contexts)`; compute it before the `ids.length === 0` early return and include it there)
- Modify: `app/src/dashboards/personal.http.test.ts` or create `app/src/dashboards/role-requests-needs-you.http.test.ts`

**Interfaces:**
- Consumes: `roleRequestStateSql`, `requestLabel` (Task 2).
- Produces: items `{ kind: 'role_request', projectId, projectName, label: requestLabel(...), since: created_at ISO, link: '#/projects/<id>/people' }` for: an Enterprise Administrator — every request in state `waiting`, any project, any status Draft/Planned/Active; a project's Owner (active membership) — `waiting` Sponsor requests of that project. One item per request (dedupe by request id).

- [ ] **Step 1:** Test: admin in no project sees the owner request item (Review Focus 2); pm does not; after the admin invites an owner the item disappears; an admin who is also the project's Owner sees a sponsor request once (Review Focus 5); the Owner (non-admin) sees a sponsor request but not an owner request.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement. **Step 4:** Run the new test and `dashboards/personal*.test.js`; PASS.
- [ ] **Step 5:** Commit `feat(dashboards): role requests in Needs you (D172)`.

### Task 4: Web helpers

**Files:**
- Create: `app/web/src/projectSetup.ts`, `app/web/src/projectSetup.test.ts`
- Modify: `app/web/src/dashboard.ts` (kind union adds `'role_request'`), `app/web/src/ui/attention.ts` (`KIND_GROUP.role_request = 'review'`), `app/web/src/api.ts` (`Project` gains `setup`, `roleRequests?`; projects list type gains `hasBeenProjectManager`)

**Interfaces:**
- Produces:
  - `type SetupStep = 1 | 2 | 3 | 4`
  - `parseSetupHash(hash: string): { projectId: string | null; step: SetupStep } | null` — `#/projects/new/setup` → `{ projectId: null, step: 1 }`; `#/projects/<uuid>/setup` → step 2; `?step=3|4` honoured; `?step=1` with an id → 2; anything else null.
  - `resumeStep(p: { invitations: number; roleRequests: number; proposals: number }): SetupStep` — 2 if no invitation and no request, else 3 if no proposal, else 4.
  - `beforePlanned(memberships: { role: ProjectRole; state: string }[], invitations: { role: ProjectRole; status: string }[]): { label: string; done: boolean; note?: string }[]` — two lines, "An Owner or Sponsor holds a role" and "A Member holds a role"; done when a membership of the role is `active` or `scheduled`; otherwise `note: 'Invited, not yet accepted'` if a matching invitation is `invited`.
  - `opensGuide(o: { isAdmin: boolean; hasBeenProjectManager: boolean }): boolean` — true only when neither.
  - `ROLE_EXPLAINED: readonly { role: 'owner' | 'sponsor'; text: string }[]` and `ROLE_BOTH: string` with the Global Constraints copy.
  - `requestStateText(state: 'waiting' | 'invited'): string` → "Waiting for an Administrator" (owner) — make it `(role, state)`: owner waiting "Waiting for an Enterprise Administrator to invite someone"; sponsor waiting "Waiting for an Enterprise Administrator or the Owner to invite someone"; invited "Invitation sent, waiting for them to accept".
- [ ] **Step 1:** Tests for each function above (including `?step=1` with an id → 2, uppercase uuid accepted, `resumeStep` three cases, `beforePlanned` invited note).
- [ ] **Step 2:** Run `node --test src/projectSetup.test.ts`; FAIL. **Step 3:** Implement. **Step 4:** Run the whole web suite; PASS (fix any `KIND_GROUP` exhaustiveness test).
- [ ] **Step 5:** Commit `feat(web): setup guide helpers (D172)`.

### Task 5: Shared New project form and the New project button

**Files:**
- Create: `app/web/src/views/NewProjectForm.tsx` (moved from `Projects.tsx` `NewProject`)
- Modify: `app/web/src/views/Projects.tsx`

**Interfaces:**
- Produces: `NewProjectForm({ onCreated, guided = false }: { onCreated: (p: Project) => void; guided?: boolean })`. With `guided`: no **Parent of sub-projects** box, instead the line "Setting up a parent of sub-projects? <a href='#/projects?new=plain'>Use the plain form</a>."; body includes `guided: true`; submit button "Save and continue". Without: as today, plus the line "New to running a Kainow project? <a href='#/projects/new/setup'>Use the setup guide</a>."
- Projects page: reads `hasBeenProjectManager`; **New project** → `go('#/projects/new/setup')` when `opensGuide(...)`, else toggles the plain form as today. `#/projects?new=plain` opens the plain form on load.
- [ ] **Step 1:** Move the component unchanged; run web tests and `npx tsc --noEmit -p app/web` (or the web's typecheck script); PASS.
- [ ] **Step 2:** Add the props and the routing; typecheck; commit `feat(web): New project opens the setup guide for new Project Managers (D172)`.

### Task 6: The setup guide page and the Overview box

**Files:**
- Create: `app/web/src/views/ProjectSetup.tsx`
- Modify: `app/web/src/App.tsx` (route before `project`: `const setupGuide = parseSetupHash(hash)` → `<ProjectSetup key={hash} … />`)
- Modify: `app/web/src/views/ProjectPage.tsx` (Overview: `SetupBox` for the PM when `project.status === 'draft' && project.setup.guided && project.setup.closed === null`, with "Continue setup" → `#/projects/<id>/setup?step=<resumeStep>` and "Hide" → `POST /projects/:id/setup {how:'hidden'}`)
- Modify: `app/web/src/styles.css` only if the step list needs a style (reuse existing classes first)

**Interfaces:**
- Consumes: Task 4 helpers, `NewProjectForm` (Task 5), `InviteForm` and the role-request form (Task 7 exports), `POST /projects/:id/proposals`.
- Page structure: `<main className="page">`, `PageHeader` "Set up your project", `<ol aria-label="Setup steps">` with the four step names ("Define the project", "Assign responsibility", "First commitments", "Review"), `aria-current="step"` on the current; after the project exists, other steps are links. Each step's `<h2 tabIndex={-1}>` receives focus when the step changes (use the existing `useReturnFocus`/`focusReturn` pattern if it fits).
- Step 3 form: "What" (required), "Who" (`<input list>` with a `<datalist>` of members and invitees), "By when" (`type="date"`), "This is a milestone"; posts `{ kind: 'action', text, owner, due, ...(milestone ? { isMilestone: true } : {}) }`; lists the project's pending human proposals (`GET` the same source the Proposals tab uses).
- Step 4: facts, people, open requests, proposals, `beforePlanned` checklist; **Finish setup** → `POST /projects/:id/setup {how:'finished'}` then `go('#/projects/<id>')` with the notice; **Hide setup for this project** and **Finish later** on steps 2–4; step 1 shows "Skip the guide and use the plain form" → `#/projects?new=plain`.
- A non-PM or a project not Draft/Planned/Active opening `#/projects/<id>/setup` sees "This project's setup is done from its own pages." with a link to the project.
- [ ] **Step 1:** Build the page; typecheck and the web suite; PASS.
- [ ] **Step 2:** Commit `feat(web): the project setup guide (D172)`.

### Task 7: People tab — Owner and Sponsor explained, role requests

**Files:**
- Create: `app/web/src/views/RoleRequests.tsx`
- Modify: `app/web/src/views/ProjectPage.tsx` (`People`: render `RoleRequests` above **Invite someone**; export `InviteForm` with an optional `prefill?: { email: string; displayName: string; role: ProjectRole }`)

**Interfaces:**
- Produces: `RoleRequests({ project, act, onInvite }: { project: Project; act: Act; onInvite?: (p: { email: string; displayName: string; role: ProjectRole }) => void })` — the explanation (`ROLE_EXPLAINED`, `ROLE_BOTH`); the open requests with `requestStateText`, suggestion and note; **Withdraw** for the PM or the requester; **Invite them** for whoever `canManage(role, …, 'invitation')`, calling `onInvite`; and, for a PM/Deputy for whom `canManage` is false for that role, the form **Ask for an Owner or Sponsor** (Role, Suggested person's name (optional), Their work email (optional), Note (optional)) posting to `POST /projects/:id/role-requests`. Exported `AskForRole` sub-component is reused by step 2.
- [ ] **Step 1:** Build; typecheck; web suite PASS.
- [ ] **Step 2:** Commit `feat(web): People tab explains Owner and Sponsor and lists role requests (D172)`.

### Task 8: Documents

**Files:**
- Modify: `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (row D172 after D171, same style as D170)
- Modify: `docs/user-guide/05-projects.md` (new section "The setup guide" after "How to create a project"), `docs/user-guide/15-people-and-roles.md` ("Owner or Sponsor?" and "Asking for an Owner or Sponsor"), `docs/user-guide/24-administrators.md` (the Needs you item), `docs/user-guide/quick-start-*` if one covers creating a project, `CHANGELOG.md`
- Rebuild: `docs/user-guide/build` → `npm run check`, `npm run pdf`
- [ ] **Step 1:** Write; `npm run check` PASS; `npm run pdf` produces the PDF without errors.
- [ ] **Step 2:** Commit `docs: setup guide and Owner/Sponsor requests (D172)`.

### Task 9: Verify and open the PR

- [ ] **Step 1:** Full server build and the touched server suites against a free test database; full web suite.
- [ ] **Step 2:** In the browser (dev server), as a new PM: New project → guide steps 1–4 → Finish; as a seasoned PM: plain form, no box; as admin: Needs you item → People → Invite them prefilled; skip from step 1 and "Hide" from the Overview.
- [ ] **Step 3:** With the Product Owner's yes: push, open the PR (`🤖 Generated with Claude Code` footer), bind it, wait for every CI check including the ~75-minute server tests.
