# Kainow user guide, Stage 2: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the full reference chapters 02 to 25 of the user guide, their screenshots, and the switch-over of every "(full chapter coming)" to a real link, as one pull request.

**Architecture:** the same as Stage 1 (`docs/superpowers/plans/2026-11-30-user-guide-stage-1.md`):
- Markdown pages in `docs/user-guide/`;
- the tools in `docs/user-guide/build/`;
- fact sheets in the shared notes folder: facts-1 to facts-5 from Stage 1, and facts-6 to facts-9 for the areas Stage 1 did not cover.

**Tech stack:** unchanged (Markdown, Node, Playwright 1.65.1, marked, pg).

**Spec:** `docs/superpowers/specs/2026-11-30-v1-user-guide-design.md` (§6 chapter list and page pattern, §7 work in flight, §9 screenshots, §13 stage 2).

## Global constraints

Every Stage 1 constraint applies:
- dummy names and `example.org` only;
- port 3471 and the `kainow_guide` database only;
- never touch the demo on port 3410 (processes 35272 and 3756) or processes 7688, 26964 and 38892;
- no decision numbers;
- plain language;
- exact on-screen words in bold;
- defaults stated with who can change them;
- the page pattern of spec §6, with rule boxes as quoted blocks whose lines end in `\`;
- differences go into `build/differences.md`.

In addition:
- Each chapter opens with its title, a role line in italics (who can act, who can read), then "What this is for".
- Chapters are files `02-…md` to `25-…md`, named as in spec §6.
- Home (chapter 03): describe today's Home with the "Home is changing" note, unless the 11a.5 design is on `origin/main` when Task 3 starts.
- Outside-organisation members and Microsoft/Google sign-in: a marked placeholder in chapters 02 and 15, starting `> **Coming in a later update:**`.

## Review focus

1. **A permission stated from the documents instead of the code.** This is the commonest Stage 1 finding: Deputies' limits, and who may resume. Every "who can" cites the fact sheet's file:line.
2. **A sequence that the app does not enforce**, such as "dates before resume". Describe what is required and when it is checked, not an order the app does not need.
3. **A message paraphrased instead of quoted**, such as "approval(s)". Quote exactly, or use "…" for the parts that vary.
4. **Screenshots** showing an error, an empty state that should have content, or a non-dummy name.
5. **A chapter longer than about 15 printed pages.** Split it, and say so in the ledger.

---

### Task 1: Fact sheets for the areas not yet covered

- [ ] Four readers write facts-6 to facts-9:
  - Notes, Discussion and reminders;
  - AI help and Timeline;
  - Resources, Outputs, project Settings, and held and deleted items;
  - Sub-projects, People, lifecycle screens, Leadership, Analytics and Security review.
- [ ] Check that each sheet cites file:line for its messages and role checks.

### Task 2: More demo data and the remaining screenshots

**Files:**
- Modify `docs/user-guide/build/seed.mjs`: add, still by API calls where possible and by inserts only where Stage 1 already allowed them:
  - a discussion thread with replies, and a meeting with an AI minutes draft stored as Kainow stores one;
  - a Restricted note;
  - a resource line and a budget;
  - an output;
  - a deferred project (so the History list has content);
  - a parent project with two sub-projects and one shared item;
  - a leadership grant for Sam Sponsor;
  - planned starts and one "starts after" link, so the Gantt shows a forecast and a critical path.
- Modify `docs/user-guide/build/screenshots.mjs`: add these shots:
  - `projects`, `new-project`, `overview`, `task-page`, `my-tasks`, `reviews`, `proposals-tab`;
  - `discussion`, `notes`, `timeline-gantt`, `reschedule`, `people`, `resources`, `outputs`;
  - `project-settings`, `parent-grid`, `leadership`, `operations`, `my-profile`.

Steps:
- [ ] Run reset, start, seed and shots (see `build/README.md`).
- [ ] Check each image by eye.
- [ ] Commit.

### Task 3: Chapters 02 to 25

Write them in this order, committing after each group:

| Group | Chapters |
| --- | --- |
| A, personal | `02-signing-in.md`, `03-home.md`, `04-my-tasks-and-reviews.md`, `25-my-profile-and-display.md` |
| B, projects and work | `05-projects.md`, `06-inside-a-project.md`, `07-tasks-and-subtasks.md`, `08-proposals-and-authorising.md`, `09-changing-approved-work.md`, `10-questions-decisions-risks.md` |
| C, sources and AI | `11-notes-and-minutes.md`, `12-discussion-and-meetings.md`, `13-ai-help.md`, `14-timeline-and-gantt.md` |
| D, running a project | `15-people-and-roles.md`, `16-resources-and-budget.md`, `17-outputs-and-exports.md`, `18-project-settings.md`, `19-project-lifecycle.md`, `20-sub-projects.md`, `21-reminders-and-emails.md`, `22-held-and-deleted-items.md` |
| E, organisation | `23-leadership-audit-oversight.md`, `24-administrators.md` |

- [ ] After each group, `npm run check` passes.

### Task 4: Link everything up

- [ ] `README.md`: the contents list links every chapter; drop the "first part" note and "(full chapter coming)"; extend the "Keeping this guide current" table.
- [ ] Quick starts and `01`: replace each "(full chapter coming)" with a link, and add "More in…" links to the matching chapters.
- [ ] `build/build-pdf.mjs`:
  - `PAGES` in contents order: README, 01, quick starts, 02 to 25, rules, glossary;
  - the cover line no longer says "Part 1".
- [ ] `npm run check` and `npm test` pass, and `npm run pdf` builds.
- [ ] Commit.

### Task 5: Accuracy review, Product Owner review, pull request

- [ ] Two fresh reviewers, each given half the chapters and the code paths (not the fact sheets), check every statement against the code.
- [ ] Fix what they find, then run check, test and pdf again.
- [ ] Send the PDF to the Product Owner, and make their changes.
- [ ] Push and open the pull request into `main`, with the new differences.
