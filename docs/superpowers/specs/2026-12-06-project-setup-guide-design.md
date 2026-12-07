# Project setup guide for new Project Managers (D172) — design

Date: 6 December 2026. Status: for Product Owner approval.

## Intent

A person who creates their first project in Kainow lands on a Draft with a long Overview and many tabs, and has to
discover alone that the project cannot start until it has an Owner or Sponsor and a Member, and that nothing becomes
a task until the Owner or a Sponsor authorises it. The setup guide walks a new Project Manager through the four things
a project needs at the start, in order, and ends with a plain summary of what is done and what is still missing before
the project can be made Planned. It is the project-side counterpart of the administrators' go-live checklist.

An experienced Project Manager must never be slowed down by it: they keep the plain New project form, and every page
they use today works exactly as before whether or not the guide was used.

## Goals

- Four steps: (1) define the project, (2) assign responsibility, (3) first delivery commitments, (4) review.
- Each step saves when it is completed, so leaving half-way loses nothing and the guide can be picked up again.
- Uses the existing rules only: the same create-project checks, the same invitation rules, the same proposal and
  authorisation rules. Nothing is authorised by the guide.
- Explains, where the Project Manager meets them, the difference between the Owner and a Sponsor, and why the first
  commitments are proposals and not yet tasks.
- A Project Manager can ask the Enterprise Administrators (and, for a Sponsor, the Owner) to appoint an Owner or
  Sponsor from inside Kainow, since a Project Manager may not invite those roles.

## Non-goals

- No change to who may appoint whom (Owner: Administrator; Sponsor: Administrator or Owner; Deputy and Member: PM,
  Owner or Sponsor).
- No authorising in Draft, no shortcut past the Owner/Sponsor.
- Not for parent projects (sub-project programmes): step 1 points those to the plain form.
- Not the administrator installation wizard (handled elsewhere).
- No email for the new Owner/Sponsor request in v0.1 (see "Left to the builder" — Needs you only).

## Anti-goals

- A wizard that a seasoned PM has to click through, or that hides or changes the normal project pages.
- A second, divergent copy of the New project, invite or propose forms. The guide reuses the existing components.
- Proposals filed by the guide that look like approved work.

## Decisions settled with the Product Owner (6 Dec 2026)

- **Owner and Sponsor:** approach A. The PM names whom they would like; Kainow raises a request that the
  Administrators (and, for a Sponsor, the project's Owner) see under Needs you, linking to the People tab. The
  appointment itself is made by them through the existing invitation.
- **The difference between Owner and Sponsor is explained** in step 2 and on the People tab, next to the request.
- **Seasoned** (proposed, not corrected): anyone who has ever held the Project Manager role in any project, in any
  state, revoked included. Everyone else is new.
- **Reopening** (proposed, not corrected): while the project is a Draft and its setup is not finished or hidden, its
  Overview shows the PM a "Continue setup" box. The guide's address keeps working for the PM while the project is
  Draft, Planned or Active.
- **Saving** (proposed, not corrected): step 1 creates the Draft; step 2 sends each invitation and request as it is
  made; step 3 files each proposal as it is added; step 4 saves nothing but the "setup finished" mark.

## Approaches considered

1. **Guide as its own pages** (chosen, the builder's call as the PO handed over the how): `#/projects/new/setup` for
   step 1 and `#/projects/<id>/setup?step=2..4` after. Reuses the existing form components; small server additions.
   Keyboard and screen-reader friendly (one `main`, a heading per step, focus to the outcome).
2. A dialog over the existing pages: four steps of forms in a modal is poor for keyboard and screen-reader use and
   loses state on reload. Rejected.
3. All state in the browser (localStorage) except the request: the guide would reappear on another device and the
   server could not tell a seasoned PM. Rejected.

## The design

### Who sees what

- `GET /projects` gains `hasBeenProjectManager: boolean` (true when the person holds or held a `pm` membership in any
  project).
- Projects page, **New project**:
  - new PM → goes to `#/projects/new/setup` (the guide). The guide's step 1 has "Skip the guide and use the plain
    form", which returns to `#/projects` with the plain form open.
  - seasoned PM → opens the plain form as today, which gains a line "New to running a Kainow project? Use the setup
    guide" linking to `#/projects/new/setup`.
- Only shown when `mayCreateProject` is true and the person is not an external partner (as today).

### The page

One `<main>` with heading "Set up your project", a step list (`<ol>` with `aria-current="step"` on the current step;
completed steps are links once the project exists), the step's own `<h2>`, and at the bottom **Back**, **Save and
continue** (the step's own submit) and **Skip setup**. After each step's save, focus moves to the next step's `<h2>`
(or to the error, `role="alert"`) — the same "focus to the outcome" rule as the WCAG 2.2 audit.

**Skip setup** at any step: on step 1 it is "Skip the guide and use the plain form"; on steps 2–4 it is "Finish
later" (goes to the Overview; the Continue setup box stays) and "Hide setup for this project" (marks it hidden; the
Overview box goes away). Nothing already saved is undone.

### Step 1 — Define the project

The existing New project form, extracted from `Projects.tsx` into a shared component, with the same fields and checks:
name, purpose, owning department, contributing departments, type of project (stage template, with its stage preview
and lessons box), planned end (the only project date the app has), contract section. **Parent of sub-projects** is not
offered in the guide; a line says "Setting up a parent of sub-projects? Use the plain form." On success the guide moves
to `#/projects/<id>/setup?step=2`. Errors and the "created but contract step failed" warning behave as today.

### Step 2 — Assign responsibility

- **Who holds a role now** and **invitations waiting** (read-only summary from the project detail).
- **Deputy and Members:** the existing invite form (roles the PM may invite: Deputy Project Manager, Member), with the
  outside-organisation notice as today. Each invitation is sent when submitted.
- **Owner and Sponsor**, with the explanation:
  > **Owner:** accountable for the project; there is one at a time. Appointed by an Enterprise Administrator.
  > **Sponsor:** backs the project; there may be several. Appointed by an Enterprise Administrator or the Owner.
  > Both review and authorise proposals and changes. The project needs at least one of them before it can be Planned.
  Then a form **Ask for an Owner or Sponsor**: Role (Owner / Sponsor), Suggested person's name (optional), their work
  email (optional), a note (optional, up to 1000 characters). Submitting raises a role request (below). Open requests
  are listed with **Withdraw**.
- Step 2 can be continued with nothing done; step 4 says what is missing.

### Step 3 — First delivery commitments

A short explanation: "These become proposals. Nothing is a task until the Owner or a Sponsor authorises it, and that
can happen only once the project is Planned or Active." Then a form per commitment: **What** (required), **Who**
(free text; a list offers the people with a role or invitation), **By when** (date), **This is a milestone**. Adding
posts to the existing `POST /projects/:id/proposals` (kind `action`, `owner`, `due`, `isMilestone`) — the same
endpoint and checks as **Propose something**. Proposals already filed (by anyone, still pending) are listed. The full
Proposals tab is linked for estimates, dependencies and repeats.

### Step 4 — Review

A summary, each part with a link to change it (back to its step or to the tab):
- the project's facts (name, purpose, department(s), type and first stage, planned end, contract choice);
- people with a role, invitations waiting, open Owner/Sponsor requests;
- the proposals waiting;
- **Before this project can be Planned**: a checklist computed from the same rules the Planned transition uses — an
  Owner or Sponsor holds a role; a Member holds a role (with "invited, not yet accepted" shown as not yet done).
**Finish setup** marks the setup finished and opens the Overview, with focus on its first heading and a notice
"Setup finished. …" naming what is still missing, if anything.

### Continue setup on the Overview

For the PM of a Draft project created through the guide (`setup_guided`) whose setup is neither finished nor
hidden, the Overview shows a box **Set up this project** with "Continue setup" (to the first step not yet done: 2 if
no invitation/request was made, else 3 if no proposal, else 4) and "Hide". Projects created through the plain form
never get the box (builder's call after review: one stored flag, no "was new at creation" logic).

### Enterprise Administrators (builder's call after review)

- An Administrator is never sent into the guide by default: **New project** opens the plain form for them, with the
  "Use the setup guide" link like any seasoned PM. The organisation's first project (created by the Administrator,
  who appoints the roles and is not its PM) never offers the guide.
- If an Administrator who is the project's PM uses the guide, step 2 offers the Owner and Sponsor in the normal
  invite form (they may invite those roles) and shows no request form. In general step 2 shows the request form only
  for a role the person may not invite.

### Role requests (server)

New table `project_role_requests`: id, project_id, role (`owner` | `sponsor`), requested_by, suggested_name,
suggested_email, note, created_at, withdrawn_at, withdrawn_by. Its state is computed at read time (no hook into the invitation or membership services), counting
only invitations and memberships for that role created at or after the request:

- **met** (closed) — a membership in that role was created (the invitation was accepted, or an appointment made);
- **invited** — no such membership, but such an invitation is waiting: shown on the People tab as "Invitation sent
  to …, waiting for them to accept"; it leaves Needs you, since the appointer has acted;
- **waiting** — otherwise, including when the invitation was declined, withdrawn or expired: the request is back in
  Needs you.

Withdrawn requests are closed. Builder's call after review: a declined or expired invitation must not close a request
silently, and "met" needs an actual role holder.

- `POST /projects/:id/role-requests` — the project's PM (or Deputy) while Draft, Planned or Active. Refused for a
  sub-project ("A sub-project's Owner and Sponsors are the parent project's…", as today) and for an Owner request
  while an Owner holds the role or is invited ("This project already has an Owner."). The suggested email is checked
  like an invitation address only for shape; eligibility is checked when the Administrator invites.
- `POST /role-requests/:id/withdraw` — the requester or the PM.
- Project detail gains `roleRequests` (open ones) for those who can see the People tab.
- Needs you gains kind `role_request` (urgency 1) for Enterprise Administrators (every request in state
  **waiting**, in every project, through its own organisation-wide query that does not depend on the viewer's project
  list — Administrators already see every project and its role holders under All projects, so the suggested name and
  email add nothing they could not otherwise reach) and, for Sponsor requests, the project's Owner: label "Appoint an Owner for <project>: suggested Jane Tan (jane@example.org)" or
  "Appoint a Sponsor for <project>", link `#/projects/<id>/people`.
- The People tab shows open requests above **Invite someone**, with the Owner/Sponsor explanation, the suggestion and
  note, and **Invite them** which fills the invite form with the suggested email, name and role, for whoever may
  invite that role. The PM sees **Withdraw**.
- Audit events: `project.role_request.raised`, `project.role_request.withdrawn`.

### Setup state (server)

`projects.setup_guided boolean default false`, `setup_closed_at timestamptz`, `setup_closed_by`, `setup_closed_how`
(`finished` | `hidden`). Set `setup_guided` when the project is created with `guided: true` in the create body.
`POST /projects/:id/setup` `{ how: 'finished' | 'hidden' }` — the PM only; audited `project.setup.closed`. Project
detail gains `setup: { guided, closed: null | 'finished' | 'hidden' }` for the PM.

Migration `0063_project_setup.sql`. The new table is covered by the app role grants (D170) through the existing
default-privileges path; the builder checks the D170 grant list.

## Constraints

- No real organisation names or domains: examples use example.org and dummy names.
- WCAG 2.2: labelled fields, one main landmark, focus to the outcome after each step, the step list announced.
- Server tests: `npx tsc -p tsconfig.json`, then `node --test --test-concurrency=1 dist/...` with
  `KAINOW_TEST_DATABASE_URL`, one test process per database. Web: `node --test src/*.test.ts src/ui/*.test.ts`.
- Decision register: D172. User guide: chapters 05 (new section "The setup guide"), 15 (Owner vs Sponsor, asking
  for an Owner or Sponsor), 24 (Needs you item for Administrators); rebuild the PDF.

## Left to the builder

- Whether the request also raises a bell notification — only if the notifications module takes a new kind cheaply;
  otherwise Needs you only (builder's call; no email in v0.1).
- Exact copy beyond the strings above, in the guide's plain style.
- Pure helpers (step to resume, the "before Planned" checklist, request labels) live in a web `setup.ts`-style module
  with node tests; the existing `setup.ts` is the organisation onboarding, so use `projectSetup.ts`.
