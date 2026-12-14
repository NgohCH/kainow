# Supported browsers: the matrix

Kainow supports the **current and previous major releases of Edge, Chrome, Firefox and Safari** at each product release, on desktop, tablet and phone (decision D124). This page records what was checked for each release: one row per browser, major version and device class, with the exact version, how it was checked, the date, the result and any limitation. **A version not checked is recorded as "not checked", never as supported.**

How each is checked:

- **Automated**: the smoke run in `tests/browsers/` (README there): the same journey of 16 steps (19 since sub-project 11a.1: also a task's own page, My profile and each tab style; 25 since sub-project 11a.2: also the Work board by status and by assignee, Completed folded and unfolded, the side panel, Needs you's and My tasks' views, and Dark with the dark side menu and compact spacing) (sign in with a code, Projects from the side menu, a project, the Work tab, a task's progress saved, a discussion comment, a note, the AI review screen for a finished run (inserted into the test database by `tests/browsers/review-run.mjs`, since the test installation has no AI) with a decision authorised there, a person's proposal authorised, the personal and project dashboards, Analytics and Operations as Administrator, sign out from the person menu), each step checking what is on screen and that no console error was logged. Desktop is 1280×800, phone 390×844, tablet 820×1180 (Chrome and WebKit only). Results: `tests/browsers/results/<date>.md`.
- **By hand**: Safari on a Mac, iPhone and iPad, by the Product Owner with `docs/operations/safari-check.md` (the same journey in its own steps: its 5a and 5b are the smoke run's steps 6 to 8, its 6a the run's step 10, its 12a the run's 21 and 22, its 12b the run's 20 and its 12c the run's 23 (the run's steps 16 to 19 are the Home dashboard, Needs you, a tile's list and arranging Home, from 11a.5), so the numbers differ; its setup makes the AI run with `review-run.mjs`).

## A press on Post in a discussion thread (checked 13 December 2026)

The fix for the open WebKit fault recorded on 10 December (below). **Cause, confirmed in the live page:** a thread drew its messages and the message box first and its analysis status box a moment later. Measured in WebKit on a test installation built from `main`, the Post button moved down by 28 px at desktop and tablet and by 52 px at phone (the status's two lines wrap there) when "Loading the analysis status" was replaced by the status lines. When the analysis is blocked, the "Open Settings › AI" line arrives after one more read and adds its own height. The project's name arriving in the breadcrumb moved nothing. **Fix:** the thread, its analysis status (and, when blocked, whether the person may manage the AI connections) and the project are read together, and the page is drawn once they are all there, so nothing above the message box arrives late. The smoke run's step 11 is unchanged and has no added wait.

**Quick presses on Post** (WebKit 27.2, Playwright 1.65.1; a scratch script, not in the repository): each try loads the thread afresh, takes the Post button's position as soon as the message box is drawn, types, and presses at that position after a random 0 to 400 ms, as a person does. The analysis status (and the AI connections read) was held back by a random 0 to 400 ms, as on a slower network. Built from `main`: 44 of 90 posted (desktop 13 of 30, phone 14 of 30, tablet 17 of 30); the rest pressed beside the button and posted nothing. With the fix: 270 of 270 posted (30 at each size in Light with the analysis Paused, in Dark with it Paused, and in Dark with automatic analysis turned on, where the box showed Blocked with the Settings › AI line or the next analysis time), and the button's position did not change after the first frame (traced for 3 s at each size with the analysis Paused, and at phone size with it Blocked). Without the delay, the press counts were 90 of 90 before and after: on this PC the status usually arrived before the box was drawn, which is why the fault showed only some of the time.

Accessibility: the audit's sub-projects walk (`KAINOW_SUB_PROJECTS_ONLY=1` in `tests/a11y/`, which opens the announcement thread as a member and as the leadership, before and after a reply, in Light and Dark at both widths) found 0 violations and 0 browser faults across 107 screen states. The same axe-core rules run on a seeded thread at 1200 and 375 px, Light and Dark, with the analysis Paused and Blocked (the Settings › AI line shown), found 0 violations.

The smoke run in WebKit, against a test installation of this branch with the load-test seed, its worker and the fake OpenID provider, on the development PC (Windows 11). Result: `tests/browsers/results/2026-12-13.md`. Only WebKit was run for this change; the other browsers last passed on 10 December 2026 (below), and the thread page draws the same content as before.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-12-13 | passed (42/42 each), first try | Not a Safari result. |
| Chrome, Edge, Firefox (current) | current | as below | — | not run | — | last passed 2026-12-10 (below) | Not run for this change. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`). |

## Uploading contracts (checked 10 December 2026)

The journey of 42 steps. New is step 37: a contract and its obligation uploaded from the template, saved, listed and undone (D185); the external-partner steps are now 38 to 41 and Sign out 42. Against a test installation of the contract upload branch with the load-test seed, its worker and the fake OpenID provider, on the development PC (Windows 11). Result: `tests/browsers/results/2026-12-10.md`.

**Open fault in the WebKit engine, not from this change (fixed on 13 December 2026, above):** a discussion thread moves down by 28 px while it loads. A press on **Post** at that moment can miss the button; the text stays in the box and nothing is posted. The likely cause is the analysis status box: on a static copy of the page in the same WebKit build, replacing "Loading the analysis status" with its two status lines moved everything below by 28 px, and a changed project name in the breadcrumb moved nothing. This is not confirmed in the live page. The web app built from `main` missed the press too, and its thread page is the same as this branch's. Chrome, Edge and Firefox passed the step. It stops the WebKit journey at step 11. With a copy of the script that, in that step, waits for the project's name and then half a second more, all 42 steps passed in WebKit at the three sizes; that copy is not in the repository.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 158 (current) | desktop, phone, tablet | 158.0.8127.108 | automated | 2026-12-10 | passed (42/42 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge | 158 (current) | desktop, phone | 158.0.4370.61 | automated | 2026-12-10 | passed (42/42 each) | tablets are checked in Chrome and WebKit only |
| Firefox | 159 (current) | desktop, phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-12-10 | passed (42/42 each) | Playwright's build, not the Mozilla release. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-12-10 | **failed at step 11** (above) | Steps 12 to 41 passed only with the waiting copy. Not a Safari result. |
| Chrome 157, Edge 157, Firefox 158 (previous) | previous | all | — | not checked | — | not checked | Not run this time. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) does not have the contract upload. |

## The design system and layouts (checked 7 December 2026)

The same journey of 41 steps, with its checks moved to the new layouts (D174 to D176): a task's page with its title as the page heading, its facts in the "Task details" panel and Work reached through the breadcrumb (step 10); Proposals from people as a table, a person's proposal authorised from its row and its record opened from the row's "⋯" list (step 15); Move to Planned and Make Active under "Manage this project" in the Overview's facts panel (step 27); a sub-project's task with its assignee in the facts panel (step 31). Against a test installation of this branch with the load-test seed, its worker and the fake OpenID provider, on the development PC (Windows 11). Result: `tests/browsers/results/2026-12-07.md`. Every size passed on the first try. Only Chrome was run for this change; the other browsers last passed on 1 December 2026 (below).

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 158 (current) | desktop, phone, tablet | 158.0.8127.108 | automated | 2026-12-07 | passed (41/41 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge, Firefox, WebKit engine | current | all | — | not checked | — | not checked | Not run for this change; last passed 1 December 2026 (below). |
| Chrome 157, Edge 157, Firefox 158 (previous) | previous | all | — | not checked | — | not checked | Not run this time. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) does not yet follow the new layouts. |

## External partners and sign-in merged with the Home dashboard (checked 1 December 2026)

The journey of 41 steps on the branch after merging main (11a.5): the Home dashboard steps 16 to 19, then the earlier steps renumbered, the external-partner steps now 37 to 40 and Sign out 41, against a test installation of the merged tree with the load-test seed, its worker and the fake OpenID provider (`KAINOW_FAKE_PROVIDER=1`), on the development PC (Windows 11). Result: `tests/browsers/results/2026-12-01.md` (this run replaces the earlier one of the same day). Every size passed on the first try.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop, phone, tablet | 157.0.8103.80 | automated | 2026-12-01 | passed (41/41 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge | 158 (current) | desktop, phone | 158.0.4370.45 | automated | 2026-12-01 | passed (41/41 each) | tablets are checked in Chrome and WebKit only |
| Firefox | 159 (current) | desktop, phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-12-01 | passed (41/41 each) | Run with `PLAYWRIGHT_BROWSERS_PATH` set to an ordinary folder (README). Playwright's build, not the Mozilla release. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-12-01 | passed (41/41 each) | Not a Safari result. |
| Chrome 156, Edge 157, Firefox 158 (previous) | previous | all | — | not checked | — | not checked | Cannot be obtained on this PC, as before; not run this time. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) has neither the Home dashboard nor the sign-in and external-partner steps yet. |

## Sub-project 11a.5, the Home dashboard (checked 30 November 2026)

The journey of 37 steps (new or changed: Home as tiles, charts and lists with a chart shown as a table; the Needs you page as a board and by project; a tile opening its filtered list; Home arranged: a tile removed, added back and moved by keyboard, kept after a reload, then the default put back), against a test installation of this branch with the load-test seed and its worker, on the development PC (Windows 11). Result: `tests/browsers/results/2026-11-30.md`. Run again in full on a freshly seeded database after ruling R20 (below 900 px, while the person menu is open, the page behind it is inert): every journey passed again, with the same versions.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop, phone, tablet | 157.0.8103.80 | automated | 2026-11-30 | passed (37/37 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge | 158 (current) | desktop, phone | 158.0.4370.45 | automated | 2026-11-30 | passed (37/37 each) | tablets are checked in Chrome and WebKit only |
| Firefox | 159 (current) | desktop, phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-11-30 | passed (37/37 each) | Playwright's build, not the Mozilla release; run from a copy in an ordinary folder (README). |
| Firefox | 157 (older than supported) | desktop, phone | 157.0 (Playwright 1.64.1 build) | automated | 2026-11-30 | passed (37/37 each) | Not a supported version; evidence only. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-30 | passed (37/37 each) | Not a Safari result. |
| Chrome 156, Edge 157, Firefox 158 (previous) | previous | all | — | not checked | — | not checked | Cannot be obtained on this PC, as before. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) does not yet have the Home dashboard steps. |

## External partners and sign-in with Microsoft or Google (checked 1 December 2026)

The journey of 39 steps (new, D147 to D151: the sign-in page's Microsoft and Google buttons with the emailed code as the third choice, sign-in with Microsoft through a fake OpenID provider standing in for Microsoft and Google (`tests/fake-oidc-serve.mjs`), an outside address invited from a project's People tab with the outside notice and Member only, the invitation accepted as that person through Google, and the external partner's first-sign-in notice, Projects with their one project and no New project, a side menu without Organisation or Administration items, and their project's Work tab), against a test installation of this branch with the load-test seed, its worker and the fake provider, on the development PC (Windows 11). Result: `tests/browsers/results/2026-12-01.md`. The previous-release Firefox and the previous majors were not run this time. On the way the run found that the sign-in buttons and the redirect addresses (`/api/auth/oidc/…`) answered 404 when Kainow is served directly, as the Compose installation does; fixed before this run.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop, phone, tablet | 157.0.8103.80 | automated | 2026-12-01 | passed (39/39 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge | 158 (current) | desktop, phone | 158.0.4370.45 | automated | 2026-12-01 | passed (39/39 each) | tablets are checked in Chrome and WebKit only |
| Firefox | 159 (current) | desktop, phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-12-01 | passed (39/39 each); desktop in the second of two tries | The first desktop try stopped on step 26 (Add two sub-projects, an older step), not on a new one. Run with `PLAYWRIGHT_BROWSERS_PATH` set to an ordinary folder (README), since the default one gives "spawn UNKNOWN" on this PC. Playwright's build, not the Mozilla release. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-12-01 | passed (39/39 each) | Not a Safari result. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) does not yet have the sign-in and external-partner steps. Real Microsoft and Google sign-in is checked by hand before go-live (spec §10), not here. |

## Sub-project 11a.4, the Gantt chart (checked 29 November 2026)

The journey of 35 steps (new: the Timeline tab opens on the Gantt with its bars and forecast finish, List and back, a bar opened in the side panel, and a Reschedule of one line sent and approved with Approve all), against a test installation of this branch with the load-test seed and its worker, on the development PC (Windows 11). Result: `tests/browsers/results/2026-11-29.md`. The previous-release Firefox and the previous majors were not run this time.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop, phone, tablet | 157.0.8103.80 | automated | 2026-11-29 | passed (35/35 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge | 158 (current) | desktop, phone | 158.0.4370.45 | automated | 2026-11-29 | passed (35/35 each) | tablets are checked in Chrome and WebKit only |
| Firefox | 159 (current) | desktop, phone | — | not checked | 2026-11-29 | not checked | Playwright's Firefox build is installed but this PC refused to run it ("spawn UNKNOWN"; starting `firefox.exe` by hand is refused with "Permission denied"), so it was not run. Last passed 28 November 2026 (11a.3). Nothing was downloaded. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-29 | passed (35/35 each) | Not a Safari result. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) does not yet have the Gantt steps. |

## Sub-project 11a.3, sub-projects (checked 28 November 2026)

The journey of 31 steps (new: a parent project created with "Parent of sub-projects", two sub-projects added and started, a shared item proposed and authorised until "Applied to 2 of 2 sub-projects", seen in both sub-projects' Work tabs, its copy given its first assignee, and the parent's Grid, with one sub-project picked from the list below 700 px), against a test installation of this branch with the load-test seed and its worker, on the development PC (Windows 11). Result: `tests/browsers/results/2026-11-28.md`. The previous-release Firefox and the previous majors were not run this time (no change since 26 November).

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop, phone, tablet | 157.0.8103.80 | automated | 2026-11-28 | passed (31/31 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge | 158 (current) | desktop, phone | 158.0.4370.45 | automated | 2026-11-28 | passed (31/31 each) | tablets are checked in Chrome and WebKit only |
| Firefox | 159 (current) | desktop, phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-11-28 | passed (31/31 each), each size in one of two tries | The other try of each size stopped on an older step (13 on desktop, 21 on phone), not on a sub-project step. Playwright's build, not the Mozilla release. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-28 | passed (31/31 each) | Not a Safari result. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) does not yet have sub-project steps. |

## Sub-project 11a.2, task boards and a cleaner look (checked 26 November 2026)

The journey of 25 steps (the Work board by status and by assignee, Completed folded and unfolded, the side panel opened and closed with focus back on its box, Needs you's and My tasks' views, and Dark with the dark side menu and compact spacing are new), against a test installation of this branch with the load-test seed, on the development PC (Windows 11). Result: `tests/browsers/results/2026-11-26.md`. Two WebKit-only failures of the run itself were fixed on the way: the side menu now lists the person's projects, so the run looks for a project's link in the page, not the menu; and it scrolls back to the top bar before using the person menu or the Menu button, and lets the menu settle after a page change.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop, phone, tablet | 157.0.8103.80 | automated | 2026-11-26 | passed (25/25 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge | 158 (current) | desktop, phone | 158.0.4370.33 | automated | 2026-11-26 | passed (25/25 each) | tablets are checked in Chrome and WebKit only |
| Firefox | 159 (current) | desktop, phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-11-26 | passed (25/25 each) | Playwright's build of Firefox, not the Mozilla release |
| Firefox | 157 (older than supported) | desktop, phone | 157.0 (Playwright 1.64.1 build) | automated | 2026-11-26 | passed (25/25 each) | Not a supported version; evidence only. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-26 | passed (25/25 each) | Not a Safari result. |
| Chrome 156, Edge 157, Firefox 158 (previous) | previous | all | — | not checked | — | not checked | Cannot be obtained on this PC, as before. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) is still to do; its steps were updated on 26 November 2026 for the boards, the side panel and the look. |

## Sub-project 11a.1, the walkthrough changes (checked 25 November 2026)

The journey of 19 steps, which also fails on any 4xx or 5xx reply and on any sideways scroll, against a test installation of this branch with the load-test seed, on the development PC (Windows 11). Result: `tests/browsers/results/2026-11-25.md`.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop, phone, tablet | 157.0.8103.80 | automated | 2026-11-25 | passed (19/19 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Edge | 158 (current) | desktop, phone | 158.0.4370.33 | automated | 2026-11-25 | passed (19/19 each) | tablets are checked in Chrome and WebKit only |
| Firefox | 159 (current) | desktop, phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-11-25 | passed (19/19 each) | Playwright's build of Firefox, not the Mozilla release |
| Firefox | 157 (older than supported) | desktop, phone | 157.0 (Playwright 1.64.1 build) | automated | 2026-11-25 | passed (19/19 each) | Not a supported version; evidence only. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-25 | passed (19/19 each) | Not a Safari result. |
| Chrome 156, Edge 157, Firefox 158 (previous) | previous | all | — | not checked | — | not checked | Cannot be obtained on this PC, as before. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) is still to do; its steps were updated on 25 November 2026. |

## Sub-project 11a, the interface redesign (checked 24 November 2026)

The same 16 steps on the redesigned screens (side menu, binder tabs, person menu), against a test installation of this branch with the load-test seed, on the development PC (Windows 11). Result: `tests/browsers/results/2026-11-24.md`.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop, phone, tablet | 157.0.8103.80 | automated | 2026-11-24 | passed (16/16 each) | phone and tablet are sized windows on Windows (no touch, desktop user agent) |
| Chrome | 156 (previous) | desktop, phone, tablet | — | not checked | — | not checked | No Chrome 156 can be installed beside the current one on this PC. |
| Edge | 158 (current) | desktop, phone | 158.0.4370.33 | automated | 2026-11-24 | passed (16/16 each) | tablets are checked in Chrome and WebKit only |
| Edge | 157 (previous) | desktop, phone, tablet | — | not checked | — | not checked | No Edge 157 can be installed beside the current one on this PC. |
| Firefox | 159 (current) | desktop, phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-11-24 | passed (16/16 each) | Playwright's build of Firefox, not the Mozilla release |
| Firefox | 158 (previous) | desktop, phone, tablet | — | not checked | — | not checked | No Playwright release ships Firefox 158. |
| Firefox | 157 (older than supported) | desktop, phone | 157.0 (Playwright 1.64.1 build) | automated | 2026-11-24 | passed (16/16 each) | Not a supported version; evidence only. |
| WebKit engine, not Safari | 27.2 | desktop, phone, tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-24 | passed (16/16 each) | Not a Safari result. |
| Safari (macOS, iOS, iPadOS) | current and previous | all | — | not checked | — | not checked yet | The Product Owner's check by hand (`safari-check.md`) is still to do; its steps were updated on 24 November 2026 for the side menu, binder tabs and person menu. |

The header overflow at 375 px seen in earlier runs is gone: the header was rebuilt as a slim top bar with a person menu. The automated accessibility pass now fails any screen that scrolls sideways at 375 px (151 screen states, none does), and a check by hand at widths from 375 to 1200 px found and fixed two more cases (the person button at 700 to 740 px, and wide tables between 640 and 1100 px, which now scroll inside their box).

## V1.0 (checked 23 November 2026)

Run against a test installation of this branch with the load-test seed ("Example Organisation"), on the development PC (Windows 11). Result: `tests/browsers/results/2026-11-23.md`.

| Browser | Major | Device class | Exact version | How checked | Date | Result | Limitation |
|---|---|---|---|---|---|---|---|
| Chrome | 157 (current) | desktop | 157.0.8103.80 | automated | 2026-11-23 | passed (16/16) | |
| Chrome | 157 (current) | phone | 157.0.8103.80 | automated | 2026-11-23 | passed (16/16) | phone-sized window on Windows (no touch, desktop user agent) |
| Chrome | 157 (current) | tablet | 157.0.8103.80 | automated | 2026-11-23 | passed (16/16) | tablet-sized window on Windows (no touch, desktop user agent) |
| Chrome | 156 (previous) | desktop, phone, tablet | — | not checked | — | not checked | No Chrome 156 can be installed beside the current one on this PC (Beta and Dev are newer, not previous). |
| Edge | 158 (current) | desktop | 158.0.4370.33 | automated | 2026-11-23 | passed (16/16) | |
| Edge | 158 (current) | phone | 158.0.4370.33 | automated | 2026-11-23 | passed (16/16) | phone-sized window on Windows |
| Edge | 158 (current) | tablet | — | not checked | — | not checked | The automated run checks tablets in Chrome and WebKit only (10b spec 14.1); Edge shares Chrome's engine. |
| Edge | 157 (previous) | desktop, phone, tablet | — | not checked | — | not checked | No Edge 157 can be installed beside the current one on this PC. |
| Firefox | 159 (current) | desktop | 159.0 (Playwright 1.65.1 build) | automated | 2026-11-23 | passed (16/16) | Playwright's patched build of Firefox, not the Mozilla release itself |
| Firefox | 159 (current) | phone | 159.0 (Playwright 1.65.1 build) | automated | 2026-11-23 | passed (16/16) | as above; phone-sized window on Windows |
| Firefox | 159 (current) | tablet | — | not checked | — | not checked | Tablets are checked in Chrome and WebKit only. |
| Firefox | 158 (previous) | desktop, phone, tablet | — | not checked | — | not checked | No Playwright release ships Firefox 158 (1.64.1 ships 157, 1.65.x ship 159). |
| Firefox | 157 (older than supported) | desktop, phone | 157.0 (Playwright 1.64.1 build) | automated | 2026-11-23 | passed (16/16, desktop and phone) | Not a supported version: recorded as evidence that the version below the previous one also works. |
| Safari (macOS) | current | desktop | awaiting the PO | by hand | — | not checked yet | `safari-check.md` |
| Safari (macOS) | previous | desktop | — | not checked | — | not checked | Only if a Mac on the previous macOS/Safari is available. |
| Safari (iOS) | current | phone | awaiting the PO | by hand | — | not checked yet | `safari-check.md` |
| Safari (iOS) | previous | phone | — | not checked | — | not checked | Only if an iPhone on the previous iOS is available. |
| Safari (iPadOS) | current | tablet | awaiting the PO | by hand | — | not checked yet | `safari-check.md` (if the PO has an iPad) |
| Safari (iPadOS) | previous | tablet | — | not checked | — | not checked | |
| WebKit engine, not Safari | 27.2 | desktop | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-23 | passed (16/16) | Shows WebKit layout and script problems early; not a Safari result. |
| WebKit engine, not Safari | 27.2 | phone | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-23 | passed (16/16) | as above |
| WebKit engine, not Safari | 27.2 | tablet | 27.2 (Playwright 1.65.1 build) | automated | 2026-11-23 | passed (16/16) | as above |

Defects the smoke run found and that were fixed before this result: every page load for anyone who is not a security reviewer asked `GET /security/cases` and was refused (403), and the first load asked for `/favicon.ico` (404); both were logged by the browsers as console errors. The header now asks `GET /security/me`, and the page names its tab icon.

A defect the smoke run showed that is **not fixed** in this result (recorded so the PO can decide): on phone-width screens (390 px) a proposal's details line runs into the "Report a suspected secret" link. The steps still passed: they check what is on screen, not the layout.

Not counted as a failure: before sign-in the page asks `GET /auth/me`, which answers 401; Chrome, Edge and Firefox log that answer as a console error by design.

## Build target

The web app is built by Vite 8.3.6 with its default target, `baseline-widely-available`, which Vite 8 sets to **Chrome 111, Edge 111, Firefox 114, Safari 16.4 and iOS 16.4** (for both the script and the CSS). Every supported version is above it:

| Browser | Oldest supported (previous major) | Build target | Below the target? |
|---|---|---|---|
| Chrome | 156 | 111 | no |
| Edge | 157 | 111 | no |
| Firefox | 158 | 114 | no |
| Safari (macOS, iOS, iPadOS) | the previous major (Safari 26 if the current is 27, as Playwright's WebKit 27.2 suggests; the PO's check records the exact versions) | 16.4 | no |

So the target is left at Vite's default (`app/web/vite.config.ts` does not set `build.target`). An iPhone or iPad that cannot update past iOS 16.3 is outside the supported versions; Kainow may not load there.

## Recording a new check

Add the run's date and rows above (or a new section per release), with the exact version string the browser reports, and link the `results/<date>.md` file. For the Safari check, copy the Product Owner's table into the Safari rows: device model, OS version, Safari version, date, and "passed" or the steps that failed.
