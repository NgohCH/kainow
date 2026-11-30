# Kainow user guide, Stage 1: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stage 1 of the user guide, its own pull request:
- the contents page, four quick starts, "Kainow in ten minutes", "Rules you will meet" and the glossary;
- about six screenshots;
- scripts that check the guide, take its screenshots and build its PDF.

**Architecture:**
- Markdown pages live in `docs/user-guide/`.
- A small Node tool folder, `docs/user-guide/build/`, has its own `package.json` (as `tests/browsers` and `tests/a11y` do). It holds:
  - `check-guide.mjs`, the guide's lint;
  - `seed.mjs`, the demo data on a scratch database;
  - `screenshots.mjs`, which takes the screenshots with Playwright;
  - `build-pdf.mjs`, which turns Markdown into HTML and HTML into a PDF with Playwright's Chromium.
- Facts about the app come first, as fact sheets written by reading `app/web/src` and `app/src`. Every statement in a page traces to one.

**Tech stack:** Markdown; Node 22 ES modules; `playwright` 1.65.1 (the version `tests/browsers` pins); `marked` for Markdown to HTML; `pg` for the seed's direct inserts.

**Spec:** `docs/superpowers/specs/2026-11-30-v1-user-guide-design.md`

## Global constraints

- No real organisation name or domain anywhere. Use Example Organisation, `example.org` addresses and dummy people.
- Never touch processes 7688, 26964 or 38892, or the demo on port 3410. The screenshot app runs on its own database, `kainow_guide`, on the `kainow-testdb` container (127.0.0.1:55432, postgres/test), and on port 3471 (check it is free first).
- No decision or catalogue numbers in the guide: no D01, O14, Q05, C116 and the like. No API routes, no database words.
- Plain language for non-developers. Buttons, tabs and messages appear in bold, exactly as the app shows them.
- Each rule is stated with Kainow's default and who can change it (spec §11).
- The page pattern of spec §6:
  - role tags under the title;
  - "What this is for", "Who can use it", "What you see" (a screenshot with numbered callouts), "How to…" steps;
  - "Rules you will meet" boxes, written as quoted blocks starting `> **Kainow says:**`, then `**Why:**`, then `**What to do:**` or `**Who can help:**`;
  - a "Related" line at the end.
- Where the documents and the app differ, follow the app, and add the difference to `docs/user-guide/build/differences.md` (it feeds the pull request description; it is not part of the guide).
- Stage 1 pages may name a Stage 2 chapter only as plain text followed by "(full chapter coming)", never as a link to a missing file.
- Home: if `docs/superpowers/specs/2026-11-30-v1-home-dashboard-11a5-design.md` is on `origin/main` when Task 3 starts, describe Home from it and from the merged code. Otherwise describe today's Home, with the "Home is changing" note.
- Outside-organisation members and Microsoft/Google sign-in: a marked placeholder only, starting `> **Coming in a later update:**`.

## Review focus

1. **A rule stated as the spec says, but the app does something else.** Every rule box must cite, in the fact sheet, the file and line of the message or condition. The reviewer in Task 6 checks each one.
2. **A role told it can do something it cannot**, for example a Deputy authorising, a Member importing notes, or an Administrator reading project content. Check each role tag against the permission code (`app/src`, the actions and roles).
3. **Screenshots showing a real-looking name, an address that is not example.org, or a developer state** (an empty page, an error toast). `check-guide.mjs` checks the Markdown; Task 2's screenshot step checks each image by eye.
4. **Links in the PDF broken or pointing at `.md` files.** `build-pdf.mjs` must rewrite chapter links to anchors inside the PDF. `check-guide.mjs` checks that every relative link resolves.
5. **Values that are configurable but stated as fixed** ("two approvals are needed"). Each such value gets "by default" and who can change it. The Task 6 reviewer checks every number in the pages.

---

### Task 1: Fact sheets from the app

Five parallel readers. Each writes one fact sheet to the shared notes folder (`…/side-session-notes/local_45a599e7-…/facts-<area>.md`). Stage 2 reuses them.

Each fact sheet covers its screens one by one:
- the address;
- who sees it and who sees each control (file:line of the check);
- every visible heading, button, tab and label, word for word;
- each refusal or warning message, word for word, with the condition and file:line, from both `app/web/src` and `app/src`;
- any default value, and who can change it;
- any difference from the key documents.

**Areas:**
1. Shell and personal: side menu, top bar (search, bell, AI meter, person menu), sign-in, invitation acceptance, session expiry, Home, Needs you, My tasks, Reviews, My profile and display choices.
2. Projects and work: Projects list, New project, Duplicate, a project's header and tabs, Overview, Work (board, list, side panel), the task page, task statuses and their actions, subtasks, evidence.
3. Proposals and approvals: Proposals tab, the review screen, correcting a proposal, people's proposals, the Authorise form, Authorise several, approval counts, change requests (Propose a change, approving, rejecting), questions, decisions and risks.
4. Roles and rules: which role may do what (the permission definitions in `app/src`), small-team rules, required roles, project states and what each blocks, and the full list of server refusal messages a person can meet in ordinary use.
5. Administration: first-time setup and onboarding, the go-live checklist, the Settings hub with every box, Leadership, Analytics, Operations, Security review, and the AI spending meter and limits as a person meets them.

- [ ] **Step 1:** Dispatch the five readers together, each given its area, the output path and the sheet format above.
- [ ] **Step 2:** Check each sheet has file:line citations for every message and role check. Send back any sheet without them.

### Task 2: Seed data and screenshots

**Files:**
- Create: `docs/user-guide/build/package.json` (`playwright` 1.65.1, `marked`, `pg`; scripts `check`, `seed`, `shots`, `pdf`)
- Create: `docs/user-guide/build/seed.mjs`
- Create: `docs/user-guide/build/screenshots.mjs`
- Create: `docs/user-guide/build/README.md` (how to run each script, the database and port rule)
- Create: `docs/user-guide/images/*.png`

**Interfaces:** Produces the image files named below. Task 3 and Task 4 use them.

**The seed** follows `tests/a11y/audit.mjs`'s way of working: real API calls as signed-in people, and direct inserts only for what needs an AI provider (finished extraction runs with their proposals) and for memberships the API would need an emailed invitation for.

- [ ] **Step 1: Write `seed.mjs`.** It refuses to run unless `DATABASE_URL`'s database name is `kainow_guide`. It reads sign-in codes from the API log (`LOG_SIGN_IN_CODES=true`).

  Organisation:
  - Example Organisation, domain `example.org`, departments "Facilities" and "Learning Services".

  People:
  - Ada Admin (Enterprise Administrator);
  - Priya Manager (Project Manager);
  - Omar Owner (Owner);
  - Sam Sponsor (Sponsor);
  - Mei Member and Tom Member (Members).

  The project "Library refurbishment" (owned by Facilities):
  - Active;
  - one note, "Kick-off meeting minutes";
  - one finished extraction run with five proposals: two tasks, a decision, a question and a risk, one of them corrected by a person;
  - eight authorised tasks spread over Not started, In progress, Blocked (with a reason) and Completed, one overdue and one due soon, one with two subtasks;
  - a decision, an open question and an open risk.
- [ ] **Step 2: Write `screenshots.mjs`.** It signs in as the right person for each page, at 1280×800, Light, the default colour scheme.
  - `sign-in.png`: the sign-in page.
  - `home.png`: Priya's Home.
  - `work-board.png`: the project's Work tab, as a board.
  - `review-screen.png`: Omar's review screen, with a proposal selected.
  - `authorise-form.png`: the Authorise form open on a task proposal.
  - `settings-hub.png`: Ada's Settings hub.
- [ ] **Step 3: Run it.** Build `app` (`npm ci`, `npm run build`, `npm run build:web`), create `kainow_guide`, migrate, run `setup-invite`, then start the API and the worker on port 3471. Then run `npm run seed` and `npm run shots`.
  - Expected: six PNG files.
  - Open each one and check it: no error toast, no empty state, every name a dummy, only `example.org` addresses.
- [ ] **Step 4: Commit.**

### Task 3: The guide's check script

**Files:**
- Create: `docs/user-guide/build/check-guide.mjs`
- Test: `docs/user-guide/build/check-guide.test.mjs` (`node --test`)

**Interfaces:**
- `checkGuide(dir: string): Promise<Problem[]>`, where `Problem = { file: string, line: number, rule: string, text: string }`.
- `npm run check` exits 1 when there are any problems.

- [ ] **Step 1: Write the failing tests.** Each uses a temporary folder of small Markdown files.
  - `broken relative link` → rule `link`.
  - `missing image` → rule `image`.
  - `email at another domain`: `someone@acme.com` → rule `domain`. `ada@example.org` passes.
  - `decision number`: `D145`, `O14` or `Q05` as a word → rule `decision-number`. "COVID-19" and "v0.1" pass.
  - `link to a Stage 2 chapter that does not exist` → rule `link`. Plain text with "(full chapter coming)" passes.
  - `unfinished marker`: TODO, TBD or XXX → rule `unfinished`.
- [ ] **Step 2:** Run `node --test`. Expected: the tests fail, because the script is missing.
- [ ] **Step 3: Implement `checkGuide`.**
  - Links and images: Markdown `[..](..)` and `![..](..)`, relative only, with the `#anchor` stripped.
  - Domains: any `\b[\w.-]+@([\w-]+\.)+\w+` or `https?://` host not in `example.org`, `example.com` or `github.com/NgohCH/kainow`.
- [ ] **Step 4:** Run `node --test`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: Stage 1 pages

**Files:**
- Create in `docs/user-guide/`:
  - `README.md`
  - `quick-start-member.md`
  - `quick-start-project-manager.md`
  - `quick-start-owner-sponsor.md`
  - `quick-start-administrator.md`
  - `01-kainow-in-ten-minutes.md`
  - `rules-you-will-meet.md`
  - `glossary.md`
- Create: `docs/user-guide/build/differences.md`

**Interfaces:** Consumes the fact sheets (Task 1) and the images (Task 2).

- [ ] **Step 1: `01-kainow-in-ten-minutes.md`.**
  - The big ideas: AI proposes and people authorise; evidence; history; access follows your role.
  - The roles in one table: what each does, and who appoints it.
  - Project states and stages.
  - Finding your way, with the side menu and top bar labelled.
  - Dates are in UTC+8, and what "due soon" means.
- [ ] **Step 2: the four quick starts.** Each is five to eight steps for the first week, at most about two printed pages.
  - **Member:** sign in, Home, My tasks, start and complete a task, block a task with a reason, add a note or submit minutes for review, ask a question in Discussion.
  - **Project Manager:** create a project, invite people, get it to Active, import notes, run the AI and send proposals for authorising, manage the Work board, the deputies' differences.
  - **Owner/Sponsor:** Reviews, authorise or reject, approve changes, approve closing.
  - **Administrator:** first-time setup and the go-live checklist, people and departments, AI models and limits, the Settings hub, Operations.
- [ ] **Step 3: `rules-you-will-meet.md`.**
  - The refusals grouped by moment: signing in, inviting, starting a project, authorising, changing approved work, tasks, notes and AI, deferred and closed projects, settings.
  - Each in the rule-box form, with the exact message from the fact sheet.
  - Then "Who may approve what", one table per area: project states, proposals, changes, risks, outputs, money, roles.
- [ ] **Step 4: `glossary.md`.** Every term a person meets on screen, one or two sentences each, alphabetical. It carries the outside-organisation placeholder entry.
- [ ] **Step 5: `README.md`.**
  - What the guide is.
  - "Start here" by role: a table of which pages to read.
  - The contents list. Stage 2 chapters appear as plain text with "(full chapter coming)".
  - "Keeping this guide current": which file covers which screen; rebuild the PDF after an edit.
- [ ] **Step 6:** Run `npm run check`. Expected: no problems.
- [ ] **Step 7: Commit.**

### Task 5: The PDF

**Files:**
- Create: `docs/user-guide/build/build-pdf.mjs`
- Create: `docs/user-guide/build/guide.css`
- Create: `docs/user-guide/Kainow-User-Guide.pdf`

**Interfaces:** `npm run pdf` reads the contents order from a fixed list in `build-pdf.mjs`:
1. README
2. 01
3. the quick starts
4. rules
5. glossary

Stage 2 adds its chapters to that list.

- [ ] **Step 1: Implement `build-pdf.mjs`.**
  - Cover: "Kainow user guide", the version line "For Kainow v0.1, <date>", "Stage 1".
  - Each page becomes a `<section id="<file-stem>">` with a page break before it.
  - Links: `x.md` → `#x`, and `x.md#a` → `#a`.
  - Images are embedded as data URLs.
  - Quoted blocks that start with "Kainow says" get the class `rule`.
  - `page.pdf({ format: 'A4', printBackground: true, displayHeaderFooter: true })`, with the page number in the footer.
- [ ] **Step 2: `guide.css`.**
  - The calm look of the design sketch: one readable body size, headings with weight only, role tags as small tinted labels.
  - `.rule` boxes: a tinted background and a 3 px left edge.
  - Images at full column width with a hairline border.
- [ ] **Step 3: Run it.** Run `npm run pdf`.
  - Expected: the PDF exists.
  - Open it and check: the cover, the contents, the page breaks, the images, the rule boxes, and that the links jump inside the PDF.
- [ ] **Step 4: Commit,** with the PDF.

### Task 6: Accuracy review, then the Product Owner

- [ ] **Step 1: Dispatch a reviewer that did not write the pages.**
  - It gets the pages and the code paths, not the fact sheets' conclusions.
  - Task: check every statement, role tag, message and number against `app/web/src` and `app/src`, and list what is wrong, with file:line.
- [ ] **Step 2:** Fix what it finds. Run `npm run check` and `npm run pdf` again.
- [ ] **Step 3:** Send the PDF to the Product Owner for review, with the short list of my calls and of differences. Make their changes.
- [ ] **Step 4:** Push the branch and open the pull request into `main`.
  - The description holds what Stage 1 contains, "Where the app and the documents differ" (from `differences.md`), and what Stage 2 will add.
