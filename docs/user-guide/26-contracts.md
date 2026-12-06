# Contracts: the register, obligations, reminders and a project's contract

*For contract handlers, readers, owners and people in charge (PICs), and for Enterprise Administrators setting it up. The Contracts menu item and everything in this chapter appear only when an Enterprise Administrator has switched the contract register On. It is Off at first.*

## What this is for

An organisation holds many agreements: purchasing contracts, software licences, MOAs and MOUs, legal and corporate documents. They run for different lengths, and each has dates that matter: a notice deadline, an expiry, a payment, stamp duty. The **contract register** keeps them in one place. It shows who owns each contract, who follows it up, what happens next, and reminds the right people before a date passes.

Three things to know first:

- **Kainow keeps a reference, never the file.** The signed document stays in the organisation's own store. Kainow holds a line such as "Legal vault, LV-2026-031" to say where it is kept.
- **Contracts are confidential.** Who sees a contract depends on groups the Administrator sets up, not on projects. See [Who sees what](#who-sees-what).
- **Nothing is deleted.** A draft is withdrawn, a contract is closed, an obligation is cancelled. Every change is recorded with who, when and, where it matters, why.

Kainow does not run bids or purchase orders, does not pay anything and is not the finance ledger. A payment obligation only records that a payment is due and when it was made.

## Who sees what

**Contract access groups.** The Administrator makes groups, such as "Legal", "Leadership", "Finance", "MOA & MOU desk" and "Compliance desk", and gives each group a right on some contracts. A right is one of:

- **Handle**: create, edit, renew, terminate, close and withdraw contracts, and manage their obligations.
- **Read**: see everything about those contracts, values and document references included, and export them.

A right covers one **category** (for example "MOA & MOU"), **all Financial categories**, or **all categories**. If your groups give you more than one right on a category, the stronger one counts. A person who handles contracts is called a **handler**.

**Others who see a contract:**

- The contract's **owner** and **PIC** always see that contract in full, with its obligations, even if they are in no group.
- An **obligation's PIC** sees their own obligation in full, and the contract's **summary**: number, title, category, counterparty, relationship, status, start and end dates, owner and PIC. No value, amounts, notes, document reference, terms history or other people's obligations.
- People on a project that names the contract see that same summary, in the project's Contract section.

**Everyone else sees nothing.** Kainow answers as if the contract did not exist.

- The **Enterprise Administrator** sets up categories and groups but sees no contract unless a group they belong to gives them a right. They may add themselves to a group; that is recorded like any other change.
- **External partners** never hold contract access, never see the Contracts menu, and never see a project's Contract section.
- Access is checked on every request, against the groups as they are now and whether the account is Active. Remove someone from a group, or disable their account, and their next click shows nothing. A link to a contract that is forwarded to the wrong person shows nothing too.

## The Contracts page

Choose **Contracts** in the side menu. You see it if you hold any contract right, or you are the owner or PIC of an open contract or obligation.

A line above the table counts the open contracts, the contracts expiring, the overdue obligations and the contracts pending conditions, all within what you may see.

The page has five views:

| View | Shows |
| --- | --- |
| **All** | Every contract you may see |
| **Expiring in 90 days** | Active contracts whose end date or notice deadline is within the expiring window (90 days unless the Administrator changed it) |
| **Obligations overdue** | Contracts with an open obligation past its due date |
| **Pending conditions** | Signed contracts still waiting for their conditions |
| **Closed** | Closed and withdrawn contracts |

Below the views you can filter by **Category**, **Status**, **Owner**, **PIC** and **Department**, and **Search**.

Each row shows the number (such as C-0142), title, category, counterparty, owner, PIC, **Next action** with its due date, the end date and notice deadline, and the status. Next action is the earliest open obligation; when it is late the row says, for example, "Stamp duty (overdue 3 d)". The **Value** column appears only on rows where you hold Read or Handle on the category, or you are the owner or PIC. If you see a contract only as an obligation's PIC, the row has the summary columns only, and Next action is your own obligation.

**Export CSV** downloads exactly the rows and columns you see under the current filters. It is for Read and Handle holders only. Someone who sees contracts only as an owner or PIC has no **Export CSV** button. Each export is recorded, with the filters and the number of rows.

The status words are shown as text, so you never rely on colour: **Draft**, **Pending conditions**, **Active**, **Expired**, **Terminated**, **Closed** and **Withdrawn**. **Expiring** is shown on Active contracts that are inside the window; it is not a status of its own.

## Adding a contract

Handlers choose **Add contract** on the Contracts page. Fill in:

- **Title** (up to 200 characters) and **Category** (a category that is not retired, and that you handle).
- **Counterparty** (up to 200 characters, free text), for example "Vendor A", "University X" or "Landlord B". There is no supplier list.
- **Reference** (optional): the organisation's own number. It must be different on every contract.
- **Department** (optional), from the departments list.
- **Owner**, who is accountable, and **PIC**, who follows it up day to day. The PIC may be the owner. Both must be active people from the organisation.
- **Term**:
  - **Fixed period**: a start and an end date.
  - **Open-ended**: a start date and no end. Set a review date.
  - **One-off**: a single date.
- **Renewal** (for a fixed period): **None**, **Renews automatically** or **Renewal by decision**.
- **Notice period** (optional, in days). Kainow shows the **notice deadline**: the end date minus the notice period.
- **Conditional**: Yes or No. A conditional contract waits in **Pending conditions** until its conditions are met.
- **Value** (optional): an amount and a currency from the enabled currencies. "Not provided" is never read as zero.
- **Document reference** (optional, up to 300 characters) and **Notes** (optional, up to 2,000 characters).

Kainow gives the contract its number, C-0001 upwards. A number is never used again, even for a withdrawn draft.

A new contract is a **Draft**. Drafts send no reminders. If a draft never goes ahead, choose **Withdraw**, with a reason.

## Signing, and conditions

For a conditional contract, a handler first adds each condition as an obligation of type **Condition**, while it is still a draft. Kainow does not let a conditional contract be marked signed until it has at least one condition: "Add the conditions before marking it signed."

When the contract is signed, choose **Mark signed** and give the **Signed on** date.

- A conditional contract becomes **Pending conditions**. When the last condition is marked Done or Waived, the contract becomes **Active** and the owner is told.
- Any other contract becomes **Active**. If its start date is still ahead, the page says "Starts 1 Mar 2027". Its reminders run from the signing.

## Obligations

An obligation is a dated action under a contract. On the contract page, handlers choose **Add obligation** and give:

- **Type**: Payment, Stamp duty, Deliverable, Condition, Review, Renewal decision, Notice or Other.
- **Title** (up to 200 characters) and **Due date**.
- **PIC**, the person who sees it through. It starts as the contract's PIC.
- **Amount** (optional, for Payment and Stamp duty), in an enabled currency.
- **Repeats** (optional): every week, every month on a day (1 to 28, or the last day), or every year, ending on a date or after a number of times (up to 104). Contract obligations count **calendar days**, because contract dates are legal dates: they do not move for weekends or holidays.

An obligation is **Open**, **Done** (with the date done, and an optional note and evidence reference), **Waived** (with a reason) or **Cancelled** (with a reason).

- Handlers add, change and cancel obligations. A handler, the contract's owner or the obligation's PIC can mark one **Done**.
- When a repeating obligation is marked Done or Waived, the next one is made with the next due date. Only one is open at a time.
- **Stamp duty** is an ordinary obligation that the handler adds with its due date. Kainow does not work out duty or legal deadlines. Those are set by law and change, so handlers enter the dates.
- For a fixed-period contract with **Renewal by decision**, or with a notice period, Kainow adds a **Renewal decision** obligation itself. It is due on the notice deadline, or 30 days before the end date if there is no notice period. A handler may change its date. If a handler changes the end date, the notice period, the renewal type or the term type, an open decision moves to the newly worked-out date (the notice deadline, or 30 days before the end date); if the contract no longer needs a renewal decision, it is cancelled, and if it newly needs one, Kainow adds it.

## Renewing, terminating and closing

On the contract page, handlers may:

- **Renew**: give a new end date, and if they wish a new value and document reference, with a reason. The contract keeps its number. Each term stays in the history with its dates and value.
- **Terminate**: end it early, with a reason. The status becomes **Terminated**.
- **Close**: formally close it, with a reason and an optional closing note. Only an **Expired** or **Terminated** contract, or a one-off whose date has passed, can be closed.
- **Withdraw**: for a draft that never went ahead.

A reason is also needed to change the owner, the PIC, the dates or the value. Every edit after Draft records the old and new values.

**Renews automatically.** Kainow tells the owner and PIC before the notice deadline, so they can stop it. On the end date, the first daily run after it makes a new term. If the end date plus one day falls on the same day of the month as the start date, the new term is the same number of whole months (a 12-month licence renews for 12 months). Otherwise it is the same number of days.

**Expired.** If a contract was not renewed, it becomes **Expired** on the first daily run after its end date.

## Reminders and follow-up

A daily job runs at 08:45 (UTC+8). Each reminder is a notice in the bell, and the day's notices for you are also sent as **one "Contracts" email**. There is no per-person opt-out: these are the organisation's obligations. Overdue notices are urgent.

| What | When | Who is told |
| --- | --- | --- |
| Obligation due | 30, 7 and 1 days before | The obligation's PIC and the contract's owner |
| Obligation overdue | The day after it was due, then every 7 days while it is open | The same people. After 7 days overdue, also the handlers of the category. |
| Notice deadline | 90, 30 and 7 days before | Owner, PIC and the handlers |
| Expiry | 90, 30 and 7 days before the end date, for contracts that do not renew automatically | Owner, PIC and the handlers |
| Automatic renewal coming | 90, 30 and 7 days before the end date | Owner and PIC |
| Expired | The day after the end date | Owner, PIC and the handlers |
| Conditions met | When the contract becomes Active | The owner |

The Administrator can change the reminder days and the overdue delay (see below). These are the defaults. Days are calendar days.

The wording carries only the contract number, title, obligation title and dates, for example "C-0142 Cloud ERP licence: notice deadline in 30 days (2 Feb 2027)". It never carries the value, an amount, the counterparty, notes or the document reference. The link goes to the contract page, which checks your access again.

**Only open items are reminded.** Contracts that are **Pending conditions**, **Active**, **Expired** or **Terminated** are reminded, because obligations stay owed after an end. **Draft**, **Closed** and **Withdrawn** contracts never are. An email still waiting to go is dropped if the register has been switched Off, you are no longer Active, or none of its items is still open and visible to you.

**Changed dates.** Reminders follow the dates as they are now. If a handler moves an obligation's due date, or a contract's end date or notice period, the reminders start again from the new date, even if some were already sent for the old one.

**Missed days.** Each reminder goes out on the first daily run on or after its day, and once only. If a run is more than 7 days late, only the overdue and expired notices go out, not the earlier warnings. Nothing runs while the register is Off or Kainow is in protective read-only mode. When the register is switched On again, the next run sends at most one current notice for each open item. There is no backlog.

**Nobody left in charge.** If someone is disabled while they are the owner or PIC of an open contract, or the PIC of an open obligation, the handlers of each affected category get one notice, "C-0142 needs a new PIC". If a category has no active handler, the Enterprise Administrators get it. Each day Kainow also looks for categories with open contracts and no active handler, and tells the Administrators once per episode. A disabled person stays listed in their group, marked "Account disabled", but has no access.

An Enterprise Administrator cannot mark someone as an external partner while they are the owner or PIC of a contract that is not Closed or Withdrawn, the PIC of an open obligation, or a member of a contract access group. Kainow names each one, for example "PIC of contract C-0142" or "member of contract access group Legal". Ask a handler to name a new owner or PIC, and remove them from the group, first.

## A project's contract

Some projects exist to deliver what a contract requires. Others must be finished before a contract can be signed. A project can name one such contract.

**Contract management** is a setting on each project: **Not required** (the default) or **Required**. The Project Manager or a Deputy sets it on the **New project** page, or later in the project's **Settings** (it asks for a reason when you change it on an existing project). It exists only while the register is On. A new sub-project starts with its parent's setting.

When it is **Required**, a **Contract** section appears on the project's Overview, and on the New project page. It is a button that opens and closes the section, and it is open at first. Kainow remembers, for you, whether you left it open or closed. When it is **Not required**, the section is hidden. Setting it back to Not required keeps any link, and it returns if you set it to Required again.

**The relationship** is one of:

- **Delivers this contract**: the project exists because of it.
- **Prerequisite for this contract**: the contract cannot be signed until the project is done.

A contract may be named by many projects. A project names at most one.

**What the section shows** is read live from the register each time the page is shown. Nothing is copied to the project. A renewal or a new PIC in the register shows on every linked project at once. It shows the number, title, category, counterparty, relationship and status, the start and end dates, the next obligation and its due date, and the owner and PIC. It never shows the value, amounts, notes, document reference or other obligations. People who have contract access get a link through to the contract page. External partners on the project do not see the section.

**Linking.**

- A **handler** links a contract from the contract page (**Link a project**), by choosing the project from a list of open projects (Planned, Active or Deferred), or from the project's own Contract section. Their list holds only contracts they handle. If the project's Contract management was Not required, linking sets it to Required, and the project's history shows the handler did it.
- A **Project Manager or Deputy** who is not a handler enters the contract's number or reference and chooses **Request link**. The answer is always the same: "Link requested". Kainow does not say whether such a contract exists. If it does, the handlers of its category are told, and can confirm or decline. If it does not, the request stays as "Link requested" and the Project Manager may withdraw it. After 30 days it reads "Not found yet: check the reference with your contract team". A contract made later with that reference does not pick up an old request; request again.
- A handler or the Project Manager can unlink it, with a reason.

**Sub-projects** show their parent's contract, labelled "From the parent project", unless they name their own. A sub-project set to Not required hides the section even if its parent has a contract. **Duplicating a project** never copies the contract link.

**Closing a project** that is a prerequisite for a contract tells the contract's owner: "Project X, a prerequisite for C-0150, is closed." The handler still marks the contract's conditions.

**Propose as task.** On the Contract section, a Project Manager can choose **Propose as task**. It opens an ordinary task proposal, filled in with the next obligation's title and due date, to be authorised in the usual way. The obligation and the task are separate. Finishing one does not finish the other. See [Proposals and authorising](08-proposals-and-authorising.md).

## For Enterprise Administrators: setting it up

1. Open the **Access settings** page and find the **Contract register** box. Choose **On**, give a **Reason**, and save. It is Off at first. The change is recorded with the old and new value. When you turn it **Off** again, nothing is lost: contracts, groups and history are kept but hidden and silent, and the box tells you how many open contracts and obligations will stop being reminded.
2. Choose **Set up categories and groups**. This opens the page at `#/contract-admin`. While the register is Off, only the box works; every other contract page answers as if it did not exist, so turn it On first.
3. **Categories.** Add the kinds of contract, such as "MOA & MOU", "Compliance", "Corporate", "Legal documents", "Purchasing" and "Software licences". Each has a name (different from every active category), an optional description, a **Financial** mark and a status, **Active** or **Retired**. A retired category cannot be used for new contracts, but its contracts stay and still show. You can restore it. Changing the Financial mark takes effect at once for every group that holds "all Financial categories", and needs a reason.
4. **Groups.** Add a group, add its members (active people from the organisation only; an external partner is refused: "External partners can't hold contract access."), and give it rights: **Handle** or **Read**, on one category, all Financial categories, or all categories. Leadership usually gets **Read** on all categories. The CFO and a finance member get **Read** on all Financial categories.
5. Every change to a group, a member or a right is recorded with who, when, a reason, and the old and new state. The page shows this history.
6. **Reminder settings** are on the same box: the **obligation reminder days** (30, 7, 1), the **notice and expiry reminder days** (90, 30, 7), the **Expiring window** (90 days) and the **overdue days before handlers are told** (7). Each of the first two takes one to three different numbers from 1 to 365.

You manage the structure, not the contracts. You see no contract unless a group that you belong to gives you a right.

## Rules you will meet

> **Kainow says:** "External partners can't hold contract access."\
> **Why:** contract access is for active people from the organisation only. Add them to no group.

> **Kainow says:** "That category is retired. Restore it first."\
> **Why:** a retired category cannot be used for a new contract or a new right until the Administrator restores it.

> **Kainow says:** "Add the conditions before marking it signed."\
> **Why:** a conditional contract waits in Pending conditions until its conditions are met, so it needs at least one Condition obligation before it is signed.

> **Kainow says:** "Give a reason for the change (up to 1,000 characters)."\
> **Why:** the change you are making is recorded, and it needs a reason.

> **The contract page, or the Contracts menu, is not there.**\
> **Why:** the register is Off, you hold no contract right, or your access has ended. Kainow does not say which, so as not to reveal that a contract exists.

## Related

[For Enterprise Administrators](24-administrators.md) · [Project settings](18-project-settings.md) · [Projects](05-projects.md) · [Reminders, notifications and emails](21-reminders-and-emails.md) · [Glossary](glossary.md)
