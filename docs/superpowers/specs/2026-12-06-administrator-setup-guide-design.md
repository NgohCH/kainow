# The Administrator's setup guide (D173) — design

*6 December 2026. Status: draft for the Product Owner's approval. Decision number D173 (D172 is the Project Manager's project setup guide); check the register again when this is written into it.*

## Intent

Kainow is heading for its v0.1 test release. Today the first Enterprise Administrator finishes **Set up your organisation**, lands on Projects, and has to piece together what comes next from three places: `PREFLIGHT.md` (on paper, for whoever installs Kainow), the go-live checklist (Settings › Go-live checklist) and the Operations page. Server work (keys, the database account, backups, the crontab, the updater) is invisible in Kainow until something warns.

The **Setup guide** is one page in Kainow that walks the Administrator from **Finish setup** to go-live: what is done, what is next, where to do it, and, for the server work, what to ask whoever installed Kainow and whether Kainow can already see it done. It follows the same four stages as `PREFLIGHT.md`, so the paper list and the screen read the same.

## Goals

- After **Finish setup**, the Administrator lands on the Setup guide, not on Projects.
- Every line shows its state from live data: **Done**, **Not done**, **Skipped** (optional lines), **You confirm** (lines only a person can know), with a plain explanation and one place to act.
- The 14-day first-backup countdown (D171) is at the top until a backup succeeds.
- Lines Kainow can check are never ticked by hand; the guide reuses the go-live checklist's conditions, its confirmed steps and the Operations readings. Nothing is checked twice in two different ways.
- Leaving and coming back needs nothing: the state is worked out afresh on every read.
- Accessible to the same standard as the rest of Kainow (`docs/release/wcag-2.2-audit.md`).

## Non-goals

- No forms inside the guide for work that already has a page (Administrators, recovery custodian, email, calendar, AI, storage, sign-in). The guide opens those pages (PO decision).
- No new go-live steps. The go-live checklist's 14 steps, its count and its closing rule are unchanged; it stays the formal record.
- Not a guide for whoever installs the server: `INSTALL.md` and `PREFLIGHT.md` keep that. The guide names the section; it does not repeat commands.
- No guide for Project Managers (that is D172).

## Anti-goals

- A line shown as **Done** when it is not. Where Kainow cannot see the result, the line says **You confirm**, never **Done** by itself.
- A second set of ticks that can disagree with the go-live checklist. A confirmed go-live step (mailbox, recovery, test email, calendar) is ticked on the checklist only; the guide shows that tick and links there.
- Any secret, path, key or connection string on the page. The server sends states and words only, as Operations does.

## Approaches considered

1. **A new server summary, `GET /setup-guide`** (chosen by the PO). One service works out every line from the go-live checklist's `conditions()` and step ticks, the Operations readings, the AI settings and a small new table for the two lines only a person can confirm. The web page shows what it returns. Costs a little server code and tests; keeps the logic in one place with the checklist's access rules and protective-mode handling, and records confirmations.
2. **Browser only.** The page fetches `/go-live`, `/operations` and the Settings summary and combines them. No server change, but the logic lives in the browser across three replies, and the two person-only lines could not be recorded. Rejected.
3. **Add the new lines to the go-live checklist.** Rejected: it changes the meaning of a closed checklist and its fixed 14-step count.

## Decisions made with the PO

- **Where it lives:** its own page, `#/setup-guide`, opened right after **Finish setup**, and reachable from the side menu until the go-live checklist closes.
- **In-Kainow lines open the existing pages**, which then show a **Back to the setup guide** link.
- **Built as a server summary** (approach 1).

## What the Administrator sees

```
Setup guide
From "Finish setup" to go-live. Kainow checks most lines itself; ...
┌ First backup due by 20 December 2026 (14 days left). Updates are refused until a backup succeeds. ┐
Progress: 6 of 16 lines done

A. Install day: on the server            (ask whoever installed Kainow)
   ✓ Done        Kainow runs on its own limited database account     INSTALL.md, The database accounts
   ✗ Not done    The protected key is installed on api and worker     INSTALL.md, Protected key
   ? You confirm Recovery copies of both keys are with the custodian  [Confirm]
B. Within 14 days: backups and updates
   ✗ First backup succeeded            ✗ Daily schedule running
   ✗ Restore drill passed              ✗ Updater ran in the last 24 hours
C. In Kainow: you do these
   ✓ Organisation registered            ✗ Second Administrator          [Open Administrators]
   ✗ Recovery custodian + dry-run       ✗ Microsoft 365 sender mailbox
   ✗ Test email arrived                 ✗ Working weekdays and holidays
   ✗ AI: an approved model and spending limits
   – Optional: Microsoft sign-in · Logos · Storage
D. Before go-live
   ✗ A real department · Real users · First real project   [Open the go-live checklist]
   ? You confirm HTTPS works and the network is signed off   [Confirm]
```

Each line is a list item with: its state as a word (colour only supports it), one sentence on why it matters, and one action: **Open <page>** (link with `?from=setup-guide`), the `INSTALL.md` section name as text (server lines), **Mark done on the go-live checklist** (link) for the checklist's confirmed steps, or **Confirm** / **Withdraw** for the guide's own two lines.

When the go-live checklist closes, the page says only **Kainow is live** with the closing date, and links to the go-live checklist (the formal record) and Operations (what holds now). It keeps no lines and no stored snapshot: lines worked out live after go-live could flip back and contradict "live", and the checklist is already the record. The side menu entry is removed; the page stays reachable from the Settings hub and by address. *(Builder's call, after the review.)*

## The lines and where each state comes from

All "auto" sources already exist; the guide calls them, it does not re-implement them.

| # | Stage | Line | Kind | Done when | Acts at |
|---|---|---|---|---|---|
| 1 | A | Kainow runs on its own limited database account | auto | `conditions().database_account` | INSTALL.md, The database accounts |
| 2 | A | The protected key is installed on api and worker | auto | `conditions().protected_key` | INSTALL.md, Protected key |
| 3 | A | Recovery copies of the protected key and the backup key are with the recovery custodian, apart from the server, the backups and each other | guide-confirm | a row in the new table | Confirm on the guide |
| 4 | B | The first backup succeeded (shows the D171 countdown while not done) | auto | any backup run with outcome succeeded | INSTALL.md, Backups steps 1–3 |
| 5 | B | The daily schedule is running | auto | backup status `healthy` (a successful backup within 24 hours) **and** no storage location `unknown` (the storage check is in the same crontab) | INSTALL.md, Backups step 4 |
| 6 | B | A restore drill passed | auto | `conditions().backups` (the go-live backups step) | INSTALL.md, Backups step 6 |
| 7 | B | The updater ran in the last 24 hours | auto | `conditions().updates` | INSTALL.md, Updates |
| 8 | C | Organisation registered | auto | `conditions().organisation` | Organisation |
| 9 | C | A second Enterprise Administrator | auto | `conditions().second_admin` | Administrators (`#/people`) |
| 10 | C | Recovery custodian recorded and `recover-admin --dry-run` tested | checklist-confirm | go-live step `recovery` ticked; the line also says when the custodian is recorded but the step is not yet ticked | Organisation; tick on the go-live checklist |
| 11 | C | Microsoft 365 sender mailbox with an auto-reply | checklist-confirm | go-live step `mailbox` ticked | INSTALL.md, Microsoft 365 email; tick on the checklist |
| 12 | C | A test email arrived | checklist-confirm | go-live step `test_email` ticked | Email delivery (`#/deliveries`); tick on the checklist |
| 13 | C | Working weekdays and this year's holidays | checklist-confirm | go-live step `calendar` ticked | Reminders and email (`#/notifications-settings`); tick on the checklist |
| 14 | C | AI: at least one approved model and the spending limits saved | auto | an approved model exists **and** the `ai_spend_settings` row exists | AI (`#/ai`) |
| 15 | C | Microsoft sign-in (optional) | optional | go-live step `signin` done or skipped | Sign-in |
| 16 | C | Logos (optional) | optional | go-live step `logos` done or skipped | Organisation |
| 17 | C | Storage (optional) | optional | go-live step `storage` done or skipped | Storage |
| 18 | D | A real department, real users and the first real project | auto | go-live steps `department`, `users`, `project` all done; the line names which are missing | Go-live checklist |
| 19 | D | HTTPS works at the address people use, and the firewall and network are signed off by whoever is responsible | guide-confirm | a row in the new table | Confirm on the guide |

There are 19 lines; line 18 is one line that names whichever of department, users and project is missing. Progress counts the 16 lines that are not optional. Optional lines count as settled when done or skipped, and are shown apart.

Line 14 (AI) counts towards the guide's progress, because without limits every AI request is refused and a new Administrator should know. It says plainly that it does **not** hold up go-live, matching the go-live checklist, where AI is information only. So the checklist can close while the guide still shows AI not done; the guide then shows only "Kainow is live" (above). *(Builder's call, after the review.)*

Line 4's countdown uses `firstBackupDue()` (D171): the banner shows the due date and days left while no backup has succeeded, and turns into the overdue wording from day 14. It is the same text the Operations page uses (`firstBackupDueText`).

## The guide's own confirmations (lines 3 and 19)

A new table, `setup_guide_confirmations (key text primary key, confirmed_by uuid references users, confirmed_at timestamptz, note text)`, keys `key_copies` and `https`. **Confirm** takes an optional note (up to 200 characters, refused if it looks like a secret, the same rule as go-live notes). **Withdraw** removes the row. Both are written to the audit trail with who, when, and the note. The line then shows "Confirmed by <name> on <date>". These lines never hold up the go-live checklist (they are not closing requirements); they are in the guide so they are not forgotten.

## Server

- `GET /setup-guide`: Active Enterprise Administrators only (404 otherwise, as `/go-live`). Returns `{ closedAt, firstBackup: { phase, dueBy, daysLeft } | null, lines: [{ key, stage, kind, done, skipped, text, explanation, link, linkText, confirmedBy?, confirmedAt?, note?, missing? }] }`. Reads only; it runs `refreshChecklist` first in the same way `GoLiveService.view` does (skipped in protective read-only mode).
- `POST /setup-guide/confirmations/:key` with `{ note? }`, and `POST /setup-guide/confirmations/:key/withdraw`. Refused once the go-live checklist is closed, and in protective read-only mode as every other change is.
- Line definitions (text, explanation, link, kind, stage) are one constant list in `app/src/golive/setup-guide.ts`, next to `checklist.ts`, so wording sits in one place.
- Migration `0064_setup_guide.sql` (0063 is taken by D172; renumber if another lands first).

## Web

- `#/setup-guide` page, `SetupGuide.tsx`, with pure helpers and tests in `setupGuide.ts`.
- **Finish setup** (`Onboarding`) goes to `#/setup-guide` instead of `#/`.
- Side menu: **Setup guide** for Administrators while the go-live checklist is open.
- Projects page: the existing go-live banner gains a link **Open the setup guide**.
- **Back to the setup guide:** any Administrator page opened with `?from=setup-guide` shows that link at the top of its main area. One small shared component, placed once in the shell, not in each page.
- Settings hub: a link to the Setup guide in the **Running Kainow** group.

## Accessibility

One `main` landmark and one `h1`; each stage an `h2` section; lines in an ordered list; state as a word, never colour alone; the countdown as text inside the page (not a live region that repeats). After **Confirm** or **Withdraw**, focus moves to that line and a polite status says what happened, as on the go-live checklist. Every link names its line for screen readers ("Open Administrators, for: A second Enterprise Administrator").

## Documents

- User guide: the Administrator quick start (`quick-start-administrator.md`, section 2) and `24-administrators.md` describe the Setup guide; a screenshot if the guide build has one for the go-live checklist. Rebuild the PDF (`docs/user-guide/build`: `npm run check`, `npm run pdf`).
- `PREFLIGHT.md`: one line at the top of stages C and D saying the Setup guide in Kainow shows these lines live.
- Decision register: D173. CHANGELOG entry.

## Dependencies and constraints

- Needs PR 65 (D171, `firstBackupDue`, `firstBackupDueText`) in main. The branch is based on main; if PR 65 is not merged when building starts, merge main in once it is.
- No real organisation name or domain anywhere: example.org and dummy names in tests and screenshots.
- One test process per database; the port is agreed before running server tests.

## Left to the builder

- Exact wording of explanations, within the style of the go-live checklist.
- How `firstBackup` and the Operations readings are fetched: reuse `OperationsService` methods or the underlying `status.ts` functions, whichever avoids loading the whole Operations view.
- Whether the Settings hub link is a box with a state or a plain link.
