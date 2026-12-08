# 4. Design system: what this work added

**Status: built on 8 December 2026** (approved 7 December 2026: D177 option A, D178, D179).

The design system itself is D174 (parts), D175 (layouts) and D176 (side menu), merged to `main` with #68. Its reference is [`docs/superpowers/specs/2026-12-07-design-system-and-layouts-design.md`](../../superpowers/specs/2026-12-07-design-system-and-layouts-design.md): tokens, the parts in `app/web/src/ui/`, the page layouts and the side menu. This document does not repeat it. It records what the usability work added on top, as built, with when to use each part, its states, its accessibility behaviour and where it is used. It ends with a short "how to build a screen" guide.

## 4.1 Rule: reuse first

Every change was built from the existing parts where it could be. As built:

| Change ([03 §3.3](03-improvement-roadmap.md#33-the-changes)) | Built from |
|---|---|
| 1.1–1.5 Counts, labels and scopes | `HomeTile`, `StatTile`, `CountBadge` and `StatusLabel`. One new meaning use: `attention` for significant risks, which are not late (U02). The labels live in `OVERVIEW_LABELS` and `waitingCount` (a count says its scope, and has no status label when the person cannot act) |
| 2.3 Reviews grouped by project | `ProjectGroups` and `byProject.ts` |
| 2.4 Main action on the task page | `Button` variant `main`, `variant="danger"` for Propose cancellation, `Empty` for the folded sections |
| 3.1 Starting pages | The `homeItems.ts` catalogue (mirrored on the server, with a parity test), `HomeTile`, `HomeList` and `Chart` |
| 3.2 Leadership table | `DataTable`, `SidePanel` (the project's card) and a `<details className="filters-fold">` for the filters. Below 700 px each row is a compact card, its figures in a small grid |
| 4.1 Notifications grouped | `Box` per project, a list per kind (5 shown, then "Show all") |
| 4.4 Work tab tidied | "Mine" is an option in the existing **Show** select, not a separate button. Dates use `dayLabel`. Captions repeated by a heading are `captionHidden`. Row tools fold into `<details className="row-more">` |
| 4.5 Administrator's Projects page | `DataTable`, a search box and a State select with a `role="status"` count, role holders in a `row-more` list, and `Empty` for an empty History |
| 4.6 Analytics folded | A heading holding a `button.disclosure` with `aria-expanded`. A closed panel is not rendered or read |
| 5.1 Phone task page | `DetailLayout`, `FactsPanel` (new `lead` slot), `ProjectHeader` (new `compact` mode) and `useMedia` |

## 4.2 New parts

### SidePanel (`ui/SidePanel.tsx`)

**Use it when** a form or a record's detail belongs to a row or a page the person should still see: Propose a task, Authorise and Reject on Proposals, and a Leadership project's card. The board's task panel (`TaskPanel`, 11a.2) is older and keeps its own frame.

**Behaviour**
- A modal `<dialog>` on the right, `min(var(--panel-width), 100%)` wide (30 rem). Below 30 rem it covers the screen.
- Focus moves in when it opens, Tab stays inside, and **Esc** or the **✕** button closes it. The ✕ button's name is "Close: *title*". Focus returns to the control that opened it.
- With `unsaved`, closing (by ✕ or Esc) asks first: "What you typed here has not been sent and will be lost. Close it?"
- Clicking outside does not close it, so a half-typed form is never lost by a stray click.
- Titled by its own `h2`.

**Not** for a whole page's content, or for a confirmation (use the existing confirm pattern).

### Attention statement (`attentionStatement.ts`, `ui/AttentionLine.tsx`)

**Use it** to say in one sentence what needs attention in a project, from figures already on the screen (D177 option A): the Overview, Home's My projects rows and the Leadership table.

- `attentionParts(facts)` gives the parts in a fixed order: overdue, blocked, significant risks, then the others in [06 §6.5](06-role-based-experience.md). Each part is singular or plural ("1 overdue task", "2 overdue tasks").
- `AttentionLine` shows a `StatusLabel` "Needs attention", a colon for screen readers only, then the parts, each optionally a link to its list.
- With nothing to say: "Nothing needs attention." When some facts are unknown to this person: "Nothing needs attention in the figures shown." There is no status label in either case.
- **Never** a health word ("on track", "at risk"). That would need a rule (D177).
- `attentionWeight` sorts the Leadership table's Attention column.

### Go to box and navigation keys (`goTo.ts`, `ui/GoToBox.tsx`)

**Use** for moving around only (D179). No key, and nothing in the box, ever acts on a record.

- **Ctrl + K** (or **Cmd + K**), even while typing, or **/**, opens **Go to**: a dialog with a combobox (`aria-activedescendant`). It lists the side menu's pages plus Notifications and My profile. Once a word of 3 or more letters is typed, it also lists projects and tasks from the existing `/search?kinds=project,task`, after 250 ms of quiet. Arrow keys move, and **Enter** opens.
- **G** then **H**, **T**, **R** or **N**, within 1.5 s, goes to Home, My tasks, Reviews or Needs you. **?** opens the list of keys (`KeyHelp`).
- Keys are ignored while typing in a text box (`isTypingTarget`) and while any dialog is open. They are on unless the person turns them off on My profile (the preference `keys.navigation`).
- Both dialogs share a small `useModal` hook: `showModal`, Esc, and focus back on close.

### `useMedia` (`ui/useMedia.ts`)

A hook that follows a media query as the window is resized. `PHONE_MEDIA` is `(max-width: 767px)`. **Use it** only when the order of the content must change, not just its look. Reordering with CSS would make the reading and Tab order differ from what is seen (WCAG 1.3.2 and 2.4.3). For looks alone, use a CSS media query.

### `FactsPanel` `lead` slot and `ProjectHeader` `compact` mode

- `FactsPanel lead={…}` puts content before the facts list. The phone's task page uses it to put **Actions** first. The divider rule moves to sit between the actions and the facts.
- `ProjectHeader compact={{ open, controls, onToggle }}` puts the header on one line (name, state and a **Tabs** button with `aria-expanded` and `aria-controls`). The project's buttons and facts show only while it is open. `ProjectPage` hides the binder tabs' wrapper with `hidden` until then. It is used only on a task page below 768 px.

### Disclosure heading (`.disclosure`)

A `button.disclosure` inside a heading, with `aria-expanded` and, while open, `aria-controls`. Used for the Analytics panels. **Use it** for a section that may be long and is not always needed. Use `<details>` instead for a small fold inside a row or box: `row-more` for row tools, `filters-fold` for filters.

### Built differently from the Phase B draft

- **PeoplePicker** was not built as a filtering text box. **Who** on Propose a task is a `<select>` of the project's people with "Not decided yet". This is enough for the project sizes seen, and the existing `select` is already keyboard- and screen-reader-proof. A searchable picker remains an option if projects with very large teams need it.
- **ScopedCount** is not a separate part. It is a rule applied to `StatTile` and `HomeTile` labels (see 4.1).
- **SidePanel on a phone** covers the screen with its ✕ button, not a separate "Back" button. One control closes it at every size.

## 4.3 Tokens

No new colours or fonts. One new size token, `--panel-width: 30rem`. Every new rule uses the existing tokens, and the tokens test (no raw colours or pixel values outside the token blocks) passes.

## 4.4 Accessibility of the additions (checked)

- axe on every addition at laptop and phone size: 0 violations ([08](08-accessibility-assessment.md)).
- Keyboard: the side panel, Go to, the key list, Tabs, the Analytics disclosures and every `<details>` fold work from the keyboard, with a visible focus ring. Both dialogs return focus on close.
- Status always uses symbol, word and colour together, including the new `attention` tone on risk tiles.

## 4.5 How to build a screen

1. **Choose the layout** (D175): a list page (`PageHeader` + `DataTable` or `ProjectGroups`), a detail page (`DetailLayout` with `FactsPanel`), or a dashboard (`HomeTile` and `Chart` from the catalogue).
2. **Use the parts, never local styles**: `Button` (`main` once per page at most, `danger` for destructive, `quiet` for row tools), `StatusLabel` with a meaning from `ui/meanings.ts`, `Notice` for messages (inside a `StatusRegion` when it should be announced), `Empty` for "nothing here", `CountBadge` for counts.
3. **Say the scope in every count** ("Overdue in this project", "Waiting for your authorisation"). Give no status colour to a count the person cannot act on.
4. **Keep long things short**: group by project, show 5 and then "Show all", fold row tools into `row-more` and filters into `filters-fold`, and fold rarely used sections with a disclosure.
5. **Forms beside their context** go in a `SidePanel`, not below a table.
6. **On a phone**, check the first screen holds the title and the main action. Reorder in the DOM (with `useMedia`) only when the order must change.
7. **Check**: `npm test` (including the tokens test), then axe at 1366 and 375 px, then the keyboard alone.
