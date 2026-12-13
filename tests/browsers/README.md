# Supported-browsers smoke run

`smoke.mjs` drives one journey through Kainow in every browser this PC can run, at a desktop and a phone size (and a tablet size in Chrome and WebKit), with [Playwright](https://playwright.dev) pinned in `package.json` (10b spec §14.1, decision D124). Each step does what a person does, then checks that the expected heading or text is on screen, that the browser logged no console error and got no 4xx or 5xx reply, and that the page does not scroll sideways, and takes a screenshot.

| # | Step | What it checks |
|---|---|---|
| 1 | Sign-in page | "Sign in to Kainow" and the Work email box |
| 2 | Sign in with a code | the code step, then Home (its heading is a greeting) after the code from the API log is entered |
| 3 | Projects | Projects from the side menu (below 900 px the Menu button opens it first): the projects table with Load Project 01 |
| 4 | Open a project | the project's heading and About |
| 5 | Work tab | the Work binder tab: Tasks, as the board by status (View Board and Columns By status are chosen if an earlier run left another view) with its boxes |
| 6 | Work board by assignee | Columns By assignee: one column per person, then By status again |
| 7 | Completed folded, then unfolded | the Completed column starts folded and opens in place (below 700 px it is chosen in the board's Column list first) |
| 8 | Open a box in the side panel and close it | a box's title opens the side panel with the task's name, Open full page and its parts; Close removes it and focus is back on the box |
| 9 | Save a task progress change from the Work list | View List; in the Tasks table, blocks an In progress task with a reason ("Task marked blocked.", the task shows Blocked); when none is left, unblocks a Blocked one ("Task unblocked: back in progress.", In progress) |
| 10 | Follow a task link to its page | the first task of the Work list: its page with the title as its heading, its Description (or, when it has none, the one line "No description … yet.", U14), and what its status means in its facts panel ("Task details"); then Work in its breadcrumb (Projects › the project › Work) and View Board again |
| 11 | Post a discussion comment | the Discussion tab, a thread: the comment appears under Messages |
| 12 | Open a note | back to the project, the Notes tab, a note: the note's heading |
| 13 | Review screen with a proposal | the run inserts a finished AI run (`review-run.mjs`) on Meeting notes 6.1 in Load Project 06 (the Administrator is its Owner); the Notes tab, the note, its Review button, then Review proposals (inside the project) with the decision waiting and the source text (below 900 px, through "Show in the notes" and back) |
| 14 | Approve a proposal | Authorise on that decision: its link "Authorised: open the decision" opens the decision's row in Work |
| 15 | Authorise a person's proposal | Load Project 06 (or the next project the Administrator owns once 06 has none waiting): the Proposals tab, Proposals from people (a table), Authorise “…” on a decision's row: "Authorised: it is now on the Work tab.", and the row's "⋯" list (More for …) links to the decision |
| 16 | Home dashboard: tiles, charts and lists | Home from the side menu (11a.5): a tile in "Your figures", a chart in "Charts" shown as a table and back, and the Needs you list in "Lists" with its "All n ›" link |
| 17 | Needs you page as a board and by project | Needs you's "All n ›" opens `#/needs-you`: View Board (boxes in columns) and By project (one box per project), then Board again |
| 18 | Open a tile's list | Home's "My overdue tasks" tile opens `#/my-tasks?show=overdue`: My tasks with the chip "Showing: overdue" |
| 19 | Arrange Home | Arrange my page: Remove "My overdue tasks" (it leaves the band), Add it back from "Add to your page" (at the end of its band), the first tile moved one place by keyboard (Space, ArrowRight, Space), each change saved; Done, a reload keeps the order; then Put back the default (its question accepted) and, after a reload, the starting page again |
| 20 | My tasks: board, by project and by due date | My tasks from the side menu in each of its three views, then Board again |
| 21 | My profile | My profile in the person menu: Projects and roles with Load Project 01, and Past roles |
| 22 | Each tab style | Grey dividers, Tinted dividers and Boxes, each chosen on My profile and looked at on the project: the open tab is marked and nothing scrolls sideways |
| 23 | Dark, dark side menu and compact spacing | chosen on My profile, then Home and the Work board looked at; then Light, the light menu and Comfortable chosen again |
| 24 | Project dashboard | the project's Figures |
| 25 | Analytics as Administrator | Analytics from the side menu, and Saved views |
| 26 | Operations page | Operations from the side menu, and its Backups box |
| 27 | Create a parent project | Projects, New project with "Parent of sub-projects" ticked: the parent's page; the Administrator is also made its Owner in the database, then Move to Planned and Make Active under "Manage this project" in its Overview's facts panel |
| 28 | Add two sub-projects | the parent's Sub-projects tab, New sub-project twice ("Programme A", "Programme B"): each "was created as a Draft"; a Member is added to each in the database; each is moved to Planned and Active on its own Overview, which names the parent |
| 29 | Authorise a shared item | the parent's Shared items tab: Propose a shared item, then Authorise with a due date: "Authorised. It is being shared …", and within 90 s "Applied to 2 of 2 sub-projects" (the worker makes the copies) |
| 30 | See it in both sub-projects | each sub-project's Work tab lists the item |
| 31 | Assign it | the copy's task page in Programme A: "Not assigned", Assign, a person chosen: "Assigned. …" and the person's name in the task's facts panel |
| 32 | Open the grid | the parent's Grid tab: the item's row and both sub-projects' columns (below 700 px, Programme B picked from the list) |
| 33 | Timeline shows the Gantt | Load Project 06 (the Administrator is its Owner), its Timeline tab, View Gantt: the chart, its bars and the forecast finish |
| 34 | Timeline List, then back to the Gantt | View List: the table "Tasks by stage …" with rows and no sideways page scroll; View Gantt again |
| 35 | Open a bar in the side panel | a click on the first task's bar: the side panel with its heading; Close |
| 36 | Send a Reschedule and approve it | Reschedule (n): every line but the first unticked, Send for approval: "Sent for approval"; the batch "Reschedule waiting for approval (1)": Approve all: "1 applied" (the seed's overdue tasks are forecast to finish today, so each journey has a line to send) |
| 37 | Upload contracts, then undo the upload | the contract register turned On through the API, with a category the Administrator handles (made once, and left there); Contracts, Upload contracts: a file with one contract and one obligation, Check the file: "1 contract is ready with 1 obligation."; Save: "1 contract saved, C-…"; Show these contracts: "Showing one upload." and the contract; back on Upload contracts, Undo with a reason: "Upload undone. 1 contract is now Withdrawn." |
| 38 | Sign in with Microsoft through the fake provider | Sign out, then Sign in with Microsoft: the fake provider's form, approved as the Administrator in the organisation's tenant: Home |
| 39 | Invite an external partner | Load Project 01, People: the invite form with an address at partnerco.example says "This person is outside your organisation." and offers only Member; Send invitation: "Invitation sent to …" |
| 40 | Accept as the external partner | the invitation link from the worker's log, signed out: Sign in with Google, approved at the fake provider as that address (verified): the invitation signed in, Accept: the project's page |
| 41 | The external partner sees only their project | the first-sign-in notice ("2-step verification"), Got it; Projects lists one project and no New project; the side menu offers no Organisation or Administration item; the project's Work tab |
| 42 | Sign out | Sign out in the person menu (the button with the person's name): the sign-in page again |

Steps 38 to 41 (D147 to D151) need the API to run with the fake OpenID provider (`KAINOW_DEV_OIDC_ISSUER`, `tests/fake-oidc-serve.mjs`) and `KAINOW_FAKE_PROVIDER=1`: the run then first signs in through the API with an emailed code and sets up Microsoft (the organisation's tenant) and Google with dummy client IDs and secrets (the protected key must be loaded) and turns on Allow external partners; step 1 then also checks the Microsoft and Google buttons and chooses the emailed code. Without it, steps 38 to 41 are recorded "not checked". Kainow allows one address 10 provider redirects a minute; each provider sign-in uses two, so the run waits for the next minute after four in one minute.

**Browsers** (`BROWSERS`, a comma list; the default is all of them):

| Name | What runs | Sizes |
|---|---|---|
| `chrome` | the installed Chrome | desktop, phone, tablet |
| `msedge` | the installed Edge | desktop, phone |
| `firefox` | Playwright's Firefox build | desktop, phone |
| `webkit` | Playwright's WebKit build, labelled **"WebKit engine, not Safari"**: it shows WebKit layout and script problems, but Safari itself is checked by hand (`docs/operations/safari-check.md`) | desktop, phone, tablet |
| `firefox-previous` | the Firefox build of the previous Playwright release (`playwright-previous` in `package.json`) | desktop, phone |
| `chrome-previous`, `msedge-previous` | a previous major installed side by side, given as `CHROME_PREVIOUS` / `MSEDGE_PREVIOUS` (the path of its `chrome.exe` / `msedge.exe`). Without it the run records "not checked" and the reason. Beta and Dev channels are newer, not previous. | desktop, phone |

Sizes: desktop 1280×800, phone 390×844, tablet 820×1180 (the viewport only: no touch or mobile user agent, so the same settings work in every engine).

## Running it

It needs no Docker and no AI key. Since 11a.3 it needs the worker (steps 27 to 32: the copies of a shared item are made by its queue) and `DATABASE_URL` (the parent's Owner and the sub-projects' Members are added in the database; without it those steps are recorded "not checked"). It needs a scratch database, seeded with the load-test seed (`docs/operations/load-test.md`: "Example Organisation", example.org, `load-001@example.org` is the Enterprise Administrator, the Project Manager of Load Project 01 and the Owner of Load Project 06), and the API running against it with its output in a file:

```
createdb kainow_browsers                                  # a throwaway database; never a real one
export DATABASE_URL=postgres://.../kainow_browsers
cd app && npm run build && npm run build:web && npm run migrate
npm run load-test -- --seed                               # about 30 s; refuses a database that is not empty
node ../tests/fake-oidc-serve.mjs 3199 > /tmp/browsers/fake.log 2>&1 &                   # the fake Microsoft and Google
export KAINOW_DEV_OIDC_ISSUER=http://127.0.0.1:3199 KAINOW_PROTECTED_KEY_FILE=/tmp/browsers/protected.key   # a throwaway 32-byte key
export KAINOW_DEV_CODES_PER_HOUR=200   # each size signs the same account in again; Kainow otherwise allows 4 emailed codes an hour (D187)
AUTH_SECRET=<32+ random characters> PORT=3312 APP_URL=http://localhost:3312 LOG_SIGN_IN_CODES=true COOKIE_SECURE=false \
  KAINOW_RELEASE_API=http://127.0.0.1:9 node dist/main.js > /tmp/browsers/api.log 2>&1 &     # keep this running
AUTH_SECRET=<the same> KAINOW_RELEASE_API=http://127.0.0.1:9 node dist/worker/main.js > /tmp/browsers/worker.log 2>&1 &   # makes the shared items' copies, sends invitations
cd ../tests/browsers && npm install && npx playwright install firefox webkit
node node_modules/playwright-previous/cli.js install firefox                                 # the previous Firefox
DATABASE_URL=postgres://.../kainow_browsers KAINOW_API_LOG=/tmp/browsers/api.log KAINOW_WORKER_LOG=/tmp/browsers/worker.log KAINOW_FAKE_PROVIDER=1 node smoke.mjs
```

Settings: `DATABASE_URL` (the same scratch database: steps 13 and 14 need a finished AI run there to review; without it they are recorded "not checked"), `KAINOW_URL` (default `http://localhost:3312`), `KAINOW_EMAIL` (default `load-001@example.org`), `KAINOW_API_LOG`, `BROWSERS`, `KAINOW_PROJECT` (default Load Project 01), `KAINOW_REVIEW_PROJECTS` (default Load Project 06, 16, 26, 36: the first with a decision waiting; each journey authorises one, and each project has 20), `CHROME_PREVIOUS`, `MSEDGE_PREVIOUS`, `KAINOW_FAKE_PROVIDER` (steps 38 to 41, above), `KAINOW_WORKER_LOG` (the worker's output: the outside invitation's link is read there), `KAINOW_SIZES` (a comma list of desktop, phone and tablet, for a quicker check of one size; the default is every size).

Afterwards stop the API and drop the database. A run changes the data (it blocks one task, posts a comment and authorises one proposal per browser and size, turns the contract register On and leaves one withdrawn contract per browser and size, and arranges the Administrator's Home, then puts back the default); the seed has enough for many runs.

Notes:

- The API sends one sign-in code a minute per person, so each journey waits up to a minute before asking for its code. A full run (12 journeys) takes about 20 minutes.
- One console error is expected and not counted: before sign-in (and after sign-out) the page asks `GET /auth/me`, the API answers 401, and Chrome, Edge and Firefox log any 4xx answer as "Failed to load resource". Every other console error or page error, and every other 4xx or 5xx reply, fails the step.
- No Playwright release ships every Firefox major: `firefox-previous` runs whatever the previous Playwright release ships (on 23 November 2026, Firefox 157, two majors behind 159), so the matrix records the previous major (158) as not checked and 157 as an older version checked.
- If Firefox fails with `spawn UNKNOWN` and Windows logs "side-by-side configuration is incorrect … mozglue", the browsers were installed from an app whose `%LOCALAPPDATA%` is redirected (a packaged app). Install and run with `PLAYWRIGHT_BROWSERS_PATH` set to an ordinary folder (the same value for `npx playwright install`, the `playwright-previous` install and `node smoke.mjs`). Copying the installed `ms-playwright` folders (Firefox, WebKit, winldd, ffmpeg) into an ordinary folder and pointing `PLAYWRIGHT_BROWSERS_PATH` at it also works (24 November 2026).
- Each step's console errors are collected before its screenshot: in WebKit, Playwright's screenshot inserts a style of its own, which Kainow's Content Security Policy (`style-src 'self'`) refuses and WebKit logs ("Refused to apply a stylesheet …"). It happens only while Playwright takes the screenshot, so it is not counted.
- `review-run.mjs` writes the AI run straight to the database (as `tests/a11y/audit.mjs` does), because the review screen needs a finished run and the test installation has no AI. It refuses a database that is not the seeded "Example Organisation". Run by hand (`DATABASE_URL=… node review-run.mjs 3`) it makes one run with three decisions, for the Safari check.
- In Firefox 159 (Playwright 1.65.1) reading several elements under a role locator (`getByRole(...).locator(...).evaluateAll` or `allTextContents`) crashes the page ("Page crashed"; the Firefox 157 of Playwright 1.64.1 does not). Clicks and waits under a role locator are fine, so step 19 reads the tiles' order through a CSS scope (`main section[aria-labelledby="home-figures"]`) (30 November 2026).
- Step 27 reloads the parent's page once its Owner is added; it first waits until nothing on the page says Loading, since WebKit reports reads cut short by a reload as page errors ("… due to access control checks"). Lifecycle presses (Move to Planned, Make Active) are repeated, up to three times, when their form does not open within 4 s: in Firefox a press made while the Overview is still drawing can be lost (30 November 2026).
- Step 36 needs an overdue task in the review project for each journey; each Reschedule approved moves some of them, so one seeded database lasts about 23 journeys (not quite two full runs). Seed a fresh database for each full run.
- After a failed step the rest of that journey is skipped (and Sign out still runs when the sign-in worked).

## Output

`results/<date>.md` (the PC's date): each browser's exact version, the size, every step's result and every failure. The screenshots go in `results/<date>/<browser>-<size>/` and are not committed (`.gitignore`). The script exits 0 when every journey passed, 1 otherwise. The supported-browsers matrix (`docs/operations/browser-matrix.md`) records each run.
