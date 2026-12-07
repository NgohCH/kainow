# 2. Competitive benchmarking report, 7 December 2026

**Purpose.** This report sets out which proven usability patterns Kainow should adopt, adapt or avoid. It does not propose copying any product.

## 2.1 Method and how far to trust it

- **Sources.** Only public material was used: each product's official website, help or documentation pages, and published product pages. No accounts, trials or demos were signed up for, no one logged in and no forms were submitted. Page content was treated as data.
- **Who did the reading.** Research agents read the pages on 7 December 2026, two products each. I checked their reports against the brief and merged them. The page addresses are kept below so anyone can check them again.
- **What "verified" means here.** Nobody used these products. "Verified" means only that a pattern is *described or shown on an official page we read*. Each point carries one of these labels:
  - **Observed (page):** read in the page text, or in the alt text of images, at that address.
  - **Observed (snippet):** read in the official help article's own text as a search result shows it, because the article could not be fetched directly. This applies to help.asana.com (rendered by script) and to support.monday.com and help.clickup.com (which answered 403).
  - **Inferred:** a marketing claim, a community or third-party source, or a conclusion drawn from indirect evidence.
- **What was not checked.** No screenshot was inspected visually. No claim is made about speed, about behaviour behind a log-in, or about the products' real accessibility.
- **Changes since the brief was written.** `3.basecamp-help.com` now redirects to Basecamp 5's help (`5.basecamp-help.com`), so some Basecamp names in the brief have changed. "Hey!" is now the Notifications sidebar, and "My Assignments" is now My Tasks in the "My Bar". The second of these is inferred.

## 2.2 Assessment criteria and scoring

Each product is scored 1 to 5 on the 11 criteria below. Every score has a one-line reason in §2.4.

| # | Criterion | What a 5 means |
|---|---|---|
| C1 | Learnability for first-time users | A newcomer can do the main job without training; plain words; few new ideas |
| C2 | Navigation clarity | "Where am I, what is this, how do I get back" is always answered |
| C3 | Attention surfacing | One trustworthy place says what needs *me*, with consistent numbers |
| C4 | Task create and update efficiency | Common operations take 3 or fewer interactions, close to where the person already is |
| C5 | Project health communication | The state of a project is stated in words with a reason, at a glance |
| C6 | Role and management views | Different people get views fitted to their responsibility; management sees many projects at once |
| C7 | Visual status clarity | Status is shown by word and symbol as well as colour, and the vocabulary is fixed |
| C8 | Information density against calm | Useful density without clutter |
| C9 | Keyboard and power-user efficiency | Shortcuts and a command route, discoverable, without hiding anything from novices |
| C10 | Governance, approval and audit support | Explicit approvals, attributed history, audit trail available to the right people |
| C11 | Public accessibility commitment | A published conformance target and report (an ACR or VPAT) |

**How Kainow is scored.** Kainow is scored from this branch's own audit (`01-uiux-audit-report.md`), which looked at the actual screens. The other products are scored only from public pages, so their scores are less certain. The "after" column is filled in by the final report (deliverable 14), from the same criteria and the after-measurements.

## 2.3 Benchmarking matrix

| Criterion | Kainow before | Asana | Linear | Monday.com | ClickUp | Basecamp | Notion | Kainow after |
|---|---|---|---|---|---|---|---|---|
| C1 Learnability | 3 | 4 | 3 | 4 | 2 | 5 | 3 | see report 14 |
| C2 Navigation clarity | 4 | 4 | 4 | 4 | 2 | 4 | 3 | |
| C3 Attention surfacing | 2 | 4 | 5 | 3 | 3 | 5 | 3 | |
| C4 Task create/update | 2 | 4 | 5 | 4 | 4 | 4 | 4 | |
| C5 Project health | 2 | 5 | 4 | 4 | 4 | 5 | 3 | |
| C6 Role/management views | 2 | 5 | 3 | 3 | 4 | 4 | 3 | |
| C7 Status not by colour alone | 3 | 4 | 4 | 3 | 3 | 4 | 3 | |
| C8 Density against calm | 3 | 3 | 5 | 4 | 2 | 5 | 3 | |
| C9 Keyboard efficiency | 2 | 3 | 5 | 2 | 4 | 4 | 5 | |
| C10 Governance and audit | **5** | 3 | 2 | 2 | 3 | 2 | 2 | |
| C11 Accessibility commitment | 4 | 4 | 1 | 3 | 2 | 4 | 2 | |
| **Total (of 55)** | **32** | **43** | **41** | **36** | **33** | **46** | **34** | |

**What the matrix says.**
- Kainow's strength is governance (C10). No product in the set has explicit authorisation of proposals, an attributed approval history and scoped Audit grants built in. The governance features those products do offer are Enterprise-only or offered as templates.
- Kainow's weak criteria are about attention and roles (C3, C5, C6) and about creating work (C4). Those are exactly the patterns Asana and Basecamp do best.
- Kainow's C3 score is low because its counts contradict each other (U01, U03), not because the information is missing. That is the cheapest score to raise.

**Kainow "before": the reason for each score.**
- **C1 (3):** plain words and a clear shell. But "proposal, then authorised record" is a new idea for most people, the binder has 8 tabs plus More, and task creation is hidden (U05).
- **C2 (4):** a breadcrumb, the project header and the current menu item everywhere. "Back" returns to context.
- **C3 (2):** "Waiting for my review 0" beside "Reviews 160" (U01). Three different "due soon" counts on one Overview (U03). Needs you is not in the menu (U20).
- **C4 (2):** proposing a task takes 5 interactions on a tab most people won't look in, then about 6 more for the approver. The approval itself is required by governance, but retyping "Who" and "By when" is not (U05). Changing a status takes 2 clicks from the task page.
- **C5 (2):** facts with no stated health. Leadership must expand each project (U04, U10).
- **C6 (2):** three Home variants. PM, Owner and Sponsor are identical; Audit gets the Member page (U08, U16).
- **C7 (3):** symbol, word and colour everywhere (D174), but wrong labels on two Home tiles (U02).
- **C8 (3):** a calm look with very long pages: Overview about 3,400–4,300 px, Work about 4,400–5,200 px, Notifications 7,700 px.
- **C9 (2):** fully keyboard-operable (axe and the keyboard walks pass), but no shortcuts or command route.
- **C10 (5):** AI proposes and people authorise; approval counts; attributed history; Audit and Oversight grants; quarantine.
- **C11 (4):** the WCAG 2.2 AA target is in the product documents, with 0 axe violations over 708 states. There is no published conformance report yet, and the manual audit is planned for January.

## 2.4 Findings by product

### Asana: primary usability benchmark

| Pattern | Evidence | Principle | For Kainow |
|---|---|---|---|
| A fixed sidebar: Home, My tasks, Inbox, then teams and projects, Reporting and Portfolios, Goals; a task details pane on the right | asana.com/features/project-management (navigation links, observed page). Help screen-reader and shortcut articles (observed snippet) | Recognition over recall; consistency | **Adopt** the order: personal, then project, then oversight. Kainow already has it, apart from Needs you and Notifications |
| My tasks with "Recently assigned", "Today", "Upcoming" and "Later"; rules; an unread dot | asana.com/features/project-management/my-tasks (observed page) | Attention surfacing | **Adapt:** fixed, explained groups (Overdue, Due this week, Later, Blocked), with no user-made rules |
| A project Overview with a status button and update history | asana.com/features/project-management/status-updates (observed page) | Summary first | **Adapt** as a stated project health on the Overview (see Phase B) |
| Status vocabulary On track, At risk, Off track, On hold, Complete, with written highlights and a weekly reminder | Same page (observed). The reminder: help article (observed snippet) | Shared mental model | **Adapt.** A fixed vocabulary with a reason in words, never colour alone. Whether Kainow states health is a Product Owner decision |
| Inline "Add task", Quick Add, editing in the details pane | features/project-management (observed). Tab+Q: inferred | Fitts's law: create where you are | **Adapt:** "Propose a task" where work is seen (Work, My tasks, a task's follow-up). It stays a proposal |
| Task side panel keeping the list visible | Help (observed snippet) | Context preserved | **Already in Kainow** on the boards. Extend to Reviews |
| Five views of the same tasks | features/project-management (observed) | Flexibility | Kainow has board, list, Gantt, Bars and List. **No more views** |
| Portfolios: a status per project, owner, roll-ups, nested portfolios, drag-to-reassign workload | asana.com/features/goals-reporting/portfolios (observed page) | Overview first, zoom and filter | **Adopt** the table of projects with a health column for Leadership. **Avoid** drag-to-reassign (Kainow's rules forbid workload judgement from estimates, Product Summary §15) |
| Public accessibility conformance report targeting WCAG 2.2 AA | asana.com/resources/asana-accessibility-report (observed). A third-party gap list exists | Accountability | **Adopt:** publish an ACR after the January manual audit |
| Cognitive load | Five views, rules, Goals, Portfolios and Reporting overlapping, custom fields, a task in 20 projects | – | **Avoid** putting one task in several projects: it blurs ownership and audit |

### Linear: interaction and performance benchmark

| Pattern | Evidence | Principle | For Kainow |
|---|---|---|---|
| A calm sidebar (Inbox, My issues, Workspace, Teams); an issue as text with a properties column | linear.app/enablement/guide/navigating-linear (observed page) | Minimalist design | **Adapt** the calm. **Avoid** icon-only controls |
| C to create, drafts kept when closed, a bulk toolbar | linear.app/docs/creating-issues (observed). Bulk selection: inferred (snippet) | Efficiency; error tolerance | **Adopt** keeping a draft for "Propose a task". Bulk change already exists (D159–D163) |
| Shortcut sequences (G then I, G then M) and "?" for the list | linear.app/docs/inbox, /triage, /custom-views (observed) | Accelerators (Nielsen 7) | **Adapt:** a small set of navigation shortcuts only (go to Home, My tasks, Reviews, search, help). **No single-key actions** on governance records |
| A command palette (Cmd/Ctrl+K), separate from search | The navigating guide (observed) | Recognition over recall | **Adapt** as an extra route to pages and projects. Every action stays a visible control |
| Inline editing of title and assignee | docs/creating-issues (observed); assignee: inferred | Direct manipulation | **Avoid** for Kainow's authorised fields, which change only by proposal. Status moves (Start, Block, Complete) may be inline |
| Triage: Accept, Decline, Duplicate, Snooze, with a rotating owner | linear.app/docs/triage (observed) | One clear decision step at intake | **Adopt** as the model for Reviews: grouped, with the decision beside the item and no page jump |
| Project health icons with an "Update missing" label | linear.app/docs/project-status (observed) | Status not by colour alone | **Adopt** shape plus word (Kainow's StatusLabel already does this) |
| Speed | Marketing claim only (inferred) | Response time | Kainow already settles in under 0.3 s. Keep that and remove the repeated calls |
| Accessibility | No statement or VPAT found | – | – |

### Monday.com: visual communication benchmark

| Pattern | Evidence | Principle | For Kainow |
|---|---|---|---|
| Status column labels: a word and a colour, up to 40 per column, a "done" flag | support.monday.com articles 360001269685 and 360002159360 (observed snippet). Dashboards can merge statuses that share a colour (community report, inferred) | Recognition; WCAG 1.4.1 risk | **Kainow already does better:** a fixed vocabulary from `ui/meanings.ts`, keyed on meaning, never on colour |
| Boards as tables with collapsible groups | "Group your board by anything" (observed snippet) | Chunking | **Adopt** group rows in Reviews and Notifications (by project) |
| Progress battery and roll-up | Progress Tracking Column article (observed snippet) | Glanceability | **Adapt:** always print "24 of 68" next to the bar (Kainow already does) |
| Dashboards built from widgets | monday.com/features/dashboards (observed page; abilities inferred) | Aggregation | **Adapt:** fixed role pages, not a blank canvas. Kainow's arranging stays optional |
| A one-click "mine" person filter | Board filters (observed snippet) | Progressive disclosure | **Adopt** a "Mine" choice on the Work board |
| Inline cell editing; an item panel with Updates, Files and Activity log | 115005900249 and 360017143959 (observed snippet) | Low interaction cost | Inline only for status moves, as above |
| Audit log Enterprise-only; no built-in approvals | 360001259429 (observed snippet); approvals inferred | – | Kainow's governance is a differentiator to keep visible |
| Accessibility: working towards WCAG 2.1 AA; no VPAT | monday.com/accessibility-statement (observed page) | – | – |

### ClickUp: functional depth benchmark

| Pattern | Evidence | Principle | For Kainow |
|---|---|---|---|
| Workspace, Space, Folder (optional), List, Task, Subtask (3 to 7 levels); one task in several Lists | clickup.com/blog terms guide (observed page); nested subtasks (observed snippet) | Breaks the mental model | **Avoid.** Kainow's fixed parent, project, task and two subtask levels is right |
| 15+ views, some limited by plan | clickup.com/features/views (observed page) | Choice overload (Hick's law) | **Avoid** adding views |
| Gantt with four dependency types, automatic rescheduling, critical path, slack and baselines | clickup.com/features/gantt-chart-view (observed page, marketing) | Visible consequences | Kainow has finish-to-start, critical path, slack and Reschedule-as-proposal (D145). Baselines are outside V1.0. **No change** |
| Workload: capacity shown as colour shading | Help (observed snippet); colours from the blog (inferred) | WCAG 1.4.1 risk | **Outside V1.0** (no workload judgement from estimates). Not proposed |
| Task view with many sections; users complain of too many clicks | Help (observed snippet); feedback board (inferred) | Scanning cost | **Adapt:** a fixed order on Kainow's task page, with empty sections folded |
| 60+ dashboard cards; AI status summaries | clickup.com/features/dashboards (observed page, marketing) | Blank-canvas problem | **Avoid** |
| **Excess functionality and cognitive load** | ClickApps switch features per Space; custom fields at four levels; shortcuts off by default (observed snippet). ClickUp's own guide warns features are easy to overlook (observed page). Users ask for a minimal or classic mode (inferred) | Breaks consistency and minimalism | **The clearest warning in the set.** Kainow should not add per-project feature switches or open configuration. Role-based progressive disclosure, by default, is the alternative |
| Accessibility: a WCAG 2.2 AA programme, but the FAQ says 2.0; VPAT only on request | clickup.com/accessibility (observed page) | – | – |

### Basecamp: simplicity benchmark

| Pattern | Evidence | Principle | For Kainow |
|---|---|---|---|
| Plain, fixed-purpose tools (Message Board, To-dos, Schedule, Docs and Files, Chat) | basecamp.com/features (inferred, marketing) | Plain words | **Adopt** the plain words (Kainow mostly has them; "Action" for a task is an exception, U05) |
| A project home that starts empty in Basecamp 5; tools added, renamed or hidden per project; latest activity at the top | 5.basecamp-help.com/article/1176 (observed page) | User control | **Avoid** per-project removal of governance sections. **Adopt** "latest activity" near the top |
| Hill Charts: uphill means figuring it out, downhill means executing; snapshots with comments | basecamp.com/hill-charts; help article 1078 (observed page, text) | Uncertainty shown honestly | **Not proposed** (a new subjective field). Noted as a future idea |
| A notifications sidebar grouped as Pings, Bubbled up, New for you and Previous, with an "all caught up" state; My Bar with My Tasks and Due Today; Reports such as **Overdue grouped by lateness** and **Unassigned** | Help articles 1150, 1149 and 1161 (observed page) | One place for "what needs me" | **Adopt:** group Notifications by project and kind; overdue by lateness; an "all caught up" empty state |
| Getting-started guides by role (owner, team member, client); empty states that say what to add | 5.basecamp-help.com/category/1053 (observed page) | Help in context | **Adopt:** quick-starts by role already exist in `docs/user-guide`. Link them from Home's first visit |
| Accessibility: WCAG 2.2 AA target, axe in tests, manual keyboard and focus checks | basecamp.com/accessibility (observed page) | Accountability | The same approach as Kainow's |
| Deliberate absences: no custom fields, Gantt, approvals or audit log | Help index (inferred from absence) | Minimalism | **Copy the calm, not the gaps** |

### Notion: information organisation benchmark

| Pattern | Evidence | Principle | For Kainow |
|---|---|---|---|
| A sidebar of Teamspaces, Shared, Private and Favorites; unlimited nesting | notion.com/help/navigate-with-the-sidebar (observed page) | Flexible but weakens "where am I" | **Avoid** unlimited nesting. Keep breadcrumbs |
| The "/" menu, hover handles, toggles | notion.com/help/writing-and-editing-basics (observed page) | Progressive disclosure, but hover-only actions are hard to find | **Avoid** hover-only actions. Every governance action is a visible button |
| Several views per database, each with filters; locked views | notion.com/help/intro-to-databases, /help/timelines (observed page) | One source of data | Kainow's fixed views are right. No user-built views |
| Empty states that offer the next action; templates | /help/create-your-first-page, /help/database-templates (observed page; exact wording not stated) | Recognition | **Adopt:** each empty state names its next action and who may take it |
| A projects-and-tasks template with "Mine", "By project" and "People" views | /help/guides/getting-started-with-projects-and-tasks (observed page) | Attention filter | **Adopt** "Mine" (as above) |
| Governance: anyone can edit the schema; no built-in approvals; audit log Enterprise-only (365 days) | /help/audit-log (observed page) | – | Kainow's governance stays fixed |
| Accessibility: no statement or VPAT found; a high-contrast release note | notion.com/releases/2026-07-30 (observed page) | – | – |

## 2.5 Patterns proposed for Kainow (input to Phase B)

| Pattern | From | Kainow problem it solves | Change to governance |
|---|---|---|---|
| One trustworthy "needs me" count, the same everywhere | Basecamp, Linear Inbox | U01, U03, U15 | None |
| Overview health stated in words with its reason | Asana status updates | U10, U04 | **Needs a Product Owner decision** (a health rule) |
| A Leadership table of projects with health and attention columns | Asana portfolios | U04 | None (same summary fields) |
| "Propose a task" where work is seen, with a people picker and date box, and a draft kept | Asana Quick Add, Linear drafts | U05 | None. It is still a proposal; nothing is authorised by it |
| Reviews grouped by project, deciding in place in a side panel | Linear triage, Monday groups | U06, U21 | None. The same Authorise form and approval count |
| Notifications grouped by project and kind; settings moved out of the inbox | Basecamp sidebar | U12 | None |
| Role starting pages for Owner and Sponsor, for Audit and Oversight, and the PM's overdue | Asana My tasks and portfolios | U08, U16 | None. The tiles read existing data |
| A "Mine" filter on the Work board | Monday, Notion | Efficiency | None |
| Navigation shortcuts and a "Go to" palette, no action keys | Linear | U19 | None |
| Empty states with their next action; folded empty sections | Notion, Basecamp | U14 | None |

**Patterns rejected.** These are rejected because they conflict with Kainow's governance or V1.0 scope:
- inline editing of authorised fields;
- drag-to-reassign and capacity colouring (workload judgement is outside V1.0);
- extra view types;
- per-project feature switches;
- user-built views and fields;
- unlimited nesting;
- hover-only actions;
- single-key actions on records.
