# 11a.5 Home Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Home into a personal dashboard of number tiles, charts and compact lists. Each person can add, remove and rearrange its items, by mouse, touch or keyboard. Every number links to the list behind it.

**Architecture:**
- **Server.** A new `HomeService` behind `GET /dashboard/home` works out every item the person may have, in one pass. It reuses `PersonalDashboardService`, `loadProjectMeasures`, `LeadershipSummaryService` and the Analytics `PanelsService` and `TrendsService`. A second endpoint, `GET /dashboard/home/projects?has=`, lists the projects behind a project tile.
- **Layout storage.** The layout is saved in the existing preferences jsonb as `home.layout`.
- **Web.** It draws three fixed bands (tiles, charts, lists) with in-house SVG/HTML charts, plus an arranging mode.

**Tech Stack:**
- NestJS 12 / TypeScript / PostgreSQL / node:test (server);
- React 19 / Vite / node:test (web);
- axe + Chrome (a11y audit), Playwright (browser smoke).

**Spec:** `docs/superpowers/specs/2026-11-30-v1-home-dashboard-11a5-design.md`. Read it in full before any task; section numbers below (§) refer to it.

## Global Constraints

- No real organisation name or domain anywhere: use example.org / example.com and dummy names.
- Styles only from tokens in `app/web/src/styles.css`. No new npm dependency, in either the server or the web.
- Server tests run against your own database: `KAINOW_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/kainow_test_home`, `KAINOW_TEST_PG_DOCKER=kainow-testdb`. Never use another database. Never touch processes 7688, 26964 or 38892, or anything on port 3410.
- Every figure counts only what the person can read today: readable projects (`canReadContent`), live and unheld records, measures version 2. No new measure definitions.
- Due soon = today to 7 working days ahead by the project's calendar (D139). Dates in UTC+8. Weeks start Monday.
- Limits: **12 tiles, 6 charts, 3 lists**. Starting page: at most **8 tiles and 4 charts**. Compact lists show **5** rows.
- `list.needsYou` can never be removed.
- Bands are fixed: tiles, then charts, then lists. Items move only within their band.
- Charts: a title naming the measure and period; values in text on or beside the marks; "Show as a table". Never colour alone.
- Arranging works by keyboard: Space/Enter picks up, arrows move, Space/Enter drops, Escape cancels. There are Move earlier and Move later buttons, and a polite live region announces e.g. "My overdue tasks moved to position 3 of 8".
- No sideways scroll at 375 px. Widths: ≥1200 px tiles 4 / charts 3 / lists 3; 700–1199 px 2 / 2 / 2; <700 px 1.
- Plain-language copy. A zero shows "0"; a figure that could not be worked out shows "Not available" with the reason.
- `GET /dashboard/home` p95 under 500 ms for a person in 10 projects on the load-test seed.
- Commit after each task with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A person whose role changes after they arranged their page** (grant expires, they stop being PM). Their saved keys must silently disappear from the page and the tray, and come back if the role returns. They must not count towards the limits. (Task 1 test `unavailable keys are kept but not shown`; Task 8 test.)
2. **A person with no projects at all** (a new Administrator, or a brand-new user). Home must still render: My work tiles at 0, empty charts saying "Nothing to show yet", lists with their empty copy. It must not error. (Task 2 test `no projects`.)
3. **Sub-projects and parents.** A sub-project read through its parent must count once, under the parent. A sub-project Member must never see the parent's other sub-projects' figures. (Task 2 test `parent and sub-project count once`.)
4. **Preferences that failed to load.** Arranging is disabled with the existing message, and the starting page is shown. (Task 8 test.)
5. **Count equals list.** For each tile, the list it opens shows exactly that number (rows, or the sum of "Behind this number"), including on Due soon across projects with different calendars. (Task 4 test `count equals list`.)

---

## File structure

**Server (`app/src`)**
- `dashboards/home-items.ts` (create): the catalogue (keys, kind, group, management flag), limits, the pure `defaultLayout(groups)` and `normaliseLayout`.
- `dashboards/preferences.ts` (modify): `home.layout`, and migration from `order`/`hidden`.
- `home/home-figures.ts` (create): pure bucketing (weeks, states) and tile/chart value builders.
- `home/home.service.ts` (create): `HomeService.get(user)` and `HomeService.projectsBehind(user, has, from, to)`.
- `home/home.controller.ts`, `home/home.module.ts` (create). `app.module.ts` (modify).
- `leadership/leadership.module.ts`, `analytics/analytics.module.ts`, `dashboards/dashboards.module.ts` (modify exports).
- Tests: `home/home-figures.test.ts`, `home/home.http.test.ts`, `home/home-org.http.test.ts`, `home/home-behind.http.test.ts`, `dashboards/home-items.test.ts`, `dashboards/preferences.test.ts` (extend).
- `dashboards/bench-cli.ts` (modify: `home` case).

**Web (`app/web/src`)**
- `homeItems.ts` (create): mirror of the catalogue, with labels and descriptions. `homeItems.test.ts` checks it against the server file.
- `homeLayout.ts` (create): move, add, remove, limits, shown items and default; pure.
- `route.ts` (create): `parseRoute(hash)` giving path and query; filter parsers for My tasks, Needs you and Projects.
- `prefs.ts` (modify): `home.layout`. Customise drops "Home sections".
- `ui/Chart.tsx` + `ui/chart.ts` (create): one chart component for the four shapes, with a table toggle. `ui/chart.ts` holds the pure text and geometry.
- `ui/HomeTile.tsx`, `ui/HomeList.tsx` (create).
- `ui/Arrange.tsx` + `ui/arrange.ts` (create): the drag and keyboard controller, and the pure reorder maths.
- `views/Home.tsx` (rewrite), `views/NeedsYou.tsx` (create), `views/MyTasks.tsx`, `views/Projects.tsx`, `views/Leadership.tsx`, `views/Analytics*.tsx`, `views/Customise.tsx`, `App.tsx` (modify).
- `styles.css` (modify: `.home-band`, `.home-tiles`, `.home-charts`, `.home-lists`, `.chart-*`, `.arrange-*`).

**Repository**
- `tests/a11y/audit.mjs`, `tests/a11y/walkthrough.mjs`, `tests/a11y/README.md`, `tests/browsers/smoke.mjs`, `tests/browsers/README.md` (modify).
- `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (D146), `docs/Kainow-V1.0-Configuration-Catalogue.md` (C122, amend C116), `app/README.md` (what a person sees).

---

### Task 1: Catalogue, layout rules and saved layout

**Files:**
- Create: `app/src/dashboards/home-items.ts`, `app/src/dashboards/home-items.test.ts`, `app/web/src/homeItems.ts`, `app/web/src/homeItems.test.ts`, `app/web/src/homeLayout.ts`, `app/web/src/homeLayout.test.ts`
- Modify: `app/src/dashboards/preferences.ts`, `app/src/dashboards/preferences.test.ts`, `app/web/src/prefs.ts`, `app/web/src/prefs.test.ts`

**Interfaces:**
- Produces (server, `home-items.ts`):
  - `HOME_ITEMS: readonly { key: HomeItemKey; kind: 'tile'|'chart'|'list'; group: 'my'|'projects'|'org'; management?: true; adminOnly?: true }[]`, with exactly the 33 keys of spec §5.1–5.3, in that order;
  - `type HomeItemKey`;
  - `HOME_LIMITS = { tiles: 12, charts: 6, lists: 3 }`;
  - `type HomeGroups = { my: true; projects: boolean; lead: boolean; org: 'leadership'|'admin'|null }`;
  - `type HomeLayout = { tiles: HomeItemKey[]; charts: HomeItemKey[]; lists: HomeItemKey[] }`;
  - `available(groups): HomeItemKey[]`;
  - `defaultLayout(groups, hiddenLists: HomeItemKey[] = []): HomeLayout` (spec §6 table, exact orders);
  - `normaliseLayout(input: unknown): HomeLayout | null`.
- Produces (server, `preferences.ts`): `Prefs.home = { layout: HomeLayout | null; hiddenLists: HomeItemKey[]; showCompleted; includeArchived }`. `order`/`hidden` are dropped after migration.
- Produces (web): `homeItems.ts` has the same `HOME_ITEMS` plus `label` and `description` per key. `homeLayout.ts` exports:
  - `shownLayout(layout|null, groups, hiddenLists) → HomeLayout` (saved keys that are available, or the default);
  - `moveKey(list, key, to: number)`;
  - `addKey(layout, key) → { layout } | { refused: string }`;
  - `removeKey(layout, key) → HomeLayout` (needsYou refused);
  - `trayItems(layout, groups) → HomeItemKey[]`.

- [ ] **Step 1: Write the failing server tests** in `home-items.test.ts`:
  - `defaultLayout` for a team member gives tiles `['my.overdue','my.dueSoon','my.blocked','my.done30','my.reviews']` and charts `['my.byState','my.dueWeeks']`;
  - for a lead, tiles `['my.overdue','my.dueSoon','my.reviews','proj.blocked','proj.count','proj.onTime','proj.risks','proj.questions']` and charts `['proj.progress','proj.dueWeeks','proj.byState']`;
  - for an admin with projects, tiles start `org.active,org.overdue,org.blocked,org.risks,my.overdue,my.dueSoon,my.reviews,proj.count` (8) and charts `org.byState,org.byDept,org.trend,proj.progress`;
  - a leadership holder gets `org.onTimeByDept` in place of `org.trend`;
  - `lists` is always `['list.needsYou','list.myTasks','list.myProjects']` minus `hiddenLists`;
  - `normaliseLayout` drops unknown and duplicate keys and wrong-band keys, cuts to the limits and always puts `list.needsYou` in `lists`;
  - `available` never includes `org.*` when `org` is null, `org.trend` for a leadership holder, or `proj.*` when `projects` is false.
- [ ] **Step 2: Extend `preferences.test.ts`:**
  - `{home:{order:['needsYou','myProjects','myTasks'], hidden:['myTasks']}}` normalises to `home.layout === null` and `home.hiddenLists === ['list.myTasks']`;
  - a saved `home.layout` with a key that no longer exists keeps only the known keys;
  - the result contains no `order` or `hidden`.
- [ ] **Step 3: Run and see them fail.** Run: `cd app && npm test` with the env above. Expected: FAIL (module not found).
- [ ] **Step 4: Implement** `home-items.ts` and the `preferences.ts` change. Unavailable saved keys stay stored (normalise checks only that the key exists, not availability).
- [ ] **Step 5: Write web tests:**
  - `homeItems.test.ts` reads `../../src/dashboards/home-items.ts` as text and asserts every server key appears in the web `HOME_ITEMS` with a label;
  - `homeLayout.test.ts`:
    - `unavailable keys are kept but not shown`;
    - `addKey` at 12 tiles is refused with "Up to 12 boxes: remove one first";
    - charts at 6 is refused with "Up to 6 charts: remove one first";
    - `removeKey(…,'list.needsYou')` leaves it;
    - `moveKey` keeps the other order;
    - `trayItems` lists available keys not shown, grouped in catalogue order.
- [ ] **Step 6: Implement** the web `homeItems.ts`, `homeLayout.ts` and the `prefs.ts` type change. `resetPrefs(..., ['home'])` sets `layout: null, hiddenLists: []`.
- [ ] **Step 7: Run** `cd app && npm test` and `cd app/web && npm test`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(home): item catalogue, layout rules and saved layout (11a.5)`.

### Task 2: `GET /dashboard/home`: My work and My projects

**Files:**
- Create: `app/src/home/home-figures.ts`, `app/src/home/home-figures.test.ts`, `app/src/home/home.service.ts`, `app/src/home/home.controller.ts`, `app/src/home/home.module.ts`, `app/src/home/home.http.test.ts`
- Modify: `app/src/app.module.ts`, `app/src/dashboards/dashboards.module.ts` (export `PersonalDashboardService`)

**Interfaces:**
- Consumes:
  - Task 1 `HomeItemKey`, `HomeGroups`, `available`;
  - `PersonalDashboardService.get(user, {includeArchived:false, showCompleted:true})`;
  - `loadProjectMeasures`, `loadProjectContexts`, `canReadContent`;
  - `ProjectAccess.visibleProjectIds`.
- Produces (`home-figures.ts`), types used by the web as JSON:
  - `type Tone = 'overdue'|'dueSoon'|'blocked'|'done'|'review'|'none'`
  - `type TileValue = { kind:'tile'; value: number; unit?: 'percent'; note: string; link: string; tone: Tone }`
  - `type ChartCell = { value: number | null; text?: string; link: string | null }`
  - `type ChartValue = { kind:'chart'; shape:'bars'|'columns'|'stack'|'grouped'; title: string; period: string; series: { key: string; label: string; tone: Tone }[]; rows: { label: string; cells: ChartCell[] }[]; more: number; unit: 'count'|'percent'; empty?: string }`
  - `type ListValue = { kind:'list'; total: number; rows: unknown[] }`: rows are `NeedsYouItem`, `MyTask` or `PersonalProject` (header only), first 5.
  - `type HomeValue = TileValue | ChartValue | ListValue | { kind:'unavailable'; reason: string }`
  - `type HomeReply = { computedAt: string; groups: HomeGroups; items: Partial<Record<HomeItemKey, HomeValue>> }`
  - `weekBuckets(today: string, dues: string[], weeks = 6): { overdue: number; weeks: { from: string; to: string; count: number }[] }`: Monday weeks starting with the week holding today; dues before today count as overdue only when the task is overdue (the caller passes only open tasks).
  - `stateCounts(statuses: TaskStatus[]): Record<'not_started'|'in_progress'|'blocked'|'completed', number>`
- Produces (`home.service.ts`): `HomeService.get(user: AuthUser): Promise<HomeReply>`; route `GET /dashboard/home` (`@AnySignedInUser`).

Rules:
- **groups.**
  - `projects` = any current (Draft/Planned/Active) project in the personal dashboard's `projects`, held ones included.
  - `lead` = any readable current project with `ctx.roles` including `pm`, `deputy`, `owner` or `sponsor`.
  - `org` is filled in by Task 3: leave it `null` here.
- **my.\* items** come from the personal reply:
  - `needsYou` kinds give `my.reviews` (approval, minutes, question, deadline_review: exactly `KIND_GROUP === 'review'` in `web/src/ui/attention.ts`), `my.questions` and `my.riskReviews`;
  - `myTasks` gives `my.overdue` (note "Oldest n days late" or "Nothing late"), `my.dueSoon` (note "n due today"), `my.blocked` (status blocked across the lists), `my.done30`, `my.byState` and `my.dueWeeks`.
- **proj.\* items** use readable current projects (not archived) and `loadProjectMeasures`:
  - `proj.overdue` = Σ `m.overdue`; `proj.blocked` = Σ `m.blocked`;
  - `proj.onTime` = Σ done / Σ due over measured projects. Note "97 of 115 tasks due so far are done"; with none due the value is 0, the note is "Nothing due yet" and the tone is `none`;
  - `proj.risks` = Σ `m.risks.significant` and `proj.questions` = Σ (`open` + `answered`), over **led** projects only. Note "in the n projects you lead";
  - `proj.progress` gives bars sorted by overdue desc then name, at most 8, `more` = the rest. A not-measurable project's cell has `value: null, text: 'Progress not yet measurable'`;
  - `proj.onTimeChart` covers led projects;
  - `proj.dueWeeks` and `proj.byState` use one new query: leaf, live, unheld, non-cancelled tasks of those projects, grouped in TypeScript by `weekBuckets` / `stateCounts`.
- **Parents.** A parent project's figures are its measures as already loaded (they combine sub-projects). Drop a sub-project from the proj.\* sums when its parent is also among the readable projects.
- **Links.** Exactly the §5 "Opens" column. A chart cell's link is the filtered list (§5), or `#/projects/<id>` for a project bar.

- [ ] **Step 1: Write `home-figures.test.ts`:**
  - `weekBuckets('2026-11-30', ['2026-11-28','2026-11-30','2026-12-06','2026-12-07','2027-01-11'])` gives overdue 1, weeks[0] (30 Nov–6 Dec) 2, weeks[1] 1, and 2027-01-11 dropped (beyond 6 weeks);
  - `stateCounts` counts each status;
  - the tile builders produce the exact notes above.
- [ ] **Step 2: Write `home.http.test.ts`** (pattern: `dashboards/personal.http.test.ts`, test clock today 2026-11-09). Seed two projects: "Harbour works" (pm = lead, mem = member, with overdue, blocked, due-soon and completed tasks, a High risk, an open question) and "Quay lights" (mem is member, lead not in it). Tests:
  - `team member groups` (mem: projects true, lead false; no `proj.risks`);
  - `lead sees management items over led projects only`;
  - `my.overdue equals dashboard/me overdue length`;
  - `proj.overdue sums both projects for mem`;
  - `outsider sees nothing` (loner: no proj.\* items, my.\* zero, no project id or name anywhere in the JSON);
  - `held and Deleted tasks are not counted`;
  - `On Hold member counts the project in proj.count only`;
  - `no projects` (all my.\* present and 0, charts with `empty`);
  - `parent and sub-project count once` (use `testing/sub-projects.ts`).
- [ ] **Step 3: Run** `cd app && npm test`. Expected: FAIL.
- [ ] **Step 4: Implement** `home-figures.ts`, `HomeService.get`, the controller and the module. Add `HomeModule` to `app.module.ts`.
- [ ] **Step 5: Run** `cd app && npm test`. Expected: PASS, with the full suite still green.
- [ ] **Step 6: Commit** `feat(home): GET /dashboard/home with My work and My projects (11a.5)`.

### Task 3: Organisation items

**Files:**
- Create: `app/src/home/home-org.ts`, `app/src/home/home-org.http.test.ts`
- Modify: `app/src/home/home.service.ts`, `app/src/home/home.module.ts`, `app/src/leadership/leadership.module.ts` (export `LeadershipSummaryService`), `app/src/analytics/analytics.module.ts` (export `TrendsService`)

**Interfaces:**
- Consumes: `LeadershipSummaryService.hasGrant(user)` and `.get(user, {status:'draft,planned,active,deferred,closed', includeArchived:false})`; `PanelsService.progress(filters)` and `.problems(filters)`; `TrendsService.weekly(filters)` with `parseAnalyticsFilters({period:'last_12w', status: all}, today)`.
- Produces: `orgItems(source: 'leadership'|'admin', …): Partial<Record<HomeItemKey, HomeValue>>`. `groups.org` is `'admin'` when `user.role === 'enterprise_administrator'`, else `'leadership'` when `hasGrant`, else `null`.

Rules (§5.3):
- **Which projects count.** Every status, archived Closed excluded. A parent counts through its sub-projects, never itself. For the leadership source, drop cards whose project is a parent (add `isParent` to what the service reads internally; do not add it to the card's public fields).
- **Fields used.** Only status, owning department, overdue, blocked, significant risks and on-time, read whatever the person's hidden leadership fields are. Call an internal method that returns all catalogue fields, e.g. `LeadershipSummaryService.cardsForHome(user)`.
- **org.trend** uses the `tasks_became_overdue` series, titled "Tasks that became overdue each week", with period "Last 12 weeks".
- **org.byDept** shows at most 10 departments, ordered by overdue + blocked desc, then name, with `more` = the rest.
- **Links** follow the §5.3 table.

- [ ] **Step 1: Write `home-org.http.test.ts`:**
  - `admin gets org items over the whole organisation` (three projects in two departments, one Closed and archived, one parent with two sub-projects: `org.byState` excludes the archived one and the parent, and counts the sub-projects);
  - `leadership holder with a department scope sees only that department`;
  - `leadership and admin count the same projects` (same seed, one person with an organisation-wide grant: equal `org.active`, `org.overdue`, `org.byState`);
  - `hidden leadership fields do not change home figures`;
  - `org.trend only for admins`;
  - `expired grant gives no org items`;
  - `no project content in org items` (JSON contains no task titles, risk descriptions or question text).
- [ ] **Step 2: Run** `cd app && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `home-org.ts`, the leadership internal method and the module exports.
- [ ] **Step 4: Run** `cd app && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(home): organisation tiles and charts for leaders and administrators (11a.5)`.

### Task 4: The projects behind a number

**Files:**
- Create: `app/src/home/home-behind.http.test.ts`
- Modify: `app/src/home/home.service.ts`, `app/src/home/home.controller.ts`

**Interfaces:**
- Produces: `GET /dashboard/home/projects?has=overdue|blocked|risks|questions|due|not_started|in_progress|completed&from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ has: string; total: number; rows: { id: string; name: string; status: ProjectStatus; count: number }[]; computedAt: string }`.
  - Rows have `count > 0`, sorted by count desc then name.
  - `risks` and `questions` cover led projects only.
  - `due` requires `from` and `to` (400 "Choose a date range." otherwise) and counts open leaf tasks due in that range. A `from`/`to` of `overdue` counts overdue tasks.
  - Other values get a 400 "Choose what to list."
- Uses the same per-project numbers as Task 2 (extract one `projectFigures(user)` used by both, so the sums cannot drift).

- [ ] **Step 1: Write `home-behind.http.test.ts`:**
  - `count equals list`: for mem and lead, for each of `proj.overdue`, `proj.blocked`, `proj.risks`, `proj.questions`, every `proj.byState` segment and every `proj.dueWeeks` column, the tile/cell value equals the `total` of the endpoint its link names. Parse the link's query and call the endpoint. Include two projects with different calendars (one Calendar Days) so Due soon differs;
  - `outsider gets an empty list`;
  - `bad has is refused`.
- [ ] **Step 2: Run** `cd app && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `projectsBehind` and the route.
- [ ] **Step 4: Run** `cd app && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(home): list the projects behind a project figure (11a.5)`.

### Task 5: Routes with filters, Needs you page, filtered lists

**Files:**
- Create: `app/web/src/route.ts`, `app/web/src/route.test.ts`, `app/web/src/views/NeedsYou.tsx`
- Modify: `app/web/src/App.tsx`, `app/web/src/views/MyTasks.tsx`, `app/web/src/ui/myBoard.ts` (+ test), `app/web/src/views/Projects.tsx`, `app/web/src/views/Leadership.tsx`, the Analytics view (`app/web/src/views/Analytics*.tsx`), `app/web/src/ui/SideMenu.tsx` (no new menu item: Needs you is reached from Home)

**Interfaces:**
- Produces (`route.ts`):
  - `parseRoute(hash: string): { path: string; query: URLSearchParams }`;
  - `myTasksFilter(q) → { show?: 'overdue'|'due-soon'|'completed'; status?: 'not_started'|'in_progress'|'blocked'; due?: { from: string; to: string }; project?: string }`;
  - `needsYouFilter(q) → { kind?: NeedsYouKind }`;
  - `projectsFilter(q) → { has?: string; from?: string; to?: string; status?: ProjectStatus; sort?: 'onTime' }`;
  - `filterChip(label: string, clearHref: string)`.
  - Unknown values are ignored, never thrown.
- `App.tsx` matches on `parseRoute(hash).path`. Existing exact matches keep working (e.g. `#/my-tasks` with no query).
- Projects with `has=` fetches `/dashboard/home/projects` and shows the line "3 projects have overdue tasks (12 tasks)", then a table with Project, State and "Behind this number". `sort=onTime` sorts current projects by on-time %.

- [ ] **Step 1: Write `route.test.ts`:**
  - `parseRoute('#/my-tasks?show=overdue')` gives path `#/my-tasks`;
  - an invalid `status=nonsense` gives `{}`;
  - `due=2026-12-07..2026-12-13` parses, and `due=2026-13-40..x` is ignored;
  - `needsYouFilter` accepts each NeedsYouKind only.
- [ ] **Step 2: Extend `myBoard` tests:**
  - `filterTasks` with `show:'overdue'` keeps only `myTasks.overdue` rows;
  - `due` keeps tasks with dueOn in range;
  - `completed` keeps the last-30-day completed rows.
  - MyTasks loads `showCompleted=1` when `show=completed`.
- [ ] **Step 3: Run** `cd app/web && npm test`. Expected: FAIL.
- [ ] **Step 4: Implement** `route.ts`, the filter use in MyTasks (with the removable chip "Showing: overdue ✕", which goes back to `#/my-tasks`), and `NeedsYou.tsx`. NeedsYou is the existing `AttentionQueue` with the Board / By project select moved from Home (C116 `views.needsYou`) and the `kind` filter with its chip. Also implement Projects `has=` and `sort=onTime`, and the Leadership `status`/`department`/`sort` and Analytics `panel`/`status`/`department` read from the address.
- [ ] **Step 5: Run** `cd app/web && npm test && npm run build`. Expected: PASS and a clean build.
- [ ] **Step 6: Commit** `feat(web): filters in the address, Needs you page and projects behind a number (11a.5)`.

### Task 6: Tiles, charts and compact lists (components)

**Files:**
- Create: `app/web/src/ui/chart.ts`, `app/web/src/ui/chart.test.ts`, `app/web/src/ui/Chart.tsx`, `app/web/src/ui/HomeTile.tsx`, `app/web/src/ui/HomeList.tsx`, `app/web/src/ui/homeValues.ts`, `app/web/src/ui/homeValues.test.ts`
- Modify: `app/web/src/styles.css`

**Interfaces:**
- Consumes: the Task 2 JSON types, copied into `homeValues.ts` as `HomeReply`, `TileValue`, `ChartValue`, `ListValue` and `Tone`.
- Produces:
  - `toneMeaning(t: Tone): Meaning | undefined`;
  - `chartText(c: ChartValue): string`, one sentence per row for the accessible name, e.g. "Campus Wi-Fi: 72%. Library move: Progress not yet measurable.";
  - `chartTable(c) → { head: string[]; rows: string[][] }`;
  - `barGeometry(c, width)` (pure);
  - `<Chart value={ChartValue} />` and `<HomeTile itemKey value />`;
  - `<HomeList itemKey value />`, which renders Needs you rows with the existing `AttentionQueue` row look (compact), My tasks with `TaskGroups` rows (compact), and My projects with name, state and progress; each ends with an "All n ›" link (§4).
- Chart rules:
  - SVG `role="img"` with `aria-label` = title + `chartText`;
  - each mark wrapped in a link when `link` is set, with its own accessible name ("Campus Wi-Fi, 72%, open the project");
  - values written beside the marks;
  - stack segments separated by a 2 px gap with their legend words;
  - "Show as a table" / "Show as a chart" toggle button (`aria-pressed`);
  - `empty` text shown instead of the marks;
  - `more > 0` gives "and n more".

- [ ] **Step 1: Write `chart.test.ts`:**
  - `chartText` for each shape, including a null cell with its text;
  - `chartTable` head and rows for grouped;
  - `barGeometry` never gives a negative or NaN width for all-zero values.
- [ ] **Step 2: Write `homeValues.test.ts`:**
  - `toneMeaning` maps overdue, dueSoon, blocked and done to the existing meanings, and none to undefined;
  - a percent tile shows "84%";
  - an unavailable value shows "Not available" plus its reason.
- [ ] **Step 3: Run** `cd app/web && npm test`. Expected: FAIL.
- [ ] **Step 4: Implement** the components and CSS (tokens only). The tile reuses `StatTile` (add a `tone` prop through `meaning`). Each linked tile shows an "Open ›" cue at its **bottom right**, in normal flow after the note (not absolutely positioned), so it can never overlap the label; it is part of the tile's link, not a second link (PO, 30 November 2026).
- [ ] **Step 5: Run** `cd app/web && npm test && npm run build`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(web): home tiles, charts with tables and compact lists (11a.5)`.

### Task 7: The new Home page

**Files:**
- Modify: `app/web/src/views/Home.tsx` (rewrite), `app/web/src/ui/home.ts` (+ test), `app/web/src/views/Customise.tsx`, `app/web/src/views/MyProfile.tsx` (reset covers home), `app/web/src/styles.css`

**Interfaces:**
- Consumes: Task 1 `shownLayout`; Task 6 components; `GET /dashboard/home`.
- Produces: `homeBands(reply: HomeReply, layout: HomeLayout) → { tiles: [key, HomeValue][]; charts: …; lists: … }` (skips keys with no value) in `ui/home.ts`.

Rules:
- The greeting and "Updated …" line stay.
- An "Arrange my page" button sits beside the greeting (disabled with the existing failed-preferences message when preferences did not load).
- Then three `<section>`s with visually hidden headings "Your figures", "Charts" and "Lists", using the grid classes and widths from the Global Constraints.
- Each band shows "Loading" until the reply arrives; on error, the existing `role="alert"` message.
- Customise loses its "Home sections" fieldset. The `show` prop no longer accepts `'home'`.

- [ ] **Step 1: Write `home.test.ts` cases for `homeBands`:** band order follows the layout; keys absent from the reply are skipped; `list.needsYou` is always first in lists when present.
- [ ] **Step 2: Run** `cd app/web && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** Home and the Customise change.
- [ ] **Step 4: Run** `cd app/web && npm test && npm run build`. Expected: PASS.
- [ ] **Step 5: Check by hand** with the API running on your own DB, in the browser pane at 1200, 900 and 375 px: no sideways scroll, and tiles, charts and lists in the stated columns.
- [ ] **Step 6: Commit** `feat(web): Home as a dashboard of tiles, charts and lists (11a.5)`.

### Task 8: Arranging the page

**Files:**
- Create: `app/web/src/ui/arrange.ts`, `app/web/src/ui/arrange.test.ts`, `app/web/src/ui/Arrange.tsx`
- Modify: `app/web/src/views/Home.tsx`, `app/web/src/styles.css`

**Interfaces:**
- Consumes: Task 1 `moveKey`, `addKey`, `removeKey`, `trayItems`, `defaultLayout` (web mirror).
- Produces:
  - `arrange.ts`:
    - `keyStep(state: { picked: HomeItemKey|null; index: number; length: number }, key: string) → { action: 'pick'|'move'|'drop'|'cancel'|'none'; to?: number }`;
    - `dropIndex(pointerX, pointerY, rects: DOMRect[]) → number`;
    - `announce(label, to, length) → string` ("My overdue tasks moved to position 3 of 8").
  - `<ArrangeBand band items onChange>`: pointer drag with a placeholder, handle button with `aria-describedby` instructions, Move earlier / Move later / Remove buttons ("Always shown" text on Needs you), and a polite live region.

Rules (§8):
- **Arranging mode.** It shows the banner "Arranging your page. Drag a box, or select its handle and use the arrow keys. Changes save as you go.", the "Put back the default" button (with the confirm text in §8) and "Done".
- **Saving.** Every change calls `onChange` (the existing `savePrefs`) and shows "Saving" / "Saved" / "Could not save: try again".
- **Tray.** "Add to your page" lists the tray groups with each item's label, description and an Add button. At a limit Add is disabled and the reason is shown beside it.
- **Focus.** It stays on the moved item's handle. After Remove it goes to the next item's handle (or the band heading). After Add it goes to the new item's handle.
- **Escape** during a keyboard pick-up restores the original order.

- [ ] **Step 1: Write `arrange.test.ts`:**
  - `keyStep` sequence Space → ArrowRight → ArrowRight → Space gives pick, move 1, move 2, drop;
  - Escape gives cancel;
  - arrows clamp at the ends;
  - `dropIndex` picks the nearest slot in a 4-column grid;
  - `announce` wording;
  - a test that with preferences failed (`ready=false, failed=true`) the arrange button is disabled (via a small exported pure `canArrange(ready, failed)`).
- [ ] **Step 2: Run** `cd app/web && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `arrange.ts`, `Arrange.tsx` and the Home wiring.
- [ ] **Step 4: Run** `cd app/web && npm test && npm run build`. Expected: PASS.
- [ ] **Step 5: Check by hand** in the browser pane:
  - keyboard only: Tab to a handle, Space, arrows, Space; the move is announced and focus is kept;
  - mouse drag;
  - remove and add back;
  - Put back the default;
  - reload: the layout is remembered.
- [ ] **Step 6: Commit** `feat(web): arrange Home by drag or keyboard, add and remove items (11a.5)`.

### Task 9: Bench, accessibility audit, browser smoke

**Files:**
- Modify: `app/src/dashboards/bench-cli.ts`, `tests/a11y/audit.mjs`, `tests/a11y/walkthrough.mjs`, `tests/a11y/README.md`, `tests/browsers/smoke.mjs`, `tests/browsers/README.md`

- [ ] **Step 1: Bench.** Add a `home` case timing `GET /dashboard/home` for a person in 10 projects on the load-test seed, printing p50/p95. Run it against your own seeded DB (`kainow_test_home_bench`). Expected: p95 < 500 ms. Record the numbers in the commit message.
- [ ] **Step 2: A11y audit.** Add a `homeDashboardWalk` in `walkthrough.mjs`, run after the Gantt walk (`KAINOW_HOME_ONLY=1` runs only it). It audits, at 1200 and 375 px, in Light and Dark:
  - Home for a team member, a PM and the Administrator;
  - arranging mode with the tray open;
  - a chart shown as a table;
  - `#/needs-you?kind=question`, `#/my-tasks?show=overdue` and `#/projects?has=overdue`.
  - **Keyboard check:** Tab to the first tile's handle, Space, ArrowRight, Space. The live region must read "moved to position 2". Escape during a second pick-up must restore the order, and focus must stay on the handle.
  - **Then check:** a tile's link leads to a list showing the tile's number.
- [ ] **Step 3: Run the audit** per `tests/a11y/README.md` on your own database (`kainow_a11y_home`, API on a free port, not 3410). Expected: 0 violations, 0 browser faults, no sideways scroll. Fix and rerun until clean, then update the README's results paragraph.
- [ ] **Step 4: Browser smoke.** Change `smoke.mjs`:
  - step 16 becomes "Home dashboard: tiles, charts and lists" (checks a tile, a chart with its table toggle, and the Needs you list);
  - step 17 becomes "Needs you page as a board and by project", on `#/needs-you`;
  - new steps after it: "Open a tile's list" (My overdue tasks opens My tasks with "Showing: overdue") and "Arrange Home" (remove a tile, add it back, move one by keyboard, reload, the order is kept, Put back the default).
  - Update the README table.
- [ ] **Step 5: Run the smoke** per `tests/browsers/README.md`. Expected: every step passes in every installed browser.
- [ ] **Step 6: Commit** `test(home): bench, accessibility walk and browser smoke for the Home dashboard (11a.5)`.

### Task 10: Decisions and documentation

**Files:**
- Modify: `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md`, `docs/Kainow-V1.0-Configuration-Catalogue.md`, `app/README.md`, `docs/superpowers/specs/2026-11-30-v1-home-dashboard-11a5-design.md` (status line: approved 30 November 2026; build rulings appended)

- [ ] **Step 1: Add D146** "Home as a personal dashboard (30 November 2026; asked for and approved by the Product Owner)". It summarises §1, §4–§8 and refines D128's Home description and D141/D142's Needs you on Home (Needs you now has its own page `#/needs-you`). It links the design.
- [ ] **Step 2: Add C122** "Home layout (D146)": per person on Home; limits 12/6/3; Needs you always shown; the starting page by role; the reset. **Amend C116:** Home's Needs you view now applies on `#/needs-you`.
- [ ] **Step 3: Update `app/README.md`** with what a person sees on Home and how to arrange it.
- [ ] **Step 4: Commit** `docs(11a.5): D146 Home dashboard, C122 Home layout`.

---

## After the tasks

- Final whole-branch review (most capable model) and one fix wave.
- Then run, each on your own database:
  - the full server suite (`cd app && npm test`);
  - the web tests and build;
  - the a11y audit;
  - the browser smoke.
- Open the PR into main and wait for CI before merging (the repo has no required checks, so `--auto` would merge at once).
