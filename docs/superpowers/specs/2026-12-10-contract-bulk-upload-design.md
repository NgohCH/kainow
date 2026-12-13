# Contract bulk upload: bring existing contracts and their obligations in from one Excel file

**Date:** 10 December 2026 · **Status:** approved by the Product Owner, 10 December 2026, with Review date reminders added (section 6.6)
**Builds on:** D161 (importing tasks), D163 (repeat rules), D167 and D168 (the contract register and its access).
**Numbers:** two new decisions (the upload, and Review date reminders), one new configuration entry and one migration. Other open branches already use D180–D184 and migration 0065, so the plan takes the next free numbers when the build starts (expected D185, D186, C139 and 0066).

## 1. Why

Contracts can be added only one at a time, and so can their obligations. An organisation that switches the register on already holds many contracts in spreadsheets. Until each one is typed in, it gets no reminders, which is the main reason for having the register.

**What the Product Owner decided (10 December 2026)**
1. The file holds **contracts and their obligations**.
2. **Not all fields are mandatory.**
3. The **signed date and the effective date may be different**.
4. The contract's **Review date sends reminders**, for every contract, not only uploaded ones.

Everything else was proposed by the builder and approved with this design. Section 12 lists those calls.

## 2. Goals, non-goals, anti-goals

**Goals**
1. A handler downloads an Excel template, fills it in, uploads it and sees every row checked before anything is saved.
2. A contract needs only a few fields. Kainow fills in the rest where there is a safe answer, and shows what it filled in.
3. Contracts already in force come in as signed, with the right dates, so their reminders start.
4. A wrong upload can be undone.

**Non-goals**
- Changing existing contracts, or adding obligations to them, from a file.
- Matching the columns of the organisation's own spreadsheet.
- CSV files, which hold only one sheet.
- Uploading the signed documents. Kainow still keeps a reference only.
- Bringing in contracts already terminated or closed, or obligations already done.
- Creating accounts, categories, departments or project links from the file.

**Anti-goals** (a failure even if it "works")
- **A contract that looks imported but sends no reminders**, without the uploader being told.
- **A dropped obligation.** A contract saved without an obligation the file gave it.
- **A guessed date.** 03/04/2027 read as the wrong day.
- **Wider access.** Anyone adding to, or learning about, a category they don't handle.
- **The same contracts twice**, after a second upload of a corrected file.

## 3. Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| **A. One Excel template with two sheets**, contracts and obligations | Larger build; Excel only. Payments and stamp duty are followed up from the first day | **Chosen** by the Product Owner, 10 December 2026 |
| B. Contracts only, in Excel or CSV | Smallest build, but every obligation is still typed in by hand | Not chosen |
| C. The organisation's own spreadsheet, with columns matched on screen | Largest build; dates, names and categories would still need tidying | Not chosen |

## 4. Who can upload, and when

- **Who:** anyone with Handle on at least one category. Each row's category must be one they handle.
- **When:** at any time while the register is On. There is no 24-hour window and no approval step, the same as adding a contract by hand.
- **Refused:** Read holders, owners and PICs without Handle, the Administrator without Handle, and external partners. While the register is Off, every route answers 404.
- Rights are checked at the preview and again when saving.
- In protective mode nothing can be uploaded, like every other contract change.

## 5. The template

**Upload contracts** sits beside **Export CSV** on the Contracts page, for handlers only. It opens a page with **Download the template**.

The template is made for the person downloading it. It has four sheets:
1. **Contracts**
2. **Obligations**
3. **Lists:** the active categories they handle, the active departments, the enabled currencies and the allowed choices. The first two sheets use these as drop-down lists.
4. **How to fill it in:** each column, whether it is needed, and what Kainow does when it is blank, with one worked example of each kind of row.

The first two sheets hold headings only, so an example row can never be uploaded by mistake. Needed headings end with "*". Date columns are real Excel dates shown as 2027-03-31.

### 5.1 Contracts sheet

**Four fields are always needed**, plus at least one of the two dates.

| Column | Needed | When blank |
|---|---|---|
| Title | **Yes** | |
| Category | **Yes** | |
| Counterparty | **Yes** | |
| Owner email | **Yes** | |
| Effective date | One of these two | The signed date is used |
| Signed date | One of these two | See "Signed" |
| Signed | No | **Yes** when there is a signed date, otherwise **No** |
| PIC email | No | The owner |
| Term | No | **Fixed period** when there is an end date, otherwise **Open-ended** |
| End date | For a fixed period | |
| Current term started | No | The effective date (see 6.3) |
| Renewal | No | **None**, for a fixed period |
| Notice period (days) | No | None |
| Review date | No | None (open-ended contracts only) |
| Conditional | No | **No** |
| Reference | No | None |
| Department | No | None |
| Value | No | Not provided, never zero |
| Currency | With a value | The organisation's currency, when only one is enabled |
| Document reference | No | None |
| Notes | No | None |
| Row label | No | The Reference |

- **Row label** joins obligations to their contract inside the file and is not saved. It is needed only when a contract has obligations and no Reference.
- **A one-off contract** has its date under Effective date.
- **A field that doesn't belong to the term** needs fixing, for example an end date on a one-off contract. It is never silently cleared.

### 5.2 Obligations sheet

**Three fields are needed.** List only what is still to be done.

| Column | Needed | When blank |
|---|---|---|
| Contract | **Yes**, the contract's Row label or Reference | |
| Type | **Yes** | |
| Due date | **Yes** | |
| Title | No | The type's name, for example "Stamp duty" |
| PIC email | No | The contract's PIC |
| Amount | No, and only for Payment and Stamp duty | Not provided |
| Currency | With an amount | As for a contract's value |
| Repeats | No: Every week, Every month or Every year | Doesn't repeat |
| Repeat until | No | No end |

- **Every month** repeats on the due date's day. A due date on the last day of its month repeats on the last day, except 28 February, which repeats on the 28th. Any other due date on the 29th or 30th needs fixing, because the register allows only days 1 to 28 or the last day.
- **Renewal decision** is refused where Kainow makes its own: "Kainow adds the Renewal decision itself. Remove this row."

### 5.3 Reading the file

- .xlsx only, at most 2 MB, 500 contracts and 2,000 obligations (the new configuration entry, fixed values).
- It uses the task import's safety checks: the file is verified part by part and rebuilt before it is read, and formulas are read as stored values.
- Sheets are found by name and headings by their words, in any order and case, with or without "*". A missing Contracts sheet or needed heading refuses the file. A missing Obligations sheet means there are none.
- A heading Kainow doesn't know is listed in the preview as "Not used", so a misspelt column is never ignored silently.
- **Dates** are real Excel dates, or text written as 2027-03-31. Anything else needs fixing. Kainow never guesses between day and month.
- All other limits and wording checks are those of the contract form, including the refusal of passwords and keys.
- The file is not kept.

## 6. Dates

### 6.1 Signed date and effective date

- **They are independent.** A contract may take effect before, on or after the day it was signed.
- **Effective date** is what the register calls "Start date" today. The contract form, page and user guide change to **Effective date**, so the template and the screens use the same words. A one-off contract keeps "Date". No stored data changes.
- The signed date can't be in the future, as now.
- A signed contract with a later effective date comes in as Active and shows "Starts 1 Mar 2027", as now.

### 6.2 Signed, but the date isn't known

Old contracts often have no signing date to hand. If a blank signed date always meant Draft, those contracts would send no reminders.

- **Signed = Yes** with no signed date brings the contract in as signed. Its page shows "Signed, date not recorded" in place of "Not signed yet". A handler can add the date later.
- **On screen too:** Mark signed gets a "Signing date not known" box, so a contract that came in as a Draft by mistake can be put right without inventing a date.
- **Signed = No** with a signed date needs fixing, because the two disagree.
- Every row that comes in as a Draft gets a warning: "Comes in as a Draft and sends no reminders. If it is signed, put Yes under Signed."

### 6.3 Contracts that have already been renewed

Automatic renewal adds another term as long as the last one. Take a contract that took effect on 1 April 2015, renews every year and now ends on 31 March 2027. With only those two dates, the term looks 12 years long, and Kainow would renew it to 2039.

- **Current term started** solves this. Here it would be 1 April 2026.
- When it is later than the effective date, two terms are recorded: one from the effective date to the day before, marked "Before Kainow", and the current one. The next renewal then runs one year.
- The "Before Kainow" term carries no value or document reference, because the file gives only the current ones.
- It must fall after the effective date and on or before the end date, and is used only for a signed contract with a fixed period.
- For every contract that renews automatically, the preview states the result: "Next renewal runs to 31 March 2028."

### 6.4 Dates already past

| Row | What happens |
|---|---|
| Signed, past its end date, Renewal None or By decision | Comes in as **Expired**. Nobody is sent an "Expired" notice and no Renewal decision is made. |
| Signed, past its end date, renews automatically | Renewed at once up to today, by the daily job's own rule, with each term in its history |
| Notice deadline already past, contract still running | The Renewal decision is due today, as it is now for a contract signed late |
| Obligation already past its due date | Comes in open and overdue. Overdue reminders start with the next daily run. |
| Draft with any past date | Stays a Draft |

Each of these shows a warning in the preview. Obligations of an Expired contract are still followed up, as now.

### 6.5 Signed contracts that would stay silent

Reminders come from a fixed period's dates, a Review date (6.6) and open obligations. An open-ended contract with no Review date and no obligations, or a one-off contract with no obligations, never reminds anyone. A forgotten end date makes a contract open-ended.

The preview warns about each one: "No reminders will be sent: this contract has no end date, no Review date and no obligations." For a one-off contract it says: "No reminders will be sent: this contract has no obligations."

### 6.6 The Review date sends reminders

Until now the register stored and showed an open-ended contract's Review date but sent nothing for it. Three ways were considered: separate review notices, a warning only, or an obligation made by Kainow. The obligation is used, because reminders, overdue follow-up, Next action and Mark done then work as they do for everything else.

- **What Kainow makes:** a signed, open-ended contract with a Review date gets one open **Review** obligation, marked "made by Kainow", due on that date and given to the contract's PIC. A date already past is due today, like a Renewal decision.
- **Who is reminded, and when:** as for any obligation. The PIC and owner 30, 7 and 1 days before (C134), then every 7 days while overdue; handlers too from the seventh day (C137).
- **It follows the contract:** a new Review date moves it. Clearing the date, changing the term or terminating the contract cancels it.
- **When the review is done or waived,** the form offers **Next review date** (optional, after today). With one, the next Review is made. Without one, the contract's Review date is cleared and the form says: "No further review will be reminded."
- **Cancelling it** clears the Review date too, so the page never shows a date nobody will be reminded of.
- **Its due date** is changed on the contract, not on the obligation, and it can't repeat: "Change the Review date on the contract instead."
- **Contracts already in the register:** the next daily run makes the missing Review. If a person already added an open Review due on the same date, that one counts and no second one is made.
- **In the upload,** an Obligations row of type Review on the contract's Review date needs fixing: "Kainow adds the Review itself. Remove this row."

## 7. The preview

Nothing is saved. The page shows:

```
Upload contracts                                            contracts-2026.xlsx
46 contracts ready with 112 obligations. 2 contracts need fixing.
40 Active · 1 Pending conditions · 3 Expired · 2 Draft      5 obligations are already overdue

[All] [Needs fixing 2] [Warnings 7]

Row  Title               Category    Owner  Signed       Effective  Ends       Comes in as  Result
2    Cloud ERP licence   Software    Ada    12 Mar 26    1 Apr 26   31 Mar 27  Active       Ready
       PIC: the owner · Next renewal runs to 31 March 2028 · 2 obligations
3    Office lease        Corporate   Dee    Yes, no date 1 Dec 23   30 Nov 26  Expired      Ready, with a warning
4    MOU with Partner B  MOA & MOU   —      —            1 Jan 27   —          —            Needs fixing
       Owner email: not an active user from the organisation

[Save the 46 ready contracts]  [Download the rows to fix]  [Choose another file]
```

- **Ready**, **Ready, with a warning** or **Needs fixing** is said in words, never by colour alone. All reasons for a row are listed together, each naming its column.
- Everything Kainow filled in is shown under the row.
- **A contract and its obligations are saved together or not at all.** If one obligation needs fixing, so does its contract: "Obligations row 14: Due date missing". An obligation naming no contract in the file is listed separately, and nothing can be saved until it is fixed or removed, because Kainow can't tell which contract would lose it.
- **Download the rows to fix** gives a file in the same layout with only those contracts and their obligations, plus a "To fix" column, which is ignored on upload. The uploader corrects that file, so saved rows aren't sent again.

**Owners and PICs** must be active users from the organisation, matched by email. Anyone else needs fixing: "Owner email: not an active user from the organisation". The template's guidance says to set these people up first.

**Duplicates**
- A Reference used twice in the file, or already held by a contract that isn't withdrawn, needs fixing. As on the form, the message doesn't say which contract holds it.
- The same category, title, counterparty and effective date as another row, or as a contract already in the register, needs fixing: "Already in the register as C-0142". Capitals and extra spaces are ignored, and withdrawn contracts don't count. The uploader handles that category, so they may see that contract.

## 8. Saving

- The same file is sent again and checked again in full. If the result differs from the preview, for example because an owner's account was disabled meanwhile, nothing is saved: "Something changed since you checked this file. Check it again."
- All ready contracts are saved in **one transaction**. If it fails, none are saved.
- Two uploads can't run at the same moment; the second waits, then finds its duplicates.
- Each contract follows the same steps as by hand: created, obligations added, then marked signed. It gets its number, terms, Renewal decision and history from the same code, not a copy of it.
- A signed conditional contract needs at least one Condition in the file, and comes in as Pending conditions, or as Expired when 6.4 applies.
- Each contract's history says "Created by upload", with who and when.
- The audit log records `contracts.uploaded` with the counts and the upload's id, never a title, name, value or the file name.
- Saving sends no notices. Reminders start with the next daily run, which already sends one email per person.
- The result page says "46 contracts saved, C-0151 to C-0196", with a link to the Contracts page showing only that upload.

## 9. Undoing an upload

Contracts are never deleted, and only a Draft can be withdrawn. Without an undo, a wrong file of 300 signed contracts would have to be terminated one by one, while sending reminders.

- **Undo this upload** is offered for **7 days**, to the uploader, while they still handle every category in it. It needs a reason.
- Every contract in the upload becomes **Withdrawn**, with the reason in its history. Its open obligations are cancelled, and reminders stop.
- It is all or nothing. If any person has since changed one of the contracts, closed one of its obligations or linked it to a project, the undo is refused and names those contracts. Changes made by the daily job don't block it.
- A withdrawn contract still shows its Reference but no longer reserves it, so the corrected file can use it. This applies to every withdrawn contract, including Drafts withdrawn by hand. Finding a contract by its Reference, as a project's link request does, already skips withdrawn ones.
- The audit log records `contracts.upload_undone` with the counts.

The upload page lists the person's own uploads from the last 7 days: file name, time, number of contracts, and **Undo**.

## 10. Data and code

- **Migration:**
  - a table `contract_uploads`: id, file name, counts, who, when, and when, why and by whom it was undone;
  - `contracts.upload_id`, optional;
  - "Before Kainow" as a kind of term;
  - the rule that a Reference is unique leaves out withdrawn contracts.
- **"Signed, date not recorded"** needs no new column: the contract has a recorded term but no signed date. Terms are recorded only from signing onwards, so a Draft withdrawn by hand is never shown as signed.
- **Reuse:** the safe reading of .xlsx files in `app/src/imports` is made usable for named sheets and other headings. Task import keeps its behaviour and its tests.
- **Contract rules stay in one place.** Creating, signing, adding an obligation and automatic renewal become steps that the form, the upload and the daily job all call.
- **Documents to update:** the Decision Register, Configuration Catalogue, Product Summary, user guide chapter 26, the template's own guidance and the changelog.

## 11. Tests that matter most

- **Access:** every role against every route; a row in a category the person doesn't handle; rights removed between preview and saving; the register Off.
- **Optional fields:** a row with only the four needed fields and one date; each blank field's answer from 5.1 and 5.2.
- **Dates:** effective before, on and after signing; signed with no date; text dates such as 03/04/2027 refused; the 2015 example in 6.3 renewing by one year; every row of the table in 6.4, followed by a daily run that sends only what is listed.
- **Review date:** made at signing, at an edit and by the daily run; moved, cleared, done with and without a next date, waived and cancelled; no second one beside a person's own Review on that date; reminders on the same days as any obligation.
- **Nothing silent:** every Draft, and every signed contract that would send no reminder, has its warning.
- **Nothing dropped:** a contract with one faulty obligation isn't saved; an obligation with no contract blocks saving.
- **Twice:** the same file uploaded again, and two uploads at once, add nothing.
- **Same result as by hand:** a contract uploaded and the same contract typed in have equal fields, terms, obligations and reminders.
- **Undo:** inside and after 7 days; refused after a person's change; the Reference usable again, and link requests finding the new contract.
- **Hostile files:** the task import's oversized and malformed files, through this route.
- **Speed:** 500 contracts with 2,000 obligations checked in under 5 seconds and saved in under 15.
- **Accessibility:** no violations on the upload, preview and result pages, in Light and Dark, at 1200 and 375 px.

## 12. The builder's calls

1. **The needed fields:** Title, Category, Counterparty, Owner email, and either the effective or the signed date. A fixed period also needs its end date. For an obligation: its contract, type and due date.
2. **Only one date given:** a blank effective date takes the signed date. A blank signed date is not filled in.
3. **A "Signed" column,** so old contracts with no known signing date still get reminders. Mark signed on screen gets the same choice.
4. **"Start date" becomes "Effective date"** on the contract screens.
5. **Contracts past their end date** come in as Expired, without notices.
6. **A contract with a faulty obligation waits** until that obligation is fixed.
7. **Undo for 7 days,** by the uploader.
8. **Excel only,** up to 500 contracts and 2,000 obligations a file. Larger registers are split into several files.
9. **Review date reminders** (asked for by the Product Owner) work through a Review obligation that Kainow makes. Whoever marks it done can set the next date.

## 13. Left to the builder

Route names, page layout within the existing design, the wording of reasons not quoted here, and how the preview is matched to the save.
