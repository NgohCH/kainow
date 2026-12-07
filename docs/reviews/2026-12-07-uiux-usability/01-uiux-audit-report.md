# 1. UI/UX audit report (Phase A baseline), 7 December 2026

For the Product Owner. This is the baseline before any usability change. Nothing in the product has changed because of this report.

**What was tested.** Branch `TheLord/uiux-usability-bc7d80`, cut from `TheLord/ui-design-audit` at `a2179fe`. That branch already has the D174–D176 design system and layouts. So this report measures Kainow *after* the design-system work and looks at usability, not at how the screens look.

## 1.1 How the audit was done

- **The application was run locally**, using the documented test procedure (`docs/operations/load-test.md`):
  - built from source and migrated onto a scratch database, `kainow_test_uiux_demo`;
  - seeded with the load-test data set: "Example Organisation" (example.org), 200 people, 5 departments, 40 Active projects, 3,000 tasks, 400 decisions, 400 risks, 1,600 proposals waiting, 300 notes and 120 discussion threads. All of it is dummy data.
- **Seven people, one per role.** Each one signed in with an emailed code and used the real API and screens:

  | Role | Test account | Notes |
  |---|---|---|
  | Project member | `load-117` | Member in 3 projects |
  | Project manager | `load-002` | PM of 4, Owner of 4, Member of 4 |
  | Project owner | `load-006` | |
  | Project sponsor | `load-011` | Also `load-021`, by hand |
  | Senior management | `load-150` | Organisation-wide leadership grant, given through the API |
  | Audit | `load-160` | Time-limited Audit grant on Load Project 01: requested by the Administrator, approved by the Sponsor through the API |
  | Enterprise Administrator | `load-001` | |

- **A measurement walk**, `tests/uiux/measure.mjs` (new, reusable for the "after" run):
  - opened every main screen for each person at four sizes: laptop 1366×768, desktop 1920×1080, tablet 820×1180 and phone 375×812;
  - recorded for each screen how long it took to settle, the API requests (and repeats), the page height, the number of controls, any sideways scroll and any failed request;
  - took a screenshot of each: 102 in all, kept on the build PC; a selection is in [`before/`](before/). The figures are in [`before/measurements.json`](before/measurements.json).
- **Hand walks in the browser** as a Sponsor (`load-021`) and a Project Manager (`load-004`): approving a proposal and proposing a task, with each interaction counted.
- **The code was read** for the routes, side menu, project tabs, Home's starting pages per role, the propose form and the API calls.
- **Earlier evidence was reused** rather than repeated: the sister branch's design audit (`docs/reviews/2026-12-07-design-ui-audit.md`) and its accessibility walk (708 screen states, 0 axe violations).

**Limits.**
- No real people took part. Every finding below comes from inspection, measurement or a scripted walk. Any claim about how easy a newcomer finds something still needs real users (§1.7).
- The contract register is Off in the seed, so its screens were not walked.
- External partners and sub-project screens were not re-walked. The sister branch walked them.

## 1.2 Current UI/UX inventory

**The shell** (`ui/AppShell.tsx`, `ui/menu.ts`). This is the same for everyone, apart from the role-dependent items:

| Area | What is there |
|---|---|
| Side menu, *Work* | Home, My tasks, Reviews (with a count), Projects |
| Side menu, *Your projects* | The first 10 current projects by name, then "All projects" |
| Side menu, *Organisation* | Leadership (grant holders), Contracts (when the register is On and the person may see it), Analytics (Administrator), My AI use, Resource catalogue (maintainers and Administrator) |
| Side menu, *Administration* | Settings (21 setting pages in 4 groups), Operations, Security review (designated reviewers) |
| Top bar | Organisation logo and name, search box ("Search your projects"), bell with an unread count, AI allowance meter (on project pages), person menu (My profile, Arrange my Home page, sign out) |
| Not in the menu | Needs you (`#/needs-you`, reached from Home), Notifications (from the bell), Search results, My profile |

**Project workspace** (`ui/projectTabs.ts`, D175):
- **Main tabs:** Overview, Discussion, Notes, Proposals, Work, Timeline, People, Settings.
- **More:** Resources, Outputs, AI, Drafts, Assist review, Feedback, History, Deleted items, Closing, Deadline review.
- **Parent projects:** Overview, Grid, Sub-projects, Shared items, Announcements, Timeline, People, Settings, then More.
- **Task page:** breadcrumb, then a main column and a facts panel with the actions.
- **Work tab:** board or list of tasks, then Repeating tasks, Questions, Decisions and Risks, one after another on one page.
- **Timeline:** Gantt, Bars or List.

**Home** (`homeItems.ts`, 11a.5). Tiles, charts and lists that each person can rearrange. The starting page has only **three** variants:

| Variant | Who gets it |
|---|---|
| Organisation | Leadership-grant holders and the Administrator |
| Lead | Any PM, Deputy, Owner or Sponsor, all with the same page |
| Member | Everyone else, Audit and Oversight included |

**Size.**
- 143 view files in `app/web/src/views`.
- 34 shared parts in `app/web/src/ui`.
- No global keyboard shortcuts and no command palette. The review screen has its own keys.

## 1.3 Baseline measurements (laptop 1366×768)

| Screen | Member | PM | Sponsor | Admin | Notes |
|---|---|---|---|---|---|
| First load (bundle, session, shell) | 240 ms, 13 requests | 260 ms | 213 ms | 250 ms, 14 | Fast |
| Home | 1,491 px tall | 1,714 | 1,625 | 2,359 | First screen shows tiles only; the lists start below |
| My tasks | 1,344 px | 1,906 | 771 | 1,842 | Board by status |
| Reviews | 771 px | **6,085 px** (160 rows) | 1,784 | 6,129 | One row per proposal, no grouping |
| Notifications | 1,812 px | **7,694 px** | 2,091 | 7,733 | 133 unread items, then email settings for each project |
| Search "budget" | 2,371 px | 7,842 px | 1,179 | 7,980 | |
| Project Overview | 3,362 px, 16 requests, 2 repeated | 3,845, 20 requests, 3 repeated | **4,301** | 3,928 | |
| Project Work | 4,352 px, 62 buttons | 4,672 | **5,232 px, 122 buttons** | 4,716 | Board, then decisions and risks |
| Proposals | 3,928 px | 3,928 | 3,928, **147 buttons** | 3,972 | |
| Task page | 1,215 px | 1,239 | 1,071 | 1,163 | |
| Leadership (desktop) | – | – | – | – | **6,579 px** for 40 projects (management account) |
| Analytics (Admin) | – | – | – | **22,934 px, 626 buttons** | |
| Projects (Admin) | – | – | – | **4,836 px** (phone **17,673 px**) | "Every project and its role holders" in full |

- Every screen settled within 30–260 ms with 40 projects and 3,000 tasks. Raw speed is not a problem today.
- The cost of the long pages is scrolling and scanning, not waiting.
- No screen scrolled sideways at any of the four sizes.
- No request failed for any role, except the Audit person before their grant was approved. That case correctly answered 404.

**Repeated API calls** (Project Manager, one visit per tab):
- **Overview:** 20 requests. `closure`, `deadline-review` and `dashboard` are each read twice.
- **Work:** `changes?status=pending` is read **4 times**.
- **Proposals:** `proposals` and `changes` are each read twice.
- Every tab change reads the project header's `dashboard`, `closure` and `deadline-review` again.

## 1.4 Prioritised findings

**Priority scale (from the brief):**
- **P0:** stops successful use or creates material risk.
- **P1:** a significant usability problem.
- **P2:** an efficiency or experience improvement.
- **P3:** cosmetic or optional.

**No P0 was found.**
- No journey is broken.
- No permission leaked in the walk.
- The accessibility walk has 0 axe violations.

The P1 list has several items where Kainow tells a person something **wrong or contradictory** about what needs them. In a governance product those come first.

### P1: significant usability problems

| ID | Finding | Evidence | Who it hurts |
|---|---|---|---|
| U01 | **Home says nothing waits for your review while the menu says 40 or 160 do.** The Home tile "Waiting for my review" counts approvals, minutes, questions and deadline reviews only. The side menu's Reviews count also includes proposals. Someone who trusts Home misses their approvals. | Sponsor: tile 0, menu 40. PM: tile 0, menu 160. `home/home.service.ts:48` (`REVIEW_KINDS` without `proposal`) against `ui/AppShell.tsx:46` (`reviewItems`) | Owners, Sponsors, PMs |
| U02 | **Home tiles carry the wrong meaning label.** "Significant risks 16" shows "⚠ Overdue". "On time in my projects 36%" shows a green "✓ Done", which reads as good news for a poor figure. | `before/laptop-pm-home.jpg` | Leads, management |
| U03 | **The Overview gives different numbers for the same thing without saying why.** For a Member: Overdue tile 20, "Needs attention" Overdue 3, "At a glance" 20. Blocked: 2 and 7. Due soon: 1, "Due in 14 days" 13, "At a glance" 9. The scopes ("yours", "14 days", "7 working days") are never stated. | `before/laptop-member-project-overview.jpg` | Everyone |
| U04 | **Leadership cannot see project health without opening each project.** The Leadership page lists 40 collapsed cards with only name and state. Overdue, blocked, risks and dates appear only after expanding each one. The filters take about 350 px at the top. | `before/desktop-leadership-leadership.jpg` | Senior management |
| U05 | **Creating a task is hidden and asks for things twice.**<br>– The only way in is Project → Proposals tab → the quiet "Propose something" button → kind "Action" (the app says "task" everywhere else).<br>– "Who" and "By when" are free text, and the Owner or Sponsor types them again as a real person and date when authorising.<br>– All ten fields show at once.<br>– There is no "Propose a task" on Work, on My tasks or on the task page (for a follow-up).<br>Cost: 5 interactions for the proposer and about 6 for the approver. | `views/HumanProposals.tsx:286–360`; hand walk | PMs, Members |
| U06 | **Authorise opens far from the row.** On a 40-row proposals table, Authorise opens its form below the table, about 40 rows away from the row that was pressed. | Hand walk as Sponsor (`load-021`) | Owners, Sponsors |
| U07 | **"Needs attention" has no limit.** A Sponsor's Overview lists all 40 proposals as 40 identical links (about 850 px) before anything else. | `before/laptop-sponsor-project-overview.jpg` | Owners, Sponsors |
| U08 | **Home is the same for every lead and wrong for some roles.**<br>– PM, Owner and Sponsor get one starting page.<br>– The PM's page has no "Overdue in my projects" tile, only their own overdue tasks and the projects' blocked ones.<br>– Owners and Sponsors get operational tiles rather than decisions and deliverables.<br>– Audit and Oversight get the Member page, with tiles about their own tasks, which they never have. | `homeItems.ts:74–92`; screenshots | PM, Owner, Sponsor, Audit |
| U09 | **On a phone, the task and its actions are below the first screen.** The project header and four rows of tabs take about 500 px before the task's title, and Start is about 900 px down. | `before/phone-member-task.jpg` | Members on phones |
| U10 | **No sentence says whether a project is healthy.** The Overview shows facts (counts, a forecast finish) but nothing like "on track" or "at risk". Sponsors and management must work it out from 4 tiles and 3 lists. Kainow has no health rule today, so adding one is a product decision (see the Phase B proposal). | Overview, Leadership | Sponsors, management |

### P2: efficiency and experience

| ID | Finding | Evidence |
|---|---|---|
| U11 | Repeated API calls on project tabs (§1.3): Work reads its pending changes 4 times, and every tab change re-reads the header's three reads. | `before/measurements.json`; request log |
| U12 | **Notifications are a 7,700 px page.** 133 unread items, nearly all marked "Urgent", each in its own box with its own Mark read button. Nothing is grouped by project or kind. Email settings for each of 12 projects, and away dates, sit underneath. | `before/laptop-pm-notifications.jpg` |
| U13 | **The Work tab is one long page:** board, repeating tasks, questions, decisions and risks.<br>– "Decisions" and "Risks" are each said twice (heading, then caption).<br>– Risk review dates are ISO ("2026-12-19").<br>– "Report a suspected secret" is a link on every row (20 identical links).<br>These are left over from the D174 work. | `before/laptop-member-project-work.jpg` |
| U14 | **The task page lists six equal buttons with no main one** (Start, Block, Complete, Propose a change, Add subtask, Propose cancellation). Empty sections (Description, Source, Evidence, Subtasks) each take a heading and a line. | `before/laptop-member-task.jpg` |
| U15 | **People who cannot act are told about work for others.** A Member sees "Proposals 40" in the review colour and a "Waiting for review 40" tile, though they cannot review. So does an Audit holder. | Member and Audit Overview |
| U16 | **Audit and Oversight have no governance view.** Approval history, decision records and the change trail are under More → History, or spread across tabs. Their Home is the Member page. | `before/laptop-audit-project-overview.jpg` |
| U17 | **The Administrator's Projects page** spells out every role holder of all 40 projects in one paragraph per project, with no filter: 4,836 px on a laptop and 17,673 px on a phone. Empty "Deferred" and "Closed" tables show their headers. | `before/laptop-admin-projects.jpg` |
| U18 | **Home repeats itself.** The same overdue tasks appear in the tile, in Needs you and in My tasks. On a laptop the first screen is all tiles. On a phone each tile is a full-width box about 165 px tall. | `before/laptop-member-home.jpg`, `before/phone-member-home.jpg` |
| U19 | **No keyboard route for frequent users:** no shortcuts and no command palette. Search exists but only searches projects' content from the top bar. | Code |
| U20 | **Needs you, the one list of everything waiting for a person, is not in the side menu.** It can be reached only from Home. | `ui/menu.ts` |
| U21 | **Reviews is a flat list of 160 rows**, every one "Authorise a proposal: …", with no grouping by project or source and no way to act on several. "Authorise several" exists, but only inside the project. | `before/laptop-pm-reviews.jpg` |
| U22 | **The Analytics page is 22,934 px with 626 buttons.** | Measurement |

### P3: cosmetic or optional

| ID | Finding |
|---|---|
| U23 | The top bar shows the AI allowance as red link text ("…left this month: MYR 1000.00 of MYR 1000.00") even when nothing is spent. Red suggests a problem. |
| U24 | On project pages for leads, the side menu lists 10 projects and the tab row 9 tabs. The project name appears in the side menu, the breadcrumb and the page title. That is acceptable, but it is noted for the layout work. |

## 1.5 Role-based usability assessment

Each person's first screen and the questions the brief asks: *Where am I? What am I looking at? What needs my attention? What can I do next?*

| Role | Where am I / what am I looking at | What needs my attention | What next | Assessment |
|---|---|---|---|---|
| Project member | Clear. Greeting, then tiles; breadcrumb and header in a project | Clear: overdue 8, blocked 2, due today 1 | The task list is below the fold. On a task, six equal buttons | Good base. Attention is shown three times, and the actions lack a main button |
| Project manager | Clear | **Misleading**: "Waiting for my review 0" beside "Reviews 160". The projects' overdue count is not on Home | The project Overview mixes scopes (U03). Creating a task is hidden (U05) | Fair. The numbers disagree |
| Project owner | Same Home as the PM | Same as the PM. Acceptance and decisions are not surfaced on Home | Authorise works, but its form opens far away (U06) | Fair |
| Project sponsor | Same Home as the PM | Same as the PM. 40 proposals listed one by one on the Overview | Same as Owner | Fair |
| Senior management | Leadership page, 4 organisation tiles | Only totals: 839 overdue, 280 blocked. Which projects are in trouble is not visible without expanding each | Expand 40 cards | **Poor** for its purpose (U04) |
| Audit / Oversight | Member Home; the project Overview reads "Audit access (read-only)" in the facts panel | Tiles about review and tasks that do not apply | History, decisions and approvals are spread across tabs and More | **Poor** for its purpose (U16) |
| Administrator | Organisation Home, Settings hub (21 pages, grouped, searchable), Operations | Go-live and backup banners are clear | Settings hub is good. The Projects page is overlong (U17) | Good for settings, weak for oversight of projects |

## 1.6 What already works and should stay

- **The shell.** The side menu, the top bar, the breadcrumb and the project header with its tabs and More. "Where am I" is answered everywhere.
- **The design system (D174).** One status label (symbol, word and colour), danger buttons, notices and empty states. Status never relies on colour alone.
- **The facts panel** on the Overview and the task page.
- **Needs you, Home's tiles and their "Open ›" links** to filtered lists, where the list says what it is filtered by.
- **The Settings hub:** grouped, searchable, with one purpose line per setting.
- **Speed.** Every screen settles in under 0.3 s on 3,000 tasks.
- **Governance in the interface.** "AI proposed" is distinct, "Human proposal — no discussion source" is labelled, authorisation is an explicit step, and the approval count is stated.

## 1.7 What needs real people

These acceptance criteria cannot be judged by inspection and are **not assessed** here:

- whether a first-time user finds their assigned work without help;
- whether users create and update ordinary tasks without documentation;
- whether managers understand project health "without navigating multiple screens", as people rather than as a count of screens;
- the newcomer five-minute first loop (`Kainow-V1.0-User-Journeys-and-Product-Acceptance-Criteria.md` §10).

They need a moderated session with newcomers, as §10 of that document requires.
