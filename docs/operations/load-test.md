# Load test

A repeatable load test for the V1.0 aim of **200 registered people, 10 using Kainow at once**, with a mixed workload (10b spec §13). It runs against a **test installation only**: the seed refuses any database that is not empty, and a run (and a worker started for a load test) refuses any database that is not the seeded test organisation.

Everything in it is dummy: the organisation is "Example Organisation" (example.org) and the people are `load-001@example.org` … `load-200@example.org`. No real AI provider is called and nothing is charged.

## What it does

1. **Seed** (`--seed`, about 30 s; if it stops part-way, drop and re-create the database, migrate it, and seed again: a half-seeded database is not empty, so the seed refuses it): on an empty migrated database, the organisation, 200 Active people (load-001 is the Enterprise Administrator), 5 departments, 40 Active projects (each with a Project Manager, an Owner, a Sponsor and 4–12 Members), 3,000 tasks, 400 decisions and 400 risks from approved proposals, 1,600 proposals waiting for review, 300 notes (450 versions), 120 discussion threads with 480 messages, and 30 days of history (transitions, task events, review times). Notes and discussion are written through the real HTTP routes of an in-process app, so every side table is as the app makes it. The rest is set-based SQL with deterministic ids.
   The first ten people are the virtual people of a run: each is the Project Manager of four projects, the Owner of four others (proposals are reviewed by the Owner or a Sponsor) and a Member of four more.
2. **Sessions**: each virtual person signs in through the real `POST /auth/request-code` and `POST /auth/verify`. The test installation runs with `LOG_SIGN_IN_CODES=true`; the load test reads each code from the API's log file (`--api-log`). The seed signs the same people in, so a request within a minute of it is silenced by the 60-second resend gap; the load test then waits the gap and asks once more. No session rows are seeded.
3. **Run** (`--users 10 --minutes 30 --think 5-20`): each virtual person loops a weighted journey, then thinks for a random 5–20 s:

   | Share | Journey | Requests |
   |---|---|---|
   | 35% | browse | `GET /projects`, `/projects/:id`, `/projects/:id/records` (Work tab), `/records/tasks/:id` |
   | 15% | read | `GET /projects/:id/discussion`, `/threads/:id`, `/projects/:id/notes`, `/notes/:id`, `/notes/:id/versions/:n` |
   | 15% | write | half: a discussion comment (`POST /threads/:id/messages`); half: the next status of one of the PM's tasks (`POST /records/tasks/:id/start\|complete\|block\|unblock\|reopen`) |
   | 10% | dashboards | `GET /dashboard/me`, `/projects/:id/dashboard` |
   | 8% | search | `GET /search?q=<word>` |
   | 7% | approve | `GET /projects/:id/proposals`, then authorise (65%) or reject (35%) a waiting one, as the Owner |
   | 5% | extract | `POST /projects/:id/notes` (a small note), `POST /notes/:id/versions/1/extractions` (queued to the fake AI) |
   | 5% | analytics | `GET /admin/analytics?panel=…`, as the Enterprise Administrator (load-001, one of the virtual people) |

   The journey sequence is repeatable (`--journey-seed`, default 1; person *i* uses seed + *i*). A 409 on changing a task or deciding a proposal is an **expected refusal** (it moved or was decided meanwhile) and is listed apart from errors. The other 190 people exist and receive the notifications, reminders and digests the worker produces.
4. **Drain and report**: after the run the load test waits (up to 6 minutes) until every extraction it asked for has finished and no email the run produced is still waiting, then writes `load-test-<date>.md` (and a `.json` with the figures): machine, parameters, per journey count, errors, expected refusals and p50/p95/p99; AI and email queue wait and run times; database connections (most seen), slowest statements from `pg_stat_statements` (or "not available"), database size before and after; and the worker's lag per pg-boss queue (job created to job started).

### The fake AI (route chosen)

The provider hosts are fixed in code (`ai/provider-clients.ts`; a project's key only ever goes to them), so an approved model's connection **cannot** be pointed at another base URL. The load test therefore uses the second route of the spec: a **load-test-only client factory**, registered by the worker only when `KAINOW_LOAD_TEST=1` and `KAINOW_LOAD_TEST_AI_URL` is a loopback `http` address (anything else stops the worker), and only on the seeded load-test organisation. Every attempt then goes, through the real OpenAI-compatible client, to a fake chat-completions server the load test starts on that address; it answers after 3–8 s with four proposals. Everything before the call is the real code: choosing the project's connection, opening its sealed key with the protected key, reserving spend, and taking one of the 2 AI places. The fake records every call, so the report shows how many were open at once.

The seed turns **automatic discussion analysis off**, so the extraction journey is the only AI work of a run (the fake answers only the extraction format).

### Email

The test installation sends email with the log provider (`LOG_SIGN_IN_CODES=true`, no `EMAIL_PROVIDER`): the worker writes each email to its log, which is the test mail sink. An email counts as sent when the outbox marks it sent.

## How to run it

On a PC or server with the Kainow source, Node and a PostgreSQL the installation can use. **Never point it at a real installation's database.**

1. Make an empty database and migrate it (`DATABASE_URL=… npm run migrate` in `app/`, after `npm run build`).
2. Make a throwaway protected key (32 random bytes) and a random `AUTH_SECRET` of at least 32 characters, in a scratch folder.
3. Seed: `DATABASE_URL=… KAINOW_PROTECTED_KEY_FILE=<key> npm run load-test -- --seed`
4. Start the API and the worker from `app/`, with the API's output in a file:

   ```
   DATABASE_URL=… AUTH_SECRET=… PORT=3310 LOG_SIGN_IN_CODES=true COOKIE_SECURE=false KAINOW_PROTECTED_KEY_FILE=<key> \
     KAINOW_RELEASE_API=http://127.0.0.1:9 node dist/main.js > api.log 2>&1
   DATABASE_URL=… LOG_SIGN_IN_CODES=true KAINOW_PROTECTED_KEY_FILE=<key> KAINOW_RELEASE_API=http://127.0.0.1:9 \
     KAINOW_LOAD_TEST=1 KAINOW_LOAD_TEST_AI_URL=http://127.0.0.1:3311/v1 node dist/worker/main.js > worker.log 2>&1
   ```

   (`KAINOW_RELEASE_API` on a dead loopback port keeps the daily release check off the network during the test.)
5. Run: `DATABASE_URL=… npm run load-test -- --users 10 --minutes 30 --think 5-20 --api-log api.log --machine "<name>" --disk "<disk>"`
   Options: `--base` (default `http://127.0.0.1:3310`), `--ai-port` (default 3311, must match `KAINOW_LOAD_TEST_AI_URL`), `--out`, `--journey-seed`. It exits 0 when every aim is met, 1 when one is missed or the run fails, 2 for a usage error.
6. Stop the API and the worker and drop the database.

To repeat a measurement, start again from an empty database: a run changes the data (approvals, task statuses, new notes).

## Aims (10b spec §13.2)

| Aim | Target |
|---|---|
| Page reads (GET) | p95 under 1 s |
| Saves (POST/PUT/PATCH/DELETE) | p95 under 2 s |
| Errors | none, other than the refusals the journey expects |
| AI queue | 2 places honoured (at most 2 calls open at the fake), none lost and none failed or blocked, and no request waits more than 5 s in all while a place is free (the allowance covers the job pick-up and the 1 s place poll) |
| Email queue | every email produced during the run is sent within 5 minutes |

Measured results are machine-specific: each is recorded as "measured on <machine>; not a hardware guarantee". Misses are reported to the Product Owner, who decides.

## Results

### First measured result: 22 November 2026 (UTC)

_measured on the development PC (Windows 11, Docker Desktop); not a hardware guarantee_

#### Machine

| | |
|---|---|
| Operating system | Windows_NT 10.0.26300 |
| CPU | 11th Gen Intel(R) Core(TM) i7-1185G7 @ 3.00GHz (8 logical cores) |
| Memory | 32 GB |
| Disk | SSD SAMSUNG MZVL21T0HCLR-00B07 954 GB |
| Docker | Docker 29.9.2 |
| Node | v24.22.1 |
| Database | PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) |

#### Parameters

- 10 virtual people at once for 30 minutes, think time 5–20 s, journey seed 1.
- From 2026-11-22T17:17:13.887Z to 2026-11-22T17:47:26.289Z; 4,163 requests in 1,403 journeys.
- Journeys started: browse 487, read 195, write 188, dashboards 149, search 125, approve 104, extract 75, analytics 80.

#### Aims

| Aim | Target | Measured | Result |
|---|---|---|---|
| Page reads (GET) | p95 under 1 s | 88 ms | met |
| Saves (POST/PUT/PATCH/DELETE) | p95 under 2 s | 54 ms | met |
| Errors | none, other than expected refusals | 0 | met |
| AI queue | 2 places honoured, none lost, no wait while a place is free (allowance 5.0 s) | 75 requested, 75 succeeded, 0 failed, 0 lost; at most 2 at once; longest wait with a free place 0.6 s | met |
| Email queue | every email sent within 5 minutes | 28 produced, 28 sent, 0 not sent; slowest 0.9 s | met |

Every aim was met.

#### Response times by activity

| Activity | Requests | Errors | Expected refusals | p50 ms | p95 ms | p99 ms |
|---|---|---|---|---|---|---|
| browse | 1948 | 0 | 0 | 34 | 91 | 109 |
| read | 975 | 0 | 0 | 12 | 20 | 36 |
| write | 377 | 0 | 0 | 26 | 45 | 58 |
| dashboards | 298 | 0 | 0 | 46 | 81 | 106 |
| search | 125 | 0 | 0 | 85 | 106 | 137 |
| approve | 209 | 0 | 0 | 53 | 69 | 96 |
| extract | 151 | 0 | 0 | 35 | 60 | 91 |
| analytics | 80 | 0 | 0 | 45 | 66 | 115 |
| all | 4163 | 0 | 0 | 32 | 87 | 106 |

#### Errors

None.

#### Expected refusals

None.

#### AI and email jobs

| Queue | Jobs | Wait p50 | Wait p95 | Wait max | Run p50 | Run p95 |
|---|---|---|---|---|---|---|
| AI (extraction, fake provider) | 75 | 0.2 s | 0.5 s | 3.6 s | 5.9 s | 7.8 s |
| Email (created to sent) | 28 | 0.7 s | 0.9 s | 0.9 s | – | – |

#### Database

- Connections (most seen, sampled every 5 s): 22 open, 8 running a statement at once.
- Size before 34.2 MB, after 43.5 MB.
- Slowest statements: not available (pg_stat_statements is not loaded on this database server).

#### Worker lag (job created to job started)

| Queue | Jobs | p95 | Max |
|---|---|---|---|
| __pgboss__send-it | 155 | 1.3 s | 5.0 s |
| ai | 75 | 0.4 s | 0.5 s |
| analysis | 31 | 1.9 s | 2.0 s |
| email | 32 | 2.0 s | 2.0 s |
| quarantine.clean-waiting | 31 | 1.9 s | 2.0 s |
| storage | 72 | 1.0 s | 55.2 s |
| storage.outbox | 31 | 1.9 s | 1.9 s |
| sweep | 31 | 1.9 s | 2.0 s |

#### Conditions of this run

**Accepted by the Product Owner for now (23 November 2026, D126).** The run below had the API and worker on the host rather than in containers. It is to be repeated in full with every service in containers during sub-project 11 (Acceptance), on a virtual machine of the size Kainow will recommend. A cloud installation is a virtual machine running the Docker Compose installation (D126); managed container services are not supported in V1.0.

- The API and the worker ran as Node processes on the PC (built from this branch, `node dist/main.js` and `node dist/worker/main.js`); PostgreSQL 16 ran in Docker Desktop, in a container **shared with other development sessions**, which were running their own test suites (migrations and database creation) during the run. A throwaway database was seeded for the run and dropped afterwards.
- No expected refusal happened: each project has one virtual Owner (who decides its proposals) and one virtual Project Manager (who changes its tasks), so two people never raced for the same item. The refusal path is counted but was not exercised.
- `pg_stat_statements` is not loaded on that database server, so the slowest statements are not available.
- One `storage` job waited 55 s before it started (p95 1.0 s); it is background filing of the new notes' source text, not something a person waits for.
- The email figures are what the run's activity produced (28 notification emails); no daily digest or reminder fell inside the 30 minutes.

## Sub-projects at their limits (11a.3, D144)

A separate measurement for one parent project at both limits: 300 sub-projects (C118) and 500 shared items (C119), so 150,000 copies. It runs on a database the load-test seed made.

1. After `--seed`: `DATABASE_URL=… AUTH_SECRET=… npm run load-test -- --seed-sub-projects`. Through the real routes of an in-process app (with the installation's `AUTH_SECRET`, which keys the copies' wording digests) it creates "Load Parent Programme" (load-001 its Project Manager, load-002 its Owner), authorises 500 shared items, then creates 300 sub-projects ("Branch 001" to "Branch 300"), gives each a Member (in the database) and moves each to Planned and Active. The copies themselves are made by the worker, through its queue: start the worker and wait until `shared_item_fanouts` has no `pending` row.
2. With the API and the worker running: `DATABASE_URL=… npm run load-test -- --sub-projects --api-log api.log --base http://127.0.0.1:<port> --out sub-projects.md`. On its first run it gives about a third of the copies an assignee and a status, so the grid has a mix. It times five tries of each view after one warm-up, as the leadership (load-001), then removes one shared item (the parent is at 500) and authorises a new one, and follows the parent's progress until all 300 copies exist. It exits 1 when an aim is missed.

### Measured: 28 November 2026, after fix round 1

The same PC; the API and the worker as Node processes; PostgreSQL 16 in Docker, shared with other development sessions; a fresh set of the same size. Measured on that machine; not a hardware guarantee.

| What | Median ms | Slowest ms | Status | Aim |
|---|---|---|---|---|
| Grid, page 1, most overdue first (the default) | 346 | 387 | 200 | 2000 ms: met |
| Grid, page 15, by name | 339 | 360 | 200 | 2000 ms: met |
| Grid, page 30 (the last), by progress | 339 | 398 | 200 | 2000 ms: met |
| Grid, page 1, by last activity | 324 | 337 | 200 | 2000 ms: met |
| Sub-projects table, page 1 | 332 | 732 | 200 | 2000 ms: met |
| Parent overview | 329 | 405 | 200 | 2000 ms: met |
| Shared items list (500, with progress) | 82 | 85 | 200 | 2000 ms: met |
| The leader's Home (/dashboard/me) | 385 | 424 | 200 | 1000 ms: met |
| The leader's My tasks (/dashboard/me with completed tasks) | 427 | 453 | 200 | 1000 ms: met |
| The leader's Projects list (GET /projects) | 65 | 85 | 200 | 2000 ms: met |
| The parent's page (GET /projects/:id) | 17 | 19 | 200 | 2000 ms: met |
| Search for a branch, as the leader | 53 | 60 | 200 | 2000 ms: met |
| Removing one shared item (the reply, before the copies are cancelled) | 47 | 47 | 201 |  |
| Authorising one shared item (the reply, before the copies are made) | 97 | 97 | 201 |  |

Fan-out of one new shared item to 300 sub-projects: 7 s (aim 30 s: met); applied 300 of 300.
Progress the parent showed meanwhile: Applied to 0 of 300 → Applied to 24 of 300 → Applied to 67 of 300 → Applied to 109 of 300 → Applied to 140 of 300 → Applied to 169 of 300 → Applied to 205 of 300 → Applied to 244 of 300 → Applied to 287 of 300 → Applied to 300 of 300.
Removing one shared item, until every open copy was cancelled: 6.2 s.

- **Every aim met.** The grid under 2 s on every page and order (slowest 0.40 s); the leadership's Home 0.39 s and My tasks 0.43 s, under the 1 s page-read aim; one authorisation reaches all 300 sub-projects in 7.0 s (aim 30 s).
- **What changed.** The first measurement (below) missed: the grid's slowest tries 2.0 to 2.3 s, Home 3.6 s and My tasks 5 to 10 s. The cause: PostgreSQL compiled the figures query over the 150,000 copies before running it (JIT, about 1 s with the old query and 3 s with a first rewrite), and the application then counted 150,000 rows itself. The API's connections now run with JIT off (as the sweeps already did), the figures are counted in the database, and Home's side menu and page share one read of `/dashboard/me`.
- **Removal.** Every open copy was cancelled 6.2 s after the approval. The 52 s wait seen the first time did not happen again; `shared-items.http` now checks that a removal reaches the copies with no minute tick running.
- **Making the set.** The worker made the 150,000 copies in 51.5 minutes (about 49 a second).
- **Parent digest.** Not measured in these runs. Since the final review it is bounded: per Active sub-project the overdue, due soon and blocked counts and at most 5 tasks, with "And n more" and a link to the grid, built once per run in a fixed number of queries (at most 1,500 tasks listed at 300 sub-projects, instead of every open task). One build at the limits is to be timed on the acceptance machine.

### First measurement: 28 November 2026 (before fix round 1)

The same PC as above; the API and the worker as Node processes; PostgreSQL 16 in Docker, shared with other development sessions. Measured on that machine; not a hardware guarantee.

| What | Median ms | Slowest ms | Status | Aim |
|---|---|---|---|---|
| Grid, page 1, most overdue first (the default) | 1844 | 1992 | 200 | 2000 ms: met |
| Grid, page 15, by name | 1847 | 2169 | 200 | 2000 ms: median met, slowest missed |
| Grid, page 30 (the last), by progress | 1716 | 2263 | 200 | 2000 ms: median met, slowest missed |
| Grid, page 1, by last activity | 1731 | 2216 | 200 | 2000 ms: median met, slowest missed |
| Sub-projects table, page 1 | 1713 | 2181 | 200 | 2000 ms: median met, slowest missed |
| Parent overview | 1899 | 2176 | 200 | 2000 ms: median met, slowest missed |
| Shared items list (500, with progress) | 531 | 561 | 200 | 2000 ms: met |
| The leader's Home (/dashboard/me) | 3596 | 3920 | 200 | 2000 ms: MISSED |
| The leader's Projects list (GET /projects) | 381 | 413 | 200 | 2000 ms: met |
| The parent's page (GET /projects/:id) | 24 | 26 | 200 | 2000 ms: met |
| Search for a branch, as the leader | 57 | 74 | 200 | 2000 ms: met |
| Removing one shared item (the reply, before the copies are cancelled) | 79 | 79 | 201 |  |
| Authorising one shared item (the reply, before the copies are made) | 125 | 125 | 201 |  |

Fan-out of one new shared item to 300 sub-projects: 8.9 s (aim 30 s: met); applied 300 of 300.
Progress the parent showed meanwhile: Applied to 0 of 300 → Applied to 42 of 300 → Applied to 108 of 300 → Applied to 169 of 300 → Applied to 237 of 300 → Applied to 300 of 300.
Removing one shared item, until every open copy was cancelled: 58.6 s.

- **Aims.** Grid under 2 s (spec §13): the median of every page and order is under 2 s; the slowest tries took up to 2.26 s. Authorising one item within 30 s, with progress shown: met (8.9 s). The leadership's Home (`/dashboard/me`, 3.6 s) misses the 1 s page-read aim above: it reads every task of the 300 sub-projects to count them; its indexes exist, so nothing was tuned. My tasks (`/dashboard/me?includeArchived=0&showCompleted=1`) took 5 to 10 s for that leader. Reported to the Product Owner in D144.
- **Removal.** The removal's queue job was sent at once but waited 52 s before the worker started it; it then cancelled the 300 copies in 5.5 s. The cause was not found.
- **Making the set.** Creating and starting a sub-project took 0.16 s (median, slowest 0.45 s). The worker then made the 150,000 copies in 53 minutes, about 47 a second, while an accessibility run shared the PC.

## Gantt and forecasts (11a.4, D145)

A separate measurement of the spec's size for the Gantt chart (spec §11): one project of **500 tasks with 1,000 "starts after" links**, worked out on the server in under 500 ms and drawn in the browser within 2 s; and the parent's Gantt with **300 sub-projects** (the sub-projects set above).

1. After `--seed`: `DATABASE_URL=… AUTH_SECRET=… npm run load-test -- --seed-gantt`. A separate step, so `--seed` makes the same set as before for every other measure. Through the real routes of an in-process app it creates and starts "Load Gantt Project" (load-001 its Project Manager, load-002 its Owner, load-051 a Member); then, in one transaction, 500 tasks (470 top-level and 30 subtasks; 80 Completed, 16 more Completed and 4 Cancelled among the next 20, 60 In progress (every tenth of them Blocked), the rest Not started), each with a planned start 0 to 4 days before its due date, due over about five months from 40 days ago, and 1,000 links, each to an earlier task (so no loop; at most 3 per task, the limit being 20, C120).
2. With the API running: `DATABASE_URL=… npm run load-test -- --schedule --api-log api.log --base http://127.0.0.1:<port> --out schedule.md`. As load-001 it times five tries of `GET /projects/:id/schedule` **cold** and five **warm**. Cold means the project's schedule version was raised just before the try (what any change to a task, a link or the calendar does), so the forecast is worked out afresh; warm means served from the cache. When the sub-projects set is in the same database it also times the parent's `/schedule` (page 1 cold, with every sub-project's version raised too, then warm, the last page by name, and one row expanded). It exits 1 when an aim is missed.
3. In the browser: `KAINOW_URL=http://localhost:<port> KAINOW_API_LOG=api.log DATABASE_URL=… node tests/browsers/gantt-draw.mjs` (Playwright, installed Chrome; `KAINOW_WIDTH=375` for a phone width). Each of six tries opens a new tab and times, on the page's own clock, (1) a full load of the Timeline address, from the start of navigation until every task's bar is in the page and two frames have been painted, and (2) from the project's Overview, a click on the Timeline tab until the same. Every other try is cold (with `DATABASE_URL`). It also reports when the schedule's reply arrived, so the drawing itself can be told apart from loading the app.

### Measured: 29 November 2026

The development PC; the API and the worker as Node processes; PostgreSQL 16 in Docker, shared with other development sessions; a fresh load-test set with the Gantt project, and, in a database of its own, a fresh sub-projects set. The last run below was made with the PC otherwise quiet; the earlier runs the same day, while other sessions' containers used most of the CPU, are given after it. Measured on that machine; not a hardware guarantee.

**The 500-task project, on the server** (`--schedule`; five tries each):

| What | Median ms | Slowest ms | Status | Aim | Reply |
|---|---|---|---|---|---|
| `/schedule`, cold | 40 | 62 | 200 | 500 ms: met | 496 rows, 993 links, 31 critical, forecast finish 2027-06-02 |
| `/schedule`, warm | 18 | 44 | 200 | 500 ms: met | as above |

496 rows: the 4 Cancelled tasks are not rows; 993 links: the 7 from Cancelled tasks are not shown.

**The 500-task project, in the browser** (`gantt-draw.mjs`, installed Chrome 157; six tries at 1280 px and four at 375 px, every other one cold):

| What | Width | Median | Slowest | Aim |
|---|---|---|---|---|
| A click on the Timeline tab, until all 496 bars are painted | 1280 px | 0.44 s | 0.71 s | 2 s: met |
| A full load of the Timeline address in a new tab (the app loads too) | 1280 px | 0.48 s | 1.34 s (the first try) | 2 s: met |
| A click on the Timeline tab | 375 px | 0.23 s | 0.33 s | 2 s: met |
| A full load of the Timeline address | 375 px | 0.54 s | 0.91 s | 2 s: met |

The page never scrolled sideways. In a full load the schedule's reply arrived about 0.2 s after navigation started and the chart was painted 0.2 to 0.3 s after it.

**The parent's Gantt, 300 sub-projects and 500 shared items (150,000 copies)** (`--schedule`; five tries each):

| What | Median ms | Slowest ms | Status | Aim | Reply |
|---|---|---|---|---|---|
| Parent /schedule page 1, 300 sub-projects, cold | 1632 | 1949 | 200 | 2000 ms: met | 10 rows on page 1 of 30 (300 sub-projects), forecast finish 2027-03-08 |
| Parent /schedule page 1, 300 sub-projects, warm | 846 | 972 | 200 | 2000 ms: met | as above |
| Parent /schedule page 30 by name, warm | 995 | 1418 | 200 | 2000 ms: met | 10 rows on page 30 of 30 |
| Parent row expanded (500 shared items of one sub-project), warm | 19 | 78 | 200 | 2000 ms: met | 500 shared items, 0 local items counted |

Cold: every sub-project's forecast version raised before each try, so all 300 are worked out afresh. The parent's reply reads every task of its 300 sub-projects on each reading (only the calculation is cached), so it takes close to 1 s even warm: under the grid's 2 s aim, but the last page and the cold tries are above the load test's 1 s page-read aim. Reported to the Product Owner in D145.

**Earlier runs the same day, the PC busy:** the 500-task `/schedule` 128 ms cold (slowest 191) and 68 ms warm in one run, 346 ms cold (slowest 487) and 154 ms warm in another (500 ms aim met in both); in the browser at 1280 px, the tab click 0.74 s (slowest 0.86 s) and a full load 1.79 s (slowest 2.14 s: the slowest tries missed the 2 s aim; the reply then arrived 0.6 to 1.6 s after navigation and the chart was painted about 0.4 s after it, so the time went on the app starting); a first run with an earlier version of the script gave a full load of 1.80 s (slowest 2.54 s). The parent: 1.05 s warm (slowest 1.12 s) and 1.76 s cold (slowest 2.52 s), measured while the server test suites ran.

**Making the set:** the worker made the 150,000 copies in 106 minutes (about 24 a second, against 49 on 28 November), on the busy PC and while the accessibility runs shared it. Creating and starting each sub-project took 0.46 s (median, slowest 2.0 s).
