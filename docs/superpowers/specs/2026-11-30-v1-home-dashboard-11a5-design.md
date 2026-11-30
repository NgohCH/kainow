# Sub-project 11a.5: Home as a personal dashboard

Status: Approved by the Product Owner, 30 November 2026; built 30 November 2026 (decision D146, catalogue C122). Built after 11a.4 (Gantt, PR 32) and before v0.1. Build rulings are in section 14.

## 1. Why

The Product Owner, 30 November 2026: "The Home page doesn't look impressive. It should show charts and graphs, boxes with numbers that will link to projects and tasks. I would prefer an option for the user to decide what they want to see within the page, so those boxes and graphs can be dragged around or added or removed."

Three kinds of people open Home, and each should get a useful page at a glance:
- a **team member** checking their own work;
- a **Project Manager or Owner** wanting a bird's-eye view of their projects;
- **management** (leadership access, Administrators) overlooking the whole landscape.

The PO's layout rule: **number boxes and charts go on top, lists at the bottom**, and the lists become compact, in **two or three columns**.

A person in several projects with different roles sees all of them on the **same** page. Each project contributes what that person's role there lets them see (PO, 30 November 2026).

## 2. Goals, non-goals, anti-goals

**Goals**
- Home shows number boxes ("tiles"), charts and compact lists, in three bands in this order: tiles, charts, lists.
- Every tile and every chart bar or segment links to the list of tasks or projects behind its number.
- Each person adds, removes and rearranges their own tiles, charts and lists, by mouse, touch or keyboard. Their layout is saved with their display preferences and remembered.
- Each kind of person gets a starting page suited to them (§6). "Put back the default" returns to it.

**Non-goals**
- Resizing tiles or charts. Sizes are fixed per kind (§8).
- Charts over time, except the Administrator's existing weekly trend (§5.3). Kainow keeps no daily snapshots of a person's work.
- Changes to the Leadership, Analytics or project Figures pages, other than the link filters in §7.
- New measures. Every figure is one Kainow already defines (D88, D139, task completion, significant risks, Needs you).

**Anti-goals** (failure even if it works)
- A figure counts something the person cannot read today: a project they are not in, a held or Deleted record, or a restricted value. The same rules apply as for Home, Leadership and Analytics today.
- A chart carries meaning by colour alone, or has no text or table equivalent.
- Arranging works only with a mouse.
- The page scrolls sideways at 375 px.
- Needs you disappears. It is the essential warnings list (§11 of the spec: "preserve essential warnings"), so it can be moved but never removed.

## 3. Approaches

1. **One "Home figures" service on the server (chosen by the PO).** `GET /dashboard/home` returns every tile and chart the person may have, already computed and checked against their access project by project. The web draws them and saves the layout in preferences.
2. **Compute in the browser from the existing Home, Leadership and Analytics replies.** Rejected: the cross-project charts need data those replies do not carry. The browser would fetch more than it shows, and the sums would live in web code.
3. **Each tile or chart fetches its own endpoint.** Rejected: 15 to 20 requests per Home visit, and the access checks repeated in many places.

## 4. The page

```
Good morning, Aina                                   [Arrange my page]
Monday 30 November 2026 · Updated 1 minute ago

[Overdue 3] [Due soon 8] [Waiting for my review 5] [Blocked 2]       ← tiles band (4 per row on desktop)
[Projects 6] [On time 84%] [Significant risks 4] [Open questions 7]

[Progress of my projects] [Tasks due, next 6 weeks] [Tasks by state]  ← charts band (3 per row)

[Needs you        ] [My tasks         ] [My projects      ]          ← lists band (3 columns)
```

- **Tiles** are the existing `StatTile`: label, big number, a short note, and a coloured top edge with its word (never colour alone). The whole tile is a link, and it shows an "Open ›" cue at its **bottom right**, below the note, so it never overlaps the title (PO, 30 November 2026).
- **Charts** are drawn in-house as SVG or HTML, like `StackedBar` and the Timeline bars, with no new library. Each chart has a title naming the measure and period, its values written on or beside the marks, and a "Show as a table" toggle that swaps the chart for a table of the same numbers.
- **Lists** are compact versions of today's Needs you, My tasks and My projects. Each shows its first **5** rows and a link to the full list: "All n ›" for Needs you and My projects, "All your tasks (n open)" for My tasks, since that page also shows tasks completed in the last 30 days.
  - Needs you opens the new page `#/needs-you`, the full queue with today's Board / By project views (C116 `views.needsYou` moves there).
  - My tasks opens `#/my-tasks`.
  - My projects opens `#/projects`.
  - The project rows keep today's state and progress. The expandable detail moves to the project's own Figures.
- **Widths.** At 1200 px and up: tiles 4 per row, charts 3 per row, lists 3 columns. From 700 to 1199 px: tiles 2, charts 2, lists 2. Below 700 px: everything is one column.
- **Loading and errors.** Each band shows "Loading" while the reply is awaited. A tile whose value could not be worked out shows "Not available" with the reason, never 0. A zero is shown as **0**.
- The "Updated …" line keeps the existing staleness wording (D50).

## 5. The catalogue

Each item has a fixed key, kept in one catalogue file shared by the server and the web (`app/src/dashboards/home-items.ts`, mirrored in `app/web/src/homeItems.ts`, with a test that the two lists match). An item is **available** to a person only when its rule below holds. The server returns only available items. The web offers only available items in "Add to your page".

### 5.1 My work (everyone signed in)

| Key | Kind | Shows | Opens |
|---|---|---|---|
| `my.overdue` | tile | My overdue tasks; note: "Oldest n days late" | `#/my-tasks?show=overdue` |
| `my.dueSoon` | tile | Due in the next 7 working days (D139); note: "n due today" | `#/my-tasks?show=due-soon` |
| `my.reviews` | tile | Waiting for my review: exactly what the Reviews page lists (Needs you items in the "review" group of `web/src/ui/attention.ts`: approval, minutes, question, deadline_review), counted as items | `#/reviews` |
| `my.questions` | tile | Questions waiting for me (Needs you `question`) | `#/needs-you?kind=question` |
| `my.riskReviews` | tile | Risk reviews due (Needs you `risk_review`) | `#/needs-you?kind=risk_review` |
| `my.blocked` | tile | My blocked tasks | `#/my-tasks?status=blocked` |
| `my.done30` | tile | Tasks I finished in the last 30 days | `#/my-tasks?show=completed` (completed in the last 30 days, the same window as today's "Show completed") |
| `my.byState` | chart | My open tasks by state: one stacked bar, Not started / In progress / Blocked, plus Completed in the last 30 days | segment opens `#/my-tasks?status=<state>` |
| `my.dueWeeks` | chart | My tasks due, week by week, next 6 weeks (columns; weeks start Monday, UTC+8), with an "Overdue" column first | a column opens `#/my-tasks?due=<from>..<to>` (overdue column: `show=overdue`) |
| `list.needsYou` | list | Needs you, compact. **Cannot be removed** | `#/needs-you` |
| `list.myTasks` | list | My tasks, compact (overdue first, then due soon, then later) | `#/my-tasks` |
| `list.myProjects` | list | My current projects, compact | `#/projects` |

"My tasks" means the same tasks as `/dashboard/me` `myTasks` today: assigned to me, live, not held.

### 5.2 My projects (anyone with at least one current project)

"My projects" means the person's current projects (Draft, Planned, Active), the same set as Home's project table today (D138), **in any role**: Member, Deputy, PM, Owner, Sponsor, or an Audit or Oversight grant. A project where the person's membership is On Hold counts in `proj.count` only, as it does today (name only, no figures).

Each figure counts, per project, only what that person may read there under today's rules (`canReadContent`, `liveRecordSql`, `unheldRecordSql`, measures version 2). The three **management figures** count only projects where the person is PM, Deputy, Owner or Sponsor (PO, 30 November 2026):
- `proj.risks` and `proj.questions` below;
- `proj.onTimeChart`.

The tiles say so in their note ("in the 3 projects you lead").

| Key | Kind | Shows | Opens |
|---|---|---|---|
| `proj.count` | tile | My current projects; note "4 Active, 2 Planned" | `#/projects` |
| `proj.overdue` | tile | Overdue tasks in my projects (whole projects, leaf tasks as the project figures count them) | `#/projects?has=overdue` |
| `proj.blocked` | tile | Blocked tasks in my projects | `#/projects?has=blocked` |
| `proj.onTime` | tile | On time in my projects: "97 of 115 tasks due so far are done" (D88, summed over projects) | `#/projects?sort=onTime` |
| `proj.risks` | tile (management) | Significant risks (High or Critical, not Resolved), in projects I lead | `#/projects?has=risks` |
| `proj.questions` | tile (management) | Open questions in projects I lead | `#/projects?has=questions` |
| `proj.progress` | chart | Progress of my projects: one horizontal bar per project, task completion %, "Progress not yet measurable" written where it applies; at most 8 bars, most overdue first, then "and n more" | a bar opens the project |
| `proj.onTimeChart` | chart (management) | On time by project: one bar per project I lead | a bar opens the project's Figures |
| `proj.dueWeeks` | chart | Tasks due in my projects, week by week, next 6 weeks, with Overdue first | a column opens `#/projects?has=due&from=..&to=..` |
| `proj.byState` | chart | Tasks by state across my projects (stacked bar) | segment opens `#/projects?has=<state>` |

The project measures follow the parent rules of D144. A parent's figures are its sub-projects' combined, labelled as the parent already labels them ("all items"). A sub-project the person reads only through the parent counts once, under the parent.

### 5.3 Organisation (leadership access or Administrator)

- **Available** to a person with an Active leadership grant (D89): figures over the projects of their grant scope, built from the same service as the Leadership page (`LeadershipSummaryService`). Only approved summary fields are used: status, owning department, overdue, blocked, significant risks and on-time. The person's hidden leadership fields do not affect these items.
- **Available** to an Enterprise Administrator: figures over the whole organisation, built from the Analytics panels (`PanelsService`, `TrendsService`), which are counts and project names only.
- A person who is both uses the Administrator source.
- **Which projects count (both sources alike).** Projects in every status except archived Closed ones; a parent project counts through its sub-projects (as Analytics does today), never itself. `org.active` and `org.byState` therefore count the same way for a leader and an Administrator over the same projects; the leadership source is called with all statuses, not its page default.

| Key | Kind | Shows | Opens |
|---|---|---|---|
| `org.active` | tile | Active projects; note "n Planned, n Deferred" | leaders `#/leadership?status=active`, Administrators `#/analytics?panel=progress&status=active` (the link names exactly the statuses it counts) |
| `org.overdue` | tile | Overdue tasks across the organisation (or scope) | leaders `#/leadership?sort=overdue`, Administrators `#/analytics?panel=problems` |
| `org.blocked` | tile | Blocked tasks across it | as above |
| `org.risks` | tile | Significant risks across it | as above |
| `org.byState` | chart | Projects by state (bar per state: Draft, Planned, Active, Deferred, Closed) | a bar opens `#/leadership?status=<s>` / `#/analytics?panel=progress&status=<s>` |
| `org.byDept` | chart | Overdue and blocked by owning department (grouped bars, at most 10 departments, then "and n more") | a bar opens the same filtered by department |
| `org.onTimeByDept` | chart | On time by owning department | as above |
| `org.trend` | chart (Administrators only) | Tasks that became overdue each week, last 12 weeks, from the existing `tasks_became_overdue` weekly series (a flow, not a count of overdue tasks at each week's end; the title and table say "became overdue") | `#/analytics?panel=trends` |

## 6. Starting pages

A person who has never arranged their page sees a starting page built from the groups they qualify for, **highest group first**, at most **8 tiles and 4 charts**, with all three lists.

| Person | Tiles | Charts |
|---|---|---|
| Team member only | my.overdue, my.dueSoon, my.blocked, my.done30, my.reviews (if any reviews can reach them, otherwise my.questions) | my.byState, my.dueWeeks |
| Leads at least one project (PM, Deputy, Owner, Sponsor) | my.overdue, my.dueSoon, my.reviews, proj.blocked, proj.count, proj.onTime, proj.risks, proj.questions | proj.progress, proj.dueWeeks, proj.byState |
| Leadership grant or Administrator | org.active, org.overdue, org.blocked, org.risks, my.overdue, my.dueSoon, my.reviews, then proj.count if they have projects | org.byState, org.byDept, org.onTimeByDept (Administrators: org.trend instead of org.onTimeByDept), then proj.progress if they have projects |

Lists start in the order Needs you, My tasks, My projects. Today's saved choices carry over: a list hidden under the old "Home sections" setting starts hidden, in the saved order.

## 7. Links behind the numbers

Every tile and chart mark opens a list that shows exactly the records behind its number. This needs filters that the list pages read from the address:
- **My tasks** (`#/my-tasks?…`):
  - `show=overdue|due-soon|completed`;
  - `status=not_started|in_progress|blocked`;
  - `due=YYYY-MM-DD..YYYY-MM-DD`;
  - the existing project filter as `project=<id>`.
  - The page shows the active filter as a removable chip ("Showing: overdue ✕").
- **Needs you** (`#/needs-you?kind=…`): the full queue, filtered to one kind, with the same chip.
- **Projects** (`#/projects?…`):
  - `has=overdue|blocked|risks|questions|due|not_started|in_progress|completed`, with `from`/`to` for `due`;
  - `sort=onTime`;
  - the existing state filter as `status=`.
  - The `has=` filters are computed by the server from the same measures. With a `has=` filter the Projects table gains a column "Behind this number" with each project's count (e.g. 5 overdue tasks), and a line above the table: "3 projects have overdue tasks (12 tasks)". The tile's number equals the **sum** of that column. `has=risks` and `has=questions` list only projects the person leads (PM, Deputy, Owner, Sponsor), as the tiles count.
- **Leadership** and **Analytics**: their existing filters (`status`, `department`, the Analytics panel) are read from the address too.

A count and its list must agree. A test (§11) compares each tile's number with the list its link opens, for a seeded person in every group: the number of rows for task lists, Needs you and Reviews; the sum of the "Behind this number" column for `#/projects?has=`.

**Routing.** Today `App.tsx` matches `#/my-tasks` and `#/projects` exactly; routing changes to match the path and read the query string.

## 8. Arranging the page

- **"Arrange my page"** (a button by the greeting) switches Home into arranging mode. Nothing else on the page changes meaning. "Done" ends it.
- **Bands are fixed.** Tiles stay in the tiles band, charts in the charts band, lists in the lists band, so boxes and charts are always on top and lists at the bottom (PO, 30 November 2026). Items move only within their band.
- In arranging mode each item shows:
  - a drag handle;
  - "Move earlier" and "Move later" buttons;
  - a "Remove" button (none on Needs you, which reads "Always shown").
- **Dragging** uses pointer events (mouse, pen and touch), with a placeholder showing where the item will land. There is no new library.
- **Keyboard:**
  - Tab reaches each item's handle. Space or Enter picks it up, the arrow keys move it, Space or Enter drops it, and Escape puts it back.
  - The Move earlier and Move later buttons do the same in one press, and are the alternative to dragging that WCAG 2.2 (2.5.7) asks for.
  - A polite live region says what happened, e.g. "My overdue tasks moved to position 3 of 8".
  - Focus stays on the moved item.
- **Add to your page:** a tray under the bands lists the available items not shown, grouped as My work, My projects and Organisation. Each has a short description and an "Add" button, and is added at the end of its band. Limits are **12 tiles**, **6 charts** and **3 lists**. At a limit, Add is disabled with the reason ("Up to 12 boxes: remove one first").
- **Put back the default** asks once ("Put back the starting page for your roles? Your arrangement will be replaced.") and then shows the §6 starting page.
- **Saving** happens after every change, through the existing `PUT /me/preferences`, and shows "Saving", "Saved" or "Could not save: try again" (spec §11). If preferences failed to load, arranging is turned off with the existing message.
- **Customise panel.** Its "Home sections" fieldset is removed, since arranging now lives on Home itself (spec §11: "personal colours, arrangement and reset live on dashboards"). The reset on My profile also resets the Home layout.

## 9. Saved layout

`Prefs.home` gains `layout`:

```
home: {
  layout: null | { tiles: ItemKey[]; charts: ItemKey[]; lists: ItemKey[] },
  showCompleted, includeArchived   // kept
}
```

- `null` (the default) means "use the starting page for my roles", worked out on each visit. A person who gains a role later then gets the matching items until they arrange the page themselves.
- `normalisePrefs` keeps every known key of the right kind, with no duplicates, and always with `list.needsYou` in `lists`. It does not cut a band to the limits, since the limits count only keys available to the person now (below): a saved band may hold more, and is bounded by the catalogue (17 tiles, 10 charts, 3 lists). The 12/6/3 limits are applied by the web when adding. The stored jsonb stays NO_USER_TEXT: keys come from the fixed catalogue.
- **Unavailable keys.** A saved key that is not available now (a role ended, a grant expired) is kept in the saved layout but not shown, so it returns if the role does. The tray does not offer it, and it does not count towards the limits.
- **Migration.** The old `home.order` and `home.hidden` are read once into `layout: null` plus the hidden lists: "myTasks" maps to `list.myTasks` and "myProjects" to `list.myProjects`. Hidden lists are then dropped from the computed starting page. No database migration is needed, since preferences are already jsonb. If the builder prefers a one-off SQL rewrite, it takes migration 0051.

## 10. The server

`GET /dashboard/home` (signed in; `@AnySignedInUser`):

```
{ computedAt,
  groups: { my: true, projects: bool, lead: bool, org: 'leadership' | 'admin' | null },
  items: { [key]: TileValue | ChartValue | ListValue | { unavailable: reason } } }
```

- It computes every **available** item in one pass, reusing `PersonalService` (Needs you, my tasks, project contexts), `loadProjectMeasures`, `LeadershipSummaryService` and the Analytics panels. No new SQL measure definitions are added, only new groupings of existing ones: week buckets and state counts.
- **List values** carry the first 5 rows and the total. The full lists stay on their own endpoints.
- The response never includes a project id or name the person cannot open, except:
  - Organisation items for leadership holders, who get project names only as the Leadership page gives them;
  - department names, which are organisation-wide.
- `GET /dashboard/me` stays as it is, for `#/needs-you` and `#/my-tasks`.
- **Aim.** p95 under **500 ms** for a person in 10 projects on the load-test seed (`bench-dashboards` gains a `home` case), matching the leadership aim.

## 11. Testing and checks

- **Server (node:test, own database `kainow_test_home`):**
  - availability per group;
  - every figure against hand-counted seeds, including held, Deleted, On Hold, sub-project and grant cases;
  - leak tests in `leaks.http.test.ts` style: someone outside a project sees nothing of it in any item;
  - leadership scope limits; Administrator source;
  - the count-equals-list test of §7;
  - prefs normalisation and migration.
- **Web (node:test):**
  - layout logic: move, add, remove, limits, unavailable keys, default by role;
  - the link builder;
  - the filter parsing on My tasks, Needs you and Projects;
  - chart text equivalents.
- **Web build.**
- **Accessibility audit** (`tests/a11y`): Home for a team member, a PM and an Administrator, in arranging mode and with a chart shown as a table, at 1200 and 375 px, Light and Dark. Also a keyboard-only arranging check (pick up, move, drop, Escape, focus kept), and `#/needs-you` and the filtered lists.
- **Browser smoke** (`tests/browsers/smoke.mjs`): step 16 becomes "Home dashboard: tiles, charts and lists"; a new step opens a tile and checks the filtered list, and another arranges the page (remove a tile, add it back, move one by keyboard), reloads, and checks the layout was remembered.

## 12. Decisions to record

- **D146 Home dashboard** (this design: catalogue, bands, starting pages by role, arranging, links).
- **C122 Home layout** (Prefs.home.layout; limits 12/6/3; Needs you always shown).

C116's `needsYou` view moves to `#/needs-you`.

## 13. Left to the builder

- Chart drawing details, within the tokens in `styles.css` and the O15 graphics rules.
- The exact tile notes' wording, in plain language.
- How the server shares code with `PersonalService` (extract or call).
- Whether to add an optional `?items=` filter to `/dashboard/home` for speed. Not required.

## 14. Build rulings (30 November 2026)

- The catalogue has 30 items: 12 My work, 10 My projects and 8 Organisation.
- A team member starts with "Waiting for my review", since the Reviews page now includes questions.
- Parents hold no tasks, so a parent's project row is the parent with its readable sub-projects folded in ("all items"), each record counted once; a sub-project read only directly stands alone.
- Every project figure uses the same record rule as the project Figures, counted at every task level, so tiles, charts and the lists behind each number (`#/projects?has=`) agree.
- Projects read only through an Audit or Oversight grant are in My projects.
- Every organisation link names exactly the statuses it counts (Active only for "Active projects", all five elsewhere) and the department or ownership where it filters; Leadership and Analytics read them from the address. "On time" sorts the lowest first.
- Chart mark links are positioned links over the drawing; the "Show as a table" toggle keeps its fixed name with `aria-pressed`.
- The person menu's "Customise" became "Arrange my Home page" (opens Home arranging); the leadership card fields stay on the Leadership page's own Customise.
- Needs you can be moved but never removed; the header button keeps the name "Arrange my page" (a toggle); Done returns focus to it; Tab-away or Escape cancels a keyboard move; after Move earlier or later, focus stays on the pressed button while it is enabled, else moves to the handle.
- Put back the default also clears the old hidden-list choice.
- Below 900 px, the open person menu is a sheet: a clear layer sits behind it, so a tap outside only closes the menu, and the page behind it (Skip to content, the side menu and the content, never the top bar) is inert until the menu closes. Found by the accessibility audit: the open menu partly covered "Arrange my page" on phones.
- Saved items return with the role that allows them, even past 12 boxes or 6 charts in a band, since saved keys are kept (§9); the limits apply when adding.
- Home's My projects list keeps the "n in History" link (D138).
- The full server suite runs once after the final fix wave; focused tests run per task.
- Results: `GET /dashboard/home` p95 113.6 ms (Administrator in 10 projects; aim 500 ms); accessibility audit 0 violations across 575 screen states; browser smoke 12 journeys, 37 of 37 checks (both re-run in full after the final fixes, same results).
