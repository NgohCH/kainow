# 8. Accessibility assessment

**Target:** WCAG 2.2 Level AA (https://www.w3.org/TR/WCAG22/).

**No claim of compliance is made here.** Automated rules find only part of the real problems. A conformance claim needs the manual audit that is planned for January (see `tests/a11y/README.md`), including screen readers.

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
