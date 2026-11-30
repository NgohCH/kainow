# Kainow V1.0 user guide: design

**Date:** 30 November 2026
**Asked for by:** the Product Owner: "I need to have a user guide ready - kainow is very complex thus a detailed user guide is a must."
**Status:** approved by the Product Owner, 30 November 2026

## 1. Intent

Kainow is about to go out as the v0.1 test release (D127). It has many screens, roles and rules, and a newcomer meets refusals ("needs an Owner or Sponsor", "Deadline review required", "Blocked: no spending allowance") without knowing why. The guide tells each kind of person what they can do, how to do it, and why Kainow sometimes says no, in plain language.

Success: a tester or a new member of staff can do their first useful loop and find the answer to "why can't I…?" in the guide without asking anyone.

## 2. Readers (settled with the Product Owner)

First readers, in order of care:

1. **v0.1 testers**, trying the test release.
2. **Everyday staff:** Members, Project Managers, Deputies, Owners and Sponsors.
3. **Enterprise Administrators**, who set up and run Kainow.

Leadership-access holders and Audit or Oversight grant holders get their own shorter chapter.

Nobody is assumed to be a developer. No code, no API routes, no database words.

## 3. Goals, non-goals, anti-goals

**Goals**

- Cover everything a person sees and does in the web app on the current `main`.
- Organise it by role (quick starts) and by task (reference chapters).
- Explain every rule a person can run into, with the reason, and say who can do what instead.
- Stay current: the chapters live beside the code, so a change to a screen can update its chapter in the same pull request.

**Non-goals**

- Installing, operating or updating the server. That stays in `INSTALL.md` and `docs/operations/`. The guide covers only the Administrator's screens.
- A specification. The guide describes behaviour; it does not add rules.

**Anti-goals** (the guide has failed if it does these, however complete it looks)

- It describes what the specification says rather than what the app does today.
- It contains a real organisation's name or domain. Examples use Example Organisation and `example.org`, with dummy people.
- It hides a rule behind jargon ("O14", "D145", "permission matrix"). Decision numbers do not appear in the guide.

## 4. Approaches considered

| | Approach | Trade-off |
| --- | --- | --- |
| **A (chosen)** | A folder of Markdown chapters in `docs/user-guide/`, plus a script that builds one printable PDF | Readable on GitHub and kept current with the code; one more script to maintain |
| B | One long Markdown file, plus the PDF | Simpler to print; hard to navigate (about 150 pages) and to update one screen at a time |
| C | A Word master copy | Easy to hand out; drifts from the product because nobody edits it when the code changes |

The Product Owner chose A on 30 November 2026. The printable copy is a PDF rather than Word, because Word would need an extra tool (Pandoc) installed and a PDF prints and emails as well. That was my call.

## 5. What the Product Owner decided

- **Format:** Markdown in the repo, plus a printable PDF.
- **Screenshots:** key screens only, about 15 to 25.
- **Detail:** a short quick start per role, then full step-by-step reference chapters, with the rules and the reasons for refusals.

## 6. Shape of the guide

```
docs/user-guide/
  README.md                      Contents; which chapters to read for your role
  quick-start-member.md          Your first day as a Member
  quick-start-project-manager.md Your first day as a Project Manager or Deputy
  quick-start-owner-sponsor.md   Your first day as an Owner or Sponsor
  quick-start-administrator.md   Your first day as an Enterprise Administrator
  01-kainow-in-ten-minutes.md    The big ideas, the roles, project states, finding your way (side menu, top bar, search, bell, AI meter, person menu)
  02-signing-in.md               Sign-in codes, invitations, sessions, signing out everywhere, account holds
                                 + PLACEHOLDER: people from other organisations, Microsoft/Google sign-in
  03-home.md                     Home and Needs you
  04-my-tasks-and-reviews.md     My tasks; Reviews
  05-projects.md                 The Projects list, New project, parent projects, Duplicate, History and archive
  06-inside-a-project.md         The project header, the tabs, the Overview tab
  07-tasks-and-subtasks.md       Work tab (board and list), the task page, statuses, blocking, completing, reopening, evidence
  08-proposals-and-authorising.md AI proposals and the review screen, correcting a proposal, people's proposals, Authorise, Authorise several, how many approvals
  09-changing-approved-work.md   Propose a change, change requests, cancelling, deadline review
  10-questions-decisions-risks.md
  11-notes-and-minutes.md        Notes tab: importing, versions, audiences, restricted sources, shareable summaries
  12-discussion-and-meetings.md  Discussion tab, threads, meetings and AI-drafted minutes, publishing minutes
  13-ai-help.md                  Ask panel, AI drafts, feedback, automatic analysis and its status, spending limits and My AI use
  14-timeline-and-gantt.md       Gantt, Bars and List; forecasts; the critical path; Reschedule
  15-people-and-roles.md         People tab: roles, small teams, inviting, expiry, holds, Audit and Oversight grants
  16-resources-and-budget.md     Resources tab, the overlap warning, budget and spending
  17-outputs-and-exports.md      Outputs tab: submitting, registering, approving, audiences, filing, CSV exports
  18-project-settings.md         Settings tab, box by box, and who may change what
  19-project-lifecycle.md        Draft, Planned, Active, Deferred, Closed; stages; resuming; closing; archiving
  20-sub-projects.md             Parent projects, shared items, the Grid, Announcements
  21-reminders-and-emails.md     The bell, reminders, escalation, action-item emails and digests
  22-held-and-deleted-items.md   Reporting a suspected secret, held items, deleting and restoring
  23-leadership-audit-oversight.md Leadership summary; Audit and Oversight access
  24-administrators.md           First-time setup and the go-live checklist, the Settings hub box by box, Analytics, Operations, Security review
  25-my-profile-and-display.md   My profile, department, appearance, tab style, spacing, side menu
  rules-you-will-meet.md         Every refusal people commonly meet: what it says, why, and who can help; "who may approve what" tables
  glossary.md
  images/                        Screenshots (PNG)
  build/                         The PDF build script and the screenshot script, with their README
```

Each reference chapter follows one pattern: **what this is for** (two or three sentences), **who can use it**, **what you see** (with a screenshot where the chapter has one of the key screens), **how to…** (numbered steps for each task), **rules you will meet** (the refusal, why, who can help), and **related chapters**.

**How a page looks** (approved by the Product Owner from a sketch on 30 November 2026, who said the look matters for comprehension):

- A small header line carries the guide's name and the chapter.
- Role tags under the title say who can act (for example Owner, Sponsor) and who can only read.
- Each screenshot has numbered callouts, explained in a short list beside it or under it.
- Steps are numbered, with button and tab names in bold, exactly as the app shows them.
- Each rule is a highlighted box in three parts:
  - **Kainow says:** the exact message;
  - **Why:** the reason;
  - **What to do / Who can help:** the way forward.
- A "Related" line ends the page.

In Markdown the rule boxes are quoted blocks. The PDF styles them as tinted boxes with a coloured left edge.

Each quick start is at most about two printed pages: the five to eight things that person does in the first week, each linking to its chapter.

## 7. Work in flight elsewhere

- **Home dashboard (11a.5, branch `TheLord/11a5-home-dashboard`).** Home becomes a customisable dashboard. If its design (`docs/superpowers/specs/2026-11-30-v1-home-dashboard-11a5-design.md`) and code are on `main` when chapter 03 is written, chapter 03 describes the new Home from them. If they are not, chapter 03 describes today's Home and opens with a marked note: "Home is changing: a customisable dashboard is coming in the next update." It gets rewritten once 11a.5 merges (a follow-up if this guide merges first).
- **Outside-organisation members and Microsoft/Google sign-in (branch `TheLord/wonderful-pascal-c41c4b`).** Still in planning. Chapter 02, chapter 15 and the glossary carry a clearly marked placeholder ("Coming in a later update: people from other organisations, and signing in with Microsoft or Google"), written so it can be replaced without restructuring. If it merges first, its sections are written in instead.

## 8. Accuracy: how every statement gets checked

1. The source of truth is the web app on `main` (`app/web/src`): screen wording, buttons, which roles see which control, and the refusal messages the server returns (`app/src`). The key documents and design specs give the reasons behind the rules.
2. Where the documents and the app differ, the guide follows the app, and the difference is listed for the Product Owner in the hand-over note. It is not silently "fixed" either way.
3. Button and label names are quoted exactly as the app shows them, in bold.
4. Once a chapter is drafted, a reviewer who did not write it checks it against the code and the running app.

## 9. Screenshots

- Taken from a copy of Kainow running on its own database (`kainow_guide` on the test container, never the demo on port 3410), on a free port, filled with dummy people at Example Organisation (`example.org`).
- Taken by a committed Playwright script (`docs/user-guide/build/screenshots.mjs`), so they can be retaken when screens change.
- Desktop width, light theme, default colour scheme.
- Candidate list (about 20): sign-in page; Home; My tasks board; Reviews; Projects list; New project form; project Overview; Work board; task page; AI review screen; Authorise form; Discussion with a meeting; Notes with the audience panel; Ask panel with an answer; Timeline Gantt; Reschedule; People tab; Resources tab; Outputs tab; project Settings; parent Grid; Leadership summary; Settings hub; Operations page.

## 10. The printable PDF

`docs/user-guide/build/build-pdf.mjs` joins the chapters in contents order, turns them into one HTML page (cover, contents with page numbers where the browser supports it, one chapter per page break, images embedded), and prints it to `docs/user-guide/Kainow-User-Guide.pdf` with Playwright's Chromium, the browser tool `tests/browsers` already uses. The PDF is committed, so the Product Owner can open or email it without building anything. Running the script again after a chapter changes rebuilds it.

## 11. Calls I made (for the Product Owner to check)

- **Rule values.** The guide states each rule with Kainow's default value and says who can change it ("by default one Owner or Sponsor approves; your Administrator can require more"). It also says where a person can see the value in force for their project. Then the guide stays right for an organisation that changes a setting, and a reader still gets a concrete answer.
- **Which version it describes.** The current `main` at the time of the pull request. v0.1 is cut from `main` (D127), so the two are the same.
- **AI screens in screenshots.** No live AI provider and no paid key. The screenshot database is seeded with example proposals, answers and drafts written as dummy data, labelled exactly as the app labels AI output. This is demo data in a database, not a stand-in for the AI in a test. So the screenshots can be retaken at no cost, and the same way each time.
- **Staying current.** `docs/user-guide/README.md` ends with a short "Keeping this guide current" section: which chapter covers which screen, and "rebuild the PDF after editing a chapter". A line saying the same goes into the repo's contributor notes, if there are any. No CI check is added.
- **Reviews.** Each group of chapters is checked against the code by a reviewer agent that did not write it. The Product Owner reviews the PDF, which is easier to read than Markdown on GitHub, and marks anything wrong or unclear.
- **Differences between the documents and the app.** These go in the pull request description, under "Where the app and the documents differ", so the Product Owner can rule on each one.

## 12. Left to the builder

- Exact wording, and which tasks get numbered steps and which get a short paragraph.
- Which demo data to seed for the screenshots, beyond `seed-demo`.
- The PDF's typography (a calm, readable layout using the app's bundled fonts if they suit print).
- Splitting a chapter that grows past about 15 printed pages.

## 13. Two stages (the Product Owner's choice: testers need it soon)

**Stage 1, its own pull request, first:**

- `README.md`;
- the four quick starts;
- `01-kainow-in-ten-minutes.md`;
- `rules-you-will-meet.md`;
- `glossary.md`;
- the PDF build script and the screenshot script;
- the screenshots those pages use (about 6: sign-in, Home, a project's Work board, the AI review screen, the Authorise form, the Settings hub).

Each step in a quick start names the screen and the buttons, so it works even before its full chapter exists. Where a full chapter is not written yet, the step says "(full chapter coming)" rather than linking to a missing file.

**Stage 2, a second pull request:** chapters 02 to 25, the remaining screenshots, and the quick starts' links switched over to the new chapters.

The Product Owner reviews each stage as a PDF before its pull request merges.

## 14. Done

- Both stages merged, the guide complete and accurate for `main` at the time of each pull request, with the two placeholders in section 7.
- The Product Owner has approved this shape and reviewed both drafts.
- Each stage reaches `main` through a pull request, with the PDF built from the same commit.
