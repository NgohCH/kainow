# One design system and calmer page layouts: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every screen of the Kainow web app uses one set of design tokens and one set of parts, and the long screens get the new layouts the Product Owner chose (D174, D175, D176).

**Architecture:**
- **Tokens** are CSS custom properties at the top of `app/web/src/styles.css`. Colour tokens stay mirrored in `prefs.ts`, as today.
- **Parts** are small React components in `app/web/src/ui/`. Their logic (class names, splitting tabs, words for screen readers) lives in pure `.ts` helpers that `node --test` can run, because the web tests run TypeScript without JSX.
- **Screens** are moved onto the parts group by group. Old one-off rules are then deleted, and a stylesheet test stops new literals from coming back.

**Tech Stack:** React 19, TypeScript 5.9, Vite 8, plain CSS (Content Security Policy `style-src 'self'`), `node --test`, axe-core with puppeteer-core (`tests/a11y`), Playwright (`tests/browsers`).

**Spec:** `docs/superpowers/specs/2026-12-07-design-system-and-layouts-design.md`. Read it with this plan: section numbers below (§) refer to it. The audit behind it is `docs/reviews/2026-12-07-design-ui-audit.md`.

## Global Constraints

- **Branch and PR:** work on branch `TheLord/ui-design-audit`, in the worktree `C:\Project\Kainow\kainow\.claude\worktrees\ui-design-audit`. It all goes in one PR into `main`.
- **Commits:**
  - Commit as `255026049+NgohCH@users.noreply.github.com`, which is already set in this worktree.
  - End every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **No real organisation names or domains** anywhere. Use dummy names only (Example Organisation, example.org, Aisyah Rahman and similar).
- **No new runtime dependencies.** No styles from outside the app (`style-src 'self'`). Inline `style={{…}}` only for computed positions and widths, as today.
- **Type tokens (px / line height, face and weight):**

  | Token | Size / line height | Face, weight |
  |---|---|---|
  | `--text-page` | 28 / 1.2 | serif 600 |
  | `--text-section` | 22 / 1.3 | serif 600 |
  | `--text-box` | 18 / 1.4 | serif 600 |
  | `--text-sub` | 16 / 1.4 | sans 600 |
  | `--text-body` | 16 / 1.5 | sans 400 |
  | `--text-small` | 13 / 1.45 | sans 400 |
  | `--text-tiny` | 12 / 1.4 | sans 600 |
  | `--text-figure` | 28 / 1.15 | serif 600 |

  Weights are 400, 500 and 600 only.
- **Spacing:** `--space-1` to `--space-8` are 4, 8, 12, 16, 20, 24, 32 and 48 px.
- **Radius:** `--radius-control` 4 px, `--radius-box` 6 px, `--radius-round` 999 px.
- **Edges:** `--border` 1 px, `--edge` 4 px.
- **Danger colours (fixed, whatever the scheme):** `--danger` / `--danger-wash` are `#9b1c1c` / `#fbe4e4` in Light and `#ff9b9b` / `#3d1717` in Dark.
- **Link colour:** every link and link-styled button uses `--accent-deep`. Nothing that means success uses the accent.
- **Dark side menu (D176):** in Dark, the side menu is neutral for every scheme and for both menu choices: background `--well`, the current item `--accent-wash` with a 4 px `--accent` edge. The current item reaches at least 3:1 against the menu in every scheme and with the organisation colour `#1b1f3b`.
- **Dates:** every date shown goes through `dayLabel`. Native date boxes stay, with the date in words in their hint.
- **Words:** moved sections keep their headings and sentences. The new words are "More", "Manage this project", "History", and the date hint.
- **Accessibility:**
  - the access check gives 0 axe violations, 0 browser faults and no sideways scroll at 375 or 1200 px
  - targets are at least 24 px
  - meaning is never carried by colour alone
- **Test databases:** only `kainow_test_uiaudit` (access check and server suite) and `kainow_test_uiaudit_smoke` (smoke), on `kainow-testdb` (127.0.0.1:55432, user `postgres`, password `test`). One test process per database at a time.
- **Scripts and test runs:**
  - Scripts live in the scratchpad: `start.sh`, `run-audit.sh <folder>`, `smoke-start.sh` and `env.sh`, under `C:/Users/ROADWA~1/AppData/Local/Temp/claude/s/566162844660/scratchpad`.
  - The full server suite (about 3 hours) runs once, in the background.
  - While long runs work, run a stall watchdog: report every 30 minutes, and alert after 20 minutes with no progress.

## Review Focus

1. **375 px with long text.** A long project name (the walk's "Closing ready: a deliberately long dummy project name…"), the More button showing "More: Deadline review", or the facts panel above the main column must not scroll the page sideways. Owner: Tasks 6, 7 and 8. Test: the access check's no-sideways-scroll rule on the new states, plus a `moreLabel` unit test with a long tab name.
2. **People who may see less.** A Member with no lifecycle rights, an Audit-grant holder without content access, and an external partner must see the facts panel with no "Manage this project" heading when it would be empty, and no More button when it would be empty. Owner: Tasks 6 and 8. Test: `splitTabs` with only Overview, People and Settings, and `manageActions([])` gives no section.
3. **Dark with a very dark organisation colour.** The current menu item and the open tab must not look disabled. Owner: Task 2. Test: contrast of the current item against the menu at least 3:1, and of the accent against `--well` at least 3:1, for `#1b1f3b` and `#000000` in Light and Dark.
4. **Keyboard on More.** Enter opens the menu and moves focus to its first link. Escape closes it and returns focus to the button. A badge on a hidden tab must be announced on the button. Owner: Task 6. Test: `moreBadge` unit test, and a walk state with More opened by keyboard.
5. **Every project state on the Overview:** Draft, Planned, Active, Deferred, Closed (with Archive and At closure), a parent, and a sub-project. Each keeps every action it has today in "Manage this project". Owner: Task 8. Test: a `manageActions` unit test per status, and the walk's lifecycle states (deferred, resumed, closed, reopened), which must still find each button.

---

## File map

| File | Responsibility | Tasks |
|---|---|---|
| `app/web/src/styles.css` | the tokens block first, then rules by part; old rules deleted as screens move | 1, 2, 3, 4, 5, 6, 12–15 |
| `app/web/src/prefs.ts`, `prefs.test.ts` | the danger tokens, Dark menu, organisation colour fixes and contrast tests | 1, 2 |
| `app/web/src/ui/colour.ts` and `app/src/organisation/colour.ts` (identical but for line 1) | `activeOn` 3:1 | 2 |
| `app/web/src/ui/parts.ts`, `parts.test.ts` (new) | pure helpers for the parts | 3, 5, 6 |
| `ui/Button.tsx`, `ui/Notice.tsx`, `ui/Empty.tsx`, `ui/CountBadge.tsx`, `ui/Field.tsx` (new) | parts | 3 |
| `ui/DataTable.tsx` (kept name, exported also as `Table`) | the one table | 4 |
| `ui/Box.tsx`, `ui/DetailLayout.tsx`, `ui/FactsPanel.tsx`, `ui/TileRow.tsx`, `ui/BoxGrid.tsx` (new except Box) | layout parts | 5 |
| `ui/projectTabs.ts`, `ui/BinderTabs.tsx` | main tabs and More | 6 |
| `views/ProjectPage.tsx` (Overview, header, People), `views/ProjectHistory.tsx` (new), `views/ProjectManage.tsx` (new), `views/ProjectSettings.tsx` | Overview, header, History tab, Settings tab | 7, 8, 9 |
| `views/TaskPage.tsx`, `views/TaskDetailParts.tsx`, `views/TaskPanel.tsx` | task page layout | 10 |
| `views/ProjectProposals.tsx`, `views/HumanProposals.tsx`, `views/Timeline.tsx`, `views/Projects.tsx` | §7.4–7.6 | 11 |
| `views/Home.tsx`, `ui/Chart.tsx`, `ui/chart.ts`, `views/ProjectFigures.tsx` | §7.7 | 12 |
| `views/OrganisationProfile.tsx`, `views/SecurityReview.tsx` | §7.8 | 13 |
| all other `views/*.tsx` | moved onto the parts | 14, 15 |
| `app/web/src/stylesheet.test.ts` (new) | no literals outside the tokens | 15 |
| `tests/a11y/audit.mjs`, `walkthrough.mjs`, `tests/browsers/smoke.mjs` and the READMEs | updated walk and smoke, new states | 16 |
| `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md`, `docs/Kainow-V1.0-UI-Navigation-and-Accessibility-Requirements.md`, `CHANGELOG.md` | D174–D176 | 17 |

---

### Task 1: Type, spacing, shape and danger tokens

**Files:**
- Modify: `app/web/src/styles.css` (`:root` block and the base rules for `body`, `h1`, `h2`, `p`, `label`, `input`, `textarea`, `button` at lines 215–345)
- Modify: `app/web/src/prefs.ts` (the `THEME_TOKENS` light and dark objects: add `danger` and `dangerWash`)
- Test: `app/web/src/prefs.test.ts`

**Interfaces:**
- Produces:
  - the CSS custom properties listed in Global Constraints
  - utility classes `.t-page`, `.t-section`, `.t-box`, `.t-sub`, `.t-small`, `.t-tiny`, `.t-figure`, which set face, size, line height and weight from the tokens
  - `THEME_TOKENS[theme].danger` and `.dangerWash`

- [ ] **Step 1: Write the failing tests** in `prefs.test.ts`:
  - `test('type, spacing and shape tokens are in :root with the spec values')`: read `styles.css`, find the `:root` block, assert `--text-body: 16px`, `--text-small: 13px`, `--text-page: 28px`, `--space-1: 4px` … `--space-8: 48px`, `--radius-box: 6px`, `--radius-control: 4px`.
  - `test('danger reads 4.5:1 on its wash, the surface and the page, Light and Dark')`: over `['light','dark']`, `contrastRatio(THEME_TOKENS[t].danger, x) >= 4.5` for `x` in `[dangerWash, surface, paper]`. The values are `#9b1c1c`/`#fbe4e4` and `#ff9b9b`/`#3d1717`.
  - Extend the existing `styles.css agrees with the token values in prefs.ts` test, so it checks `--danger` and `--danger-wash` in `:root` and `[data-theme="dark"]`.
- [ ] **Step 2: Run** `cd app/web && npm test`. Expected: the 3 new assertions FAIL.
- [ ] **Step 3: Implement.**
  - Add the tokens and the `.t-*` classes.
  - Set the base rules:
    - `body`: `--text-body` with line height 1.5
    - `h1`: `.t-page`
    - `h2`: `.t-section`
    - `.box-title`, `caption`: `.t-box`, at any level
    - `h3`, `h4`: `.t-sub`
    - `.meta`, `.hint`: `--text-small`
    - `textarea`: `font-family: var(--sans)`
  - Replace font-weight 700 in the base rules with 600. Add `danger` and `dangerWash` to `THEME_TOKENS`.
- [ ] **Step 4: Run** `npm test` (expected all PASS) and `npm run build` (expected no type errors).
- [ ] **Step 5: Commit** `feat(web): type, spacing, shape and danger tokens (D174)`.

### Task 2: Dark side menu and dark organisation colours (D176)

**Files:**
- Modify: `app/web/src/styles.css` (the `[data-menu="dark"]` rules at about lines 251–256, and the side menu's current item)
- Modify: `app/web/src/prefs.ts` (`darkOrganisation`, `menuOf` hint text if any, `LIGHT_MENUS` unchanged)
- Modify: `app/web/src/ui/colour.ts` and `app/src/organisation/colour.ts`: `MENU_STEP` becomes 3. The two files must stay identical except for line 1 of the web copy.
- Modify: `app/web/src/views/MyProfile.tsx` (the dark-menu choice's hint)
- Test: `app/web/src/prefs.test.ts`, `app/src/organisation/colour.test.ts` (create it if missing, next to the server file)

**Interfaces:**
- Consumes: Task 1's tokens.
- Produces: `darkOrganisation(light: SchemeTokens): SchemeTokens`, whose accent is at least 3:1 against `THEME_TOKENS.dark.well` and at least 4.5:1 against surface and paper.

- [ ] **Step 1: Write the failing tests:**
  - `test('in Dark the side menu is neutral for every scheme and both menu choices')`: the CSS has a rule `[data-theme="dark"] .side-menu` (with or without `[data-menu="dark"]`) whose background is `var(--well)`, and no `[data-theme="dark"][data-menu="dark"] .side-menu` background of `var(--menu)`.
  - `test('the current menu item reaches 3:1 against the menu: every scheme, Light dark menu, and organisation #1b1f3b and #000000')`: Light dark menu uses `menuActive` against `menu`. Dark uses `accentWash` and the accent edge against `well`: the edge at least 3:1, and the item's text at least 4.5:1 on `accentWash`.
  - `test('a very dark organisation colour does not turn the Dark accent grey')`: `darkOrganisation(deriveScheme('#1b1f3b').scheme)`. The accent is at least 3:1 against `well`, and its HSL saturation is at least 25%.
  - Server: `activeOn` result is at least 3:1 against the menu for `#1b1f3b` and `#000000`.
- [ ] **Step 2: Run** `cd app/web && npm test` and `cd app && npx tsx --test src/organisation/colour.test.ts`, or the server's own test command from `app/package.json`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The CSS rule.
  - `MENU_STEP = 3` in both copies.
  - In `darkOrganisation`, lighten while below 3:1 against `well`, keeping the hue and saturation (mix toward a light tint of the same hue, not toward `#ffffff`).
  - MyProfile hint: "In Dark the side menu is always a quiet dark; the scheme colour marks the current page."
- [ ] **Step 4: Run** both test commands and `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): neutral side menu in Dark, a clearer current item with dark organisation colours (D176)`.

### Task 3: Button, Notice, Empty, CountBadge and Field

**Files:**
- Create: `app/web/src/ui/parts.ts`, `ui/parts.test.ts`, `ui/Button.tsx`, `ui/Notice.tsx`, `ui/Empty.tsx`, `ui/CountBadge.tsx`, `ui/Field.tsx`
- Modify: `app/web/src/styles.css` (new rules `.btn`, `.btn-main`, `.btn-plain`, `.btn-quiet`, `.btn-danger`, `.btn-small`, `.notice`, `.notice-info|success|warning|error`, `.empty-line`, `.count-badge`, `.field`)

**Interfaces:**
- Produces:
  - `type ButtonVariant = 'main' | 'plain' | 'quiet' | 'danger' | 'link'`
  - `buttonClass(variant: ButtonVariant = 'plain', size: 'normal' | 'small' = 'normal', extra?: string): string`
  - `<Button variant? size? …ButtonHTMLAttributes>`
  - `<ButtonLink variant? size? href …AnchorHTMLAttributes>`
  - `type NoticeTone = 'info' | 'success' | 'warning' | 'error'`
  - `noticeRole(tone: NoticeTone): 'alert' | 'status'`, which is `alert` only for `error`
  - `NOTICE_SYMBOL: Record<NoticeTone, string>`, which is `{ info: 'ℹ', success: '✓', warning: '⚠', error: '✕' }`
  - `<Notice tone children focusRef? />`
  - `<Empty children action? />`
  - `countWords(count: number, meaning?: Meaning): string`, for example `countWords(3,'overdue') === '3 overdue'` and `countWords(1) === '1'`
  - `<CountBadge count meaning? />`, which renders nothing at 0
  - `<Field label hint? error? children>`, which clones its single control child with `id`, and `aria-describedby` set to the hint and error ids

- [ ] **Step 1: Write the failing tests** in `parts.test.ts`:
  - `buttonClass()` is `'btn btn-plain'`.
  - `buttonClass('danger','small')` is `'btn btn-danger btn-small'`.
  - `buttonClass('link')` is `'btn btn-plain'`, because a link looks like a plain button.
  - `noticeRole` for each tone.
  - `countWords` with and without a meaning, using the word from `MEANINGS[m].word` lower-cased.
  - Stylesheet: `.btn-danger` uses `var(--danger)` for colour and border and has no background fill. `.btn` has `min-height` of at least 24px. `.btn-small` uses `--text-small`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement the helpers, components and CSS.**
  - `Notice` uses `noticeRole`, and when `focusRef` is given it sets `tabIndex={-1}` so callers can move focus as they do today.
  - `Empty` renders `<p className="empty-line">`.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): buttons, notices, empty lines, count badges and fields as shared parts (D174)`.

### Task 4: One table

**Files:**
- Modify: `app/web/src/ui/DataTable.tsx` (add props; also `export { DataTable as Table }`), `ui/table.ts`, `ui/table.test.ts`
- Modify (to `DataTable`): `views/analytics/Panels.tsx`, `views/analytics/ResourcesPanel.tsx`, `views/Operations.tsx:150`, `views/ProjectFigures.tsx:136`, `views/AuthoriseSeveral.tsx:273`, `views/ImportTasks.tsx:15`, `views/Bars.tsx:27`, `views/ChangeRequest.tsx:164`
- Modify (CSS only, to the table tokens): `.group-table` (`ui/ProjectGroups.tsx`), `.chart-table` (`ui/Chart.tsx`), `.parent-grid` (`views/ParentGrid.tsx`), `.md-table-grid` (`views/Markdown.tsx`)
- Modify: `app/web/src/styles.css`: delete `.table`, `.usage-table` and `table.data`; one rule set for `.data-table` and its phone layout

**Interfaces:**
- Consumes: `Button` (`size="small"`) from Task 3.
- Produces: `Column<T>` gains `width?: string` (a CSS length, which sets `table-layout: fixed` when any column has one). `DataTable` gains:
  - `captionHidden?: boolean`, which puts the caption in `visually-hidden`
  - `groupBy?: { key: (row: T) => string; label: (key: string) => ReactNode }`, which renders a full-width `<tr className="group-row"><th scope="rowgroup" colSpan>` before each new key, rows keeping their given or sorted order inside a group
  - `groupRows<T>(rows: T[], key: (r: T) => string): { key: string; rows: T[] }[]` in `table.ts`, which keeps first-seen group order

- [ ] **Step 1: Write the failing tests** in `table.test.ts`:
  - `groupRows` keeps the order of first appearance, and the rows inside each group.
  - Stylesheet: `.data-table th, .data-table td` use `--text-small`; no selector `.table` or `.usage-table` is left in `styles.css`; `.group-table`, `.chart-table`, `.parent-grid` and `.md-table-grid` cells use `var(--text-small)`, and the same header colour and rule as `.data-table`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the props and `groupRows`, then move the 8 listed views onto `DataTable`. Each view keeps its caption words, columns and empty sentence. Row actions use `<Button size="small">`.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. Open Analytics, Operations and a project's Figures in the running app (`bash $S/start.sh` then the browser at `http://localhost:3077`). Each table shows its rows, with no italic empty rows.
- [ ] **Step 5: Commit** `feat(web): one table style; older tables moved onto it (D174)`.

### Task 5: Box, DetailLayout, FactsPanel, TileRow and BoxGrid

**Files:**
- Modify: `app/web/src/ui/Box.tsx`
- Create: `ui/DetailLayout.tsx`, `ui/FactsPanel.tsx`, `ui/TileRow.tsx`, `ui/BoxGrid.tsx`
- Modify: `ui/parts.ts` and `parts.test.ts`
- Modify: `styles.css`: `.box`, `.detail-layout`, `.facts-panel`, `.tile-row`, `.box-grid`; delete `.panel`, which is now an alias of `.box` until Task 15

**Interfaces:**
- Produces:
  - `<Box title? headingLevel? meaning? edge? action?: ReactNode id? labelledBy?>`. `action` renders at the title's right, inside a `.box-head` flex row.
  - `<DetailLayout main: ReactNode panel: ReactNode panelLabel: string>`. It renders `<div className="detail-layout"><div className="detail-main">…</div><aside className="facts-panel" aria-label={panelLabel}>…</aside></div>`. CSS: a grid of `minmax(0,1fr) 20rem` with gap `--space-6`. Below 900 px it is one column, with the aside first (`order: -1`).
  - `<FactsPanel facts: { term: string; value: ReactNode }[] children?>`. It renders a `dl.facts` and then children.
  - `<TileRow>`: `.tile-row`, a grid of `repeat(auto-fit, minmax(11rem, 1fr))` with `grid-auto-rows: 1fr` (2 per row at 375 px).
  - `<BoxGrid>`: `.box-grid`, a grid of `repeat(auto-fit, minmax(16rem, 1fr))` with `align-items: stretch`, its `.box` children at `height: 100%`.
  - `factsWithValues(facts)` in `parts.ts` drops entries whose value is `null`, `undefined` or `''`.

- [ ] **Step 1: Write the failing tests:**
  - `factsWithValues` drops empty values and keeps the order.
  - Stylesheet: the `.detail-layout` rule has `grid-template-columns` containing `20rem`. The `@media (max-width: 899px)` block gives `.facts-panel` `order: -1`. `.box-grid > .box` has `height: 100%`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): detail layout, facts panel, tile rows and box grids (D175)`.

### Task 6: Project tabs: the main row and More

**Files:**
- Modify: `app/web/src/ui/projectTabs.ts`, `ui/projectTabs.test.ts`, `ui/BinderTabs.tsx`, `styles.css` (`.tab-more`, `.tab-more-list`)
- Modify: `views/ProjectPage.tsx` (pass both lists; add `history` to the tabs)

**Interfaces:**
- Consumes: `CountBadge` and `countWords` (Task 3).
- Produces:
  - `MAIN_TAB_KEYS: readonly string[]`, which is `['overview','discussion','notes','proposals','work','timeline','people','settings']`
  - `PARENT_MAIN_TAB_KEYS`, which is `['overview','grid','sub-projects','shared-items','announcements','timeline','people','settings']`
  - `splitTabs(tabs: ProjectTab[], isParent: boolean): { main: ProjectTab[]; more: ProjectTab[] }`
  - `moreBadge(more: ProjectTab[]): { count: number; meaning: Meaning } | undefined`, which is the sum of counts, taking the meaning of the first tab with a badge
  - `moreLabel(more: ProjectTab[], current: string): string`, which is `'More'`, or `` `More: ${text}` `` when the current tab is in `more`
  - `projectTabs(ctx)` now also returns `{ key: 'history', text: 'History' }` for everyone who may open the Overview (ordinary projects and parents). It comes after Feedback (ordinary) or after Outputs (parent).
  - `<BinderTabs label tabs more current>`. More is a `<button aria-expanded aria-controls>` followed by a `<ul>` of links.
    - Opening it moves focus to the first link.
    - Escape, or focus leaving the list, closes it. Escape returns focus to the button.
    - The button carries `aria-current="page"` styling when a More tab is open.

- [ ] **Step 1: Write the failing tests** in `projectTabs.test.ts`:
  - **An ordinary project with every tab:** `main` keys equal `MAIN_TAB_KEYS`, and `more` keys equal `['resources','outputs','ai','drafts','review','feedback','history','deleted','closing']`, each present when its rule allows.
  - **A person without content access:** `main` is `['overview','people','settings']` and `more` is `['resources','history']`.
  - **A parent:** `main` equals `PARENT_MAIN_TAB_KEYS`.
  - **Badges:** `moreBadge` with no badges is `undefined`. With Deadline review 3 (`review`) and Closing 0 it is `{count:3, meaning:'review'}`.
  - **Labels:** `moreLabel(more,'outputs')` is `'More: Outputs'`, and `moreLabel(more,'overview')` is `'More'`. A long name ("Deadline review") still gives a string, as Review Focus 1 needs.
  - **External partner:** `childMember` keeps the two tabs and an empty `more`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `ProjectPage` routes `view === 'history'` to `ProjectHistory` (Task 8 creates it). Until then, a placeholder that renders the existing History box keeps the build green.
  - When `more` is empty, no More button renders.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. In the running app at 1200 px, an Owner's project shows one row of tabs, and More opens and closes with Enter and Escape.
- [ ] **Step 5: Commit** `feat(web): project tabs show the main eight, the rest under More; a History tab (D175)`.

### Task 7: The project header on every tab

**Files:**
- Modify: `app/web/src/views/ProjectPage.tsx` (the header around lines 230–300 and 450–470, where the `h1` is `project.name`), `styles.css` (`.project-header`)

**Interfaces:**
- Consumes: `Button` and `ButtonLink` (Task 3).
- Produces:
  - `ProjectHeader` takes `showFacts: boolean`, which is false on the Overview.
  - It also takes `titleIsHeading: boolean`, which is false on a task page: the project name is then a `<p className="t-page-sub">` link and not the `h1`, because the task's title becomes the page's `h1` (Task 10).
  - The header's buttons (Duplicate project, Ask about this project, Add or Submit notes) become `Button` and `ButtonLink` with `variant="plain"`. The On Hold and missing-role warnings become `Notice tone="warning"`.

- [ ] **Step 1: Write the failing test** in a new `app/web/src/projectHeader.test.ts`. It reads `ProjectPage.tsx` source, as `about.test.ts` does with `readFileSync`. Assert:
  - the header renders its facts line only when `showFacts`
  - the Overview call passes `showFacts={false}`
  - the task-page call passes `titleIsHeading={false}`
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): the project header without its facts line on the Overview; the task page's own heading (D175)`.

### Task 8: The project Overview in the main column and facts panel

**Files:**
- Modify: `app/web/src/views/ProjectPage.tsx` (`Overview` at lines 499–717, `OverviewGlance` at 726 and after)
- Create: `views/ProjectManage.tsx`, holding the "Manage this project" section and its forms, moved out of `Overview`
- Create: `views/ProjectHistory.tsx`, holding the History tab
- Create: `app/web/src/manage.ts` and `manage.test.ts`
- Modify: `views/ParentOverview.tsx` (same layout, with its own tiles)

**Interfaces:**
- Consumes: `DetailLayout`, `FactsPanel`, `TileRow`, `BoxGrid` and `Box` (Task 5), `Button` with `danger` (Task 3), `DataTable` with `groupBy` (Task 4), and the existing `transitionsFor`, `StageFlow`, `StatTile`, `LessonsSection`, `ProjectContract`, `HeldReview` and `ArchivePanel`.
- Produces:
  - `manageActions(input: { projectId: string; transitions: TransitionOption[]; mayPrepare: boolean; mayDelegate: boolean; mayArchive: boolean; archived: boolean }): ManageAction[]` in `manage.ts`, where `type ManageAction = { key: string; label: string; kind: 'form' | 'danger-link'; href?: string }`. `transitions` is `transitionsFor(status, roles, isAdmin)` from `projects.ts`. The order is:
    1. the transitions that do not go to Closed, in `transitionsFor`'s order (kind `form`, key `to-<to>`, label from the table, for example "Make Active", "Defer", "Resume", "Reopen")
    2. 'prepare-closure'
    3. 'delegate-close' ("Let the PM close this project")
    4. 'archive' or 'unarchive'
    5. last, each transition that goes to Closed ("Close", "Close as Abandoned"): kind `danger-link`, label with "…" added, href `#/projects/<projectId>/closing`
  - `historyRows(input: { stages; deletions; statusChanges }): { at: string; kind: 'Stage' | 'Deletion' | 'Status'; what: string; who: string }[]`, sorted newest first.

- [ ] **Step 1: Write the failing tests** in `manage.test.ts`:
  - **One test per status**, feeding `transitionsFor(status, ['pm','owner'], false)`:
    - Draft: "Move to Planned" and "Fast-track to Active".
    - Planned: "Make Active", then "Close as Abandoned…" last as a `danger-link`.
    - Active: "Defer", then "Close…" last.
    - Deferred: "Resume", then "Close…" last.
    - Closed: "Reopen", and "Archive" when `mayArchive`.
    - Archived (closed, `archived: true`): "Unarchive".
  - `manageActions` with no transitions and no rights gives `[]` (Review Focus 2).
  - Every `danger-link` action comes after every `form` action, and its href is `#/projects/<projectId>/closing`. Check first that today's Overview really sends Close to the Closing page; if it opens a form in place, keep that form and make the action kind `form` with the danger style.
  - `historyRows` merges the three sources newest first, with a stable order for equal times.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement the Overview as spec §7.2 says.**
  - **Main column**, in this order:
    1. the `TileRow` with 4 `StatTile`s (Tasks done with `StackedBar`, Overdue, Waiting for review, Due in 14 days), each `href` to its list as `OverviewGlance` links today
    2. Needs attention, with the "n items flagged for review" and "n tasks need a new authorised due date" lines added as rows
    3. Held for review and Possible copies awaiting check
    4. Due in the next 14 days
    5. Risks and decisions: a `Chart` of risks by severity, and one line "n decisions in force · n questions open"
    6. the remaining Figures in a `BoxGrid`
    7. Lessons learned
    8. the contract box
  - **Facts panel:**
    - `StageFlow` with the compact class
    - the `FactsPanel` facts: Planned end and Forecast finish through `dayLabel`, Project Manager, Owner, Sponsor, Department, You, and Purpose
    - "Edit details"
    - "At closure" for a closed project
    - `ProjectManage`: heading "Manage this project" (an `h2.box-title`), rendered only when `manageActions(...)` is non-empty, each action a full-width `Button`. Forms open at the top of the main column, with focus moved to the form's heading as the existing forms do.
  - **Removed from the Overview:** the Approvals box, Action-item email with Email delivery, Owning department and Record deletion (Task 9 places them), and History (now `ProjectHistory`, a `DataTable` of `historyRows` with a Kind filter select, caption "History", `captionHidden` under a `PageHeader`-less `h2.t-section` "History").
  - **ParentOverview:** the same layout. Its tiles are sub-projects by state, shared items overdue, and Waiting for review.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. In the running app at 1200 and 375 px, check:
  - an Active project as its PM
  - a Closed project (Archive is there)
  - a parent
  - a sub-project as a Member: no Manage section, no sideways scroll
- [ ] **Step 5: Commit** `feat(web): the Overview as a main column and facts panel; History tab; Manage this project (D175)`.

### Task 9: The project Settings tab takes the moved settings

**Files:**
- Modify: `app/web/src/views/ProjectSettings.tsx`. Move in the Approvals form (from `ProjectPage.tsx` Overview), `DigestSend` with `DeliveryHistory`, the Owning department form (`DepartmentForm`) and the Record deletion box (`DeleteRestore`'s allowance).
- Test: `app/web/src/settings.test.ts`, or a new `projectSettings.test.ts` if the helpers are new

**Interfaces:**
- Consumes: `SettingsPage` / `SettingsPageItem` (`{ key, title, current, form, opener? }`), `Box`, `DataTable`.
- Produces: `projectGlanceRows(input)` gains rows "Approvals needed", "Owning department" and "Record deletion" with their current values, in the words the Overview used. A new box, "Action-item email", comes last, with its Send button and Email delivery as a `DataTable`.

- [ ] **Step 1: Write the failing test.** `projectGlanceRows` with an approval count of 2 (the organisation's), department "Facilities" and record deletion "Owners and Sponsors only" returns those three rows, after the existing rows, in that order.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Each moved setting is a `SettingsPageItem` whose `form` renders today's form unchanged.
  - Permissions are as they were on the Overview: an item that the person may not change shows its current value and no Change button.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. In the running app, the PM changes the approval count and the owning department from Settings, and the Send action-item email button still sends (the worker log shows the email).
- [ ] **Step 5: Commit** `feat(web): approvals, owning department, record deletion and action-item email on the project's Settings tab (D175)`.

### Task 10: The task page in the main column and facts panel

**Files:**
- Modify: `app/web/src/views/TaskPage.tsx`, `views/TaskDetailParts.tsx` (split it into the main parts and the facts parts), `views/TaskPanel.tsx` (the board's side panel uses the narrow form)
- Create: `app/web/src/taskFacts.ts` and `taskFacts.test.ts`

**Interfaces:**
- Consumes: `DetailLayout`, `FactsPanel`, `Button`, `Notice`, `Empty`, and `dayLabel`.
- Produces:
  - `taskFacts(t: TaskView, today: string): { term: string; value: string }[]`, in this order: What it means, Assignee, Due, Planned start, Starts after, Forecast finish, Slack, Estimate, Authorised by, Milestone, Series. Empty values are dropped.
  - `TaskDetailParts` exports `TaskMain` and `TaskFacts`. `TaskPage` renders `<DetailLayout main={<TaskMain/>} panel={<TaskFacts/>} panelLabel="Task details">`.
  - On the main column: the task title as `<h1>` with its labels, and a breadcrumb `nav` (Projects › project name › Work) in place of "Back to Work".

- [ ] **Step 1: Write the failing tests** in `taskFacts.test.ts`:
  - a task due tomorrow with no start gives "Due" as `dayLabel` of tomorrow, and no "Planned start"
  - a completed task gives "What it means": "Completed: the work is finished."
  - the order is as above
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement as spec §7.3.**
  - Action buttons in the panel: Start, Block, Complete, Reopen and Propose a change as `Button`, then Delete as `Button variant="danger"`, then "Report a suspected secret" as `Button variant="quiet"`, last.
  - "Waiting for authorisation" is a `Notice tone="info"` at the top of the main column.
  - History is a `<details>` at the bottom of the main column.
  - The Evidence, Source and Subtasks empty lines use `Empty`.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. In the running app:
  - the task page at 1200 px has its panel on the right, and at 375 px above
  - the board's side panel still opens a task, and Close returns focus to the box
- [ ] **Step 5: Commit** `feat(web): the task page as a main column and facts panel (D175)`.

### Task 11: Proposals from people, the Timeline list and Projects at 375 px

**Files:**
- Modify: `app/web/src/views/HumanProposals.tsx` (Proposals from people), `views/Timeline.tsx` (the list view), `views/Projects.tsx`, `ui/ProjectGroups.tsx` if Projects uses it, and `styles.css` (`.project-card`)
- Test: `app/web/src/projects.test.ts`, `app/web/src/ui/timelineBars.test.ts`, or new helpers' tests

**Interfaces:**
- Consumes: `DataTable` (`groupBy`, `width`, `captionHidden`), `Button` (`small`), `StatusLabel`, `StackedBar` or `ProgressBar`.
- Produces:
  - `timelineMonth(dateIso: string): string`, which gives "December 2026"
  - Proposals from people as one `DataTable`. Its columns are:
    - Kind: the record kind's label, with symbol and colour as on the review screen
    - What: the title, with its description in `.meta` under it
    - Proposed by
    - When (`dayLabel` and time)
    - Status
    - Actions: Authorise and Reject as small buttons, and a "⋯" disclosure holding the record link and Report a suspected secret
  - Projects below 700 px: `.project-card` items (name link, `StatusLabel`, progress bar with "n of m", one attention line). At 700 px and above, the table as now. The state tiles' label is the state ("Active"), not "Projects".

- [ ] **Step 1: Write the failing tests:**
  - `timelineMonth('2026-12-07')` is `'December 2026'`.
  - The Timeline list builds one row set grouped by month, with Today kept (a pure helper `timelineListRows`, whose test asserts the group keys in date order and the Today row's position).
  - The state tiles' labels equal the state words.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** The Timeline's per-month `h3` and caption go, replaced by one `DataTable` with caption "Dates" (`captionHidden`), a `groupBy` month, and widths `9rem`, `11rem` and auto.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. Check all three screens in the running app at 375 and 1200 px.
- [ ] **Step 5: Commit** `feat(web): proposals from people as a table, one Timeline list, project cards on phones (D175)`.

### Task 12: Charts on Home and the Overview

**Files:**
- Modify: `app/web/src/views/Home.tsx`, `ui/Chart.tsx`, `ui/chart.ts`, `ui/chart.test.ts`, `views/ProjectFigures.tsx`, `styles.css` (chart rules onto tokens, with a fixed plot height)

**Interfaces:**
- Consumes: `BoxGrid` (Task 5), `ChartValue`, and `barGeometry` (`layout: 'horizontal' | 'vertical'`).
- Produces:
  - `chartLayout(c: ChartValue): 'horizontal' | 'vertical'`: vertical when the categories are consecutive periods (weeks, months), as marked by `ChartValue.kind === 'series'`, or by the existing field that marks a time series; horizontal otherwise.
  - Series colours come from `tone`, mapped to meaning colours. `'neutral'` uses `--muted`; the accent is never used.

- [ ] **Step 1: Write the failing tests:**
  - `chartLayout` on "Tasks that became overdue each week" (12 weekly categories) is `'vertical'`, and on "Projects by state" it is `'horizontal'`.
  - The stylesheet has no `var(--accent` inside a `.chart` rule.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Home's chart boxes go in a `BoxGrid`.
  - Each plot has a fixed height (`--chart-height: 14rem`).
  - On horizontal rows, the label and the value sit on one line.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. On Home as the Administrator: equal box heights, the weekly chart as columns, and "Show as a table" still works.
- [ ] **Step 5: Commit** `feat(web): equal chart boxes, a weekly chart in columns, colours from meanings (D175)`.

### Task 13: The Organisation settings page

**Files:**
- Modify: `app/web/src/views/OrganisationProfile.tsx`, `views/SecurityReview.tsx` (the quarantine cases, `Disclosures`, the grant requests), `views/AnalysisSettings.tsx` (Automatic analysis)

**Interfaces:**
- Consumes: `SettingsPage` items, `DataTable`, `Button` (`small`), `Box`, `Notice`.
- Produces:
  - Automatic analysis and Security reviewers become `SettingsPageItem`s.
  - Quarantine cases is a `Box` with a `DataTable`: Case, State, Reported, and Actions (small buttons with today's rules). A "Details" disclosure holds the Known disclosures.
  - Quarantined-original grant requests is a `Box` with a `DataTable`: Requested by, For, When, State, and Actions.
  - A row action that needs a reason opens one form in a `Box` directly under its table, titled with the row it acts on. Focus moves to the form, and returns to the row's button on close or after the action.

- [ ] **Step 1: Write the failing test** for a pure helper `rowActionTitle(action: string, rowName: string): string`. For example, `('Approve', 'A task in Alpha rollout 2026')` gives `'Approve: A task in Alpha rollout 2026'`. Also test the existing permission helper for "not your own request", unchanged.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. In the running app, as the Administrator: a security reviewer request can be approved by a second Administrator, and refused for one's own, as before.
- [ ] **Step 5: Commit** `feat(web): Organisation settings in boxes; quarantine cases and grant requests as tables (D175)`.

### Task 14: Moving the screens onto the parts, part 1 (projects, people, settings, administration)

**Files:**
- Modify: `views/Projects.tsx`, `ProjectPage.tsx` (People tab), `People.tsx`, `ProjectAccessPanels.tsx`, `Invitation.tsx`, `Onboarding.tsx`, `Setup.tsx`, `SettingsHub.tsx`, every settings page view (`AccessSettings`, `AiAdmin`, `ApprovalSettings`, `NotificationSettings`, `SignInSettings`, `StorageSettings`, `StorageConnection`, `ReportTypes`, `StageTemplates`, `ResourceAdmin`, `TaskSettings`, `Holidays`, `Definitions`, `ContractAdmin`, `DepartmentForm`), `Organisation.tsx`, `LeadershipGrants.tsx`, `GoLive.tsx`, `Operations.tsx`, `OpsBanner.tsx`, `TestRelease.tsx`, `About.tsx`, `MyProfile.tsx`, `DuplicateProject.tsx` and its parts, `Closing.tsx`, `DeadlineReview.tsx`, `DeletedItems.tsx`

**Interfaces:**
- Consumes: everything from Tasks 1 to 5.
- Produces: the same screens with only parts and tokens.

- [ ] **Step 1: Write the failing test.** Create `app/web/src/partsUsage.test.ts`, which reads the files listed above and asserts that none of them contains:
  - `className="primary"`, `"quiet"`, `"link-button"`, `"approve"`, `"reject"`, `"button"`, `"panel"`, `"box"` (as a literal class string; `Box` is the part), `"warn"`, `"ok"`, `"error"`, `"empty"` or `"badge`
  - a raw `<table`
  - a date field rendered unformatted, by the patterns `{item.dueOn}`, `{item.reviewOn}` and `{project.plannedEnd ?? `

  The list of files is a constant in the test, which Task 15 extends.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL, listing the offending files.
- [ ] **Step 3: Move each screen.**
  - **Buttons:** `className="primary"` becomes `<Button variant="main">`, plain buttons become `<Button>`, `quiet` and `link-button` become `<Button variant="quiet">`, and `<a className="button">` becomes `<ButtonLink variant="main">`.
  - **Destructive buttons** become `<Button variant="danger">`. That covers every Delete, Remove, Retire, Withdraw, Revoke, Disable and Cancel-the-update, including the 7 that were main buttons (`AiAdmin:160`, `Closing:380`, `HeldReview:194`, `Lessons:276`, `Operations:464`, `ResourceAdmin:123`, `ResourceCatalogue:118`) and the 5 links. Exception: "Cancel" that only closes a form stays a plain button.
  - **Messages:** `.warn`, `.error` and success `.ok` lines become `Notice`. "No …" lines become `Empty`.
  - **Boxes:** hand-written `className="box"` and `panel` become `Box`.
  - **Dates:** shown dates go through `dayLabel`, and date inputs get the hint `dateInWords(value)` (add it to `format.ts` with a test: `dateInWords('2026-12-09')` is `'Wednesday 9 Dec 2026'`).
  - **Headings:** by role, with the `.t-*` classes.
  - **One main button per form or box.** Where a screen has two (the Resource catalogue's "Add category" and "+ Add item"), the box-level adds become plain, and the page header's action is the main one.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. Then run the access check walk only (`KAINOW_WALK_ONLY=1`) to catch text the walk expects. Fix the screens, not the walk, unless the words changed by design.
- [ ] **Step 5: Commit** `refactor(web): projects, people, settings and administration screens on the shared parts (D174)`.

### Task 15: Moving the screens onto the parts, part 2 (work, records, discussion, notes, AI, Home, the rest), then the stylesheet guard

**Files:**
- Modify: every remaining `views/*.tsx` and `views/analytics/*.tsx`, and `ui/*.tsx` not yet on the tokens (`AttentionQueue`, `HomeList`, `HomeTile`, `TaskBoard`, `BoardBoxes`, `TaskGroups`, `PersonMenu`, `TopBar`, `SideMenu` counts, `ProjectGroups`, `Arrange`, `TabPreview`, `SharingNotice`, `OutsideInviteNotice`)
- Modify: `app/web/src/styles.css`: delete every rule left unused, rewrite the rest onto tokens
- Create: `app/web/src/stylesheet.test.ts`
- Modify: `partsUsage.test.ts`, so that its file list becomes every `views/**/*.tsx` and `ui/*.tsx`

**Interfaces:**
- Consumes: Tasks 1 to 5; `CountBadge` for the side menu counts, the bell and the tab badges.

- [ ] **Step 1: Write the failing tests:**
  - `stylesheet.test.ts`: outside the token blocks (`:root`, `[data-theme…]` and `[data-accent…]`), no declaration of `font-size`, `line-height`, `font-weight`, `border-radius`, `gap`, `margin*`, `padding*` or a colour property uses a literal value. The allowed values are `0`, `auto`, `inherit`, `100%`, `var(...)`, `calc(...)` of `var(...)`, `em` values inside the symbol and sort-mark rules, the Gantt and timeline-bar geometry rules (`.gantt-*` and `.tl-*` positions in `rem`, listed by selector in the test), and `1px` and `-1px` hairlines. The test lists every allowed exception by selector, with a one-line reason each.
  - `partsUsage.test.ts`, widened to every file.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL, listing offenders.
- [ ] **Step 3: Move the remaining screens as in Task 14, then rewrite and prune `styles.css`.**
  - **Counts:** the bell's count, the menu counts and the tab counts become `CountBadge`. The bell is neutral, Reviews is `review`, and Work is `overdue`.
  - **Two link reds:** remove the second one (`link-button` was `--accent`).
  - **The review screen:** Approve and Reject become `Button variant="main"` and `Button`, with the chosen state shown by the record's `StatusLabel`, as spec §6 says.
- [ ] **Step 4: Run** `npm test && npm run build`. Expected: PASS. Run `KAINOW_WALK_ONLY=1` for the access check walk.
- [ ] **Step 5: Commit** `refactor(web): every screen on the shared parts and tokens; stylesheet guard (D174)`.

### Task 16: The access check, the smoke test and the screenshots

**Files:**
- Modify: `tests/a11y/walkthrough.mjs`, `tests/a11y/audit.mjs` and `tests/a11y/README.md`, `tests/browsers/smoke.mjs` and `tests/browsers/README.md`

**Interfaces:**
- Consumes: the new screens.
- Produces: the walk's new states (spec §11):
  - More opened by keyboard
  - the Overview with Defer's form open from the facts panel
  - the project Settings with the moved boxes, and each one's Change form open
  - the History tab
  - the task page (Light and Dark, both widths)
  - Proposals from people as a table, with the "⋯" menu open
  - the Timeline list
  - Projects at 375 px
  - Home charts
  - Organisation settings with a quarantine reason form open
  - the Dark side menu in each of the six schemes

  The smoke steps that press moved things become: Make Active from "Manage this project", the Work list, and Close via More or the danger link.

- [ ] **Step 1: Update the walk's expectations** for moved words and places. The access check should then fail only where the screens are wrong.
- [ ] **Step 2: Rebuild and restart.** Run `cd app && npm run build && npm run build:web`, restart with `bash $S/start.sh`, then run `bash $S/run-audit.sh shots-after` in the background with the stall watchdog. Expected: `TOTAL violations: 0, browser faults: 0`, and no sideways scroll.
- [ ] **Step 3: Run the smoke test.** `bash $S/smoke-start.sh`, then `BROWSERS=chrome node smoke.mjs` from `tests/browsers`. Expected: every step `ok` at desktop, phone and tablet. Keep the dated results file; the repo commits these.
- [ ] **Step 4: Take the "after" pictures.** Run `node tests/a11y/schemes.mjs` with `KAINOW_SHOTS=$S/schemes-after`. Pick the before and after pairs for the PR (the screens of spec §7, a sample of others, Light and Dark, both widths, the Dark menu in six schemes), shrink them to 900 px wide (`sheet.py`), and save them under `docs/reviews/2026-12-07-design-ui-audit/after/`. Each image must be 300 KB or less.
- [ ] **Step 5: Update the READMEs** with the new run's counts, in the style of the earlier entries.
- [ ] **Step 6: Commit** `test: access check and smoke for the new layouts; before and after screenshots`.

### Task 17: Decisions, docs and the full run

**Files:**
- Modify: `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (D174, D175 and D176 rows after D171, in the register's style: date, what the PO chose and why, Before, Now, Unchanged), `docs/Kainow-V1.0-UI-Navigation-and-Accessibility-Requirements.md` (tokens, More, facts panel), `CHANGELOG.md`

- [ ] **Step 1: Check the next free numbers on `main`.** Run `git fetch origin` and grep the register on `origin/main` for D174 to D176. If they're taken, renumber everywhere: in the spec, the commits' later references and the docs.
- [ ] **Step 2: Write the three entries and the CHANGELOG line.**
- [ ] **Step 3: Run the full server suite once, in the background,** on `kainow_test_uiaudit`, as `app/README.md` describes (about 3 hours). If a stopped run leaves no `public` schema, recreate it first: `docker exec kainow-testdb psql -U postgres -d kainow_test_uiaudit -c "CREATE SCHEMA IF NOT EXISTS public"`. Expected: all pass.
- [ ] **Step 4: Merge `origin/main`** into the branch if it moved, and re-run `npm test`, `npm run build` and `KAINOW_WALK_ONLY=1`.
- [ ] **Step 5: Commit** `docs: D174 to D176 in the Decision Register; navigation and accessibility requirements`.
- [ ] **Step 6: Push and open the PR into `main`.**
  - The body holds the before and after screenshots and the check results. It ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
  - Bind the PR with the ccd_pr tools and wait for CI. Merge only when CI is green and the Product Owner says to.
  - Leave a note that the user guide's screenshots need refreshing on its own branch.
