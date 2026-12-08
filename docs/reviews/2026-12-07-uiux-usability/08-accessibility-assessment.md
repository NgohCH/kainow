# 8. Accessibility assessment

**Target:** WCAG 2.2 Level AA (https://www.w3.org/TR/WCAG22/).

**No claim of compliance is made here.** The "after" evidence is in §8.5. Automated rules find only part of the real problems. A conformance claim needs the manual audit that is planned for January (see `tests/a11y/README.md`), including screen readers.

## 8.1 Baseline evidence (7 December 2026)

| Check | What it covered | Result |
|---|---|---|
| **Sister branch's access walk**: `tests/a11y/audit.mjs`, run on `TheLord/ui-design-audit` at the same commit this branch starts from | 708 screen states at 1200 and 375 px, Light and Dark, all six colour schemes; every role in the walk; keyboard checks on boards and Home; sideways scroll | **0 axe violations, 0 browser faults**, no sideways scroll |
| **This branch's measurement walk with axe**: `tests/uiux/measure.mjs` with `KAINOW_AXE=1`, the same WCAG 2.0/2.1/2.2 A and AA tags | 7 roles × every main screen, at laptop 1366 and phone 375, on the **busy** load-test data (up to 160 reviews and 133 notifications per person). The access walk uses small data | See §8.2 |
| **Reading the code** | Focus styles, reduced motion, live regions | `:focus-visible` outline on every control (`styles.css:283`). `prefers-reduced-motion` turns off transitions and the working spinner (`styles.css:502`, `:899`). About 119 status and alert regions, following D174's rule (a notice is announced once, never inside a form's live region) |
| **Reflow** | Phone 375 px and tablet 820 px, every measured screen, 7 roles | No sideways scroll on any screen. WCAG 1.4.10 asks for 320 px; that is checked in Phase D |

## 8.2 Axe on busy data (baseline)

The run covered 156 screen states: 7 roles, laptop and phone, every main screen including Reviews with 160 rows, Notifications with 133 items, Analytics and Leadership.

**Result: 0 violations.**

Large data volumes do not introduce automated failures. The accessibility problems that remain are about usability (§8.3), not rule failures.

## 8.3 Accessibility-related usability findings from the audit

These pass automated rules but make the product harder to use with a keyboard or a screen reader, or when zoomed:

- **U01 and U03: contradictory counts.** A screen-reader user cannot see the layout that might hint at different scopes, so "0 waiting" against "Reviews, 160" is worse for them.
- **U06: the Authorise form opens below a 40-row table.** Focus moves there, but the context (which row) is 40 rows back up.
- **U07: "Needs attention" lists 40 identical link texts** ("Authorise a proposal: Proposed risk: the training plan 11.40" and so on). That is a long list to tab through before the rest of the Overview.
- **U09 and U18: on a phone, or at 200 % zoom on a laptop** (an equivalent width), the first screen holds the header and the tabs, not the task.
- **U12: 133 "Mark read" buttons.** Each is a tab stop.
- **U13: 20 "Report a suspected secret" links** on the Work tab. Each is a tab stop.

## 8.4 Still to do by hand (not claimed)

- Keyboard-only walk of every changed screen. The new parts are covered in Phase D.
- Screen readers: NVDA with Chrome and VoiceOver with Safari, on the review screen, Reviews, Home and the task page.
- 200 % and 400 % zoom, text spacing (WCAG 1.4.12) and 320 px reflow.
- Target size (WCAG 2.5.8), checked by axe and by the access walk's own measure. Re-checked for new controls in Phase D.

## 8.5 After (8 December 2026)

Run on the finished branch, with `main` merged in.

| Check | What it covered | Result |
|---|---|---|
| **Access walk** (`tests/a11y/audit.mjs`), on a fresh database | Every screen state of the walk (sub-projects, Gantt, Home, external partners, boards, the six colour schemes, Light and Dark) at 1200 and 375 px, with the keyboard checks on boards and Home | **0 violations, 0 browser faults, 708 screen states**, no sideways scroll. Every board edge is 3:1 or more |
| **Measurement walk with axe** (`tests/uiux/measure.mjs`, `KAINOW_AXE=1`) | 7 roles × every main screen at laptop, desktop, tablet and phone, on the busy load-test data | **0 violations in 263 screen states**, no sideways scroll, no failed request |
| **Reflow at 320 px** (WCAG 1.4.10) | 35 screens for a member, the Administrator and a leadership holder (Home, My tasks, Needs you, Reviews, Projects, Notifications, My profile, Overview, Work, Proposals, the task page, Analytics and Leadership), plus the Go to box | **No sideways scroll anywhere.** axe 0 on the Go to box at 320 px |
| **Keyboard only**, on the new controls | The Tabs button on a phone's task page; Propose a task's side panel; the Go to box, G then T, and ? ; an Analytics panel heading | **All pass.** Enter opens and closes Tabs (`aria-expanded` follows, and focus stays on the button). The side panel takes focus, and Esc closes it and returns focus to its button. Go to moves with the arrow keys and Enter opens the page; G then T opens My tasks; ? opens the key list. Enter opens an Analytics panel, and the next Tab lands in it |

**Fixed on the way:**
- **Propose a task on My tasks did nothing.** Its project choice was set before the project list arrived. Now the first project is chosen until another is picked, and a test covers it.
- **The access walk expected an Owner's Home to start with "My overdue tasks".** Under D178 an Owner starts on the page for deciding, so the walk now checks for that page's tiles.

**The audit's accessibility-related usability findings (§8.3), after:**
- **U01, U03:** one review count everywhere, and every count states its scope.
- **U06:** Authorise opens in a side panel beside its row. Focus moves in, and returns to the row's button on close.
- **U07:** 5 items per kind, then "Show all", instead of 40 links.
- **U09, U18:** on a phone the task's title and main action are on the first screen, and Home no longer lists the same tasks twice.
- **U12:** one "Mark this group read" per group instead of a button per notice.
- **U13:** the 20 "Report a suspected secret" links are each folded under a row's **More**, so they are no longer tab stops until opened.
- **New for keyboard users:** the Go to box and navigation keys (D179). They are ignored while typing and while any dialog is open, and can be turned off.

**Still not claimed:** WCAG 2.2 AA conformance. The manual audit in §8.4 (screen readers, 200 % and 400 % zoom, text spacing) is still to be done, planned for January. The new keys are on its list.
