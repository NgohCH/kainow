# Kainow V1.0 — Second independent review, SP01–SP10 (22 Nov 2026)

> **Status on 1 December 2026 (v0.1 hardening, branch `TheLord/v01-hardening-3337f2`).**
> PRs #19, #20, #21 and #24 and fixes M1–M4 (PR #26) were merged earlier. In the v0.1 hardening:
> - **M5 done:** share grants run four at a time after the sequential revokes; a 429 stops new grants (`app/src/outputs/sharing.ts`, `bounded.ts`). Mock: p95 7.0 s → 1.78 s. Real-tenant measurement still open.
> - **M6 done, one part left:** defects 1–4 and 6–8 fixed (`app/src/ops/*`, migration 0052). Defect 5 is fixed for restore (streamed hashing); the backup's copy path still holds each file in memory, because the storage connector's download returns a whole buffer.
> - **M7 done:** the update gate in `app/src/db/update-gate.ts`, used by `migrate-cli`; INSTALL.md "Updating by hand".
> - **M8 done:** worker heartbeat (0052), checks in `app/src/ops/monitor.ts`, Operations page Health box, `GET /admin/health`.
> - **M9 not done:** a repository setting for the owner.
> - **M10 done:** `npm audit` in CI, `.github/workflows/security.yml` (CodeQL, gitleaks, Trivy), `.github/dependabot.yml`, actions pinned by commit.
> - **M11 done (code part):** the `proxy` compose profile (`proxy/`, INSTALL.md "HTTPS with the proxy profile"). The network design still needs sign-off.
> - **M12 done:** README "Where things stand".

**Baseline:** `main` at `94b592f` (same as the external audit), plus open PRs #19, #20, #21 and #24.
**Method:** I checked each audit finding in the source, read the diffs of the fix PRs, test-merged each PR locally against `main`, and had a separate reviewer go through PR #24 (13.5k lines). I did **not** run the database test suite: Docker was not running on the review machine.
**Verdict:** SP11 is still to be built, so go-live is out of scope. Inside SP01–SP10, every code-level P0 can be cleared with the change set in §4. The P1 items that need a real tenant, real infrastructure or people (K-05, K-08, K-13–K-15) stay open.

## 1. Corrections to the external audit

| Point | Correction |
|---|---|
| PR #24 (SP10a operations) is not mentioned | PR #24 is open and covers most of G06/K-06: encrypted backups (AES-256-GCM, chunked), 30-day rotation, restore drill, 24h RPO / 4h RTO tracking, disk-floor protective mode and an Operations page. It does **not** cover K-05 (ingress) or K-07 (update gate), and K-11 only in part. See §3. |
| #19 is listed as conflicting | A local test merge of #19 into `main` is clean; GitHub's "conflicting" flag looks stale. #20 does conflict (`notes.service.ts`). #21 merges cleanly. |
| Release order | The fix PRs interact with each other: #19 and #24 overlap in `worker/main.ts` and in the go-live tests (see §3). |

## 2. Audit findings re-verified on `main` (all confirmed)

| ID | Finding | Evidence on `main` | Fixed by |
|---|---|---|---|
| G01 | The checklist closes as soon as 3 auto steps are done | `golive/checklist.ts:45,107` | #19 ✔ |
| G02 | Sign-in codes are logged in production; `.env.example` turns logging on | `config.ts:93`, `.env.example:19`, `auth/code-senders.ts:34,38` | #19 ✔ (amend, M1b) |
| G03 | No per-IP or overall sign-in limit | no limiter in `auth/` | #19 ✔ (amend, M1c) |
| G04 | `main` is not protected | GitHub API `protected: false` | repository setting (M9) |
| G05 | The protected key is optional in production | `quarantine/protected-key.module.ts:8`, `worker/main.ts:39` | #19 **partly**: opt-in only (M1a) |
| G06 | Compose has no HTTPS, no backup service, auto-migrate, and `/health` only runs `SELECT 1` | `compose.yaml:41-44,70`; `health.controller.ts:16` | #24 partly; M6–M8 |
| F01 | Notes: the access check runs before parsing and is not repeated at write time | `notes.controller.ts:79,89,105,115` | #20 ✔ (amend, M2) |
| F02 | Email: eligibility is not checked again just before send | `email/dispatcher.ts` `attempt()` | #21 ✔ |

## 3. Review of the remediation PRs

### PR #19 — G01, G02, G03, G05 (approve once amended)
Strengths: `CLOSING_KEYS` is built from every step that isn't optional, and a lapsed automatic tick is withdrawn under the checklist lock. The `X-Forwarded-For` hop counting is right: it takes the entry *n* from the right, so a client cannot spoof it. Unknown-address audit rows are sampled.
Issues:
1. **G05 is still fail-open by default.** `KAINOW_REQUIRE_PROTECTED_KEY` defaults to `false` in both `config.ts` and `compose.yaml`, so production starts without the key unless the operator remembers the flag.
2. **G02 can come back through `.env`.** Compose now reads `NODE_ENV` from `.env`. A server left on `NODE_ENV=development` and `LOG_SIGN_IN_CODES=true` logs codes again, and nothing ties log mode to a local-only address.
3. **The limiter can be used to lock people out.** Once 10,000 distinct addresses are tracked in a minute, every *new* address is refused. IPv6 gives an attacker many addresses cheaply (a single /64), so they can fill the table and block real users for the rest of that minute. The overall cap (120 code requests a minute) is also a lock-out lever for everyone. Neither is a confidentiality issue, but both should be narrowed.
4. The limits are held in memory for each process. That is documented, and acceptable for a single `api` replica.

### PR #20 — F01 (approve once rebased and amended)
The check is repeated inside the write transaction under the project lock, before the source row lock, which matches the project-wide lock order. The tests cover revocation and closure for upload, paste and new version, and the reviewer set is recomputed. Issue: `reauthorise` is **optional**, so any new caller of `createSource` or `addVersion` silently skips the check. It also needs a rebase, because it conflicts in `notes.service.ts`.

### PR #21 — F02 (approve)
`screenOut()` is shared by claim time and send time, and the send-time check takes a row lock in one short transaction. A cancelled row is now counted. The cost is one extra eligibility query per email, which is fine at 30 emails a minute.

### PR #24 — SP10a operations (needs changes before merge)
Clean: no shell injection (spawn with an argument array), the DB password is not in argv, a set name cannot leave the backup folder, restore refuses a database that is not empty and runs as a single transaction, and a failure to read the protective state fails closed.
Confirmed defects:
1. **The docs promise a gate that doesn't exist.** `INSTALL.md` §5 says *"updates are refused until a successful backup younger than 24 hours exists"*, but `migrate` still runs on every `up`, and `status.ts` leaves the gate to "10b".
2. **One failed source file throws away the whole database backup** (`ops/backup.ts:437-442`). The set becomes `-incomplete` and drill/restore skip it, so a SharePoint outage also breaks the database RPO.
3. **Restore sizes its free-space check from the compressed, encrypted dump** (`restore.ts:192`). The restored database is several times larger than that.
4. **Protective mode can flap.** It is entered below the floor and resume is allowed at the floor itself (`resume.ts:62` against `storage-check.ts:198`), so a disk sitting near the floor can switch every 5 minutes, with an urgent notice each time.
5. **Each source file is held whole in memory while it is checked** (`source-files.ts:530-548`).
6. **The drill restores into the live cluster using the superuser from `DATABASE_URL`.** A planted dump would run as superuser on the production cluster.
7. **Protective mode depends only on host cron.** If cron is missing, nothing enters the mode.
8. **Merge interaction with #19:** the `worker/main.ts` imports conflict, and #19's go-live tests tick `backups` by hand, which #24 turns into a 409. The `ops` service is also not given `KAINOW_REQUIRE_PROTECTED_KEY`.

## 4. Proposed modifications (to clear SP01–SP10 blockers)

| # | Change | Clears | Size |
|---|---|---|---|
| **M1** | **Amend #19:** (a) in `config.ts`, make the protected key *required by default when `NODE_ENV=production`*; an explicit `KAINOW_REQUIRE_PROTECTED_KEY=false` opts out and logs a startup warning. Change the compose default to empty. (b) Allow the `log` provider only when `APP_URL`'s host is a loopback address, whatever `NODE_ENV` says. (c) In `clientAddress`/`WindowLimiter`, bucket IPv6 by /64; when the tracked-address cap is reached, count new addresses against one shared overflow bucket instead of refusing them outright. The existing per-account lockout (`auth.service.ts:119-157`) stays the main guard against code guessing. | G02, G03, G05 | S |
| **M2** | **Amend #20:** rebase it onto `main`, and make `reauthorise` a *required* parameter of `createSource` and `addVersion`, so the type checker forces every future caller to provide it. | F01 | S |
| **M3** | **Merge #21** as it is. | F02 | — |
| **M4** | **New fix, SP09 download** (`outputs/output-files.service.ts:86-111`): after the bytes come back from Graph, run `this.outputs.visible(user, projectId, outputId)` again before returning them, so a reader whose access is removed during a slow download gets a 404. Add an HTTP test with the connector held. | Audit "investigate" item, K-10 | S |
| **M5** | **New, SP09 share speed** (`outputs/sharing.ts:248-263`): keep every revoke first and sequential; then run grants with a bounded concurrency of 4, sharing the one `listPermissions` result already fetched. On HTTP 429, stop starting new grants and leave the rest to the existing retry. As an alternative, group new readers into one Graph `invite` call. Measure against the 5 s target on the mock, then on the tenant. | K-12 | M |
| **M6** | **Fix #24** defects 1–5 and 8: implement the gate (M7) so the INSTALL.md sentence becomes true; record a DB set whose source files fail as *succeeded-degraded* and keep it restorable; size the restore from the live `pg_database_size` stored in the manifest; resume only above floor + 2 GB; hash source files as a stream; pass the key requirement to `ops`; rewrite #19's go-live tests to use a seeded passed drill. Defects 6–7: the drill uses a least-privilege role, and the worker also reads the disk free space itself. | G06, K-06, K-11 | M |
| **M7** | **New, update gate (K-07):** `migrate-cli` refuses to apply *pending* migrations unless (i) a `pre_update` backup that succeeded and was verified exists and is less than 6 h old, and (ii) `KAINOW_APPROVE_UPDATE` equals the target migration level (an explicit act by the Administrator). A first install, with an empty database, is exempt. Each refusal is recorded in the audit and the step is listed in INSTALL.md. | K-07 | S–M |
| **M8** | **New, monitoring (K-11):** the worker writes a heartbeat row each minute. The Operations page, plus an urgent notice to Enterprise Administrators, covers: a stale heartbeat (> 5 min), the oldest unsent email (> 30 min), uncertain sends, Graph failures and revoke failures over 24 h, and the oldest queued job. Public `/health` stays minimal (no internals), and an authenticated `/admin/health` gives the detail. | K-11 | M |
| **M9** | **Repository settings (owner action, K-04):** protect `main` with required PRs, required CI and no force-push or deletion. **Note:** the planned go-live rewrite of old history needs a force-push. Either do the rewrite first, or lift protection for that one operation and record it. As a single maintainer you cannot have truly *independent* approval: set required reviews to 0 and use an external reviewer per release, or accept and record that. | G04 | owner |
| **M10** | **CI hardening (K-09):** add `npm audit --omit=dev --audit-level=high` to both jobs, a CodeQL workflow (javascript-typescript), gitleaks secret scanning, a Trivy scan of the `app` image, and a `dependabot.yml` for npm and GitHub Actions. Pin actions by SHA. | K-09 | S |
| **M11** | **Optional ingress profile (K-05, partial):** add a `proxy` compose profile with Caddy (automatic HTTPS, rate limit on `/auth/*`, removal of any client-sent `X-Forwarded-For`), set `TRUST_PROXY=1`, and keep the API on `127.0.0.1`. The real firewall and network design still needs infrastructure sign-off. | K-05 (code part) | M |
| **M12** | **README status (K-16):** for each SP, separate "implemented" from "verified", and list the open live-tenant and operations checks. | K-16 | S |

**Not changed (no measured need):** the `handlerBlock` loop in `dashboards/personal.service.ts:277` is already memoised per (project, kind). Leave it unless profiling at 200 users / 10 concurrent shows it matters (K-13).

### Suggested merge order
1. **M9** (protect `main`, after deciding on the history rewrite) and **M10** (CI scans), so everything after this is gated.
2. **#21** → **#20 + M2** → **#19 + M1**. After each merge, run CI on the combined SHA.
3. **M4**, **M5**.
4. Rebase **#24**, then **M6 + M7** → merge, then **M8**, **M11**, **M12**.

## 5. Still open after this change set (cannot be cleared in code)
- **K-08:** a probe of a real Microsoft tenant (`npm run probe-storage`) with synthetic data.
- **K-05:** the firewall and network topology, signed off; external scans.
- **K-06:** a restore rehearsal on a *fresh host* (PR #24's drill uses the same cluster).
- **K-10:** the full adversarial matrix across modules. M2 and M4 add the missing notes and download cases.
- **K-13 load, K-14 AI multilingual evaluation, K-15 browser, keyboard and 375 px checks of the #23 UI.**
- **SP11.**
