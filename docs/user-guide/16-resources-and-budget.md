# Resources and budget

*Anyone in the project, and Audit and Oversight holders, can read the resource lines. Changing them: the Project Manager, Deputies, the Owner and Sponsors. Financial figures: the project's finance readers only. Recording spending: the Project Manager and Deputies.*

## What this is for

The **Resources** tab records what the project uses: equipment, rooms, people's time and anything else it needs. It also holds the project's **Finance** section, when the project tracks money.

Kainow records use; it does not book anything. The tab says so at the top: "Usage records, not bookings". If two projects need the same thing at the same time, Kainow warns, but the people concerned arrange it between themselves.

![The Resources tab: the count of lines by status, the resource lines, the people on the project and the Finance section](images/resources.png)

While the project is **Deferred** or **Closed**, everything on this tab is read-only: "Resources and finance cannot be changed while the project is Deferred or Closed."

## The resource lines

The **Resources** box starts with tiles counting the lines by status: **Needed**, **Arranged**, **In use**, **Finished** and **Cancelled**. A tile **Past needed-by date** appears when any line still marked **Needed** has passed its needed-by date.

Finished and cancelled lines are hidden at first. Tick **Show finished and cancelled (N)** to see them.

The table has these columns:

- **Resource**: a catalogue item as its reference and name, for example "EQ-01 · Projector", marked "(retired)" if the item has since been retired; or a one-off resource, for example "Projector (one-off, Equipment)";
- **Status**, with **Past needed-by date** when the line is still **Needed** and that date has passed;
- **Quantity**: for example "3 Days", or "Not provided";
- **Period**: "… to …", "from …", or "Period not provided";
- **Needed by**: a date, or "Not set";
- **Details and actions**: notes, the overlap warning, the line's buttons and **History**.

When there are no lines: "No resources have been recorded for this project yet."

### Adding a line

*Project Manager, Deputy, Owner or Sponsor; while the project is Draft, Planned or Active.*

1. Choose **+ Add resource**. "This records that the project uses the resource. It does not book it."
2. Under **Resource**, choose one of:
   - **Catalogue item**: search by reference or name in **Search catalogue items**, then pick from **Catalogue item**. The catalogue is the organisation's shared list, kept by the Administrator and the people they allow.
   - **One-off resource**: something not in the catalogue. Choose its **Kind** (**Equipment**, **Facility** or **Other**) and give a **Description** of 1 to 200 characters.
3. Fill in what you know. Every field below is optional:
   - **Quantity** with its **Unit**: **Hours**, **Days**, **Person-hours**, **Person-days**, **Items**, **Seats** or **Square metres**. Give both or neither.
   - **Starts on** and **Ends on**: the period of use. An end date needs a start date.
   - **Needed by**.
   - **Notes**, up to 2,000 characters.
4. Choose **Add resource**. The line starts as **Needed**.

**Edit** changes a line later. Its kind (catalogue item or one-off, and a one-off's kind) stays as it was. "Saving records the change in the line’s history."

### Statuses

| Status | Means |
| --- | --- |
| **Needed** | The project needs it; nothing is arranged yet. |
| **Arranged** | Its use has been arranged, outside Kainow. |
| **In use** | The project is using it now. |
| **Finished** | The project no longer uses it. |
| **Cancelled** | The need was withdrawn. Final. |

To move a line, pick the status in its **Status of …** list and choose **Set status**. A line moves freely between **Needed**, **Arranged**, **In use** and **Finished**, in any order.

**Cancel resource** asks for a reason: "Reason for cancelling (cannot be undone; add a new line if the need returns)". Choose **Cancel this resource**, or **Keep it**. A cancelled line takes no more changes.

**History** lists every step of the line, with who and when, for example "Status changed. Status: Needed → Arranged".

### The overlap warning

When another project records the **same catalogue item** for a period that overlaps yours, the line shows:

"⚠ Also recorded by N other project(s) in this period: …. This is not a booking. Arrange use with the resource's owner outside Kainow."

- Projects you can open are named. The rest are counted, as "N project(s) you can't see". Nothing else about their lines is shown.
- Both lines need a start date. A line with no end date runs on indefinitely.
- Cancelled lines, one-off resources and lines with no start date never cause a warning.
- The warning blocks nothing.

## People

The **People** box lists "People on the project and their open tasks": each person, their **Roles**, their **Department** and their **Open tasks** (with how many are **overdue**). Choose a name to see their work on the **Work** tab.

**Department** reads "Not recorded" for everyone in this version.

## The Resources report

The **Report** box offers "A printable page of this project's resource records, and the same as a CSV file."

- **View report** opens the **Project resources report**: the project, its owning department and when the report was made, then the sections **Resources**, **Needed-by date passed**, **People** and, for finance readers only, **Finance**. Choose **Print** to print it.
- **Download CSV** gives the same records as a spreadsheet file.

Anyone who can read the Resources tab can open the report and download the CSV. This is separate from the CSV exports in [Outputs and exports](17-outputs-and-exports.md), and the Administrator's export switch does not apply to it.

## Finance

### Is the project tracking money?

The project's **Financial tracking** setting is **Not required** (the default) or **Enabled**. It is set in the **Finance** box of the project's **Settings** (see below).

| Tracking | What people see |
| --- | --- |
| **Not required** | "Financial tracking: Not required". Finance readers also get **Finance history** if there are earlier entries: "Financial tracking is not required for this project. Earlier entries are kept here for reference." |
| **Enabled**, and you are not a finance reader | "Financial tracking is on; figures are visible to the project's finance readers." |
| **Enabled**, and you are a finance reader | The figures and buttons below. |

### Who may read the figures

| Person | Reads the figures |
| --- | --- |
| Project Manager, Deputies, Owner, Sponsors | Always |
| Members | Only if the project's Finance settings tick **Members** |
| Audit and Oversight holders | Only if the project's Finance settings tick **Audit and oversight holders** |
| The Administrator, with no role in the project | Never |

### The figures

All amounts are in the project's **reporting currency**, shown in the heading, for example **Finance (MYR)**.

- **Budget**: the approved budget, with when it was approved, or "No budget is approved yet". A budget of 0 is a real, approved budget of zero.
- **Spent**: the recorded spending, with "N% of the approved budget used".
- **Balance based on recorded expenditure**: shown only once a budget is approved.
- Lines such as "Over budget" and "Recorded spending reached 80% of the approved budget (advisory)."
- "Not in totals: … awaiting conversion", for spending in another currency not yet converted.
- "Awaiting approval: N correction(s), refund(s) or conversion(s)".
- For the Project Manager, the Owner and Sponsors: "AI spending this month (separate, not included): …", with **Open AI usage**. See [AI help](13-ai-help.md).

All figures are "Based on recorded entries": what people have recorded in Kainow.

### Proposing and approving a budget

*Proposing: the Project Manager, a Deputy, the Owner or a Sponsor; while the project is open and tracking is Enabled. Approving: the Owner or a Sponsor.*

1. Choose **Propose change**. "The budget changes only once the change is approved. An amount of 0 is an approved budget of zero, not a missing one."
2. Give the **New budget** and a **Reason**, and choose **Propose change**. "Budget change proposed. It waits for approval."

The proposal shows in the Finance section and goes through the project's approval count, like any other change (see [Changing approved work](09-changing-approved-work.md)). When the Owner or a Sponsor proposes it, that counts as the first approval. With the usual count of one approval, their budget is approved at once.

### Recording spending

*Project Manager or Deputy; while the project is open and tracking is Enabled.*

1. Choose **Record spending**. "Recorded straight away. Later changes are proposed as a correction, refund or conversion, and need approval."
2. Give **Spent on** (the date), **Amount**, **Currency** and a **Description** (up to 500 characters), and if you like a **Reference** (up to 100 characters).
3. Choose **Record spending**. "Spending recorded."

**Spending list** shows the **Budget versions** and the "Recorded spending, in date order", with what each entry counts for and any changes and approvals.

### Other currencies

**Currency** offers the currencies the organisation has enabled (by default MYR, SGD and USD). An entry in a currency other than the reporting currency is marked **Not in totals**: "Not in totals until a conversion to … is approved."

Kainow never converts amounts by itself. A Project Manager or Deputy proposes a **Conversion** with the converted amount, the **Rate** and the **Rate date**, and the Owner or a Sponsor approves it. Only then does the entry count in the totals.

### Corrections and refunds

An entry is never edited. Instead, a Project Manager or Deputy chooses **Propose correction, refund or conversion** on the entry. "The entry stays as recorded; the change applies once it is approved."

| Kind | What you give |
| --- | --- |
| **Correction** | The **Counted amount**: what the entry should count for. It may be 0. |
| **Refund** | The **Refunded amount** and the **Refund date**. It cannot be more than the entry counts for. |
| **Conversion** | For an entry in another currency only: the **Converted amount**, **Rate** and **Rate date**. |

Each needs a **Reason**. Choose **Propose**: "Change proposed. It waits for approval." The Owner or a Sponsor approves it under the project's approval count. An entry in another currency must be converted before it can be corrected or refunded.

The Owner and Sponsors can propose budget changes but not corrections, refunds or conversions.

### Warnings

Kainow warns when recorded spending reaches two levels of the approved budget: **80% and 100% by default**. The Administrator sets the organisation's levels; a project can set its own in its Finance settings where the Administrator allows.

When spending first rises past a level, the Project Manager, Deputies, the Owner and Sponsors get a notice in Kainow (not by email), for example "…: recorded spending reached 80% of the approved budget (advisory)." Warnings are advisory: nothing is ever blocked, and spending can go over budget.

## The project's Finance settings

*Shown to the Project Manager, Deputies, the Owner, Sponsors and the Administrator. Changing them: the Project Manager, the Owner or a Sponsor when the Administrator allows projects to (it does by default), and the Administrator always; while the project is Draft, Planned or Active.*

In the project's **Settings** tab, the **Finance** box holds:

- **Financial tracking**: **Not required** or **Enabled**.
- **Reporting currency**: one of the enabled currencies. The organisation's default is shown as a hint. It is needed to turn tracking on, and is fixed once the project has any budget, spending or budget proposal: "The reporting currency is fixed once figures exist."
- **Warning thresholds**: **First warning (%)** and **Second warning (%)**, whole numbers from 1 to 200, the first below the second. "Leave both empty to follow the organisation's 80% and 100%."
- **Who can read financial detail**: "The Project Manager, Deputies, Owner and Sponsors always can." Tick **Members** and **Audit and oversight holders** to add them.
- **Reason**, "Recorded with the old and new values."

Choose **Save finance settings**.

**Turning tracking off** keeps everything. Choose **Review what is kept**: "Finance sections will be hidden. N entries, N budget versions and N pending approvals are kept. Finance readers can still open Finance history." Then **Confirm and turn off**, or **Cancel**.

The box says who may change it, for example "The Project Manager, Owner or a Sponsor can change these settings, and the Administrator. Deputies and others can only read them." Its **History** lists every change, with the old and new values.

## Rules you will meet

> **Kainow says:** "Only the Project Manager, a Deputy, the Owner or a Sponsor can change resource lines, and not while the project is Deferred or Closed."

> **Kainow says:** "Enter both a quantity and a unit, or neither."

> **Kainow says:** "Enter a start date for the period."\
> **Why:** an end date was given without a start date.

> **Kainow says:** "This line is cancelled."\
> **Why:** cancelling is final.\
> **What to do:** add a new line if the need returns.

> **Kainow says:** "Only the project's finance readers can see financial detail."\
> **Who can help:** the Project Manager, the Owner or a Sponsor can add Members, or Audit and Oversight holders, as finance readers.

> **Kainow says:** "Only the Project Manager or a Deputy can record spending, and not while the project is Deferred or Closed."

> **Kainow says:** "Only the Project Manager or a Deputy can propose a correction, refund or conversion."

> **Kainow says:** "Financial tracking is not required for this project."\
> **Why:** spending is recorded only while tracking is Enabled.

> **Kainow says:** "Financial tracking is not required for this project, so finance changes cannot be approved."

> **Kainow says:** "Convert this entry before correcting or refunding it."

> **Kainow says:** "A refund cannot be more than the entry's counted amount (…)."

> **Kainow says:** "The reporting currency is fixed once figures exist."

> **Kainow says:** "Choose a reporting currency to turn on financial tracking."

> **Kainow says:** "Your organisation's Administrator manages finance settings for projects."\
> **Why:** the Administrator has not allowed projects to manage their own finance settings.\
> **Who can help:** an Enterprise Administrator, who can always change a project's finance settings while the project is open.

## Related

[Project settings](18-project-settings.md) · [Changing approved work](09-changing-approved-work.md) · [Outputs and exports](17-outputs-and-exports.md) · [For Enterprise Administrators](24-administrators.md)
