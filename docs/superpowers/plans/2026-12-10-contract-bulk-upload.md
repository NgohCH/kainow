# Contract Bulk Upload and Review Date Reminders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A contract handler uploads an Excel file of contracts and obligations, sees every row checked, saves the ready ones and can undo it; and a contract's Review date sends reminders.

**Architecture:** The contract rules move out of `ContractsService` into plain functions (`fields.ts`, `steps.ts`) that the form, the upload and the daily job all call. The upload is a new folder, `app/src/contracts/upload/`: a template writer, a pure row checker, and a service that previews, saves in one transaction and undoes. The Review date works through a Review obligation made by Kainow, like the Renewal decision.

**Tech Stack:** NestJS/TypeScript, PostgreSQL, `exceljs` (already used by the task import), React 19/Vite, `node:test`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-10-contract-bulk-upload-design.md` (called "the design" below). Read it before any task. It builds on `docs/superpowers/specs/2026-12-05-contract-register-design.md`.

## Global Constraints

- **Numbers:** expected D185 (upload), D186 (Review date reminders), C139 (file limits), migration 0066. Before Task 2, run `git fetch` and check `origin/main` and every open PR branch; take the next free numbers and use them throughout.
- **Never** a real organisation name or domain anywhere; tests use `example.org`, "Vendor A", "Partner B".
- **Existing behaviour holds.** The existing tests in `app/src/contracts` and `app/src/imports` pass unchanged, except where a step here names the assertion it changes.
- **Contract rules live once**, in `fields.ts` and `steps.ts`. The upload never has its own INSERT into `contracts`, `contract_terms` or `contract_obligations`.
- **Access:** register Off, external partners and inactive accounts get 404. A person without Handle on any category gets 403, "Only a handler of this category can do this." Rights are read inside the saving transaction.
- **Limits:** .xlsx only; 2 MB; 500 contracts; 2,000 obligations; undo for 7 days.
- **Dates** are `YYYY-MM-DD` strings and calendar days in UTC+8 (`todayUtc8`). Text dates in any other form are refused.
- **Never logged or audited:** a title, name, value, address or file name. Audit detail holds counts and ids.
- **Wording** quoted in the design or here is used word for word. Plain English on screen, and state is never shown by colour alone.
- **Web:** colours and sizes only from `styles.css` tokens; existing `Button`, `Box`, `DataTable`, `Notice`, `DateField`, `PageHeader`.
- **Migrations:** one new file; never edit an existing one.
- **Test database:** your own, `kainow_test_upload`, on the `kainow-testdb` container. Never another session's. One test process at a time.

**Running server tests** (from `app/`, in Git Bash):

```bash
export KAINOW_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/kainow_test_upload KAINOW_TEST_PG_DOCKER=kainow-testdb
docker exec kainow-testdb psql -U postgres -d kainow_test_upload -qc "DROP SCHEMA IF EXISTS pgboss CASCADE;"
npx tsc -p tsconfig.json && node --test --test-concurrency=1 dist/contracts/<file>.test.js
```

**Running web tests:** `cd app/web && npm test && npm run build`

## Review Focus

1. **Excel amounts from formulas** arrive as `1234.5600000000002`; a person expects 1,234.56, while a real third decimal (`10.005`) must still be refused. Pinned in Task 5.
2. **The same email in different capitals or with spaces** (` Ada@Example.org `); a person expects it to match. Pinned in Task 5.
3. **The day changes between preview and save** (checked at 23:59, saved at 00:01), so a contract would now come in as Expired; a person expects to be told to check again. Pinned in Task 6.
4. **Double-clicking Save, or a retry after a lost reply;** a person expects one set of contracts. Pinned in Task 6.
5. **A register with contracts whose Review dates passed long ago** gets this upgrade; a person expects one Review due today for each, not a backlog. Pinned in Task 3.

## File structure

| File | Responsibility |
|---|---|
| `app/src/contracts/fields.ts` (new) | Reading and checking a contract's and an obligation's fields, returning every problem |
| `app/src/contracts/steps.ts` (new) | Writing steps inside a transaction: insert, sign, add obligation, renew up to today, expire, review |
| `app/src/contracts/contracts.service.ts` | Access, locking and the form's routes; calls the two files above |
| `app/src/contracts/daily.ts` | Reminders; calls `steps.ts` for renewals, expiry and missing Reviews |
| `app/src/imports/sheets.ts` (new) | Reading named sheets of a verified .xlsx into rows |
| `app/src/contracts/upload/columns.ts` (new) | The two sheets' headings, choices and guidance; shared by template, reader and "rows to fix" |
| `app/src/contracts/upload/workbook.ts` (new) | Writing the template and the "rows to fix" file |
| `app/src/contracts/upload/check.ts` (new) | Pure: raw rows in, checked contracts out |
| `app/src/contracts/upload/upload.service.ts`, `upload.controller.ts` (new) | Preview, fixes, save, recent uploads, undo |
| `app/migrations/0066_contract_uploads.sql` (new) | Uploads table, `upload_id`, "before" term, Reference index |
| `app/web/src/contractUploads.ts`, `app/web/src/views/ContractUpload.tsx` (new) | Types and wording; the upload page |

---

### Task 1: Contract rules in one place (no change in behaviour)

**Files:**
- Create: `app/src/contracts/fields.ts`, `app/src/contracts/steps.ts`, `app/src/contracts/fields.test.ts`
- Modify: `app/src/contracts/contracts.service.ts`, `app/src/contracts/daily.ts`

**Interfaces:**
- Consumes: `writeContractEvent`, `makeRenewalDecision`, `currentTermStart` from `events.ts`; `renewedEnd`, `addDays`, `readRepeat` from `rules.ts`.
- Produces, in `fields.ts`:
  - `ContractFields`, `ObligationFields`, `TERM_KINDS`, `RENEWALS`, `TYPES` (moved, unchanged)
  - `type Problem = { field: string; message: string }`
  - `checkContractFields(src: Record<string, unknown>, base: Partial<ContractFields>): { fields: ContractFields } | { problems: Problem[] }`
  - `checkObligationFields(src: Record<string, unknown>, base: Partial<ObligationFields>): { fields: ObligationFields } | { problems: Problem[] }`
  - `readContract` and `readObligation`: as today, throwing `BadRequestException` with the **first** problem
- Produces, in `steps.ts` (each inside the caller's transaction, `at: Date`):
  - `insertContract(c: PoolClient, at: Date, actorId: string, f: ContractFields): Promise<{ id: string; number: number }>`: a Draft and its `created` event
  - `insertObligation(c: PoolClient, at: Date, actorId: string, contractId: string, f: ObligationFields): Promise<string>`
  - `signContract(c: PoolClient, at: Date, actorId: string, row: SignSource, signedOn: string): Promise<'active' | 'pending_conditions'>`, where `SignSource = RenewalDecisionSource & Pick<ContractFields, 'startOn' | 'valueAmount' | 'valueCurrency' | 'documentRef' | 'conditional'>`
  - `renewUpToToday(c: PoolClient, at: Date, today: string, k: RenewalDecisionSource & { termNo: number }): Promise<{ endOn: string; termNo: number }>`
  - `expireContract(c: PoolClient, at: Date, k: { id: string; status: string; endOn: string }): Promise<void>`: status, event and cancelled Renewal decision, **no notice**

- [ ] **Step 1: Write the failing test** `fields.test.ts`:

```ts
test('every problem is returned, each with its field, in field order', () => {
  const r = checkContractFields({ termKind: 'fixed', startOn: '2026-04-01', endOn: '2026-03-01', title: '', counterparty: 'Vendor A', categoryId: ID, ownerId: ID, picId: ID, renewal: 'none' }, {});
  assert.ok('problems' in r);
  assert.deepEqual(r.problems, [
    { field: 'endOn', message: 'Give an end date on or after the start date.' },
    { field: 'title', message: 'Give a title (up to 200 characters).' },
  ]);
});
test('readContract throws the first problem, as before', () => {
  assert.throws(() => readContract({ termKind: 'x' }, {}), { message: 'Choose the term: fixed period, open-ended or one-off.' });
});
test('a credential in the notes is a problem of the notes field, not an exception');
test('an obligation with an amount on a deliverable reports the amount field');
```

  Write the last two in full, with the messages `refuseSecrets` and `readObligation` give today.
- [ ] **Step 2:** Compile and run it. Expected: FAIL, `fields` not found.
- [ ] **Step 3:** Move the reading code to `fields.ts` behind a collector that records each `BadRequestException` message against its field and goes on. Keep today's order of checks, so the first problem is today's message.
- [ ] **Step 4:** Move the writing code to `steps.ts`. `create`, `sign`, `addObligation` and the daily job's `statusChange` call it. The daily job still sends the Expired notice itself after `expireContract`.
- [ ] **Step 5:** Run every test in `dist/contracts/`. Expected: all PASS with no existing test file changed.
- [ ] **Step 6: Commit** `refactor(contracts): field checks and writing steps shared by the form and the daily job`

---

### Task 2: Migration, free References, signing without a date, "Effective date"

**Files:**
- Create: `app/migrations/0066_contract_uploads.sql`
- Modify: `app/src/contracts/contracts.service.ts`, `steps.ts`, `fields.ts`, `app/src/quarantine/registry.ts`, `app/web/src/contracts.ts`, `app/web/src/views/ContractForms.tsx`, `app/web/src/views/ContractPage.tsx`
- Test: `app/src/contracts/contracts.http.test.ts`, `app/web/src/contracts.test.ts`

**Interfaces:**
- Produces:
  - table `contract_uploads (id uuid PK, file_name text NOT NULL, contract_count int, obligation_count int, uploaded_by uuid → users, uploaded_at timestamptz, last_event_seq bigint, undone_by uuid, undone_at timestamptz, undo_reason text)`, with the length checks of 0062 and a check that the three undo columns are all set or all null
  - `contracts.upload_id uuid NULL REFERENCES contract_uploads (id)`, indexed
  - `contract_terms.kind` also allows `'before'`
  - `signContract(..., signedOn: string | null, opts?: { currentTermStart?: string })`
  - web `signedText(c: { signedOn: string | null; signed: boolean }): string`

- [ ] **Step 1: Write the failing server tests:**
  - `a withdrawn draft no longer reserves its reference`: create with `LV-1`, withdraw, create another with `lv-1` → 201. The withdrawn one still shows `LV-1`. A third with `LV-1` → 409, "Another contract already has this reference."
  - `mark signed with the date not known`: `POST /sign { dateNotKnown: true }` → 200, `active`, `signed_on` null, one term row. `{}` → 400, "Give the date it was signed." `{ signedOn: '2026-11-01', dateNotKnown: true }` → 400, "Give the signing date, or say it isn't known, not both."
- [ ] **Step 2:** Run them. Expected: FAIL (409 on the second create; 400 on the sign).
- [ ] **Step 3:** Write the migration. Replace index `contracts_reference` with the same one `WHERE reference IS NOT NULL AND status <> 'withdrawn'`. Register `contract_uploads.file_name` and `.undo_reason` as `ORG` in the quarantine registry.
- [ ] **Step 4:** Implement `dateNotKnown` in `sign`. With `currentTermStart` later than `startOn`, `signContract` writes term 1 (kind `before`, `startOn` to the day before, no value or document reference) and term 2 (kind `initial`, from `currentTermStart`), and sets `contracts.term_no = 2`; the Renewal decision is made for term 2.
- [ ] **Step 5: Write the failing web tests:** `signedText` gives the long date; "Signed, date not recorded" for signed without a date; "Not signed yet" otherwise, including a withdrawn draft. `signed` is true when the page has at least one term.
- [ ] **Step 6:** Implement the web side: a "Signing date not known" checkbox in `SignForm` that disables and clears the date. "Start date" becomes **Effective date** on the form and the page's "Starts" row (one-off keeps "Date"; "Starts 1 Mar 2027" in the status stays). Term kind `before` is labelled "Before Kainow". In `fields.ts`, "Give the start date." becomes "Give the effective date." and "Give an end date on or after the start date." becomes "Give an end date on or after the effective date."; update the assertions that quote them.
- [ ] **Step 7:** Run `dist/contracts/`, `dist/quarantine/`, `dist/db/` and the web tests and build. Expected: PASS.
- [ ] **Step 8: Commit** `feat(contracts): signing date not known, Effective date, withdrawn contracts free their reference`

---

### Task 3: The Review date sends reminders (D186)

**Files:**
- Modify: `app/src/contracts/events.ts`, `steps.ts`, `contracts.service.ts`, `daily.ts`, `app/web/src/contracts.ts`, `app/web/src/views/ContractForms.tsx`, `app/web/src/views/ContractPage.tsx`
- Test: `app/src/contracts/review.http.test.ts` (new), `app/src/contracts/daily.db.test.ts`

**Interfaces:**
- Produces, in `events.ts`:
  - `ensureReview(c: PoolClient, at: Date, k: { id: string; status: string; termKind: string; reviewOn: string | null; picId: string; termNo: number }, actorId: string | null, opts?: { dateChanged: boolean }): Promise<void>`: brings the Review into line with the contract, as below. Safe to call twice. It sets a due date only when it makes the Review or when `dateChanged` (an edit of the Review date); the daily run never moves an open Review, so one made "due today" does become overdue.
- **The rule it keeps:** an Active or Pending conditions, open-ended contract with a Review date has exactly one open review, which is an open obligation of type `review` that is `auto` or due on the Review date. Any other contract has no open `auto` review.
- Markers: an `auto` obligation is now either a `renewal_decision` or a `review`. Every existing query that means the Renewal decision gains `AND type = 'renewal_decision'` (`followRenewalDecision` twice, the daily job's cancel). Terminating still cancels both.

- [ ] **Step 1: Write the failing HTTP tests** (clock: 9 Nov 2026):
  - `signing an open-ended contract with a review date makes one Review`: due 2027-04-01, PIC the contract's, `auto`, title "Review"
  - `a review date already past is due today`: 2026-01-01 → due 2026-11-09
  - `a draft, a fixed period and a contract without a review date get none`
  - `a new review date moves it; clearing it or changing the term cancels it`
  - `done with a next review date`: `{ doneOn, nextReviewOn: '2028-04-01' }` → contract `review_on` 2028-04-01 and one new open Review due then
  - `done or waived without one`: `review_on` null, no open Review
  - `nextReviewOn today or earlier → 400`, "The next review date must be after today."; on any other obligation → 400, "Only a contract's review has a next review date."
  - `cancelling it clears the review date`
  - `its due date and repeat can't be edited`: 400, "Change the Review date on the contract instead."; its PIC and title can
  - `a person's own Review on that date counts`: no second one; done moves or clears the Review date in the same way. If it repeats and no next date is given, the Review date becomes the next occurrence's due date and no second obligation is made
  - `terminating cancels it`
  - each change of `review_on` made this way writes an `edited` event with the previous and next value
- [ ] **Step 2: Write the failing daily tests:**
  - `an existing contract with a review date gets its Review on the next run`, actor null; a second run adds nothing
  - `review dates long past: one Review due today, nothing sent that day, one overdue notice the next day`
  - `reminders go 30, 7 and 1 days before to the PIC and owner`
  - `an automatic renewal and an expiry leave other contracts' Reviews alone`
- [ ] **Step 3:** Run both files. Expected: FAIL, no Review made.
- [ ] **Step 4:** Implement `ensureReview` and call it from signing, from `update` when `termKind` or `reviewOn` changed, after a review is done, waived or cancelled, and per contract in the daily run before its obligations are read.
- [ ] **Step 5:** Web: Mark done and Waive show **Next review date (optional)** for the contract's review, with the hint "Leave empty if no further review is needed. No further review will be reminded." Its edit form hides the due date and repeat and says where to change them. The Review date field's hint: "Kainow reminds the PIC and owner before this date."
- [ ] **Step 6:** Run `dist/contracts/` and the web tests and build. Expected: PASS.
- [ ] **Step 7: Commit** `feat(contracts): the Review date sends reminders through a Review made by Kainow (D186)`

---

### Task 4: Named sheets, columns and the template

**Files:**
- Create: `app/src/imports/sheets.ts`, `app/src/imports/sheets.test.ts`, `app/src/contracts/upload/columns.ts`, `app/src/contracts/upload/workbook.ts`, `app/src/contracts/upload/workbook.test.ts`
- Modify: `app/src/imports/parse.ts` (export `cellText`, `RawRow`; no change in behaviour)

**Interfaces:**
- Consumes: `verifiedXlsx`, `cellText`, `MAX_IMPORT_BYTES`.
- Produces:
  - `interface SheetSpec { name: string; headings: readonly string[]; required: readonly string[]; optional?: boolean; ignored?: readonly string[]; maxRows: number; tooMany: string }`
  - `readSheets(file: { originalname: string; buffer: Buffer }, specs: readonly SheetSpec[]): Promise<{ sheets: Record<string, { rows: RawRow[]; notUsed: string[] }> } | { error: string }>`
  - `CONTRACT_HEADINGS`, `OBLIGATION_HEADINGS` (the columns of design 5.1 and 5.2, in that order), `CONTRACTS_SHEET`, `OBLIGATIONS_SHEET: SheetSpec`, `MAX_CONTRACTS = 500`, `MAX_OBLIGATIONS = 2000`
  - `TERM_WORDS`, `RENEWAL_WORDS`, `TYPE_WORDS`, `REPEAT_WORDS: Record<string, string>` from the sheet's words to the stored values. Words: Fixed period, Open-ended, One-off; None, Renews automatically, By decision; Payment, Stamp duty, Deliverable, Condition, Review, Renewal decision, Notice, Other; Every week, Every month, Every year
  - `buildUploadTemplate(lists: { categories: string[]; departments: string[]; currencies: string[] }): Promise<Buffer>`
  - `buildFixFile(contracts: FixRow[], obligations: FixRow[], lists): Promise<Buffer>`, `FixRow = { cells: Record<string, string>; toFix: string }`

- [ ] **Step 1: Write the failing reader tests:** sheets and headings found in any order and case, with or without "*"; `line` is the spreadsheet row; blank rows skipped and not counted; an Excel date reads as `2027-03-31`; a formula reads as its stored value; "Contrparty" comes back in `notUsed` and "To fix" doesn't; and these refusals:
  - `.csv` → "Choose an .xlsx file made from the template."
  - over 2 MB → "The file is larger than 2 MB."
  - no Contracts sheet → "The file has no sheet named Contracts. Use the template."
  - no Title heading → 'The Contracts sheet needs a "Title" heading.'
  - a heading twice → "The heading Title appears twice on the Contracts sheet."
  - 501 contracts → "The file has more than 500 contracts. Split it into smaller files."
  - 2,001 obligations → "The file has more than 2,000 obligations. Split it into smaller files."
  - the oversized and malformed files of `parse.test.ts` → the same refusals as there, without ".csv" advice
- [ ] **Step 2:** Run. Expected: FAIL, `sheets` not found. **Step 3:** Implement `readSheets`. Re-run: PASS, and `parse.test.js` still passes.
- [ ] **Step 4: Write the failing workbook tests:** the template has the sheets Contracts, Obligations, Lists and "How to fill it in", in that order; needed headings end with "*"; the first two hold headings only; Category's drop-down covers exactly the given categories; date columns use `yyyy-mm-dd`; reading the untouched template gives 0 contracts and no error. A cell `=1+1` given as text to `buildFixFile` comes back as that text, not a formula; a fix file read back gives the same rows.
- [ ] **Step 5:** Implement `columns.ts` and `workbook.ts`. The guidance sheet is written from the same column list, so the two can't drift apart. Date cells in the fix file are real dates when the value is a valid date. Run: PASS.
- [ ] **Step 6: Commit** `feat(contracts): upload template and reader for contracts and obligations`

---

### Task 5: Checking the rows

**Files:**
- Create: `app/src/contracts/upload/check.ts`, `app/src/contracts/upload/check.test.ts`

**Interfaces:**
- Consumes: Task 1's `checkContractFields`, `checkObligationFields`; Task 4's words and `RawRow`; `renewedEnd`, `noticeDeadline`, `renewalDecisionDue`, `daysBetween`.
- Produces:

```ts
export interface CheckContext {
  today: string;
  categories: Map<string, { id: string; name: string }>;   // lower-case name → active categories the person handles
  departments: Map<string, { id: string; name: string }>;  // lower-case name → active departments
  currencies: string[];                                     // enabled
  people: Map<string, { id: string; name: string }>;        // lower-case email → active people of the organisation
  takenReferences: Set<string>;                             // lower case, contracts not withdrawn
  existing: Map<string, string>;                            // sameKey(...) → 'C-0142', contracts not withdrawn
}
export interface CheckedObligation { line: number; fields: ObligationFields | null; overdue: boolean }
export interface CheckedContract {
  line: number; title: string; category: string; owner: string;
  signed: boolean; signedOn: string | null; startOn: string | null; endOn: string | null; currentTermStart: string | null;
  comesInAs: 'draft' | 'active' | 'pending_conditions' | 'expired' | null;
  result: 'ready' | 'warning' | 'needs_fixing';
  reasons: string[]; warnings: string[]; filled: string[];
  fields: ContractFields | null; obligations: CheckedObligation[];
}
export interface CheckResult { contracts: CheckedContract[]; strays: { line: number; contract: string; reason: string }[] }
export function sameKey(categoryId: string, title: string, counterparty: string, startOn: string): string;
export function checkUpload(contracts: RawRow[], obligations: RawRow[], ctx: CheckContext): CheckResult;
```

No database and no clock: everything comes from `ctx`.

- [ ] **Step 1: Write the failing tests**, `today` = 2026-12-10. One test per line:
  - **Least row:** Title, Category, Counterparty, Owner email and Signed date 2026-03-12 → `warning` (silent), Active, open-ended, effective 2026-03-12, PIC = owner; `filled` is `['Effective date: the signed date', 'PIC: the owner', 'Term: Open-ended']`
  - Effective date only → Draft, with "Comes in as a Draft and sends no reminders. If it is signed, put Yes under Signed."
  - neither date → "Effective date or Signed date: give at least one"
  - effective before, on and after the signed date → all three ready
  - Signed Yes without a date → Active, `signedOn` null; Signed No with a date → "Signed: says No, but there is a signed date"
  - signed date after today → "Signed date: can't be in the future"
  - `03/04/2027` → "End date: write it as 2027-03-31, or use an Excel date"
  - End date given, Term blank → fixed, renewal None; an end date on a One-off → "End date: a one-off contract has none"; the same kind of reason for Renewal, Notice period, Current term started and Review date on the wrong term
  - **The 2015 example:** effective 2015-04-01, current term started 2026-04-01, end 2027-03-31, renews automatically → "Next renewal runs to 31 March 2028" in `filled`; without the current term → "Next renewal runs to 31 March 2039"
  - current term on or before the effective date, or after the end date → needs fixing; on a Draft → "Current term started: only for a signed contract"
  - each row of design 6.4: the stated `comesInAs` and a warning; an automatic renewal past its end is Active, and `endOn` shown is the renewed one while `fields.endOn` stays the file's
  - silent contracts (design 6.5), both wordings; none when there is a Review date or an obligation
  - signed and Conditional with no Condition row → "Conditional: add its conditions on the Obligations sheet"; with one → Pending conditions
  - a category not handled, retired or unknown → the same words: "Category: choose one you handle"
  - unknown, disabled or external owner → "Owner email: not an active user from the organisation"; ` Ada@Example.org ` matches
  - Value without a currency: one enabled → filled in; two → "Currency: needed with a value"; `1234.5600000000002` → 1234.56; `10.005` → refused; `1,200.50` → 1200.50
  - Reference twice in the file → both rows; already taken → "Reference: another contract already has this reference"
  - the same contract twice in the file → both rows; in the register → "Already in the register as C-0142"; differing only in capitals or spaces still counts
  - two contracts with one row label → both need fixing; labels match in any case; a blank label falls back to the Reference
  - **Obligations:** Title blank → the type's name; PIC blank → the contract's; an amount on a Review → needs fixing; due 2027-01-31 monthly → last day; 2027-02-28 monthly → day 28; 2027-01-30 monthly → needs fixing; Repeat until without Repeats → needs fixing
  - a Renewal decision row where Kainow makes one, and a Review row on the Review date → the two refusals of design 5.2 and 6.6
  - **Nothing dropped:** one faulty obligation → its contract needs fixing with "Obligations row 14: Due date missing"; an obligation naming no contract → in `strays`
  - two problems in one row → both listed
- [ ] **Step 2:** Run. Expected: FAIL, `check` not found.
- [ ] **Step 3:** Implement. Turn cells into the form's field names, collect cell-level reasons, then pass the fields to `checkContractFields`, mapping each `Problem.field` to its heading. An amount with more than 2 decimals is rounded only when it is within 0.000001 of a 2-decimal value.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(contracts): check uploaded contracts and obligations row by row`

---

### Task 6: Preview, rows to fix and saving (D185)

**Files:**
- Create: `app/src/contracts/upload/upload.service.ts`, `upload.controller.ts`, `upload.http.test.ts`
- Modify: `app/src/contracts/contracts.module.ts` (the upload controller first, before any `/contracts/:id` route), `steps.ts`, `app/src/analytics/catalogue.ts`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces, all `@AnySignedInUser()`, none allowed in protective mode except the template:
  - `GET /contracts/uploads/template` → the .xlsx, `Cache-Control: private, no-store`
  - `POST /contracts/uploads/preview` (multipart `file`) → `UploadPreview`
  - `POST /contracts/uploads/fixes` (multipart `file`) → the .xlsx of rows to fix
  - `POST /contracts/uploads?check=<checkId>` (multipart `file`) → 201 `{ uploadId: string; contracts: number; obligations: number; first: string; last: string }`
  - `interface UploadPreview { checkId: string; contracts: PreviewRow[]; strays: CheckResult['strays']; notUsed: string[]; counts: { ready: number; needsFixing: number; obligations: number; overdue: number; byStatus: Record<string, number> } }`, where `PreviewRow` is `CheckedContract` without `fields`, and with `obligations` as a number
  - `checkId`: SHA-256 (hex) of the canonical JSON of the whole `CheckResult`, ids included
  - `insertContract(..., opts?: { uploadId: string })`: sets `upload_id` and adds `{ uploadId }` to the `created` event

- [ ] **Step 1: Write the failing tests** (build files with `exceljs` through a small helper in the test):
  - **Access:** for every route: handler 200; Read holder, owner only and Administrator without Handle 403; external partner 404; register Off 404; protective mode refuses the POSTs
  - `preview writes nothing`: counts of contracts, uploads, events and audit rows unchanged
  - `save`: ready rows saved, others left; numbers, terms, obligations and `created` events with the upload id; one `contracts.uploaded` audit row whose detail is exactly `{ uploadId, contracts, obligations }`; no bell notice and no email queued
  - `uploaded equals typed in`: the same contract by form and by file have equal fields, terms, obligations and, over the next daily runs, equal notices (compare without ids, numbers and the upload id)
  - `each row of design 6.4, then a daily run`: Expired sends no Expired notice and has no Renewal decision; an automatic renewal is already renewed, with its terms
  - `the 2015 example renews to 2028-03-31` by the daily run after its end
  - `a stray obligation blocks saving`: 400, "Some obligations name no contract in the file. Fix or remove them first."
  - `no ready rows` → 400, "No contracts are ready to save. Fix the rows listed and try again."
  - **Something changed** → 409, "Something changed since you checked this file. Check it again.", nothing saved, for each: owner disabled; Handle removed on one of two categories; a missing or wrong `check`; a different file; the clock passing midnight onto a contract's end date
  - `the same file again` → all rows "Already in the register as …"; a repeat of the same save call → 409
  - `two saves at once` (`Promise.all`) → one 201 and one 409, one set of contracts
  - `a failure in the last contract saves none` (force it with a trigger made in the test)
  - `fixes`: only the faulty contracts with all their obligations, plus strays, each with "To fix"; corrected and uploaded, they are ready
- [ ] **Step 2:** Run. Expected: FAIL, 404 on every route.
- [ ] **Step 3:** Implement. Saving: one transaction; advisory lock `kainow.contract-upload`; register On; load the viewer; build the context; re-check; compare `checkId`; insert the upload row; then per contract `insertContract`, `insertObligation` for each, and `signContract` when signed, followed by `renewUpToToday` or `expireContract` when past its end. For the upload only, `signContract` takes `settlePast: true` and then makes no Renewal decision when the end date has passed; signing by hand stays as it is. A Reference clash from the database (a form save in between) → the same 409. Store the highest event `seq` written as `last_event_seq`.
- [ ] **Step 4:** Run `upload.http.test.js`, then all of `dist/contracts/` and `dist/analytics/`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(contracts): upload contracts and obligations from a spreadsheet (D185)`

---

### Task 7: Undo, recent uploads and the report filter

**Files:**
- Modify: `app/src/contracts/upload/upload.service.ts`, `upload.controller.ts`, `app/src/contracts/report.service.ts`, `app/src/analytics/catalogue.ts`
- Test: `app/src/contracts/upload/undo.http.test.ts` (new), `app/src/contracts/visibility.http.test.ts`

**Interfaces:**
- Produces:
  - `GET /contracts/uploads` → `{ uploads: { id: string; fileName: string; at: string; contracts: number; undoneAt: string | null; undoUntil: string }[] }`: the person's own, last 7 days, newest first
  - `POST /contracts/uploads/:id/undo { reason }` → 200 `{ withdrawn: number }`
  - report and CSV filter `upload=<uuid>`

- [ ] **Step 1: Write the failing tests:**
  - `undo`: every contract Withdrawn with the reason; open obligations cancelled with it; a `withdrawn` event each; the next daily run sends nothing; the audit row `contracts.upload_undone` has `{ uploadId, contracts }`; the same file can then be uploaded again, References included
  - `7 days`: allowed at 7 days less a second; at 7 days → 409, "An upload can be undone for 7 days."
  - `refused after a person's change`: an edit, an obligation done, a link to a project → 409, "These contracts have changed since the upload: C-0151, C-0153. Nothing was undone."; nothing is withdrawn
  - `the daily job's own changes don't block it` (an automatic renewal, a Review made)
  - another handler, or an unknown id → 404; the uploader after losing Handle on one of its categories → 403; twice → 409, "This upload has already been undone."; no reason → 400
  - `the filter shows only that upload's contracts the viewer may see`; a Read holder of one of two categories sees only that one; a malformed id → 400
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Lock the upload row and its contracts; a person's change is a `contract_events` row of those contracts with `seq > last_event_seq` and an actor.
- [ ] **Step 4:** Run `dist/contracts/`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(contracts): undo an upload within 7 days; show one upload's contracts`

---

### Task 8: The upload page

**Files:**
- Create: `app/web/src/contractUploads.ts`, `app/web/src/contractUploads.test.ts`, `app/web/src/views/ContractUpload.tsx`
- Modify: `app/web/src/App.tsx` (`#/contracts/upload`, only with `contractsMe.handles.length > 0`), `app/web/src/views/Contracts.tsx`, `app/web/src/contracts.ts` (filter `upload`)

**Interfaces:**
- Consumes: the routes of Tasks 6 and 7. Follow `ImportTasks.tsx` for choosing, checking, focus and errors.
- Produces: `previewSummary(p)`, `statusLine(p)`, `resultText(row)`, `signedCell(row)`, `savedText(r)`.

- [ ] **Step 1: Write the failing wording tests:**
  - `previewSummary` → "46 contracts ready with 112 obligations. 2 contracts need fixing."; singular forms; "All 46 contracts are ready with 112 obligations."
  - `statusLine` → "40 Active · 1 Pending conditions · 3 Expired · 2 Draft"; zeros left out
  - `resultText` → "Ready", "Ready, with a warning", "Needs fixing"
  - `signedCell` → a short date, "Yes, no date" or "No"
  - `savedText` → "46 contracts saved, C-0151 to C-0196."; one → "1 contract saved, C-0151."
  - the `upload` filter survives `filtersFromHash` → `hashFromFilters`
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement `contractUploads.ts`. Run: PASS.
- [ ] **Step 4:** Build the page as in design section 7: **Upload contracts** beside Export CSV; the template link; the note "Owners and PICs need active Kainow accounts before you upload."; Check the file; the summary as `role="status"`; All, Needs fixing and Warnings as pressed buttons; the table, with reasons, warnings and what was filled in under each title; strays in their own error notice with saving disabled; "Not used" headings in a notice; Save, Download the rows to fix, Choose another file. After saving, focus goes to the result, with a link to `#/contracts?status=all&upload=<id>`. Below it, **Your uploads in the last 7 days** with Undo, its reason form and the confirmation "Every contract in this upload will be withdrawn."
- [ ] **Step 5:** The Contracts page shows "Showing one upload" with a **Show all contracts** link while the filter is on. On a 409 the page keeps the file chosen and offers Check the file again. Save stays disabled while a save is running.
- [ ] **Step 6:** Run the web tests and build. Expected: PASS.
- [ ] **Step 7: Commit** `feat(web): upload contracts page with preview, rows to fix and undo`

---

### Task 9: Audit, speed and records

**Files:**
- Modify: `tests/a11y/walkthrough.mjs`, `tests/a11y/audit.mjs`, `tests/a11y/README.md`, `tests/browsers/smoke.mjs`; the Decision Register, Configuration Catalogue, Permission Matrix, Product Summary, Intent Card, `docs/user-guide/26-contracts.md`, `CHANGELOG.md`
- Create: `app/src/contracts/upload/speed.db.test.ts`

- [ ] **Step 1:** Add `contractUploadWalk` (with `KAINOW_CONTRACTS_ONLY=1`), at 1200 and 375 px, Light and Dark: the Contracts page, the upload page empty, a preview with ready, warning, faulty and stray rows, the result, one upload's contracts, the undo form and after it; a contract page with "Signed, date not recorded", "Before Kainow" and a Review made by Kainow; Mark signed and Mark done with a next review date. One pass is by keyboard only, from choosing the file to saving.
- [ ] **Step 2:** Run the walk on your own scratch database and port, never `:3410`. Expected: 0 violations, no sideways scroll, no console errors. Then run the whole audit and the browser smoke, which gains the upload page.
- [ ] **Step 3:** `speed.db.test.ts`: 500 contracts with 2,000 obligations. Print the times; assert the preview is under 5 s and the save under 15 s.
- [ ] **Step 4:** Records: D185 and D186 with everything decided in the design; C139; three Permission Matrix rows (upload, undo, setting the next review date); the Intent Card's contract line and a contract register line in the Product Summary; user guide: uploading step by step, every column, the messages and what to do, the signed and effective dates, the review; changelog, including that existing contracts with a Review date get a Review on the first daily run.
- [ ] **Step 5:** Run the whole server suite, the web tests and the build. Expected: PASS.
- [ ] **Step 6: Commit** `test,docs: audit, speed check and records for the contract upload (D185, D186, C139)`

After Task 9: the whole-branch review, one round of fixes, then a pull request into `main`.
