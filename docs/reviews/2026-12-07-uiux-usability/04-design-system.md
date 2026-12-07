# 4. Design system: additions proposed for this work (Phase B draft)

**Status: approved by the Product Owner on 7 December 2026 (D177 option A, D178, D179). Not built yet.**

The design system itself is D174 (parts), D175 (layouts) and D176 (side menu), on the branch `TheLord/ui-design-audit`. This document does **not** repeat or change it. It lists only what the proposed changes need on top, and which existing parts they reuse. The full design-system documentation (deliverable 4) is completed in Phase C, once the D174 branch is merged and the additions are built.

## 4.1 Rule: reuse first

Every proposed change was checked against the parts in `app/web/src/ui/`. Most need nothing new:

| Proposed change ([03 §3.3](03-improvement-roadmap.md#33-the-changes)) | Built from existing parts |
|---|---|
| 1.1–1.5 Counts, labels and scopes | `HomeTile`, `StatTile`, `CountBadge`, `StatusLabel`, `ui/meanings.ts` (no new meaning) |
| 2.3 Reviews grouped by project | `ProjectGroups` and `byProject.ts` (already used by Needs you and My tasks: one box per project, first three open, five rows until "Show all") |
| 2.4 Main action on the task page | `Button` variant `main` (exists), `variant="danger"` for Propose cancellation, `Empty` for the folded sections |
| 3.1 Starting pages | `homeItems.ts` catalogue, `HomeTile`, `HomeList`, `Chart` |
| 3.2 Leadership table | `DataTable` (sortable columns), `StatusLabel` |
| 4.1 Notifications grouped | `ProjectGroups` |
| 4.4 Work tab tidied | `PageHeader`, existing date formatting; "Mine" is a `Button` that stays pressed (`aria-pressed`), and `FilterChip` shows it once on |
| 4.5 Administrator's Projects page | `DataTable`, `FilterChip`, `Empty` |
| 4.6 Analytics folded | `Box`, given an optional open/close heading (a small, additive option; the same button pattern `ProjectGroups` already uses) |
| 5.1 Phone task page | `DetailLayout`, `FactsPanel` (a `lead` slot, so the actions come first), `ProjectHeader` (a `compact` mode with a "Tabs" button that shows `BinderTabs`), `useMedia` |

## 4.2 New parts

Five additions. Each is added to the design system first, with its own tests, then used by the screens.

### SidePanel

**Used by:** Propose a task (2.1), Authorise beside the row (2.2, 2.3), the Leadership card (3.2).

- A panel that opens on the right, beside the content, at laptop and desktop sizes (at most 480 px wide). Below 768 px it covers the screen, with a "Back" button at the top.
- It is a **dialog**: it has a title, focus moves into it when it opens, Tab stays inside it, `Esc` closes it, and focus returns to the control that opened it.
- It has a visible "Close" (✕) button with an accessible name, never only `Esc`.
- If the panel holds a form with unsent changes, closing asks first (reusing `useLeaveGuard`).
- One panel at a time. Opening another replaces it.
- The page behind stays readable at laptop size, so the row that was pressed is still visible (the point of U06).

### PeoplePicker

**Used by:** Propose a task (2.1).

- A text box that filters the project's people as you type, then a list to choose from. Shows name and role ("B. Engineer · Member").
- Only people the server already returns for that project are listed; the server still checks the choice when the proposal is authorised.
- Fully usable by keyboard (arrow keys, Enter) and announced as a combobox.
- "Not decided yet" is a valid choice, so the proposer is never forced to guess.

### AttentionStatement

**Used by:** the Overview, the Leadership table, "My projects" lists (3.3; only if D177 option A is chosen).

- Input: the facts listed in [06 §6.5](06-role-based-experience.md#65-the-attention-statement-d177-option-a-recommended). Output: one sentence in a fixed order, with each part linking to its filtered list.
- "! Needs attention: …" uses the existing `attention` meaning. "Nothing needs attention." has no status label.
- Never says "on track" or any judgement word (that would need a rule; see D177).
- Unit tests for every combination of facts, singular and plural ("1 overdue task", "2 overdue tasks").

### GoToPalette and navigation keys

**Used by:** 4.7 (only if D179 is approved).

- `Ctrl+K` or `/` opens a dialog with one search box. Results: pages from the side menu, projects the person can see, and tasks by title (using the existing search API). Enter goes there. It never performs an action.
- Navigation keys: `G H` Home, `G T` My tasks, `G R` Reviews, `G N` Needs you, `?` the list of keys.
- Keys are ignored while typing in any text box, and can be turned off in My profile.
- Built on the same dialog behaviour as SidePanel (focus in, `Esc` out, focus returns).

### ScopedCount

**Used by:** 1.3 and 1.4.

- A count with its scope always in the words: "Overdue in this project 20", "Overdue and yours 3", "Due in the next 7 working days 9".
- Takes a `canAct` flag: when false, the count has no status label (U15).
- In practice this is a small rule on top of `StatTile` and `HomeTile` rather than a new visual style.

## 4.3 Tokens

No new colours, sizes or fonts. The side panel uses the existing surface, border and shadow tokens in `styles.css`; its width is one new size token (`--panel-width: 30rem`).

## 4.4 Accessibility requirements for the additions

- Every addition passes axe at the four sizes in both colour themes.
- Every addition works with the keyboard alone, with a visible focus ring.
- Every dialog (SidePanel, GoToPalette) is announced with its title, and returns focus on close.
- Every status uses symbol, word and colour together.
- Text meets the existing contrast tokens (already checked for D174).

## 4.5 What is completed in Phase C

- The full design-system documentation (deliverable 4): every part, with when to use it, its states, its accessibility notes and an example. It will cover the D174 parts once they are on `main`, plus these additions.
- A short "how to build a screen" page for developers: which layout, which parts, which meaning.
