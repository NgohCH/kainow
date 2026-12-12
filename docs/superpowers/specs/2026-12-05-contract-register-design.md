# Contract register: one place for every contract, its people and its dates

**Date:** 5 December 2026 · **Status:** design, for Product Owner approval
**Builds on:** D01–D166, especially D93 (optional finance and its currencies), D144 (sub-projects), D147/D148/D158 (external partners), D163 (repeat rules, being built in stream 2), and the departments central list.
**Decisions proposed here:** D167 to D169.
**Configuration proposed here:** C133 to C137.
**Migration reserved:** 0062.

## 1. Why

The Product Owner found a requirement that had been missed: **contract management**. An organisation holds many kinds of agreement:
- purchasing contracts;
- software licences;
- agreements, MOAs and MOUs;
- legal and corporate documents;
- stamp duty to be paid on them.

They run for different lengths. Some are fixed periods of months or years, some are one-off, and some recur. Some take effect only once conditions are met.

Today these are tracked in spreadsheets and inboxes. Renewal notice periods are missed, stamp duty deadlines pass, and nobody can see the whole picture.

The Product Owner wants it optional. Once it is switched on, there must be **one report page** with every contract on it, showing:
- the **owner**;
- the **person in charge (PIC)**;
- the **next action**;
- the **notifications**;
- the **due and expiry dates**, followed up until they are dealt with.

Contracts are confidential. Different people look after different kinds: one person handles all MOAs and MOUs, another handles compliance, another corporate and legal documents. Leadership (the CEO, the VC, Legal) must see everything. The CFO and a designated finance member must see every financial contract. Access is managed in groups, so it can be changed at will and ends when someone leaves.

Some projects exist **because of** a contract, for example to deliver what it requires. Others are a **prerequisite** for a contract: the contract can't be signed until the project is done. An audit preparation project, run by a Project Manager with a sub-project per department, is a typical example. So a project can name the contract it relates to.

The signed documents stay in the organisation's central store, outside Kainow, for confidentiality and safe keeping. Kainow holds a **reference** to where each one is kept.

**PMBOK fit.** Project Procurement Management has three processes: Plan Procurement Management, Conduct Procurements and Control Procurements. This feature is **Control Procurements**, applied across the organisation. It covers:
- recording each agreement and its terms;
- monitoring its obligations and dates;
- managing changes, renewals and terminations;
- closing it formally.

The project link makes the procurement-to-project relation visible both ways, as PMBOK's agreements are inputs to project work. Planning and conducting procurements (bids, supplier selection, purchase orders) stay out, as does accounting.

## 2. Goals, non-goals, anti-goals

**Goals**
1. An Enterprise Administrator can switch the contract register on for the organisation (Off by default).
2. The Administrator names **contract categories** and **contract access groups**, and gives each group Handle or Read rights on chosen categories, or on all categories. Categories can be marked **Financial**.
3. Handlers record contracts with their owner, PIC, counterparty, term, renewal and notice rules, conditions, optional value and a document reference.
4. Each contract has **obligations**: dated actions such as a payment, stamp duty, a deliverable, a condition to satisfy, a review or a renewal decision. Each has its own PIC and may repeat.
5. Kainow reminds the right people before obligations, notice deadlines and expiry, and escalates what is overdue.
6. **One report page** lists every contract the viewer may see, with filters, an "expiring soon" view and CSV export.
7. A project can name a contract it **delivers** or is a **prerequisite for**, and shows that contract's essentials.

**Non-goals**
- Storing the contract files. Kainow holds a reference only (Product Owner, 5 December 2026).
- Bids, tenders, supplier selection, purchase orders, invoices, payments or accounting. A payment obligation records that a payment is due and when it was made. It does not move money and is not the finance ledger.
- Clause-by-clause contract authoring, redlining or e-signature.
- AI reading of contracts.
- Contracts in search, the AI assistant, dashboards or analytics, beyond the audit events. These could follow later.
- Multi-step approval of a new contract. The handlers are the contract team, so they record contracts directly. Every change is recorded.

**Anti-goals** (a failure even if it "works")
- **A contract seen by someone without a right to it.** The full contract (value, amounts, notes, document reference, terms history, other people's obligations) must reach only:
  - Read or Handle holders of the contract's category;
  - all-category holders;
  - the contract's own owner and PIC.
  Others with a link to it (people on a linked project, an obligation's PIC) see only the **summary** defined in section 12. This holds on every page, list, CSV, email, notification and error message.
- **Access that outlives the person.** A disabled account, or someone removed from a group, keeps seeing contracts.
- **A silent lapse.** A notice deadline, expiry or obligation passing with nobody told, including when the owner or PIC has left.
- **Contracts leaking through projects.** A project member learning a contract's value or terms because the project names it.
- **Rewriting the past.** Editing or deleting a contract's history. Contracts are closed, never deleted.

## 3. Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| **A. A separate organisation-level contract register** (its own tables, report page and Administrator settings), reusing notifications, daily jobs, audit and CSV, and linking to projects | The most new code. Access is decided by contract groups alone, which matches the confidentiality requirement | **Chosen** by the Product Owner, 5 December 2026 |
| B. A contract as a special kind of project, with obligations as tasks | Reuses the most, but project roles aren't category groups. Leadership would have to join every contract "project", and contracts would clutter project lists and figures | Rejected |
| C. An extension of Financial Tracking | Wrong shape: most categories aren't financial, and Financial Tracking is per project | Rejected |

## 4. Decisions

| No. | Decision |
|---|---|
| D167 | **The contract register.** An optional, organisation-level register of contracts and their obligations, switched on by an Enterprise Administrator (C133, Off by default). It keeps a reference to each signed document, never the document. It reminds owners and PICs before obligations, notice deadlines and expiry, and escalates what is overdue. One report page lists every contract the viewer may see. Contracts are closed, never deleted. |
| D168 | **Contract access by category and group.** The Enterprise Administrator names contract categories (any category may be marked Financial) and contract access groups. Each group holds Handle or Read on chosen categories, on all Financial categories, or on all categories. A contract's owner and PIC always see that contract. Nobody else does, including the Administrator, unless a group gives them a right. Access is decided at every request, so removing someone from a group or disabling their account ends it at once. External partners never hold contract access. |
| D169 | **A project's contract.** Each project has an optional "Contract management" setting (Not required by default). When it is Required, a collapsible Contract section appears on the project; when it is Not required, the section is hidden. Everything shown there is read live from the register, the one central store; the project holds only the link. A project may name one contract, either one it **delivers** or one it is a **prerequisite for**. The project shows that contract's essentials to its people, without value, terms or document reference. A handler of the contract's category links it. A Project Manager or Deputy may request a link by giving the contract's reference, and a handler confirms it. A sub-project shows its parent's contract unless it names its own. |

## 5. Switching it on (C133)

- **Where it lives:** a new box, "Contract register", on the Access settings page, with an On/Off control and a reason. It follows the "Allow external partners" pattern: a single-row settings table, one transaction, the previous and new value recorded, and the audit action `contract_settings.changed`.
- **Off (the default):**
  - The Contracts menu item, the report page, the project Contract field and every contract route are hidden or refused (404, as if absent).
  - No reminders are sent.
- **Turning it Off after use:** contracts, groups and history are kept, but hidden and silent. Turning it On again brings them back as they were.
  - The confirmation states how many open contracts and obligations will stop being reminded.

## 6. Categories (D168)

- **The list:** a central list kept by the Enterprise Administrator, modelled on departments.
  - Fields: name (unique among active categories), an optional description, a **Financial** mark, and status Active or Retired.
  - Example names: "MOA & MOU", "Compliance", "Corporate", "Legal documents", "Purchasing", "Software licences".
- **Retiring a category:**
  - New contracts can't use it.
  - Existing contracts keep it and are still shown.
  - A retired category can be restored.
- **Changing the Financial mark** takes effect at once for every group that holds "all Financial categories". The change is recorded with a reason.

## 7. Contract access groups (D168)

- **Groups:** the Enterprise Administrator creates groups with any name, adds and removes members, and gives each group rights.
  - Example names: "Legal", "Leadership", "Finance", "MOA & MOU desk", "Compliance desk".
- **Rights:** each right covers a scope, and is either **Handle** or **Read**.
  - **Scopes:** one category, all Financial categories, or all categories.
  - **Handle** means create, edit, renew, terminate and close contracts in that scope, and manage their obligations.
  - **Read** means see everything in that scope, values and document references included, and export it.
  - A group may hold several rights. A person's effective right is the strongest one any of their groups gives for that category.
- **Who may be a member:**
  - Active users from the organisation only.
  - Adding an external partner is refused: "External partners can't hold contract access."
- **Who else sees a contract:**
  - The contract's **owner and PIC** always see that contract and its obligations in full.
  - An **obligation's PIC** sees that obligation, and the contract's summary as shown on projects (section 12).
- **The Enterprise Administrator** manages categories, groups and rights, but sees no contract unless their own groups give them a right.
  - Adding themselves to a group is allowed and recorded like any other change. This keeps contract content away from the system administrator by default.
- **Recording:** every change to a group, a member or a right is recorded with who, when, a reason, and the previous and new state. The Administrator page shows this history.
- **Access is checked at every request** against current membership and `users.status = 'active'`.
  - A disabled account has no access, even though its group membership is still listed. The list shows it as "Account disabled".
  - Removing a member takes effect on their next request.

## 8. A contract (D167)

**Fields**

| Field | Rules |
|---|---|
| Number | Given by Kainow, `C-0001` upwards, never reused |
| Reference | Optional, the organisation's own number, unique among contracts when given |
| Title | 1–200 characters |
| Category | An active category the person handles |
| Counterparty | 1–200 characters, free text (no supplier list in this version) |
| Department | Optional, from the departments list |
| Owner | An active user from the organisation, accountable for the contract |
| PIC | An active user from the organisation, who follows it up day to day; may be the owner |
| Term | **Fixed period** (start and end dates), **Open-ended** (start date, no end; a review date is recommended), or **One-off** (a single date) |
| Signed on | Optional date |
| Renewal | For a fixed period: **None**, **Renews automatically**, or **Renewal by decision** |
| Notice period | Optional, in days, before the end date. Kainow shows the **notice deadline** (end date minus the notice period). |
| Conditional | Yes or No. If Yes, the contract waits in **Pending conditions** until its condition obligations are all done or waived. |
| Value | Optional: amount and currency (from the enabled currencies, C52). "Not provided" is never zero. |
| Document reference | Optional, 0–300 characters, for example "Legal vault, LV-2026-031". Kainow never stores the file. |
| Notes | Optional, 0–2,000 characters |

**Status**
- **Draft:** being prepared. No reminders are sent.
- **Pending conditions:** the contract is signed but conditional.
- **Active.**
- **Expired:** set by the daily job the day after the end date, when the contract wasn't renewed.
- **Terminated:** ended early by a handler, with a reason.
- **Closed:** formally closed by a handler, with a reason and an optional closing note (PMBOK's close-out). Only Expired, Terminated or a past One-off contract can be closed.
- **Withdrawn:** a Draft that never went ahead.

**Expiring** isn't a stored status. It is shown on Active contracts whose end date or notice deadline is within C136 days, 90 by default.

**Renewing**
- A handler renews a contract by giving a new end date, and optionally a new value and document reference, with a reason.
- The contract keeps its number. Each term is kept in its history, with its dates and value.
- **Renews automatically:** on the end date, the daily job extends the term by the length of the previous term and records it. The owner and PIC are told in advance, before the notice deadline, so they can stop it.

**Editing.** Handlers may edit any field of an open contract. Edits after Draft are recorded with their previous and new values. A reason is required for:
- changing the owner, PIC, dates or value;
- terminating, closing or withdrawing.

## 9. Obligations (D167)

An obligation is a dated action under a contract.

| Field | Rules |
|---|---|
| Type | Payment, Stamp duty, Deliverable, Condition, Review, Renewal decision, Notice, Other |
| Title | 1–200 characters |
| Due date | Required |
| PIC | An active user from the organisation (default: the contract's PIC) |
| Amount | Optional, for Payment and Stamp duty, in an enabled currency |
| Repeats | Optional. Uses the same repeat rules as recurring tasks (D163: weekly, monthly on a day, yearly), with an optional end date or count. |
| Status | **Open**, **Done** (date done, optional note and evidence reference), **Waived** (reason), **Cancelled** (reason) |

- **A repeating obligation:** when one occurrence is marked Done or Waived, the next is created with the next due date. Only one occurrence is open at a time.
- **Condition obligations** belong to a conditional contract.
  - When the last one is Done or Waived, the contract moves from Pending conditions to Active, and the owner is told.
- **Created by Kainow:** for a Fixed period contract with "Renewal by decision" or a notice period, Kainow creates a **Renewal decision** obligation due on the notice deadline, or 30 days before the end date if there is no notice period.
  - The handler can change its date.
- **Stamp duty** is an ordinary obligation that the handler adds with its due date. Kainow doesn't calculate duty or deadlines, because those are set by law and change.
- **Who manages obligations:** handlers create, edit and cancel them. The obligation's PIC and the contract's owner may mark it Done, with a date and note.

## 10. Reminders and follow-up (D167)

A daily job runs at 08:45 UTC+8 on a new queue `contracts.daily`, skipping protective mode. It sends:

| What | When | To |
|---|---|---|
| Obligation due | C134 days before (default 30, 7, 1) | Obligation PIC; contract owner |
| Obligation overdue | The day after the due date, then every 7 days while open | Obligation PIC; contract owner. From the C137th day overdue (default 7), also every Handle holder of the category. |
| Notice deadline | C135 days before (default 90, 30, 7) | Owner, PIC, Handle holders of the category |
| Expiry | C135 days before the end date, for contracts that don't renew automatically | Owner, PIC, Handle holders |
| Automatic renewal coming | C135 days before the end date | Owner, PIC |
| Expired | The day after the end date | Owner, PIC, Handle holders |
| Conditions met | When the contract becomes Active | Owner |

- **How they're delivered:**
  - Each reminder is a bell notification (kind `contract_reminder`, or `contract_overdue` for overdue ones).
  - Each also produces a line in the person's action-item email, following their email preferences.
  - Overdue reminders are urgent.
  - All are organisation-level notices (`project_id` null). A new table `contract_notice_keys` with a unique key makes them idempotent, the same way task reminders are.
- **What the wording carries:** the contract number, title, obligation title and date only. It never carries the value, amount, counterparty, notes or document reference.
  - Example: "C-0142 Cloud ERP licence: notice deadline in 30 days (2 Feb 2027)".
- **Where the link goes:** `#/contracts/<id>`. The page checks access again, so a forwarded link shows nothing to the wrong person.
- **Stale emails:** a queued email is dropped if, by the time it sends, the obligation is no longer open or the contract is no longer open.

**Nobody left in charge**
- **When an account is disabled:** `disableAccount` also checks whether the person is the owner or PIC of an open contract, or the PIC of an open obligation.
  - If they are, the Handle holders of each affected category get one notice, "C-0142 needs a new PIC".
  - If a category has no active Handle holder, the Enterprise Administrators get the notice instead, as at present.
- **Every day:** the daily job also looks for categories with open contracts and no active Handle holder, and tells the Administrators once per episode.

## 11. The report page (D167)

`#/contracts`, in the main menu for anyone who holds any contract right, or is the owner or PIC of any open contract or obligation.

```
Contracts                                                        [Export CSV]
[All] [Expiring in 90 days] [Obligations overdue] [Pending conditions] [Closed]
Category [All ▾]  Status [Open ▾]  Owner [Any ▾]  PIC [Any ▾]  Department [Any ▾]  Search [        ]

No.     Title               Category    Counterparty   Owner  PIC   Next action                Due        Ends / notice        Status
C-0142  Cloud ERP licence   Software    Vendor A       Ada    Ben   Renewal decision           02 Feb 27  31 Mar 27 / 02 Feb 27 Expiring
C-0150  MOU – University X  MOA & MOU   University X   Cy     Cy    Annual review              15 Jan 27  —                    Active
C-0151  Office lease        Corporate   Landlord B     Dee    Eve   Stamp duty (overdue 3 d)   02 Dec 26  30 Nov 29 / 31 Aug 29 Active
```

- **Rows** are the contracts the viewer may see (section 7). The **Value** column appears only where the viewer has Read or Handle on that row's category, or is its owner or PIC.
- **Next action** is the earliest open obligation, and is marked "(overdue N d)" when overdue.
- **Counts:** a summary line above the table shows the number of open contracts, expiring contracts, overdue obligations and contracts pending conditions, all within what the viewer sees.
- **CSV export:**
  - It contains exactly the rows and columns shown under the current filters, using `toCsv`.
  - It is recorded as `contracts.exported`, with the filters and row count, and is allowed in protective mode, like the analytics export.
  - It is refused to people whose only access is as an owner or PIC, because the export is a team tool.
- **The contract page** (`#/contracts/<id>`) shows every field, the obligations (open first), the terms and renewals, the linked projects, and the full history.

## 12. A project's contract (D169)

- **A per-project setting:** "Contract management", **Not required** (the default) or **Required**.
  - It works like Financial Tracking. The Project Manager or a Deputy sets it, on the New project page or later in the project's settings, with a reason when it changes on an existing project.
  - It exists only while the organisation's register is On (C133).
- **A collapsible Contract section** (Product Owner, 5 December 2026), on the New project page and on the project Overview:
  - **Not required:** the section is hidden altogether.
  - **Required:** the section is shown, expanded by default, and can be collapsed. It holds the relationship, the contract (chosen, or requested by reference), its essentials and the next obligation. On the Overview, until a contract is linked, it shows "No contract linked yet" with **Request link**.
  - Its expanded or collapsed state is remembered per person. It is a real disclosure control, a button with `aria-expanded`, reachable by keyboard.
  - Setting it back to Not required hides the section and keeps any link, which reappears if it is set to Required again.
- **One central store** (Product Owner, 5 December 2026):
  - The project holds only the **link** (which contract, and the relationship). Every contract detail it shows is read live from the register at the moment the page is shown.
  - Nothing is copied or typed again on the project. A change in the register (a new PIC, a renewal, a new status) appears on every linked project at once.
  - Contract details are edited only in the register, by its handlers.
- **The field:** a project may name **one** contract, as either:
  - **Delivers this contract:** the project exists because of it; or
  - **Prerequisite for this contract:** the contract can't exist until the project is done.
  A contract may be named by many projects.
- **Linking:**
  - A **Handle holder** of the contract's category links it from the contract page, by choosing the project, or from the project's Contract section. Their picker lists only contracts they handle.
  - A **Project Manager or Deputy** may instead enter a contract **number or reference** on the project with **Request link**.
    - Kainow doesn't say whether that contract exists, so it gives nothing away.
    - If it exists, the category's Handle holders are told and can confirm or decline. The project shows "Link requested" until then.
- **Unlinking:** a handler or the Project Manager unlinks it, with a reason.
- **What the project shows:** the expanded **Contract** section, to everyone who can read the project. It contains, all read from the register:
  - number, title, category, counterparty, relationship and status;
  - start and end dates;
  - the next obligation and its due date;
  - owner and PIC.
  It never shows the value, amounts, notes, document reference or other obligations' details. People with contract access get a link through to the contract page.
- **External partners on the project** don't see the Contract section. My call: counterparties and contract status are the organisation's business.
- **Sub-projects:** a sub-project shows its parent's contract, labelled "From the parent project", unless it names its own. The audit example: the parent "Audit preparation 2027" names its compliance contract, and each department's sub-project shows it.
- **Creating a project:** the New project page has an optional "Contract" step with the same two choices.
  - A handler can pick a contract directly.
  - Anyone else enters a number or reference, which becomes a link request.
- **Duplicating a project** never copies the contract link.
- **Closing a project:** when a project that is a prerequisite for a contract is closed, the contract's owner is told: "Project X, a prerequisite for C-0150, is closed." The contract's conditions are still marked by the handler.
- **Proposing obligations as tasks:** a Project Manager may click **Propose as task** on the project's Contract section. This opens a normal task proposal prefilled with the next obligation's title and due date, approved in the usual way. The obligation and the task stay separate records.

## 13. History and audit

- **Contract history:** append-only `contract_events` records every create, edit (previous and next values), status change, renewal, link or unlink, and obligation change. Each event has its actor, time and reason.
- **Administrator history:** settings, category and group changes go to `contract_admin_events`, plus `audit_events`, for the Administrator page.
- **Nothing is deleted.** Drafts are withdrawn, contracts closed, obligations cancelled.

## 14. Configuration

| No. | Setting | Default | Who changes it |
|---|---|---|---|
| C133 | Contract register | Off | Enterprise Administrator, with a reason |
| C134 | Obligation reminder days | 30, 7, 1 | Enterprise Administrator (1–3 values, each 1–365, distinct) |
| C135 | Notice and expiry reminder days | 90, 30, 7 | Enterprise Administrator (1–3 values, each 1–365, distinct) |
| C136 | "Expiring" window | 90 days | Enterprise Administrator (7–365) |
| C137 | Overdue days before handlers are told | 7 | Enterprise Administrator (1–60) |

## 15. Permission matrix rows (new section 12)

| Action | Default authority | Conditions / reference |
|---|---|---|
| Turn the contract register On or Off (C133) | Enterprise Administrator | Reason; previous and new value recorded; Off hides and silences, keeps data |
| Create, rename, retire, restore contract categories; set Financial | Enterprise Administrator | Reason recorded |
| Create groups, change members and rights | Enterprise Administrator | Reason recorded; external partners refused; recorded with previous and new state |
| See a contract in full | Read or Handle holder of its category; all-category holders; its owner and PIC | Checked on every request; disabled accounts have none |
| Create, edit, renew, terminate, close, withdraw a contract; manage obligations | Handle holder of its category | Reasons as in section 8 |
| Mark an obligation Done | Handle holder; contract owner; obligation PIC | Date and optional note |
| Export the register to CSV | Read or Handle holders | Only rows they may see; recorded |
| Link a contract to a project | Handle holder of its category | Recorded on both |
| Set a project's "Contract management" to Required or Not required | Project Manager or Deputy | Reason when changed on an existing project; recorded |
| Request a link | Project Manager or Deputy | Handler confirms |
| See a project's Contract section | Anyone who can read the project, except external partners | Summary only |

## 16. Data (migration 0062)

New tables:
- `contract_settings`: single row; `enabled`, the C134–C137 values, `updated_by`, `updated_at`.
- `contract_categories`: like `departments`, plus `financial boolean`.
- `contract_groups`, `contract_group_members` and `contract_group_rights`. A right has a scope of category, financial or all; a `category_id` when the scope is category; and a level of read or handle.
- `contracts`, `contract_terms` (one row per term) and `contract_obligations`.
- `project_contract_settings`: `project_id` primary key, `required boolean`, plus `project_contract_changes` for its history (like `project_finance_settings`).
- `contract_project_links`: `project_id` unique, `contract_id`, relation, status (requested, linked, declined), requested and decided by and at.
- `contract_events`, `contract_admin_events` and `contract_notice_keys`.

Consequences for the existing tests:
- `contract_project_links`, `project_contract_settings` and `project_contract_changes` reach `projects`, so they go in `NEVER_COPIED` in the duplicate-project test.
- The organisation-level tables' text columns go in the quarantine registry's `NO_USER_TEXT` with reason `ORG`.
- The link table's typed text, the request reference and reason, is registered with project scope.
- New audit actions and event kinds go in the analytics catalogue.
- No route carries `@AllowedWhenProtective`, except the CSV export, which is a GET.

## 17. Tests

Each anti-goal gets tests. The most important:
- **Visibility matrix.** For each route (list, page, CSV, project box, notification link, link request), these users see exactly what section 7 says, and nothing more:
  - a Handle holder, a Read holder and an all-category holder;
  - a Financial-scope holder, when the category is marked and when it is unmarked;
  - the owner, the PIC and an obligation PIC;
  - a project member, an external partner, the Enterprise Administrator with no group, and an unrelated user.
- **Leaving.** A user removed from a group, or disabled, is refused on their next request. Their open contracts trigger the "needs a new PIC" notice to handlers, or to Administrators when no handler is left.
- **Reminders:**
  - Each row of section 10 fires once per key, on the right day.
  - None fires while the register is Off, for Draft or closed contracts, or in protective mode.
  - The email text contains no value, counterparty or document reference.
- **Lifecycle:**
  - Conditions move a contract to Active.
  - The day after the end date, a non-renewing contract becomes Expired, and an automatically renewing one gets a new term.
  - A repeating obligation creates its next occurrence.
- **Link requests:** an unknown reference gives the same answer as a known one. Confirming makes the link, and declining tells the requester.
- **CSV:** the rows and columns match the screen for each kind of viewer.
- **Off:** every contract route answers 404 while the register is Off.

## 18. Documents

- **User guide:** a new chapter, "Contracts", for handlers, readers, owners and PICs, and for Administrators setting it up.
- **Glossary:** contract, obligation, handler, contract access group, notice deadline.
- **Reference documents:**
  - the Permission Matrix, new section 12;
  - the Configuration Catalogue, C133–C137;
  - the decision register, D167–D169;
  - an Intent Card note that contract management joins V1.0 as a scope decision, while procurement and accounting stay outside.

## 19. Left to the builder

- Screen layout details within the existing style, and how the report page's filters keep their state.
- Whether the next contract number comes from a sequence or a counter row, provided numbers are never reused.
- Index choices for the report page. The target is 2,000 contracts and 20,000 obligations, with the page answering in under a second.
- How the daily job splits its work, provided it is idempotent and safe to rerun.

## 20. Build

- **When:** a fifth stream, starting from main once stream 2 (task features) has merged. It needs stream 2's repeat-rule code for repeating obligations.
- **Setup:** migration 0062, its own test database on port 55449, and the same rules as the other streams.

## 21. My calls, for the Product Owner to check

1. The Enterprise Administrator sees no contract content unless a group gives them a right. They manage the structure only.
2. The owner and PIC always see their own contract in full, values included, even without a group.
3. External partners never hold contract access and don't see a project's Contract section.
4. A project names **one** contract. A contract can be named by many projects. A sub-project shows its parent's contract unless it names its own.
5. A Project Manager requests a link by number or reference; a handler confirms. The answer never reveals whether the contract exists.
6. Obligations aren't project tasks. A Project Manager can propose one as a task with one click.
7. New contracts need no approval step. Handlers are the contract team, and every change is recorded.
8. Counterparty is free text. There is no supplier list in this version.
9. Kainow doesn't calculate stamp duty or legal deadlines. Handlers enter the dates.
10. Reminder and overdue wording never includes value, amounts, counterparty or document reference.
11. The default reminder days are 30, 7 and 1 before an obligation, and 90, 30 and 7 before a notice deadline or expiry. "Expiring" means within 90 days, and handlers are told after 7 days overdue.
12. CSV export is for group holders only, not for people who are only an owner or PIC.
13. A project's "Contract management" setting is changed by its Project Manager or a Deputy. The Contract section is expanded by default when Required, and each person's collapsed or expanded choice is remembered.

## 22. Settled after the builder check

These rules answer the reviewer's questions. They override anything earlier in this document that reads differently.

1. **The summary, and who sees it.**
   - The summary is: number, title, category, counterparty, relationship, status, start and end dates, owner and PIC.
   - People on a linked project see it, because the Product Owner asked for the contract's essentials on the project. The counterparty is part of those essentials.
   - An **obligation's PIC** sees their own obligation in full, plus the summary.
   - On the report page, someone whose only access is as an obligation PIC sees the contract as a row with the summary columns only. Its Next action is their own obligation, and its counts cover only those rows.
   - The value, amounts, notes, document reference, terms history and other obligations stay with the full-access people in section 2.
2. **Contract emails.**
   - Contract notices don't use the per-project action-item email or its per-project preferences, because contracts have no project.
   - Each daily run sends **one "Contracts" email per person**, listing that run's notices for them, through the outbox like the operations notices (`ops/notify.ts`).
   - Before sending, the dispatcher checks a new relevance variant: the person is still active, still has access, and at least one listed item is still open. Otherwise the email is dropped.
   - There is no per-person opt-out in this version, because these are obligations of the organisation. The bell notices are as in section 10.
3. **Missed days.**
   - **Catching up:** each reminder fires on the first run **on or after** its day, at most once per key. If it is more than 7 days late, only the overdue or expired notice is sent and earlier advance reminders are skipped.
   - **Status changes:** Expired, automatic renewal and Conditions met also happen on the first run after their day.
   - **While protective mode is on:** nothing runs.
   - **While the register is Off:** nothing runs. When it is turned On again, the next run applies status changes and sends at most one current notice per open item, overdue or upcoming. There is no backlog.
4. **Leaving Draft.**
   - A handler uses **Mark signed**, which requires the Signed on date.
   - The contract then becomes **Pending conditions** if it is conditional, otherwise **Active**.
   - An Active contract whose start date is in the future shows "Starts 1 Mar 2027". Its reminders run from signing.
5. **Link requests.**
   - **Where requests live:** in their own table, `contract_link_requests`, with:
     - project, requested reference, relationship, the matched contract (nullable) and status (open, confirmed, declined, withdrawn);
     - who and when.
     `contract_project_links` holds only confirmed links, so a declined or withdrawn request never blocks a new one.
   - **Matching:** a request is matched against contract numbers and references when it is made.
   - **Unmatched requests:** these stay "Link requested" for the Project Manager, who may withdraw them.
     - After 30 days they show "Not found yet: check the reference with your contract team". Nobody is told anything sooner.
     - A contract created later with that reference doesn't pick up an old request; the Project Manager requests again.
   - **The handler's project picker:**
     - It lists every project that is not Closed (Draft, Planned, Active or Deferred; D189), by number and name.
     - Handlers are organisation staff, and only the project's name is shown.
     - Linking a project whose "Contract management" is Not required sets it to Required, recorded on the project with the handler as actor.
6. **Sub-projects.**
   - A new sub-project takes its parent's "Contract management" setting as its default.
   - A sub-project set to Not required hides the section, even if its parent has a contract.
   - In the audit example, the department sub-projects start as Required and show the parent's contract.
7. **Days are calendar days** for C134–C137 and "every 7 days overdue". Contract deadlines are legal dates, so reminders don't move for weekends or holidays.
