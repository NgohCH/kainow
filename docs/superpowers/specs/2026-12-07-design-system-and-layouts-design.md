# One design system and calmer page layouts (design)

Date: 7 December 2026. Branch `TheLord/ui-design-audit`, one PR into `main`.
Builds on: the 11a interface redesign (spec `2026-11-24-v1-interface-redesign-11a-design.md`, decisions D127 to D146) and the audit `docs/reviews/2026-12-07-design-ui-audit.md`.
Decisions: D174 (design system), D175 (page layouts), D176 (Dark side menu). D172 and D173 are taken by open PRs #67 and #66.

## 1. Why

11a gave Kainow a good visual direction, but it reached only part of the app. The audit measured every screen state the accessibility walk reaches: 674 states, each at 1200 and 375 px, in Light and Dark, plus all six colour schemes. It found:

- 28 text sizes, where 11a's scale has 6
- 4 looks for box titles, 23 for buttons, and 7 separate table styles
- about 40 spacing values
- older status words that turn red in the Red scheme
- destructive actions styled four different ways
- dates written three ways
- long pages with holes in their box grids
- in Dark, the Red side menu looking like an Overdue box

The Product Owner wants the same typography and colour everywhere, and an interface that is elegant, clean, well organised and easy to use. Wherever it helps people read, information should be in boxes, tables and charts.

## 2. Goals, non-goals, anti-goals

**Goals**
- One set of design tokens (type, spacing, shape, colour) and one set of parts that every screen uses. A screen does not style its own headings, buttons, tables, notices, empty states or counts.
- New layouts for the screens that read worst today: the project Overview, the task page, Proposals from people, the Timeline list, Projects at 375 px, Home's and the Overview's charts, and the Organisation settings page.
- In Dark, the side menu is neutral for every scheme, so no scheme colour can look like an attention colour.
- The same behaviour, permissions and words as today, except where this design moves something.

**Non-goals**
- New features, new data, or server changes. One exception: the server may be touched only if a moved section needs an existing endpoint called from a new place.
- Changing the colour schemes themselves, the typefaces, the symbols, or the meanings table (`ui/meanings.ts`).
- The user guide's text and screenshots. They need refreshing afterwards, as a follow-up on the user-guide branch.
- A custom date picker.

**Anti-goals (failure even if it works)**
- Any accessibility regression: an axe violation, a sideways scroll, colour used as the only signal, or a target smaller than 24 px.
- A look that replaces 11a's instead of finishing it.
- Moving something a Project Manager does to a project (Defer, Close, Change stage, Prepare closure) away from the project's Overview.
- New runtime dependencies, or styles the Content Security Policy refuses (`style-src 'self'`; inline `style` attributes set from React for positions and widths stay allowed, as today).

## 3. What the Product Owner decided (7 December 2026)

| # | Question | Decision |
|---|---|---|
| 1 | How far to go | Tokens and parts, and reshape the long screens |
| 2 | The Overview's management sections | **Split them.** Lifecycle actions (Change stage, Defer, Prepare closure, Close, Lessons) stay on the Overview. Settings (Approvals, Action-item email and Email delivery, Owning department, Record deletion) move to the Settings tab |
| 3 | Overview layout | **A main column and a facts panel** on the right (mockup B). The task page uses the same pattern |
| 4 | Everyday text size | **16 px** |
| 5 | Red in Dark | **A neutral dark side menu** for every scheme in Dark; the scheme colour only as a highlight (mockup C) |
| 6 | Delivery | **One PR**, built in reviewable steps |

## 4. Approaches considered

1. **Tokens and our own parts, then every screen moved onto them (chosen).** Tokens are CSS custom properties in `styles.css`. Parts are small React components in `app/web/src/ui/`, next to 11a's. Each screen is moved onto them, and the old one-off rules are deleted. This builds on 11a, adds no dependencies and keeps the Content Security Policy. Most of the cost is the move itself.
2. **A ready-made library** (Tailwind, Radix and similar). Rejected: the Content Security Policy refuses its styles, it adds dependencies, and it would replace 11a's look.
3. **Stylesheet only:** old class names pointed at new tokens, with no changes to the screens. Rejected: it cannot make the new layouts, and it leaves the mixed markup, such as links acting as buttons and hand-made boxes.

## 5. Tokens (`styles.css`, top of file)

All values are CSS custom properties on `:root`. A rule anywhere else in the file uses only tokens for font size, font weight, line height, spacing, radius and colour. A test enforces this (§11).

### 5.1 Type

| Token | Size / line height | Face, weight | Used for |
|---|---|---|---|
| `--text-page` | 28 / 1.2 | serif 600 | the page's one `h1` (page header, project name, task title) |
| `--text-section` | 22 / 1.3 | serif 600 | a section heading outside boxes (`h2`) |
| `--text-box` | 18 / 1.4 | serif 600 | box titles, table captions, chart titles, at any heading level |
| `--text-sub` | 16 / 1.4 | sans 600 | a heading inside a box (`h3`/`h4` inside `.box`) |
| `--text-body` | 16 / 1.5 | sans 400 | paragraphs, labels (500), buttons (600), inputs, textareas |
| `--text-small` | 13 / 1.45 | sans 400 | notes (`.meta`), hints, table cells and headers, status labels (600), filter controls |
| `--text-tiny` | 12 / 1.4 | sans 600 | menu group headings, count badges |
| `--text-figure` | 28 / 1.15 | serif 600 | the figure in a stat tile |

There are three weights: 400, 500 for labels, and 600 for everything bold. 700 is gone. A heading's size comes from its role (page, section, box or sub), never from its level, so an `h3` used as a box title looks like every other box title. Multi-line text boxes use the sans face, like other inputs. The serif stays for reading text the person did not type: note text, messages and descriptions on display.

### 5.2 Spacing and shape

- **Spacing:** `--space-1` to `--space-8`, giving 4, 8, 12, 16, 20, 24, 32 and 48 px. Every gap, margin and padding is one of these. The compact density (D143) maps to the next step down.
- **Radius:** `--radius-control` 4 px (buttons, inputs, labels), `--radius-box` 6 px (boxes, tiles, panels, tables on phones), and `--radius-round` 999 px (count badges and the person initial).
- **Borders and shadow:** `--border` is 1 px. Edges carrying a meaning are 4 px (`--edge`). The one `--shadow` is for floating menus and panels only.

### 5.3 Colour

The light and dark base, the six schemes and the meaning colours stay as they are (`prefs.ts` and `styles.css` mirrored, with contrast tested). Changes:

- **Danger.** New `--danger` and `--danger-wash` that do not change with the scheme: light `#9b1c1c` on `#fbe4e4`, dark `#ff9b9b` on `#3d1717`. They are used only by the danger button and by error notices. Errors now use `--danger` instead of `--rust`; `--rust` stays only for the removed-credential marker (sub-project 5b).
- **Success and states never use the accent.** The older `ok`, `badge-approved`, `tone-ok`, `status-succeeded`, `warn` and `tone-warn` styles are removed. Their places use `StatusLabel` (a meaning) or `Notice` (a tone).
- **One link colour:** `--accent-deep` for every link and link-styled button. The `link-button` rule that used `--accent` goes.
- **Dark side menu (D176).** In the Dark theme, the side menu is neutral whatever the scheme and whether the person chose the light or the dark menu: background `--well`, items in ink, group headings in muted. The current item is `--accent-wash` with a 4 px `--accent` edge and 600 text. In Light nothing changes. The dark-menu choice on My profile still applies in Light, and its hint says that in Dark the menu is always neutral. This also fixes the very dark organisation colour in Dark, which no longer colours the menu. In Dark, `darkOrganisation` must also lift the accent to at least 3:1 against `--well`, so the current item and the open tab never look disabled.
- **The dark organisation colour in Light.** The current menu item on the dark menu needs at least 3:1 against the menu (today it is 1.5:1). `activeOn` in `ui/colour.ts` and its server twin change together, with a test.
- **Count badges** (§6) take their colour from the meaning of what they count (Overdue, Review and so on), and a plain count is neutral. The bell's count is neutral. No count is a fixed red.

## 6. Parts (`app/web/src/ui/`)

These are new or tightened. Each has a unit test, like 11a's parts.

| Part | What it is | Replaces |
|---|---|---|
| `Button` | `variant`: `main`, `plain` (default), `quiet` (underlined text), `danger` (outlined in `--danger`, never filled), `link` (renders an `<a>` styled as a plain button). `size`: `normal` or `small` (13 px, 4×8 padding, for table rows and toolbars). Min target 24 px | `primary`, `quiet`, `link-button`, `approve`, `reject`, `.button`, hand-styled buttons. Approve and Reject on the review screen become `main` and `plain`; the pressed state stays as the status shows |
| `Table` | The 11a `DataTable` made the only table: caption (visually the `--text-box` style, or hidden for screen readers when a box title already says the same: `captionHidden`), `rowHeader` column, sorting, the phone layout, `empty`, `loading`, optional group rows (`groupBy`) and fixed column widths (`width` per column). Row actions are `Button size="small"` in the last column, aligned to the row's first line | `.table`, `usage-table`, `group-table`, `chart-table`, `parent-grid` (keeps its own grid layout, but takes the Table's type, rules and header), `table.data`, bare tables. `md-table-grid` (tables inside notes) takes the Table's type and rules but stays a plain table |
| `Box` | 11a's box, with `action` (a link or button at the right of the title) and `edge` meaning. Every hand-written `className="box"` and `panel` becomes a `Box` | `panel`, `className="box"` |
| `Notice` | `tone`: `info`, `success`, `warning`, `error`, as a box with a 4 px edge, a symbol and the words, `role="status"` or `role="alert"` as today | `warn`, `ok`, `.error` paragraphs, success lines in the accent |
| `Empty` | One line of muted 13 px text, optionally with one action. Inside a Table it is the empty row; elsewhere a paragraph | `empty`, `meta` "No …" lines, italic rows |
| `CountBadge` | A small round count with a meaning (or neutral), with its words hidden for screen readers ("3 overdue") | tab counts, menu counts, the bell count |
| `Field` | Label, control, hint and error in one, with `aria-describedby` wired. Tick boxes and radios have one style (16 px, 400) | label and hint patterns repeated across forms |
| `FactsPanel` | The right-hand panel of a detail page: a `--well` box with a `dl` of facts, then optional actions stacked | the Overview's About and project facts, the task's "Status and dates" |
| `DetailLayout` | A main column and a 20 rem facts panel on wide screens. Below 900 px, the panel comes first, full width | new |
| `TileRow` | A row of stat tiles of equal height (CSS grid with `auto-rows: 1fr`), 2 to 5 across, wrapping to 2 per row at 375 px | `stat-grid` |
| `BoxGrid` | Boxes in a grid whose rows stretch to equal height (`align-items: stretch`) | the Overview's Figures grid, Home's chart grid |
| Chart styles | One `Chart` look: an 18 px title, 13 px labels, the series colours from meanings (never the accent), a fixed plot height. A count over time draws as columns, not rows | Home's bar rows |

The existing `PageHeader`, `StatTile`, `StatusLabel`, `SettingBox`, `SettingsPage`, `StageFlow`, `StackedBar`, `TimelineBars` and the Gantt and board parts stay. Their CSS is rewritten onto the tokens.

**Dates.** Every date shown is written by `dayLabel` ("9 Dec 2026"), or with the time by the existing time format. The raw ISO dates on the Work list, Closing, Deleted items and the Overview's About go. Native date boxes stay (they are accessible), and each one's hint shows the chosen date in words.

## 7. Page layouts (D175)

### 7.1 Project tabs

The row holds a fixed list of main tabs, not a count. For an ordinary project, those are Overview, Discussion, Notes, Proposals, Work, Timeline, People and Settings, each only when the person may see it, as today (someone with no content access sees Overview, People and Settings, with Resources under More). The rest go in a **More** menu button at the end: Resources, Outputs, AI, Drafts, Assist review, Feedback, History, Deleted items, Closing, Deadline review. It is a disclosure button with a list of links. When the open tab is one of these, its name shows on the button ("More: Outputs ▾") with the open-tab style. A badge on a hidden tab also shows on More. A parent's tabs follow the same rule: Overview, Grid, Sub-projects, Shared items, Announcements, Timeline, People and Settings, then More (Outputs, AI, History, Deleted items, Closing). History is seen by everyone who may open the Overview, on ordinary projects and parents, as the History box is today (builder-check call). The tab styles (D135) still apply. Addresses do not change.

### 7.2 Project Overview

`DetailLayout`:

- **Main column:**
  1. A `TileRow` of 4 tiles: Tasks done (with a stacked bar and "n of m"), Overdue, Waiting for review and Due in 14 days, each linked to the list it counts.
  2. "Needs attention" (the existing attention list).
  3. "Due in the next 14 days" (the existing table).
  4. "Risks and decisions": risks by severity as a small bar chart, with open questions and decisions in force as one line.
  5. "Figures": the remaining figures, in a `BoxGrid`, then "About these figures" folded.
  6. Lessons learned.
  7. The boxes that ask the leadership to act, which today sit lower on the Overview, come right after "Needs attention", in their review colour: Held for review, Possible copies awaiting check, the "n items flagged for review" line and the "n tasks need a new authorised due date" link (these two join "Needs attention" as rows). The contract register box (`ProjectContract`) comes after Lessons learned (builder-check calls).
- **Facts panel:** stage (the stage flow drawn compactly), planned end and forecast finish, Project Manager, Owner, Sponsor, department, your roles, purpose (About), "Edit details". Then the actions, under the heading "Manage this project": every lifecycle move `transitionsFor` offers this person (Move to Planned, Make Active, Fast-track to Active, Change stage, Defer, Resume, Reopen), Prepare closure, Let the PM close it (with its "X may close this project, allowed by …" line), Archive or Unarchive for a closed project, and **Close…** as a danger button. The forms that open on the Overview today (Defer, Change stage, Let the PM close it, the transition reasons) open in the main column, at the top, with focus moved to them. **Close…** stays a link to the Closing page (`#/projects/<id>/closing`), as today; the Closing page is reached from there and from More (builder-check calls).
- **Moved to Settings:** Approvals, Action-item email with Email delivery, Owning department and Record deletion. On the project's Settings tab, Approvals, Owning department and Record deletion each get a row in "At a glance" with their current value, and a box in the 11a pattern whose Change button opens the form they have today. Action-item email is an action, not a setting: it goes in its own box at the end of the Settings tab, "Action-item email", with its Send button and, under it, Email delivery as a `Table`. Headings, sentences, controls and permissions stay; only their place and frame change (builder-check calls).
- **Moved to a History tab (in More):** stages, deletions and restorations, and status changes, as one `Table` (when, what, who, details) with a filter by kind.
- **The closed project's "At closure" box** goes into the facts panel.

A parent's Overview follows the same layout with its own tiles: sub-projects by state, shared items overdue and Waiting for review.

### 7.2a The project header on every tab

The header keeps the project's name, status label, the On Hold and missing-role warnings, and its action buttons (Duplicate project, Ask about this project, Add or Submit notes), on every tab and on the task page. Its facts line (department, Project Manager, stage, your roles, Part of, Sub-project lead, origin, stages) shows on every tab except the Overview, where the facts panel carries the same facts and the line would repeat them (builder-check call).

### 7.3 Task page

`DetailLayout`:

- **Main column:** the task's title as the page's `h1` (28 px), with its status label beside it. A breadcrumb of the project and "Work" replaces "Back to Work". Then the description, Source, Evidence, Subtasks, any open form ("Propose a change" and the others), and History, folded, at the bottom.
- **Facts panel:** what the status means, then assignee, due, planned start, starts after, forecast finish, slack, estimate, authorised by, and the milestone and series marks. After that come the actions as buttons: Start, Block, Complete, Reopen and Propose a change, then Delete as a danger button. "Report a suspected secret" stays a quiet button, last.
- **The project header above:** as on every tab (§7.2a). The binder tabs stay, with Work open. "Waiting for authorisation" (a change waiting on this task) shows as a review-coloured `Notice` at the top of the main column.

The same layout serves the side panel on the boards, in its narrow form (panel on top).

### 7.4 Proposals from people (project's Proposals tab)

These become a `Table` with the columns Kind (a kind label in the record kind's colour and symbol, as the review screen uses them), What (the title, with the description under it in 13 px), Proposed by, When, Status, and Actions (Authorise, Reject, open the record, Report a suspected secret in a small "⋯" menu). On a phone, each row stacks as the Table does.

### 7.5 Timeline list

There is one `Table` for the whole range: date, kind and what, with a group row per month ("December 2026") and fixed column widths. The Today row stays, marked as today. The repeated heading and caption per month go.

### 7.6 Projects at 375 px

Each project is a compact card instead of seven label–value pairs: name (link), state label, a progress bar with "n of m", and one attention line (for example "1 overdue · Missing a required role"). The wide table stays at 700 px and above. The state tiles at the top say the state as their label ("Active 4"), not "Projects" in every tile.

### 7.7 Charts on Home and the Overview

Home's chart boxes sit in a `BoxGrid` with equal heights, and each chart has a fixed plot height. "Tasks that became overdue each week" draws as 12 columns, with the week under each and the value on top, and a "Show as a table" toggle as today. The other bar charts keep rows, with the label and the value on the same line. Bar colours come from meanings: Overdue bars in the Overdue colour, state bars in the state colours, and counts in neutral `--muted`.

### 7.8 Organisation settings page

Automatic analysis and Security reviewers become boxes in the 11a settings pattern, each with its current value and a Change button that opens its form in place. Quarantine cases and Quarantined-original grant requests are work queues, not settings: each becomes a `Box` holding a `Table` (one row per case or request, with its state label) whose row actions (Approve, Decline, Extend, Revoke and the rest, with today's permission rules such as "not your own request") are small buttons; a reason form opens in a box directly under the table, naming the row it acts on, with focus moved to it and back to the row's button after. Known disclosures stay inside each case: the case row's "Details" disclosure shows them (builder-check calls).

### 7.9 Everything else

Every other screen keeps its layout and is moved onto the parts:
- headings by role
- buttons, tables, notices, empty states, counts and fields from §6
- no repeated heading and caption: when a box title and a table caption say the same, the caption is hidden for screen readers only (`captionHidden`)
- one main button per form or box; a page-level main action sits in the page header

## 8. Accessibility and responsiveness

- **No change in meaning:** status stays symbol, word and colour. The danger button says what it does in words ("Close…", "Delete the lesson").
- **Focus:** the More menu, the facts panel actions and the moved settings keep focus order and visible focus. Opening More moves focus to its first link, and Escape closes it and returns focus to the button.
- **Contrast:** every new token pair is contrast-tested in `prefs.test.ts`, in Light and Dark and in all six schemes, plus a very dark organisation colour (`#1b1f3b`). That covers text 4.5:1, edges and symbols 3:1, the current menu item 3:1 against the menu, and danger on its wash and on the surface.
- **No sideways scroll** at 375 px. Targets are at least 24 px.

## 9. Words

Moved sections keep their headings and sentences. New words:
- "More" (the tab button)
- "Manage this project" (facts panel heading)
- "History" (the tab)
- the danger button labels that already exist
- a date-in-words hint under date boxes ("Thursday 9 Dec 2026")

Plain language, as the rest of the app.

## 10. Decision Register entries

- **D174 — One design system.** The tokens of §5, the parts of §6, 16 px everyday text, the fixed danger colour, one link colour, and no success shown in the accent.
- **D175 — Page layouts.** The main column and facts panel for the Overview and the task page. The Overview's settings move to Settings and its history to a History tab. Project tabs show 8, then More. The layouts of §7.4 to §7.8.
- **D176 — Dark side menu.** In Dark, the side menu is neutral for every scheme; the scheme colour shows only as the current item, the open tab, the main button and the person's initial. The current item stands out at least 3:1 from the menu.

## 11. Verification

- **Unit tests:**
  - for each new part
  - a stylesheet test: outside the token block, no `font-size`, `font-weight` (other than 400, 500 and 600 via tokens), `line-height`, colour, radius or spacing literal in `styles.css`; the few allowed exceptions are listed in the test
  - `prefs.test.ts` contrast for the new pairs
- **Web test suite** (`npm test` in `app/web`) and the full server suite once, in the background, on `kainow_test_uiaudit`.
- **Access check** (`tests/a11y/audit.mjs`): every state, 0 violations, 0 browser faults, no sideways scroll. The walk's expected headings and texts are updated for the moved sections and the More menu. New states: the More menu open, the Overview's facts panel with the Close form open, the project Settings with the moved boxes, the History tab, the task page in its new layout, Proposals from people as a table, and the Timeline list.
- **Browser smoke test** (`tests/browsers/smoke.mjs`): all steps pass in Chrome at every size. The steps that click moved things (Move to Planned and Make Active on the Overview, Work's list) are updated.
- **Before and after screenshots** (`KAINOW_SHOTS` with `audit.mjs`, and `schemes.mjs`) for the PR: the screens of §7 and a sample of others, in Light and Dark at both widths, and the Dark menu in all six schemes.
- **CI green** before merging.

## 12. Left to the builder

- Exact token values within the rules above. One example is the compact density's step-down.
- The order of moving the screens. Suggested: tokens and parts first, then the shell and tabs, then each screen group (projects, tasks and work, proposals and review, settings, Home and dashboards, the rest).
- Naming inside the stylesheet, and whether a part is a component or only a class, where both work. A class is fine for things React does not need to know about.
- How the walk and smoke scripts find moved things, as long as they still check what a person sees.
