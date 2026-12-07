# Design and interface audit, 7 December 2026

For the Product Owner. Nothing in the code has changed yet because of this audit. It records what I found, so we can agree what to fix.

## What I looked at

- **Every screen the access check walks:** 674 screen states, each at 1200 px and 375 px. 178 of them are in Dark.
- **Every role in that walk:**
  - Member
  - a lead who is Owner and Project Manager
  - the Enterprise Administrator
  - an external partner
  - the leadership of a parent project and of its sub-projects
- **Every colour scheme, in Light and Dark, at both widths:** Red, Teal, Blue, Plum, Slate, and an organisation colour chosen to be very dark (`#1b1f3b`). The access check covers only Red and Teal, so this was an extra run of 204 screenshots. It covered Home, Projects, a project's Overview, the Work board, a task, the parent's Grid, the Gantt chart and Settings, each with the light and the dark side menu.
- **Measured, not just looked at:** on every state, a script recorded the font, size, weight and colour of each kind of text. That covered headings, paragraphs, labels, table cells, buttons, links, notes, hints and status labels. The counts below come from it.

The screenshots are in [`2026-12-07-design-ui-audit/`](2026-12-07-design-ui-audit/), and a few are shown under the findings below. The full set (878 pictures) is too large for the repository and stays on the build PC.

## The short version

1. **The 11a design is good where it was applied, but it reached only part of the app.** The 11a spec set a type scale of 6 sizes (12, 13, 15, 18, 22 and 28 px). The screens use 28 different sizes, most of them left over from before 11a (14.4, 13.6, 15.2, 16.8, 17.6 and 18.4 px).
2. **The same element looks different from screen to screen:**
   - box titles come in 4 looks
   - second-level headings (`h2`) in 5
   - third-level headings (`h3`) in 6, some in the serif and some in the sans
   - buttons in 23 combinations of size, weight and padding
   - table cells in 8 sizes, across 7 separately written table styles
3. **In the Red scheme, links, main buttons and Overdue are nearly the same red.**
   - Links are `#8a1224`, buttons `#b0182e` and Overdue `#a8203a`.
   - In Dark, the Red menu (`#3a0b14`) and the Overdue box (`#4a1a24`) are almost the same shade. This is the issue already known from 11a.
4. **Two systems of status words are in use.** The 11a status label (symbol, word and colour) sits beside older `ok`, `warn` and `badge` text. Because the older ones take their colour from the scheme, "done" and "approved" show in red in the Red scheme.
5. **Destructive actions have no single look.** Delete, Remove, Retire and Withdraw appear as a main (filled) button in 7 places, as an underlined link in 5, and as a plain or reject button in the rest. "Close" on a project is a filled red button next to plain "Defer".
6. **Long pages are mostly stacks of sections.** The project Overview is about 3,600 px tall at 1200 px. It mixes boxed and unboxed sections, and its boxes have ragged heights that leave holes.
7. **Several screens repeat a heading as the table caption just below it.** Examples are "Categories" then "Categories", "Items" then "Items", and "October 2026" then "Dates in October 2026".
8. **Dates appear three ways:**
   - "7 Dec 2026" in most places
   - "2027-03-07" on the Work list, the Closing list and Deleted items
   - the browser's own "mm/dd/yyyy" in date boxes, which depends on the computer's settings

## Findings by topic

### Typography

| What | Measured | 11a scale says |
|---|---|---|
| Body and form text | 16 px | 15 px is the scale's body size; 16 px is used for paragraphs, labels and buttons |
| Notes and hints (`.meta`, `.hint`) | 14 px everywhere | 13 px. 14 px is not on the scale |
| Table text | 13 px in the shared table; 15.2 px in the older `.table`; 16 px in unstyled tables | 13 px |
| Table headers | 13, 13.6, 14.4 and 16 px | 13 px |
| Box titles | 18/600, 16.8/700, 15/700, 18/700 | 18 px. The others come from browser defaults for `h3` and `h4` |
| `h2` | 18, 18.4, 22, 17.6 px (serif) and 15 px (sans) | 22 px for a section, 18 px for a box |
| `h3` | serif or sans, 13 to 16.8 px, weight 600 or 700 | not defined |
| Links in one line | for example 13 px "authorised: open the task" beside 16 px "Report a suspected secret" | one size per line |
| Text boxes | inputs in the sans; multi-line text boxes in the serif | one face for typing |

The two typefaces are used well. Literata (serif) is for page titles, box titles and figures, and Instrument Sans for everything else. The issue is the sizes and weights, not the choice of fonts.

### Colour

- **All colours already come from tokens.** There are no stray colour values in the stylesheet, and 11a's contrast tests pass. This is a good base.
- **The scheme colour is doing two jobs.** It is the brand colour (menu, buttons, links, the open tab), and it also marks success through the older `ok` and `badge` text. In Red that reads as an error.
- **The default Red is also the alarm colour.**
  - In Light, the Overdue box and its ⚠ symbol and word keep them apart.
  - In Dark, the pink open tab (`#ff8a9a`) is almost the Overdue text colour (`#ff8fa3`).
  - The maroon side menu is almost the Overdue box (screenshot 10).
- **With a very dark organisation colour:**
  - the selected menu item has only a 1.5:1 step against the menu
  - in Dark, the lightened accent turns grey, so the open tab and main buttons look disabled (screenshot 11, last row)
- **The notification count is always red,** whatever the scheme. The Reviews count is always amber. Counts have no shared style.
- **Links come in two reds:** `--accent-deep` for links and quiet buttons, and `--accent` for "link-buttons". The difference is visible side by side.

### Spacing and shape

- **About 40 distinct spacing values** are used for gaps, margins and padding, for example 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7 and 0.75 rem. There is no spacing scale, so the gaps between similar things differ slightly from screen to screen.
- **Corner radii:** 6 px (boxes), 4 px (controls), 3 px, 2 px, 8 px and 999 px. Mostly consistent, with a few exceptions.
- **Line heights:** 11 different values.

### Headings and page structure

- **Most pages use the shared page header** (breadcrumb, title, one line of explanation, main action). Nine screens still write their own `h1` (About, Notifications, Invitation, Onboarding, Setup, the held-for-review page, Shareable summary, and the project header).
- **The task page shows the task's title smaller than the project's** (18 px under a 28 px project name). The page is about the task, but the task reads like a sub-heading (screenshot 01).
- **Section headings sometimes sit outside any box** while the sections beside them are boxed. On the Overview, "Approvals" and "Action-item email" sit between boxes (screenshot 05).
- **Repeated headings:** a box title followed by a table caption with the same words (screenshots 04 and 06).

### Buttons and links

- **Seven button looks are in use:** main (`primary`), plain, `quiet` (underlined), `link-button` (underlined, a different colour), `approve`, `reject`, and the linked `.button`.
- **Buttons inside tables are 13 px with full 16 px padding.** Elsewhere they are 16 px. Row actions are sometimes buttons and sometimes links (Rename and Retire on the catalogue are links; Change… on settings is a button).
- **Several screens have two main buttons,** for example the catalogue's "Add category" and "+ Add item".
- **There is no "danger" style for destructive actions** (see the short version, point 5).

### Forms

- Labels are 16 px with weight 500, but in filter bars 13 px with weight 400 or 500. Tick-box labels come in 13, 14 and 16 px with three weights.
- Filter drop-downs (13 px) sit beside form boxes (16 px) in the same row (screenshot 04).
- Date boxes show the browser's format (mm/dd/yyyy on this PC), while the rest of the app writes "9 Dec 2026".
- On the task page at 375 px, the "Propose a change" form is about 1,500 px long, with every hint written out (screenshot 02).

### Tables

There are seven table styles:
- `data-table`, the shared 11a table, used on 46 screens
- `.table`, the older one used by analytics and project figures
- `usage-table`
- `group-table`, on Needs you and My tasks by project
- `parent-grid`
- `chart-table`
- `md-table-grid`, tables inside notes

Two screens use tables with no style at all: Authorise several, and Import tasks.

They differ in text size, header colour and padding, and in how each one stacks on a phone. Columns also change width from one table to the next on the same page; the Timeline list, one table per month, shows it (screenshot 06). Row actions sit lower than the other cells in their row.

### Boxes and layout

- **The Box, Stat tile and Setting box parts from 11a are used on many screens:** boxes on 25, stat tiles on 28 and status labels on 63. Where they are used, screens look calm and orderly; the Settings hub and Approvals are good examples.
- **About 46 places still use the older `panel` and about 130 write the box by hand** (`className="box"`). They have slightly different padding and borders.
- **Grids of boxes with uneven heights leave holes.** Examples are the Overview's Figures (Task progress, At a glance, Decisions, Questions, Risks, Resources, Finance) and Home's charts. One tall box sets the row height, and the boxes beside it end early (screenshots 05 and 08).
- **The project's 15 binder tabs wrap to two rows at 1200 px and five rows at 375 px.** At 375 px they take most of the first screen (screenshot 02).

### Empty states and messages

- Empty states are written in four ways:
  - the `empty` class (16 px, centred, muted)
  - a 14 px muted note (48 places)
  - an italic row inside a table
  - a plain sentence
- The same "nothing yet" situation looks different on neighbouring sections. On the task page, "No evidence yet." and "No subtasks." are 14 px, and "No quote from a note or discussion." is a 14 px note followed by a link (screenshot 01).
- Warnings (`warn`) are a 14.4 px red box. Errors are 16 px red text with no box. Success notices are 16 px text in the accent colour.

### Status labels and icons

- **The 11a status label is consistent wherever it is used:** one look across 212 states, as symbol, word and colour.
- **Older labels still sit beside it.** The record kind ("Action", "Risk") on Proposals from people is plain 13 px text (screenshot 03). Some places use the `badge` class, and others coloured words (`ok`, `warn`).
- **Tab counts use two looks:** Proposals has an amber "1", and Work has a red-outlined "1" (screenshot 03).
- **Symbols are text characters** (⚠ ◆ ■ ◷ ✓ ○). They are consistent, and need no change.

### Charts

- Home's bar charts are single columns of rows, each with its label above the bar and its number at the far right. "Tasks that became overdue each week" shows 12 rows, most of them 0, which makes a tall box with little information (screenshot 08).
- Bars use the scheme colour, so in Red the "Overdue" bars and the "Draft" bars share a colour family with buttons.
- On Overview, the Risks figure is a small table, and Task progress is two lines of text. A small severity bar and a progress bar would read faster.

## Screens that would read better as boxes, a table or a chart

| Screen | Today | Would read better as |
|---|---|---|
| Proposals from people (project's Proposals tab) | A long list of paragraphs, each with a kind word, title, description and a line of links | A table (kind, what, by, when, status, actions), or one box per proposal |
| Task page | A long single column of ruled sections | Two columns at 1200 px: the description, evidence and subtasks on the left; status, dates and people in a box on the right; history folded |
| Project Overview | About 3,600 px of mixed boxes and loose sections | One "at a glance" band of stat tiles, then two balanced columns. Settings-like sections (Approvals, Action-item email, Owning department, Record deletion) move to the Settings tab or a folded "Manage" box |
| Timeline list | A heading and a matching caption per month, with column widths that change from month to month | One table with month group rows, fixed column widths |
| Projects at 375 px | Every project stacked as 7 label–value pairs | A compact card per project: name, state, progress bar and one attention line |
| Overview's Figures and Home's charts | Boxes of different heights in a grid | Equal-height tiles, with charts given a fixed size and the "every week" chart drawn as columns |
| Organisation settings page | 11a's "Settings" boxes followed by older long forms (Automatic analysis, Security reviewers, Quarantine cases) | The same boxes with a Change button for every part |
| History on the Overview | Three lists under sub-headings | One table (when, what, who) |

## What already works and should stay

- The shell: the side menu, the slim top bar and the person menu.
- The Settings hub and the 11a settings pages: boxes, state labels, and a Change button each.
- Status labels: symbol, word and colour from one table of meanings. They are never told by colour alone.
- The shared table: caption, sort buttons, and each row stacked into labelled pairs on a phone.
- The Gantt chart, the boards and the parent's Grid.
- Colour tokens with tested contrast, Light and Dark, and the scheme choice.
- The two typefaces.

## Problems found on the way, already fixed on this branch

These were broken on `main` today, before any design change, and would have stopped both checks from passing:

1. **Every project page asked for the project's contract.** The server answers 404 while the contract register is Off, so the browser logged an error on every project page. That gave 78 faults in the access check, and the browser smoke test failed at "Open a project". The page now asks first whether the register is On.
2. **On the Work list,** a closed task's empty tick-box cell was the row's heading. That was 20 access-check violations ("Table header text should not be empty"). The task's title is now the row's heading.
3. **The access check's walk could not close a project** since Lessons learned (D165) added a "Continue without lessons" step. The walk now presses it.

## A possible direction (for us to discuss, not decided)

One shared design system that every screen uses, built on 11a:

- **Type:** keep the 11a scale and make it the only one, as tokens. Body text would be 15 or 16 px, and that is a choice for you. Notes would be 13 px. Every heading level, box title, label and table gets exactly one style.
- **Colour:**
  - Keep the schemes.
  - Add a fixed "danger" colour for destructive buttons that is not the scheme colour.
  - Use the green "OK" meaning for success, never the accent.
  - Make Overdue in Dark clearly different from the Red menu.
  - Stop a dark organisation colour from turning the Dark accent grey.
- **Spacing:** a 4 px based scale (4, 8, 12, 16, 24 and 32 px) as tokens.
- **Parts:**
  - one Table, replacing the seven styles
  - one Box
  - one Button set: main, plain, quiet, danger and link
  - one Empty state, one Notice (information, success, warning, error) and one Count badge
  - one Field (label, hint, error), and one Chart style
- **Layout:** fixed patterns for a page (header, "at a glance" tiles, then boxes), for a detail page (main column and side box), and for grids of equal-height boxes.
- **The screens in the table above** are reshaped to use those patterns.

How far to go with the layout changes (the Overview and the task page especially) is the main decision for you, because those changes are visible to everyone and the user guide's screenshots would need refreshing.

## Screenshots in this folder

| File | What it shows |
|---|---|
| `01-task-page-wide.jpg` | The task page at 1200 px: small task title, ruled sections, mixed text sizes, links and buttons mixed in "Actions" |
| `02-task-page-375.jpg` | The same at 375 px with "Propose a change" open: five rows of tabs, the serif text box, the long form |
| `03-proposals-from-people.jpg` | Proposals from people as paragraphs; two link sizes in one line; two tab-count styles |
| `04-resource-catalogue.jpg` | Repeated headings, two main buttons, small filters beside large boxes, row actions out of line |
| `05-project-overview.jpg` | The Overview: holes in the box grid, loose sections between boxes, "Close" as a filled red button, an ISO date in About |
| `06-timeline-list.jpg` | A heading and a matching caption per month; column widths change from month to month |
| `07-projects-375.jpg` | Projects at 375 px: every project as seven label–value pairs; "Projects" repeated in every tile |
| `08-home-administrator.jpg` | Home: chart boxes of very different heights; the weekly chart as 12 tall rows |
| `09-setting-organisation.jpg` | The Organisation setting: 11a boxes, then older long forms |
| `10-dark-menus-org-and-red.jpg` | The dark menu with a very dark organisation colour (Light, Dark), and Red in Dark beside the Overdue box |
| `11-schemes-light-dark.jpg` | One project's Overview in all six schemes, Light and Dark |
