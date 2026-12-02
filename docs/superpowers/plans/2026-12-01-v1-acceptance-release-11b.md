# 11b Acceptance and v0.1.0 Test Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make v0.1.0 installable and updatable by other organisations, measure the acceptance results honestly, and publish it signed from `NgohCH/sawitclean`.

**Architecture:** Part A (Tasks 1–10) is code and documents on one branch cut from `main` after the hardening and outside-members PRs merge (start earlier if they are late; rebase before the PR). Part B (Tasks 11–19) is the release run: each task is done by Claude with the Product Owner at the marked points, and ends in a committed results document.

**Tech Stack:** NestJS/TypeScript server (`app/`), React + Vite web (`app/web`), PostgreSQL 16, node:test, Docker Compose, Node scripts in `scripts/`, `git filter-repo`, Hyper-V, NVDA.

**Spec:** `docs/superpowers/specs/2026-12-01-v1-acceptance-release-11b-design.md`

## Global Constraints

- No real organisation name or domain anywhere: code, tests, docs, commit messages, script arguments saved to disk. Dummy names only (`example.org`, "Orang A").
- Decisions D153–D157 as in the spec (first drafted as D152–D156; renumbered because D152 was taken on `main`). Migrations take the next free number after checking `origin/main` and open branches.
- Licence AGPL-3.0-only; the About page's source link comes from the hardening session's R20 work.
- Full server suite once per branch near the end (it takes 2.5–3 h); one test process per test database; tests need `KAINOW_TEST_DATABASE_URL`.
- No telemetry: nothing in Kainow contacts anything to report usage or feedback.
- Product default extraction model for assessment runs: `gpt-6.1-sol` (from `app/src/ai/probe-args.ts`); keys come only from the shell environment, never files.
- Outward-facing steps (making repositories public or private, pushing to `sawitclean`, publishing a release, announcing) happen only after the Product Owner says yes in chat at that step.

## Review Focus

1. Release-candidate numbers compare as numbers: running `0.1.0-rc.2` must be offered `v0.1.0-rc.10`, and `v0.1.0-rc.10` must not count as older than `rc.9` (Task 2).
2. The go-live notice start is set once, at the first close: a later refresh of a closed checklist must not move `notices_from` (Task 1).
3. The About this test release page with no feedback email configured shows no empty or broken `mailto:` link, and says how to give feedback through Issues only (Task 4).
4. The upgrade test restores a dump made by a different database role: restore with `--no-owner --no-acl`, or the test fails for reasons a real upgrade would not meet (Task 6).
5. The history scan must also read text inside compressed and binary files that can hold it (the user-guide PDF, `.docx` fixtures, SVG); files it cannot read (PNG screenshots) are listed for a person to check, never silently passed (Task 10).

---

## Part A: code and documents

### Task 1: Go live in place (D153)

**Files:**
- Modify: `app/src/golive/checklist.ts` (`refreshChecklist`, the close branch near line 159)
- Test: `app/src/golive/checklist.db.test.ts`
- Modify: `INSTALL.md` (going-live section: one path; `golive-init` as the optional clean start)

**Interfaces:**
- Produces: on the first close, `notification_settings.notices_from` = the close time.

- [ ] **Step 1: Write the failing tests** in `checklist.db.test.ts`:
  - `closing the checklist on a used installation starts notices at the close time`: seed a project, users and a task created a week before; complete the safeguards and launch as the existing helpers do; call `refreshChecklist(pool, closeAt)`; assert `closed_at = closeAt` and `notices_from = closeAt`; assert the seeded project and task still exist.
  - `a later refresh does not move the notice start`: after the close, `refreshChecklist(pool, later)`; assert `notices_from` still equals `closeAt`.
  - `golive-init's earlier notice start is replaced by the close time`: set `notices_from` to an earlier date first, close, assert it equals `closeAt`.
- [ ] **Step 2: Run** `npx tsc -p tsconfig.json && node --test dist/golive/checklist.db.test.js`. Expected: the three new tests FAIL (`notices_from` unchanged).
- [ ] **Step 3: Implement**: in the same transaction and branch that sets `closed_at`, `UPDATE notification_settings SET notices_from = $1 WHERE id = 1`.
- [ ] **Step 4: Run** the same command. Expected: PASS, and the existing golive tests still PASS (`dist/golive/*.test.js`).
- [ ] **Step 5: Update `INSTALL.md`**: going live is done on the installation you already have (work through Settings › Go-live checklist); data from before go-live stays; reminders count from the moment the checklist closes; `golive-init` is described as optional, for a clean start on a new empty database.
- [ ] **Step 6: Commit** `feat(golive): go live in place; notices start when the checklist closes (D153)`.

### Task 2: Release-candidate versions in the updater (D154)

**Files:**
- Modify: `app/src/updater/version.ts`
- Test: `app/src/updater/version.test.ts`
- Check callers still compile and pass: `app/src/updater/git.ts`, `release-check.ts`, `install.ts`, `prepare.ts`

**Interfaces:**
- Produces: `type Version = { major: number; minor: number; patch: number; rc: number | null }`; `parseTag(tag: string): Version | null` accepts `vX.Y.Z` and `vX.Y.Z-rc.N` (N ≥ 1, no leading zeros); `compareVersions(a, b): -1 | 0 | 1` with a final release newer than every rc of the same X.Y.Z and rcs compared by N numerically; `versionString(v)` gives `X.Y.Z` or `X.Y.Z-rc.N`; `isNewer(candidate: string, running: string): boolean` per the rule below.

- [ ] **Step 1: Write the failing tests** (table-driven) in `version.test.ts`:
  - parse: `v0.1.0-rc.1` → `{0,1,0,rc:1}`; refuse `v0.1.0-rc.0`, `v0.1.0-rc.01`, `v0.1.0-rc`, `v0.1.0-beta.1`, `v0.1.0-rc.1-x`.
  - `versionString` round-trips both forms.
  - `isNewer`: (`v0.1.0-rc.2`, `0.1.0-rc.1`) true; (`v0.1.0-rc.10`, `0.1.0-rc.9`) true; (`v0.1.0-rc.9`, `0.1.0-rc.10`) false; (`v0.1.0`, `0.1.0-rc.3`) true; (`v0.1.0-rc.2`, `0.1.0`) false; (`v0.1.1-rc.1`, `0.1.0`) false (finals never see candidates); (`v0.1.1-rc.1`, `0.1.0-rc.2`) false (candidates only of the same X.Y.Z); (`v0.1.1`, `0.1.0-rc.2`) true; (`v0.2.0`, `0.1.0`) true; existing cases unchanged.
- [ ] **Step 2: Run** `node --test dist/updater/version.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** in `version.ts`. Rule for `isNewer`: a candidate that is an rc is newer only when the running version is an rc of the same X.Y.Z with a smaller N; a final candidate is newer when `compareVersions(candidate, running) === 1`. Update the file's doc comment (10b spec 4 said "no pre-releases"; cite D154).
- [ ] **Step 4: Run** `node --test dist/updater/*.test.js` (unit) and the updater db tests `dist/updater/*.db.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(updater): release candidates vX.Y.Z-rc.N, offered only to candidate installations (D154)`.

### Task 3: Release script for `sawitclean` and candidates

**Files:**
- Modify: `scripts/release.mjs`, `scripts/release.test.mjs`
- Modify: `app/src/config.ts:165` (`DEFAULT_RELEASE_REPO = 'NgohCH/sawitclean'`) and any test or doc that names `NgohCH/kainow` as the update source (`grep -rn "NgohCH/kainow"`)
- Create: `CHANGELOG.md` section `## 0.1.0-rc.1` (later `## 0.1.0`), if the file exists extend it

**Interfaces:**
- Consumes: Task 4's `app/web/src/release-info.ts` (`RELEASE_FEEDBACK.email`).
- Produces: `node scripts/release.mjs 0.1.0-rc.1` works; GitHub release created with `--prerelease` for rc versions.

- [ ] **Step 1: Write the failing tests** in `release.test.mjs`: version argument accepts `0.1.0-rc.1`, refuses `0.1.0-rc.0` and `0.1.0-beta.1`; the `gh release create` arguments include `--prerelease` for an rc and not for a final; a final version is refused with "Set the feedback email in app/web/src/release-info.ts before a final release" when `RELEASE_FEEDBACK.email` is empty; an rc is allowed with it empty; the CHANGELOG section lookup finds `## 0.1.0-rc.1`.
- [ ] **Step 2: Run** `node --test scripts/release.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement**: widen the version regex at `release.mjs:43` to `X.Y.Z(-rc.N)?`; add `--prerelease`; read `release-info.ts` with a regex for `email: '...'` (no TypeScript import); image tags in compose become `kainow-<name>:X.Y.Z-rc.N` for candidates.
- [ ] **Step 4: Run** the tests and `node scripts/release.mjs 0.1.0-rc.1 --dry-run` (works in a throwaway clone, pushes nothing; it may refuse only for the missing signing key, which Task 11 supplies). Expected: tests PASS; dry run reaches the signing step.
- [ ] **Step 5: Commit** `feat(release): release candidates, pre-release flag, sawitclean as the update source`.

### Task 4: About this test release page (D156)

**Files:**
- Create: `app/web/src/release-info.ts`, `app/web/src/views/TestRelease.tsx`, `app/web/src/release-info.test.ts`
- Create if absent: `docs/release/v0.1-known-issues.md` (the hardening session creates it; if not yet merged, create a stub with the heading `# v0.1 known issues` and the three speed misses from the spec's hardening brief)
- Modify: the web router/menu (person menu and the help area) to link `#/test-release`; the R20 About page (if merged) links to it too

**Interfaces:**
- Produces: `export const RELEASE_FEEDBACK = { issuesUrl: 'https://github.com/NgohCH/sawitclean/issues/new/choose', email: '' } as const;` and `export const IS_TEST_RELEASE = true;` in `release-info.ts`.

- [ ] **Step 1: Write the failing tests** (`release-info.test.ts`, the web test runner already in use): the page text includes the running version; the headings "What this test release is", "Known issues", "What to try", "How to send feedback"; the Issues link points at `RELEASE_FEEDBACK.issuesUrl`; with `email: ''` there is no `mailto:` link and the text names Issues only; with an email set, a `mailto:` link to it; the sentence "Kainow sends no usage data or feedback anywhere by itself. It checks GitHub for new releases, and sends email and AI requests only as you set it up."; the warning not to include meeting content, keys or personal data; the known-issues text comes from `docs/release/v0.1-known-issues.md` (imported with Vite `?raw`).
- [ ] **Step 2: Run** the web tests (`cd app/web && npm test`). Expected: FAIL.
- [ ] **Step 3: Implement** the page in the 11a page pattern (summary box first; boxes for each heading); version from the existing app version source (if the web has none, inject `package.json` version through Vite `define` as `__APP_VERSION__`). Render the Markdown known issues with the Markdown renderer the app already uses, else as preformatted text.
- [ ] **Step 4: Run** web tests and `npm run build` in `app/web`. Expected: PASS; build succeeds.
- [ ] **Step 5: Add the page to `tests/a11y/audit.mjs`** at 1200 px and 375 px, Light and Dark. Run the audit locally if the stack is up; expected 0 violations for the new states.
- [ ] **Step 6: Commit** `feat(web): About this test release page with known issues and feedback (D156)`.

### Task 5: GitHub files for `sawitclean`

**Files:**
- Create: `.github/ISSUE_TEMPLATE/bug.yml`, `.github/ISSUE_TEMPLATE/install-problem.yml`, `.github/ISSUE_TEMPLATE/suggestion.yml`, `.github/ISSUE_TEMPLATE/config.yml` (`blank_issues_enabled: false`), `SECURITY.md`

- [ ] **Step 1: Write the templates**: each asks for the version shown on the About this test release page and the installation target (Linux VM, Windows VM with WSL, other); each starts with "Do not paste meeting content, keys, passwords or personal data." Bug: steps, expected, what happened. Install problem: which `INSTALL.md` step, the command and its error text. Suggestion: what you were trying to do. `SECURITY.md`: report vulnerabilities by email to the feedback address shown on the About this test release page, not in public issues.
- [ ] **Step 2: Check** they parse: `python -c "import yaml,sys;[yaml.safe_load(open(f)) for f in sys.argv[1:]]" .github/ISSUE_TEMPLATE/*.yml`. Expected: no errors.
- [ ] **Step 3: Commit** `docs(github): issue templates and security policy for the test release (D156)`.

### Task 6: Upgrade reference database and test (D154)

**Files:**
- Create: `app/src/upgrade/make-reference-cli.ts` (npm script `make-upgrade-reference`), `app/src/upgrade/upgrade.db.test.ts`, `tests/upgrade/README.md`; modify or create `CONTRIBUTING.md`
- Create (generated, committed): `tests/upgrade/reference.sql.gz` (stand-in now; replaced in Task 19)

**Interfaces:**
- Consumes: the load-test seed factory in `app/src/loadtest/` at a small scale.
- Produces: `npm run make-upgrade-reference -- <out.sql.gz>`: migrates an empty database, seeds a small organisation (2 departments, 6 users including one Administrator `admin@example.org`, 3 projects with tasks, decisions, a note with proposals, a discussion, a closed go-live checklist), then writes `pg_dump --no-owner --no-acl` gzipped.

- [ ] **Step 1: Write the failing test** `upgrade.db.test.ts` › `the reference database upgrades to the current migrations and still works`: restore `tests/upgrade/reference.sql.gz` into a fresh schema of the test database (`--no-owner --no-acl` dump, so plain `psql`); run `runMigrations`; start the app with the existing `startTestApp` helper on that database; sign in as `admin@example.org` with the test code helper; `GET /projects` returns 3 projects; run one worker tick (the helper the worker tests use) without error. Skip with a clear message when the reference file is missing.
- [ ] **Step 2: Run** it. Expected: SKIP (no reference yet).
- [ ] **Step 3: Implement** `make-reference-cli.ts`; generate the stand-in from the current build into `tests/upgrade/reference.sql.gz`; `tests/upgrade/README.md` says what it holds, that it is a stand-in until v0.1.0, and that D154 forbids changing a migration the reference has applied. Add a short "Upgrade promise" section to `CONTRIBUTING.md` (create it if absent): from v0.1.0 every version upgrades a v0.1 database in place, migrations are forward-only, and `upgrade.db.test.ts` must pass.
- [ ] **Step 4: Run** the test. Expected: PASS. Then check the file is small (< 1 MB) and holds no real names (`zcat | grep -i` for anything not example data).
- [ ] **Step 5: Commit** `test(upgrade): a reference database every later version must upgrade (D154)`.

### Task 7: Assessment runs through the product's extraction code

**Files:**
- Create: `app/src/extraction/assess-cli.ts` (npm script `assess-extraction`)
- Modify: `tests/extraction/run.mjs` (score saved outputs instead of calling OpenAI itself; remove its own prompt copy), `tests/extraction/README.md`, `tests/extraction/score.test.mjs`

**Interfaces:**
- Consumes: `probeClient(provider, apiKey, timeoutMs)` and `modelFor` from `app/src/ai/probe-args.ts`; `EXTRACTION_SYSTEM_PROMPT`, `MAX_OUTPUT_TOKENS`, `REQUEST_TIMEOUT_MS` from `app/src/extraction/prompt.ts`; `ModelClient.extract(ModelRequest): Promise<ModelResult>`.
- Produces: `OPENAI_API_KEY=... npm run assess-extraction -- <inputs dir> <out dir> [model id]` writes one `<input>.json` per input: `{ input, provider, model, settings: { maxOutputTokens, timeoutMs }, startedAt, ms, usage, items: RawItem[], meetingDate, error? }`; `node tests/extraction/run.mjs --from <out dir>` scores them and writes `report.md` with per-input and per-item-type results, size bucket (short, 5–20 items, 21–40 items, 5,000–8,000 words) and pass/fail against 95% supported and 90% captured per input.

- [ ] **Step 1: Write the failing tests**: in `score.test.mjs`, a fixture out-dir with two saved outputs (one passing, one with an invented quote) gives the expected per-input verdicts and a report that names item types and size buckets; a saved output with `error` is reported as Failed, never skipped. In a new `app/src/extraction/assess.test.ts`, a fake `ModelClient` records the request: `system === EXTRACTION_SYSTEM_PROMPT`, `maxOutputTokens === MAX_OUTPUT_TOKENS`, and the user text is the input file's text unchanged.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Implement** both. The CLI never prints the key; a failed call is saved with `error` and the run continues.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(assess): assessment runs use the product's extraction prompt and client`.

### Task 8: The assessment set (at least 12 synthetic notes)

**Files:**
- Create: `tests/extraction/inputs/synthetic/SYN-04-…` to at least `SYN-12-…` (Markdown), `tests/extraction/expected/SYN-04.json` …, `tests/extraction/SET.md` (the matrix)

- [ ] **Step 1: Write the matrix** `SET.md`: one row per input (SYN-01 to SYN-12 or more) with language (English, Bahasa Melayu, mixed), words, expected items, meeting type, and what it tests (ambiguity, non-commitments, ranges, event-dependent dates, owners named by role, a decision replacing an earlier one). Across the set: each language at least 3 times; at least 3 inputs of 5,000–8,000 words; at least 2 short meetings under 5 items; at least one input each with 21–40 items; at least 2 with deliberate non-commitments ("we might", "someone should").
- [ ] **Step 2: Write the notes** to the matrix: fictional organisations and people only ("Orang A", "Unit Kewangan"), no real meeting.
- [ ] **Step 3: Write the expected items** for each in the existing JSON format with `"status": "DRAFT, not adjudicated"`; every `key` appears verbatim in its input.
- [ ] **Step 4: Check** with a small node check (add to `score.test.mjs`): every expected `key` and `alsoKeys` entry is found verbatim in its input; word counts match `SET.md` within 5%. Run: `node --test tests/extraction/score.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `test(assess): assessment set SYN-04 to SYN-12 with draft references`.

### Task 9: Install guide for Linux and Windows VMs, and the release documents

**Files:**
- Modify: `INSTALL.md`
- Create: `docs/release/v0.1-runbook.md`, `docs/release/v0.1-acceptance.md`, `docs/release/newcomer-protocol.md`, `docs/release/wcag-2.2-audit.md`

- [ ] **Step 1: `INSTALL.md`**: a "Where to install" section: Linux VM (Ubuntu LTS, Docker Engine and the Compose plugin, the exact install commands); Windows VM with WSL 2 and Docker Engine inside the Ubuntu distribution (the VM must allow nested virtualisation; the exact commands; how Compose's `127.0.0.1` port reaches Windows); Docker Desktop as an alternative with its licence condition (paid for organisations over 250 people or USD 10M revenue); "Giving Kainow an HTTPS address": the Caddy profile (from the hardening work) or Cloudflare Tunnel (`cloudflared` as a Compose service or on the host, with `TRUST_PROXY=1`); the recommended VM size line left as "see Task 12 results" until filled; the install command clones `https://github.com/NgohCH/sawitclean.git` and checks out the release tag.
- [ ] **Step 2: `v0.1-runbook.md`**: the ordered release run (Tasks 11–19) with each Product Owner step marked, each command, and what "passed" means.
- [ ] **Step 3: `v0.1-acceptance.md`**: one row per result (each O16/section 16 item, each install and update check, accessibility, load, each probe) with status Passed / Failed / Partly assessed / Not Assessed / Blocked by an Unresolved Product Rule, evidence link, date; all start Not Assessed.
- [ ] **Step 4: `newcomer-protocol.md`**: consent wording; the three journeys (installer: from `INSTALL.md` to the checklist closed; member: find and complete an assigned task, reply in a discussion; management/review: upload a note, review and authorise proposals); no coaching rule and what counts as assistance; the record sheet (time per step, errors, assistance, first useful loop time against the five-minute aim; reviewer time per proposal against the two-minute aim).
- [ ] **Step 5: `wcag-2.2-audit.md`**: a table of every WCAG 2.2 A and AA success criterion with method (automated, keyboard, zoom/reflow, screen reader, responsive), result, evidence and fix or limitation; the NVDA test journeys listed.
- [ ] **Step 6: Commit** `docs(release): install targets, v0.1 runbook, acceptance record, newcomer and accessibility protocols`.

### Task 10: History rewrite and scan tools

**Files:**
- Create: `scripts/history/rewrite.mjs`, `scripts/history/scan.mjs`, `scripts/history/history.test.mjs`, `scripts/history/README.md`

**Interfaces:**
- Produces: `node scripts/history/rewrite.mjs <fresh clone dir> --noreply <address>`: asks for the terms on standard input (not echoed), writes `--replace-text` and `--mailmap` files to a temp folder deleted on exit, runs `git filter-repo` on that clone only (refuses if the clone has an `origin` remote pointing at `NgohCH/kainow` still configured as push target, and refuses the main checkout), keeping only `main` and `v*` tags. `node scripts/history/scan.mjs <clone dir>`: asks for the terms the same way; scans every blob in every commit (text, plus text extracted from PDF with `pdftotext`, `.docx` by unzipping, SVG as text), every commit message, author and committer; prints hits as `commit path` without printing the term; lists unreadable binaries (images) for a person to check; exits 1 on any hit.

- [ ] **Step 1: Write the failing tests** with a throwaway repo made in the test (term `examplecorp.test` and `EXC`): a file, a commit message, an author email and a `.docx` containing the term are all found by `scan`; after `rewrite` the scan exits 0; author emails become the given no-reply address; a PNG is listed as "check by eye"; the temp files are gone after the run; the terms never appear in stdout or any file left behind.
- [ ] **Step 2: Run** `node --test scripts/history/history.test.mjs`. Expected: FAIL (skip with a clear message if `git filter-repo` is not installed; the README says how to install it: `pip install git-filter-repo`).
- [ ] **Step 3: Implement** both scripts.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(release): history rewrite and scan tools that never store the terms`.

### Part A finish
- [ ] Run the full server suite once, the web tests and build, and the a11y audit; open the PR; CI green; merge after the Product Owner's yes.

---

## Part B: the release run

Each task ends by updating `docs/release/v0.1-acceptance.md` (and the named results file) and committing. Product Owner steps are marked **PO**.

### Task 11: `sawitclean` and rc.1
- [ ] **PO:** create an SSH signing key (Claude gives `ssh-keygen -t ed25519 -C kainow-release -f <path>` and the git config lines); commit its public line to `release/release-signers` on `main`.
- [ ] **PO:** create the empty repository `NgohCH/sawitclean`.
- [ ] Fresh clone of `main` into a new folder; Claude starts `rewrite.mjs` then `scan.mjs` in a terminal tab and the **PO** types the domain and short form at each tool's hidden prompt (never in chat, never piped); check the listed images by eye (screenshots in `docs/`); scan must exit 0.
- [ ] **PO yes:** push `main` to `sawitclean`, make it public (unannounced); point the working checkout's `origin` at `sawitclean`.
- [ ] Run `node scripts/release.mjs 0.1.0-rc.1`; the GitHub release is marked pre-release. CI green on `sawitclean`.

### Task 12: Load test in containers
- [ ] Choose the recommended VM size from the 10b load-test parameters (start at 4 vCPU / 8 GB); cap Docker (WSL `.wslconfig` limits) to it; run `npm run load-test` against the containerised stack; write `docs/release/load-test-containers-<date>.md`; set the recommended size in `INSTALL.md`; if p95 aims are missed, record them in known issues.

### Task 13: Clean installs from rc.1
- [ ] **PO yes:** Claude creates two Hyper-V VMs on the PO's PC (Ubuntu LTS; Windows with nested virtualisation enabled) and follows only `INSTALL.md` from the `v0.1.0-rc.1` tag, through setup, a trial project, and going live in place; every deviation is fixed in `INSTALL.md` or the code (fixes go into rc.2). Results in `docs/release/install-checks.md`.

### Task 14: Accessibility audit
- [ ] Automated audit on rc.1 (all pages, schemes, widths). Manual keyboard, zoom 200%/400%, reflow at 320 px, text spacing, responsive. **PO yes:** Claude drives NVDA on the PO's PC through the journeys in `wcag-2.2-audit.md`. Each failure fixed (rc.2) or listed for the PO to accept as a documented limitation.

### Task 15: Assessment runs
- [ ] **PO + reviewer:** agree the expected items for SYN-01 to SYN-12+ (Claude prepares `make-review.mjs` sheets); set `status` to "Agreed <date> by two reviewers".
- [ ] **PO:** provide `OPENAI_API_KEY` in the shell; run `assess-extraction` on the whole set, then `run.mjs --from`; commit outputs and `report.md` to `docs/release/assessment-<date>/`. A threshold miss: fix if possible (then rerun every input and note the set is no longer unseen) or list the capability as failed in known issues with the PO's agreement.

### Task 16: Newcomer test and reviewer time
- [ ] **PO:** arrange one newcomer and the reviewer; run the protocol on rc.1 or rc.2; record; status Partly assessed (D127).

### Task 17: Real-provider probes
- [ ] **PO keys/tenant:** run `probe-minutes`, `probe-assist`, `probe-ai --provider anthropic <model>`, `probe-storage`, and a real email from an installation; record in `docs/release/probes-<date>.md`; fix or list what fails.

### Task 18: rc.2 and the update check
- [ ] Merge the fixes from Tasks 12–17; `release.mjs 0.1.0-rc.2`; on both VMs update rc.1 → rc.2 through the updater; check data and go-live state kept; re-run the checks the fixes touched.

### Task 19: v0.1.0
- [ ] **PO:** create the feedback email address; set it in `release-info.ts`.
- [ ] `release.mjs 0.1.0` (refuses without the email). On the Linux VM a clean install of v0.1.0; on the Windows VM the update from rc.2 to v0.1.0.
- [ ] Make the v0.1.0 reference dump with `make-upgrade-reference` from a v0.1.0 install; replace `tests/upgrade/reference.sql.gz`; README no longer says stand-in.
- [ ] Complete `v0.1-acceptance.md`; check the exit criteria in spec section 6.
- [ ] **PO yes:** announce; make `NgohCH/kainow` private. (Issues and the protection of `main` on `sawitclean` are set at rc.1, Task 11 step 5 of the runbook, with "include administrators" off so the release script can push the release commit.)
