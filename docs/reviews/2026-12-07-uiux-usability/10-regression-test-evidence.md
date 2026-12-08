# 10. Regression test evidence

**Run on 8 December 2026**, on the finished branch `TheLord/uiux-usability-bc7d80` with `main` merged in (#66, #67, #68). Every run used a throwaway test database of this work's own on the `kainow-testdb` container. No real database or address was used. Everyone in the data is a dummy at "Example Organisation" (example.org).

## 10.1 Results

| Suite | What it covers | Result |
|---|---|---|
| **Web unit tests** (`app/web`, `npm test`) | Every web module: menus, Home catalogue and parity with the server, the attention statement, notification groups, Go to keys, Propose a task, the Administrator's project search, the design tokens test (no raw colours or sizes), and source checks on headers and pages | **1,226 of 1,226 pass** |
| **Server suite** (`app`, `node --test` over `dist/**/*.test.js`, one process, its own database), at the merge commit 3673bc7. Later commits change the web app, documents, test scripts and one dependency pin (§10.5); the server code is the same | Every API module, the HTTP tests (each on a fresh app), migrations, permissions, Home's figures and starting pages, and preferences | **4,285 tests, 4,242 pass, 0 fail**, 43 skipped. Took 4 h 30 min. All 43 skips are the backup and restore-drill tests, which need the PostgreSQL client tools (`pg_dump`); this PC has none, and they run in CI |
| **Access walk** (`tests/a11y/audit.mjs`), on a fresh database | Every screen state at 1200 and 375 px, Light and Dark, six colour schemes; the walks for 11a.1, sub-projects, the Gantt, Home and external partners; keyboard checks on boards and Home | **708 screen states, 0 violations, 0 browser faults**, no sideways scroll |
| **Browser smoke run** (`tests/browsers/smoke.mjs`), on the load-test data | The 41-step journey (sign-in, projects, the Work board and side panel, a task's page, discussion, notes, the review screen, Authorise, Home and arranging it, My tasks, My profile, tab styles, Dark, Analytics, Operations, a parent with sub-projects and a shared item, the Gantt and Reschedule, sign-in with Microsoft and Google through the fake provider, an external partner, sign out) | **Chrome 158: 41/41 at desktop 1280, phone 390 and tablet 820** ([results/2026-12-08.md](../../../tests/browsers/results/2026-12-08.md)) |
| **Measurement walk with axe** (`tests/uiux/measure.mjs`) | 7 roles × every main screen × 4 sizes, on the busy load-test data | **263 screen states, 0 axe violations, 0 failed requests**, no sideways scroll |
| **Reflow and keyboard checks** | 35 screens at 320 px; the new controls by keyboard alone | No sideways scroll; all keyboard checks pass ([08 §8.5](08-accessibility-assessment.md)) |
| **CI on the pull request** (#69), at the final commit f4b1cc3 | Server tests (with the PostgreSQL client tools), web tests and build, CodeQL, the image scan and the secret scan | **All 6 checks pass.** Server suite: **4,285 tests, 4,284 pass, 0 fail, 1 skipped**, so the backup and restore tests skipped on this PC ran there |

## 10.2 Tests added or changed by this work

**Added** (web unless marked):
- **Home:**
  - the review kinds are the same on server and web (U01, both sides);
  - tile tones (U02);
  - starting pages for each combination of roles, with a parity table of 7 combinations and the order of precedence (D178, server and web);
  - `groups.decides` and `groups.audits` (server HTTP);
  - `besidesTasks` on Needs you (server HTTP).
- **Overview:** labels and `waitingCount` (U03, U15).
- **Attention statement:** every fact, singular and plural, "in the figures shown", and its weight (D177).
- **Leadership:** a card's attention facts, and the filters summary.
- **Propose a task (U05):**
  - its fields;
  - its draft, kept on this device;
  - who may propose;
  - `chosenProject`, after the bug found in Phase D.
- **Notifications:** grouping by project and kind, kind words, unread ids (U12).
- **The Administrator's Projects page:** role summary and search (U17).
- **Navigation keys (D179):**
  - reading a key, including while typing;
  - page options and matching;
  - search options;
  - the `keys.navigation` preference (server and web).
- **Work:** the "Mine" filter (U13).
- **Side menu:** Needs you with its count (U20).
- **Project header on a phone's task page (U09):** compact, with **Tabs**.

**Changed to match an approved change**, never to hide a fault:
- **The side menu test:** keeps both the Needs you test (this work) and the Setup guide test (#66) after the merge.
- **The project header test:** the facts line is now hidden while the phone's header is folded (U09).
- **The review-kinds list:** now includes `role_request`, which #66 put in the review group, so the Home tile and the menu agree again (U01).
- **The access walk:** an Owner's Home now expects the D178 page for deciding, not the old shared lead page.
- **The browser smoke run, step 10:** a task with no description shows the one line "No description … yet." (U14), not an empty Description heading.

## 10.3 Faults found and fixed during validation

| Found by | Fault | Fix |
|---|---|---|
| Keyboard check | **Propose a task on My tasks did nothing**: the project choice was fixed while the list was still empty | `chosenProject` falls back to the first project. Tested, and re-checked in Chrome |
| Measurement walk | **Leadership on a phone was 18,334 px** for 40 projects | A compact card per row: 11,052 px |
| Guide screenshots | **Leadership's Attention column was cut off** at 1280 px | Attention comes straight after the project's name |
| Guide screenshots | **"Authorise several" on Reviews sat against the box's edge** | It lines up with its rows |
| Merge with `main` | **Owner and Sponsor requests (#66)** counted in the menu's Reviews but not on Home's review tile | Added to the shared list of review kinds |

## 10.4 Not run here

- **Other browsers** (Edge, Firefox, the WebKit engine and previous versions) were not run on this branch. The sister branch's run on 7 December 2026 was Chrome-only too. CI runs no browsers, so they are left to the browser matrix check before release ([`docs/operations/browser-matrix.md`](../../operations/browser-matrix.md)).
- **The backup and restore tests** (43, above) need the PostgreSQL client tools. CI installs them (`postgresql-client-16`) and ran them on #69: they pass (§10.1, last row).

## 10.5 Dependency fix during CI

CI's first run on the pull request stopped at its `npm audit` step, not at a test. A high-severity advisory that appeared after `main`'s last CI run (7 December 2026) covers `unzipper` up to 0.12.3 (GHSA-2756-j7rr-9464, a crafted zip file can write outside its folder). `exceljs` 4.4.0, which reads uploaded Excel files for imports, depends on `unzipper` 0.10.14 and has no newer release. The existing `exceljs` override in `app/package.json` now pins the patched `unzipper` 0.12.5 (commit f4b1cc3). The 91 import tests, Excel upload included, pass, and so does the whole CI run. Five moderate findings on `glob`, through `exceljs`'s `archiver`, remain below the audit's threshold.
