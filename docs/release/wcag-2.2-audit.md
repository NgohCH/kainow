# WCAG 2.2 AA audit (v0.1)

The accessibility audit for the v0.1.0 test release (design section 5.7; O15 and O16; UJ-12): every WCAG 2.2 Level A and Level AA success criterion, how it is checked in Kainow, the result, the evidence, and the fix or the documented limitation. It is filled in by runbook Task 14 on rc.1 and rechecked on rc.2 for whatever the fixes touched. Rows R-40 to R-46 of `docs/release/v0.1-acceptance.md` take their status from it.

**Rule (O16).** A failure is either fixed (verified on rc.2) or recorded as a **documented limitation** that only the Product Owner can accept, with the date of the decision. Until one of the two, the criterion stays Failed. Method approval is not product acceptance.

## Methods

| Code | Method | How |
| --- | --- | --- |
| Auto | Automated | `tests/a11y` (`walkthrough.mjs`, then `audit.mjs`; axe-core with the WCAG 2.0, 2.1 and 2.2 A and AA rules) over every page, every colour scheme, Light and Dark, at 1200 px and 375 px, with representative data; plus `tests/browsers` |
| Keys | Keyboard | Every journey below with the keyboard alone (Tab, Shift+Tab, Enter, Space, arrows, Escape): reachable, operable, visible focus, logical order, no trap, focus returned after panels and dialogs |
| Zoom | Zoom and reflow | Browser zoom 200% and 400%; window 320 CSS px wide (reflow); text spacing overrides (line height 1.5, paragraph spacing 2, letter spacing 0.12, word spacing 0.16) |
| SR | Screen reader | NVDA on Windows on the Product Owner's PC, driven by Claude with the Product Owner's permission, through the NVDA journeys below; NVDA and browser versions recorded |
| Resp | Responsive | Phone (375 px), tablet (768 px) and desktop widths, portrait and landscape |
| Look | Manual inspection | Reading the screens and their behaviour against the criterion's wording |

**Result** is one of: Passed, Failed, Not applicable (with why), Documented limitation (accepted by the Product Owner on a date), Not assessed. Every row starts Not assessed.

## Success criteria

WCAG 2.2 has 31 Level A and 24 Level AA success criteria (55). 4.1.1 Parsing was removed in WCAG 2.2 and is listed only as obsolete.

| SC | Success criterion | Level | Method | What to check in Kainow | Result | Evidence | Fix or limitation |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1.1.1 | Non-text Content | A | Auto, SR | Icons, logos, charts: text alternatives; decorative images hidden | Not assessed | | |
| 1.2.1 | Audio-only and Video-only (Prerecorded) | A | Look | Expected not applicable (no audio or video); confirm | Not assessed | | |
| 1.2.2 | Captions (Prerecorded) | A | Look | Expected not applicable; confirm | Not assessed | | |
| 1.2.3 | Audio Description or Media Alternative (Prerecorded) | A | Look | Expected not applicable; confirm | Not assessed | | |
| 1.2.4 | Captions (Live) | AA | Look | Expected not applicable; confirm | Not assessed | | |
| 1.2.5 | Audio Description (Prerecorded) | AA | Look | Expected not applicable; confirm | Not assessed | | |
| 1.3.1 | Info and Relationships | A | Auto, SR | Headings, lists, tables (charts shown as tables), form labels, boxes and boards | Not assessed | | |
| 1.3.2 | Meaningful Sequence | A | SR, Zoom | Reading order of boards, side panel, review screen at 375 px | Not assessed | | |
| 1.3.3 | Sensory Characteristics | A | Look | No instruction that relies on shape, place or colour alone | Not assessed | | |
| 1.3.4 | Orientation | AA | Resp | Portrait and landscape on phone and tablet | Not assessed | | |
| 1.3.5 | Identify Input Purpose | AA | Auto, Look | `autocomplete` on sign-in email, name and profile fields | Not assessed | | |
| 1.4.1 | Use of Color | A | Auto, Look | Status, overdue, AI proposal versus record, chart series: never colour alone | Not assessed | | |
| 1.4.2 | Audio Control | A | Look | Expected not applicable (no sound); confirm | Not assessed | | |
| 1.4.3 | Contrast (Minimum) | AA | Auto, Look | Every colour scheme, Light and Dark; organisation colours Kainow accepts | Not assessed | | |
| 1.4.4 | Resize Text | AA | Zoom | 200% browser zoom, no loss of content or function | Not assessed | | |
| 1.4.5 | Images of Text | AA | Look | Organisation logos are the only images of text (allowed as logotypes) | Not assessed | | |
| 1.4.10 | Reflow | AA | Zoom, Resp | 400% zoom and 320 CSS px wide: no sideways scrolling except the Gantt and data tables | Not assessed | | |
| 1.4.11 | Non-text Contrast | AA | Auto, Look | Controls, focus rings, board box edges (3:1, D143), chart marks | Not assessed | | |
| 1.4.12 | Text Spacing | AA | Zoom | Text-spacing bookmarklet overrides: nothing cut off or overlapping | Not assessed | | |
| 1.4.13 | Content on Hover or Focus | AA | Keys, Look | Tooltips and pop-ups: dismissible, hoverable, persistent | Not assessed | | |
| 2.1.1 | Keyboard | A | Keys | Every journey by keyboard alone, including Home arranging, boards, Gantt and the review screen | Not assessed | | |
| 2.1.2 | No Keyboard Trap | A | Keys | Side panel, dialogs, menus, rich inputs | Not assessed | | |
| 2.1.4 | Character Key Shortcuts | A | Keys, Look | Any single-key shortcut can be turned off or remapped, or works only on focus | Not assessed | | |
| 2.2.1 | Timing Adjustable | A | Look | Sign-in code expiry and session time-out: check against the security exception; warnings before time-out | Not assessed | | |
| 2.2.2 | Pause, Stop, Hide | A | Look | Moving or auto-updating content (status polling, banners) can be paused or is not distracting | Not assessed | | |
| 2.3.1 | Three Flashes or Below Threshold | A | Look | No flashing content | Not assessed | | |
| 2.4.1 | Bypass Blocks | A | Keys, SR | Skip link or landmarks past the side menu and header | Not assessed | | |
| 2.4.2 | Page Titled | A | Auto, SR | Each address has a title naming the page and project | Not assessed | | |
| 2.4.3 | Focus Order | A | Keys | Focus moves into and back from side panels and dialogs (focus returned to the opener) | Not assessed | | |
| 2.4.4 | Link Purpose (In Context) | A | Auto, SR | "Open", "View" and similar links named by their context | Not assessed | | |
| 2.4.5 | Multiple Ways | AA | Look | Side menu, search, Needs you and project lists reach each page | Not assessed | | |
| 2.4.6 | Headings and Labels | AA | SR, Look | Headings and labels describe their topic or purpose | Not assessed | | |
| 2.4.7 | Focus Visible | AA | Keys | Visible focus on every control, every scheme, Light and Dark | Not assessed | | |
| 2.4.11 | Focus Not Obscured (Minimum) | AA | Keys, Resp | Sticky header, banners and side panel never hide the focused control entirely | Not assessed | | |
| 2.5.1 | Pointer Gestures | A | Look, Resp | No path-based or multi-point gesture is the only way (Gantt, boards) | Not assessed | | |
| 2.5.2 | Pointer Cancellation | A | Look | Actions on release, not on press | Not assessed | | |
| 2.5.3 | Label in Name | A | Auto, SR | Accessible names contain the visible label | Not assessed | | |
| 2.5.4 | Motion Actuation | A | Look | Expected not applicable (no motion input); confirm | Not assessed | | |
| 2.5.7 | Dragging Movements | AA | Keys, Look | Home tiles and board boxes: a single-pointer way without dragging (buttons or menu) | Not assessed | | |
| 2.5.8 | Target Size (Minimum) | AA | Auto, Resp | Targets at least 24 by 24 CSS px or spaced, at 375 px | Not assessed | | |
| 3.1.1 | Language of Page | A | Auto | `lang="en"` on the page | Not assessed | | |
| 3.1.2 | Language of Parts | AA | SR, Look | Bahasa Melayu or mixed content in notes, quotes and records: how its language is marked, or a documented limitation for user content | Not assessed | | |
| 3.2.1 | On Focus | A | Keys | Focus alone changes no context | Not assessed | | |
| 3.2.2 | On Input | A | Keys, Look | Changing a select or switch changes no context without warning | Not assessed | | |
| 3.2.3 | Consistent Navigation | AA | Look | Side menu, person menu and project tabs in the same order on every page | Not assessed | | |
| 3.2.4 | Consistent Identification | AA | Look | The same function named the same way everywhere (Authorise, Reject, Save) | Not assessed | | |
| 3.2.6 | Consistent Help | A | Look | Help and the About this test release page in the same place on every page | Not assessed | | |
| 3.3.1 | Error Identification | A | SR, Look | Errors named in text, tied to their field, announced | Not assessed | | |
| 3.3.2 | Labels or Instructions | A | Auto, SR | Every input labelled; reasons and formats explained | Not assessed | | |
| 3.3.3 | Error Suggestion | AA | Look | Refusals say how to put it right | Not assessed | | |
| 3.3.4 | Error Prevention (Legal, Financial, Data) | AA | Look | Authorising, approving changes, finance and deletions: reviewable, confirmable or reversible | Not assessed | | |
| 3.3.7 | Redundant Entry | A | Look | Information already given is filled in or selectable, not asked again in one process | Not assessed | | |
| 3.3.8 | Accessible Authentication (Minimum) | AA | Keys, SR, Look | Emailed code: paste allowed, no cognitive test; Microsoft and Google sign-in pages are theirs (note) | Not assessed | | |
| 4.1.1 | Parsing | — | — | Obsolete: removed from WCAG 2.2 (always satisfied). Not assessed. | Obsolete | | |
| 4.1.2 | Name, Role, Value | A | Auto, SR | Custom controls (boards, tiles, tabs, switches, Gantt rows) expose name, role, state | Not assessed | | |
| 4.1.3 | Status Messages | AA | SR | Saved, refused, run ready, moved to position n: announced without moving focus | Not assessed | | |

## NVDA test journeys

Each journey is done with NVDA (and the keyboard only), at desktop width, in Light; journeys 1, 4 and 6 again in Dark. Record for each: completed or not, what NVDA said at each key point (names, roles, states, announcements), anything unannounced or misleading, and the time taken.

1. **Sign in** with an emailed code: the sign-in page, the code step, a wrong code (the error announced), success. Also the choice of Microsoft, Google or emailed code.
2. **Home**: the tiles and their numbers, a chart read as its table, Needs you; arranging Home by keyboard (pick up, move, drop, put back: each position announced).
3. **Find and complete an assigned task** (the member journey): My tasks, the task page, Start and Complete, the status change announced.
4. **Work tab**: the board by status and the list view; open a box's side panel (focus on its heading), act, Escape back to the box; a Blocked task's reason read out.
5. **Discussion**: read a thread, reply, the new reply announced; the sharing notice where it applies.
6. **Add a note and review its proposals** (the management and review journey): add a note, start "Find decisions and actions", hear when the run is ready, then on the review screen: each proposal's type, source quote and AI attribution; authorise an action with an owner and due date; reject one; the correction panel; the result announced.
7. **Proposals versus records**: that NVDA makes clear which items are AI proposals and which are authorised records.
8. **Project lifecycle and approvals**: Move to Planned, Make Active, a change request with its approvals, the Closing screen.
9. **Timeline and Gantt**: the chart's equivalent values (the list or table view), a bar's details.
10. **Settings with a reason**: change a setting on one Settings page, the reason field, the saved message; a refusal read out.
11. **Go-live checklist and Operations**: the steps, their states, a backup's status.
12. **About this test release**: headings, known issues, the feedback links.
13. **Errors and refusals**: a form submitted with a missing field, a refused action (for example a permission refusal), protective read-only mode's message.

## Documented limitations

None yet. Each entry: the criterion, where it fails, why it is not fixed for v0.1, and the Product Owner's acceptance with its date.

## Run record

| Run | Version | Date | Who | Browser and NVDA versions | Notes |
| --- | --- | --- | --- | --- | --- |
| | | | | | |
