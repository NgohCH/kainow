# 3. UI/UX improvement roadmap (Phase B proposal)

**Status: approved by the Product Owner on 7 December 2026, with the recommended answers (D177 option A, D178 yes, D179 yes, on by default). All five slices built by 8 December 2026.**

Implementation (Phase C) starts only when both of these are true:
1. the design-system PR (branch `TheLord/ui-design-audit`, D174–D176) is merged into `main`, and merged into this branch;
2. the Product Owner has approved this proposal and answered the decisions in §3.7.

The proposal builds on the design system and layouts in D174–D176. It does not redo or undo them.

Related documents:
- [01 Audit report](01-uiux-audit-report.md): findings U01–U24 that this roadmap answers.
- [02 Competitive benchmarking](02-competitive-benchmarking.md): the patterns proposed and rejected (§2.5).
- [04 Design system additions](04-design-system.md): the few new parts the changes need.
- [05 User journey assessment](05-user-journey-assessment.md): the "before" figures used in §3.4.
- [06 Role-based experience](06-role-based-experience.md): what each role sees first.

## 3.1 In one page

Kainow's interface is fast, consistent and accessible. Its weak point is **trust in what it tells people**: Home says nothing needs your review while the menu says 160 things do (U01); tiles carry the wrong meaning label (U02); the Overview gives three different "overdue" numbers without saying why (U03). In a governance product that comes first.

The proposal has **13 changes in 5 slices**. Each slice is a set of reviewable commits that leaves the product working.

| Slice | What it fixes | Findings | Size | Needs a PO decision? |
|---|---|---|---|---|
| **1. Numbers people can trust** | One review count everywhere; correct meaning labels; every count says what it counts | U01, U02, U03, U15, U23 | Small | No |
| **2. Faster everyday work** | "Propose a task" where work is seen, with a people picker and a date box; Authorise beside the row; Reviews grouped by project; a main action on the task page | U05, U06, U07, U14, U21 | Medium | No (governance unchanged) |
| **3. The right first screen for each role** | Starting pages for PM, Owner and Sponsor, and Audit and Oversight; a Leadership table of projects; a project attention statement | U04, U08, U10, U16 | Medium | **Yes**: D177, D178 |
| **4. Less to read, easier to find** | Notifications grouped; Needs you in the menu; Work tab and Administrator's Projects page tidied; "Go to" palette and navigation keys | U12, U13, U17, U18, U19, U20, U22 | Medium | **Yes**: D179 (keys) |
| **5. Phone and speed** | Task and its actions first on a phone; remove repeated API calls | U09, U11 | Small | No |

**What does not change:**
- who may do what (every server check stays as it is; hiding a button never replaces a check);
- the database schema (no new tables or columns in any slice; §3.6 explains the one possible exception if option C is chosen for D177);
- API contracts. Two small changes, both additive or corrective: the Home review count includes proposals (change 1.1), and Home's `groups` gains two fields so it can tell Owners and Sponsors, and Audit holders, apart ([06 §6.2](06-role-based-experience.md#62-how-kainow-tells-the-roles-apart));
- how AI proposals, human proposals and authorisation work;
- any existing page or function (nothing is removed; some things move or fold).

## 3.2 Guardrails for every change

1. **Authorisation is unchanged.** A person still proposes; an Owner or Sponsor still authorises. A shortcut, a side panel or a new entry point calls the same API, and the server checks it the same way.
2. **The design system is the only toolkit.** New screens use the D174 parts (`Button`, `Notice`, `StatusLabel`, `FactsPanel`, `DataTable` and others). Where something new is needed, it is added to the design system first (see [04](04-design-system.md)).
3. **Status never relies on colour alone.** Every new label has a symbol, a word and a colour, from `ui/meanings.ts`.
4. **No hover-only actions, no single-key actions on records** (§2.5 rejected patterns).
5. **Every count states its scope** ("yours", "in this project", "in the next 7 working days").
6. **Accessibility stays at 0 axe violations**, at the 4 sizes, for every role.
7. **No screen gets slower.** Every screen settles in under 0.3 s today on 3,000 tasks; that is the ceiling.

## 3.3 The changes

Each change lists the findings it answers, where it lives in the code, and its risk.

### Slice 1: Numbers people can trust

**1.1 One review count everywhere (U01).**
- **Now:** Home's "Waiting for my review" counts approvals, minutes, questions and deadline reviews. The side menu's Reviews badge and the Reviews page also count proposals. A Sponsor sees 0 on Home and 40 in the menu.
- **Proposed:** the Home count uses the same kinds as the menu. The server list `REVIEW_KINDS` (`app/src/home/home.service.ts:48`) gains `proposal`, so it matches `KIND_GROUP` in `app/web/src/ui/attention.ts`. A unit test pins the two lists together so they cannot drift again.
- **Risk:** low. The tile's number goes up for people with proposals to authorise. That is the correct number.

**1.2 Correct meaning labels on tiles (U02).**
- **Now:** "Significant risks 16" shows "⚠ Overdue". "On time in my projects 36%" shows a green "✓ Done".
- **Proposed:** each tile's meaning follows its content:
  - risk tiles use the existing **attention** meaning ("! Needs attention"), not "⚠ Overdue";
  - percentage tiles ("on time") show **no** status label, because no rule says what a good or poor percentage is;
  - a count of zero shows no status label, rather than "✓ Done".
  - No new meaning is added to `ui/meanings.ts`; a test checks each tile's meaning against its kind.
- **Risk:** low.

**1.3 Every count says what it counts (U03).**
- **Now:** on a Member's Overview, "Overdue" reads 20 in one place and 3 in another; "Due soon" reads 1, 13 and 9.
- **Proposed:** every count carries its scope in its label: "Overdue in this project 20", "Overdue and yours 3", "Due in the next 7 working days 9". Where two boxes show the same thing with the same scope, one is removed.
- **Risk:** low. Words change; numbers do not.

**1.4 Do not show review work to people who cannot act (U15).**
- **Now:** a Member and an Audit holder see "Proposals 40" in the review colour.
- **Proposed:** for someone who cannot authorise, the count has no status label (plain text, not the review colour) and reads "Proposals waiting for the Owner or Sponsor 40". The Proposals tab stays visible (they may read it).
- **Risk:** low. Visibility is unchanged; only the label and colour change.

**1.5 AI allowance shown neutrally (U23).** The top-bar allowance link uses the top bar's ordinary text colour. The warning style stays only for the one message that reports a problem ("AI spending is not set up, so extraction is off"). No new threshold is added. **Risk:** very low.

### Slice 2: Faster everyday work

**2.1 "Propose a task" where work is seen (U05).**
- **Now:** Project → Proposals tab → "Propose something" → kind "Action" → 10 fields, with "Who" and "By when" as free text. Unless the text matches exactly, the Owner or Sponsor picks the person and date again when authorising.
- **Proposed:**
  - a **"Propose a task"** button on the Work tab, on My tasks (with a project picker) and on the task page ("Propose a follow-up task", linked to the task);
  - the form opens in a side panel with **3 fields shown**: title (required), who (a people picker of project members), by when (the D174 `DateField`). "More details" reveals the rest (milestone, planned start, starts after, estimate, repeats);
  - the kind "Action" is shown as **"Task"** in the interface. The stored value stays `action`, so no data or API changes;
  - when the Owner or Sponsor authorises, the person and date proposed are **already filled in**. They can change them. This needs no API change: the picker writes the person's exact name and the date into the existing `owner` and `due` text fields, and `AuthoriseForm` already pre-selects a person whose name matches (`likelyAssignee`) and a date it can read (`defaultDueOn`). Today that match works only when the proposer happens to type the name and date exactly;
  - an unsent form is kept as a draft on the device until it is sent or discarded.
- **Governance:** unchanged. The result is still a proposal. Nothing becomes a task until an Owner or Sponsor authorises it.
- **Risk:** medium. This touches the proposal form, which is central. Mitigation: the API call is the same, and existing proposal tests plus new web tests cover it. Open PRs #66 and #67 (first sign-in, project creation) do not touch this form; I will check again before starting.

**2.2 Authorise beside the row (U06, U07).**
- **Now:** on a 40-row proposals table, Authorise opens its form below the table, about 40 rows from the row that was pressed. The Overview's "Needs attention" lists all 40 proposals.
- **Proposed:**
  - Authorise opens in a **side panel** beside the table, with the proposal's details on the left of the panel and the existing `AuthoriseForm` below them. Closing returns focus to the row;
  - "Needs attention" shows at most **5 items per kind** and a line "and 35 more proposals: open Proposals ›".
- **Governance:** unchanged. The same `AuthoriseForm`, the same approval count, the same API.
- **Risk:** low to medium (focus handling in the panel is the main care point; the a11y walk covers it).

**2.3 Reviews grouped by project (U21).**
- **Now:** a flat list of 160 rows, each "Authorise a proposal: …".
- **Proposed:** grouped by project, then by kind, each group folded to 5 with "Show all". Each row opens the same side panel as 2.2. "Authorise several" (`AuthoriseSeveral.tsx`) is offered **within one project's group**, exactly as it works inside the project today.
- **Not proposed:** authorising several across different projects at once. That would widen what one action does, so it stays out (see §3.6).
- **Risk:** low.

**2.4 A main action on the task page (U14).**
- **Now:** six equal buttons: Start, Block, Complete, Propose a change, Add subtask, Propose cancellation. Empty sections each take a heading and a line.
- **Proposed:**
  - one **main button** that follows the task's state: Start (not started), Complete (in progress), Unblock (blocked);
  - the others stay visible as secondary buttons; Propose cancellation becomes a danger button in "More actions";
  - empty sections fold into one line: "No description, source, evidence or subtasks yet." with an "Add…" menu.
- **Governance:** unchanged; the same actions, with the same checks.
- **Risk:** low.

### Slice 3: The right first screen for each role

Full detail and wireframes are in [06 Role-based experience](06-role-based-experience.md). In short:

**3.1 Starting pages by role (U08).** Today there are three starting pages: organisation, lead and member. The proposal adds two and adjusts one, using **only tiles that already exist**:
- **Project manager:** add "Overdue in my projects" (`proj.overdue`), which exists but is not on the page.
- **Owner and Sponsor:** a decisions-first page: "Waiting for my review or decision" first, then risks, overdue and on time in their projects.
- **Audit and Oversight:** a read-only page listing the projects they may examine, each with links to its decisions, approvals and change history (U16).
- Existing personalised layouts are **kept**. Only people who never customised their Home see the new starting page. "Reset to my role's default" gives the new one on request.
- **Needs a PO decision: D178**, because the starting pages are described in spec section 6.

**3.2 Leadership as a table of projects (U04).**
- **Now:** 40 collapsed cards showing name and state; the facts appear only after expanding each.
- **Proposed:** a sortable table, one row per project: name, owning department, PM, stage, task completion, on time, overdue, blocked, significant risks, next milestone, attention flags. A row opens the current card's detail in a side panel. The filters fold into one line ("Filters: all departments, active ›").
- **Data:** the leadership summary already returns every one of these fields (`app/src/leadership/summary.service.ts:151–170`). No new data, no API change.
- **Risk:** low to medium (a large table on a phone: it becomes a list of compact rows below 768 px).

**3.3 A project attention statement (U10).** One sentence at the top of the Overview and in each Leadership row. **Needs a PO decision: D177**, because it may add a rule. The options are in §3.7.

### Slice 4: Less to read, easier to find

**4.1 Notifications grouped (U12).**
- **Now:** 133 unread items on a 7,700 px page, nearly all "Urgent", each with its own Mark read button; email settings for 12 projects and away dates underneath.
- **Proposed:** grouped by project, then by kind, folded to 5 per group, with "Mark this group read". Email settings and away dates move to **My profile → Notifications**, with a link from the Notifications page.
- **Not changed:** which notifications are sent, or what "Urgent" means.
- **Risk:** low.

**4.2 Needs you in the side menu (U20).** Add "Needs you" to the Work group, with its count, above Reviews. **Risk:** very low.

**4.3 Home without repeats (U18).** A task shown in a tile's list is not listed again in Needs you on the same page; on a phone, tiles become a compact two-column grid. **Risk:** low.

**4.4 Work tab tidied (U13).**
- remove the repeated headings ("Decisions" and "Risks" said twice);
- risk review dates in words ("Saturday 19 December"), like every other date;
- "Report a suspected secret" moves into each row's "More" menu instead of 20 visible links;
- a **"Mine"** filter on the board.
- **Risk:** low. These are D174 leftovers.

**4.5 Administrator's Projects page (U17).** A table with a filter and a search; role holders shown as a count ("PM, Owner, Sponsor, 6 members ›") that opens the full list; empty "Deferred" and "Closed" tables replaced by one line. **Risk:** low.

**4.6 Analytics folded (U22).** Each report group folds; only the first group opens. **Risk:** low.

**4.7 "Go to" palette and navigation keys (U19).** `Ctrl+K` (and `/`) opens a "Go to" box: pages, projects and tasks by name. `G` then `H` goes Home, `G` then `T` My tasks, `G` then `R` Reviews, `G` then `N` Needs you, `?` lists the keys. **No key performs an action on a record** (no "approve" key, no "complete" key). Keys are off inside text boxes and can be turned off in My profile. **Needs a PO decision: D179** (a small one: whether navigation keys are on by default).

### Slice 5: Phone and speed

**5.1 Task first on a phone (U09).** *Built 8 December 2026: on a 390 px phone the task's title moved from 439 px to 150 px down and Start from 966 px to 308 px. The facts and the project's buttons fold under "Tabs" with the tabs.* Below 768 px, the project header shrinks to one line (project name and a "Tabs ›" button that opens the tab list) on task pages. The task's title, status and main action appear within the first screen. **Risk:** low to medium; the a11y walk at phone size covers it.

**5.2 Remove repeated API calls (U11).** Work reads its pending changes 4 times; the Overview reads closure, deadline review and dashboard twice each; Proposals reads twice. One read per screen, shared through the existing data hooks. **Risk:** low. Measured before and after in [09](09-performance-comparison.md).

## 3.4 Before-and-after workflows

The "after" figures are **design targets**, counted from the proposed screens. They will be measured on the built screens in Phase D and reported in [05](05-user-journey-assessment.md). "Interactions" are clicks, key presses that submit, and choices, as counted in report 05.

| Journey (report 05) | Workflow | Before | After (target) | How |
|---|---|---|---|---|
| Home (no number) | See what needs me | Home says 0 reviews; the true number is in the menu | One count, the same on Home, in the menu and on Needs you | 1.1, 4.2 |
| 5 | Propose a task (proposer) | 5 interactions from the project; 10 fields shown; "Who" and "By when" typed as text | 3 interactions from Work, My tasks or a task; 3 fields shown; person and date picked | 2.1 |
| 5, 6 | Authorise that task (Owner or Sponsor) | About 6; person and date retyped; form opens 40 rows away | About 3; person and date already filled in; form beside the row | 2.1, 2.2 |
| 7 | Update a task's status | 2 (find the button among six) | 2, with the right button already the main one | 2.4 |
| 10 | Find delayed activities (PM) | Not on the PM's Home; Projects filter or Work: 3 | Home tile "Overdue in my projects" → list: 2 | 3.1 |
| 12 | Review and approve many proposals | 160-row flat list; form opens below the table | Grouped by project; decide in a side panel; Authorise several within a project | 2.2, 2.3 |
| 13 | Review project progress (Sponsor) | Read 4 tiles and 3 lists with three scopes of "due"; 40 proposal links first | One attention statement with its reasons; every count states its scope; at most 5 items per kind | 1.3, 2.2, 3.3 |
| – | Leadership: which projects need attention | Expand up to 40 cards | Sort one table by overdue, blocked or risks | 3.2 |
| 14 | Manage risks (PM) | Below the board, ISO dates | Dates in words; repeated headings removed | 4.4 |
| 16 | Review notifications | 133 separate items, 7,700 px | Groups by project and kind; mark a group read | 4.1 |
| 20 | Review governance records (Audit) | More → History, plus the Work and Proposals tabs: 3 | Starting page links straight to decisions, approvals and change history: 2 | 3.1 |
| 7 on a phone | Act on a task from a phone | Title and Start about 900 px down | Within the first screen | 5.1 |

Journeys not listed keep their current flow; their screens only gain the slice 1 wording.

## 3.5 Representative screen designs

Wireframes in text. Exact spacing, type and colour come from the D174 tokens.

### "Propose a task" side panel (2.1)

```
┌ Work ─────────────────────────────────────┬─ Propose a task ──────────── ✕ ┐
│ [Propose a task]  [Mine] [All]            │ Project   Load Project 01      │
│                                           │ Title *   [___________________]│
│  Not started (12)   In progress (8)  ...  │ Who       [Pick a person    ▾] │
│  ┌──────────────┐  ┌──────────────┐       │ By when   [ 18 Dec 2026  📅 ]  │
│  │ Task card    │  │ Task card    │       │ ▸ More details                 │
│  └──────────────┘  └──────────────┘       │                                │
│                                           │ ⓘ This becomes a task when the │
│                                           │   Owner or Sponsor authorises. │
│                                           │ [Send proposal]  [Keep draft]  │
└───────────────────────────────────────────┴────────────────────────────────┘
```

### Reviews grouped by project, deciding beside the row (2.2, 2.3)

```
Reviews                                         Waiting for you: 160
▾ Load Project 01 (40)            [Authorise several in this project]
   Task: Prepare site survey           proposed by A. Member, 2 Dec  [Open ›]
   Task: Order cabling                 proposed by A. Member, 2 Dec  [Open ›]
   … 35 more  [Show all]
▸ Load Project 02 (38)
▸ Load Project 03 (12)
                                         ┌─ Authorise: Prepare site survey ── ✕ ┐
                                         │ Proposed by  A. Member               │
                                         │ Source       Human proposal          │
                                         │ Who          B. Engineer   (filled)  │
                                         │ By when      18 Dec 2026  (filled)   │
                                         │ Approvals    1 of 2 needed           │
                                         │ [Authorise] [Return with a note]     │
                                         └──────────────────────────────────────┘
```

### Task page with a main action (2.4)

```
Prepare site survey                                   ● In progress
[Complete]   Block   Propose a change   Add subtask   More actions ▾
─────────────────────────────────────────────────────┬──────────────────
No description, source, evidence or subtasks yet.    │ Facts
[Add… ▾]                                              │ Assignee  …
Discussion                                            │ Due       …
```

### Leadership table (3.2) and the Owner/Sponsor and Audit starting pages (3.1)

These are in [06 Role-based experience](06-role-based-experience.md), §6.3–6.5.

## 3.6 Scope and risk assessment

**In scope:** the 13 changes in §3.3, their web tests, the a11y walk, the user guide and administrator guide updates, and the "after" measurements.

**Out of scope (and why):**

| Item | Why it is out |
|---|---|
| Authorising several proposals across projects in one action | Widens what a single authorisation does. A governance change, not a UI one |
| Inline editing of authorised fields | Bypasses the change-proposal route (§2.5 rejected) |
| Drag to reassign, capacity colours, workload views | Workload judgement is outside V1.0 |
| New view types (timeline, calendar boards), user-built views or fields | Outside V1.0 scope |
| Single-key actions on records | Too easy to trigger by mistake in a governance product |
| A PM-declared project status (D177 option C) | Needs new stored data; would be a separate change with its own decision |
| Moderated testing with newcomers | Needs real people (report 01 §1.7). Recommended before release; not something this branch can do |

**Risks and how they are handled:**

| Risk | Likelihood | Effect | Handling |
|---|---|---|---|
| A count changes and people think something broke (1.1, 1.3) | Medium | Low | Release note in plain words: "Home now counts proposals you can authorise" |
| Personalised Home layouts lost | Low | Medium | Saved layouts are not touched; only defaults change (3.1) |
| Side panels trap focus or lose it | Medium | Medium | One shared panel part (04), keyboard tests, a11y walk at 4 sizes |
| A shortcut fires while typing | Low | Low | Keys off in text boxes; can be turned off; no action keys |
| Clash with open PRs #66 and #67 | Low | Medium | They touch first sign-in and project creation; checked again before each slice; this branch merges `main` before the PR |
| The design-system PR changes before it merges | Medium | Medium | Phase C starts only after it is merged and merged here |
| Server suite time (about 2.5–3 hours) | Certain | Low | Run once on the finished branch, in the background |

## 3.7 Decisions needed from the Product Owner

The next free Decision Register number is **D177** (checked on `main` and on this branch on 7 December 2026). Decided 7 December 2026 as recommended, and recorded in the Decision Register as D177–D179.

**D177: How should Kainow say whether a project needs attention? (U10)**

| Option | What it is | New rule? | New data? | Recommendation |
|---|---|---|---|---|
| **A. Attention statement** | A sentence built from facts Kainow already shows: "Needs attention: 5 overdue tasks, 1 missed milestone, 2 significant risks." or "Nothing needs attention." No judgement word | No | No | **Recommended.** It answers "is anything wrong, and what?" with no new rule to agree or explain |
| B. Computed health word | "On track", "At risk" or "Off track" from a stated rule (for example: Off track if a milestone is missed or a Critical risk is open; At risk if anything is overdue or blocked) | **Yes**, the thresholds | No | Possible later, once A has been used and the thresholds are agreed |
| C. PM-declared status | The PM writes a status and a short note each week, as in Asana | Yes | **Yes** (new stored status) | Not recommended for this branch |

**D178: Starting pages by role (U08, U16).** Spec section 6 describes three starting pages. Approve the proposed split into five (member, PM, Owner and Sponsor, Audit and Oversight, organisation), using existing tiles only, with saved layouts left untouched? **Recommended: yes.**

**D179: Navigation keys (U19).** Approve a "Go to" palette (`Ctrl+K`) and navigation-only keys (`G H`, `G T`, `G R`, `G N`, `?`), **on by default** and able to be turned off in My profile? **Recommended: yes, on by default.** No key ever acts on a record.

**Not escalated** (they change no business logic, governance, security, architecture or scope; recorded here so they can be challenged): the wording "Task" for the stored kind `action`; grouping Reviews and Notifications; moving notification settings into My profile; the task page's main button; removing repeated API calls.

## 3.8 Order of work in Phase C

1. Merge the design-system branch (once merged into `main`) into this branch.
2. Slice 1, then slice 5.2 (small, independent, measurable).
3. Design-system additions from [04](04-design-system.md) (the side panel and the grouped list).
4. Slice 2.
5. Slice 3 (after D177 and D178).
6. Slice 4 (after D179 for 4.7), then 5.1.
7. User guide and administrator guide updates alongside each slice.
8. Phase D: web tests, the a11y walk, the smoke test, the "after" measurements and screenshots, the server suite once, merge `main` and the sister branch again, open the PR. Not merged without the Product Owner.
