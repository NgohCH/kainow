# Outputs and exports

*Submitting an output: anyone with a role in the project. Registering, filing and asking for approval: the Project Manager and Deputies. Approving a version: the Owner or a Sponsor. Changing who may read an output: the Project Manager, the Owner or a Sponsor. Reading: the output's audience.*

## What this is for

An output is a document the project produces: a report, a specification, a set of minutes, an export. The **Outputs** tab is the project's register of them. Each output has a page with its versions, where it is filed, whether a version is approved, and who may read it.

The tab is shown to people who can read the project's content: everyone with a role, and Audit and Oversight holders.

An output's life:

1. Someone **submits** it: a draft report, a file, or a link.
2. The Project Manager or a Deputy **registers** it (or declines it).
3. They **file** each version in SharePoint or OneDrive.
4. They **ask for approval** of a version, and the Owner or a Sponsor **approves** it.

![The Outputs tab: the register of outputs, with their report type, issue date, status, latest version, filing and last check](images/outputs.png)

## The register

The **Outputs** tab shows:

- tiles **In the register**, **Waiting to be registered** (marked **Submitted**) and **Access review needed** (marked **Needs review**);
- filters: **Status** (**Any**, **Submitted**, **Registered**, **Declined**, **Withdrawn**), **Report type or category**, **Year** and **Search titles**;
- the **Outputs register** table: **Title** (with **AI-assisted** or **Restricted** where they apply), **Report type**, **Issue date**, **Status**, **Latest version**, **Filing** and **Last check**.

**Latest version** reads, for example, "Version 2: Draft — not approved", "Version 1: Approved", or "None".

You see only the outputs you may read. A submission that is not yet registered is seen only by the person who submitted it, the Project Manager and Deputies.

On a parent project, **Across the sub-projects** brings together its sub-projects' outputs. See [Sub-projects](20-sub-projects.md).

## Submitting an output

*Anyone with a role in the project; while the project is Draft, Planned or Active.*

**A file or a link.** Choose **Submit an output**. "It waits for the Project Manager or a Deputy to register it. Submitting does not file or approve it."

1. Under **What are you submitting?**, choose **A file from this computer** or **A link to a document in SharePoint or OneDrive**.
2. Give a **Title**, and if you like a **Suggested report type** (or **Let the Project Manager choose**).
3. Attach the **File**, or give the **Link**:
   - A file may be Markdown, Word (DOCX), PDF or CSV, up to 10 MiB, in a format the project makes (its **Formats it makes** setting; see below). "Do not upload files holding passwords or keys."
   - A link must point to an approved storage location. "Kainow keeps the document where it is and does not manage its sharing."
4. Choose **Submit**.

**A draft report.** Open the draft under **Drafts** and choose **Submit as output** (see [AI help](13-ai-help.md)). Choose the **Format** (Markdown, DOCX or PDF, as the project allows), a **Title** and a **Suggested report type**. "The file is made from this exact version. Who may read it follows the material the draft was built from."

When some of the project's readers cannot read the material an output was built from, it starts **Restricted**, to the Project Manager, Deputies, the Owner and Sponsors who can read that material, and the person who submitted it.

## Registering

*Project Manager or Deputy; while the project is Draft, Planned or Active.*

Open the submission and choose one of:

- **Register**. "Registering does not file or approve it. File each version afterwards, then ask for approval." Give:
  - the **Title** and **Report type**;
  - **Also list under**: "Optional categories, for finding it later.";
  - **Issue date**: "Today (UTC+8) when left empty. Its year is the filing year.";
  - **Contributing people**, each with their department, and **Contributing departments**;
  - **Who may read it** (see below).
- **Decline**, with a reason. "The submitter still sees it, marked Declined. Nothing is deleted."
- **Add to an existing output**: the submission becomes a new version of a registered output.

**Edit details** changes the details of a registered output later, with an optional reason. Who may read it is changed separately.

## Versions

Each output has numbered versions. "Earlier versions never change."

| Version status | Means |
| --- | --- |
| **Draft — not approved** | Not approved yet. Every new version starts here. |
| **Approved** | The Owner or a Sponsor approved this exact version. |
| **Superseded** | Was approved; a later version has since been approved. |

**Add a new version** (Project Manager or Deputy, on a registered output) takes a file or a link. "A new Draft version was added. File it, then ask for approval." A new version keeps the output's title. To add a draft report as a new version, submit it from the draft with **Submit as output**.

## Filing in SharePoint or OneDrive

*Project Manager or Deputy.*

Kainow files each version in the project's output destination, chosen in the project's **Settings** under **Outputs**. Until a destination is chosen, nothing can be filed.

Choose **File it** on a version (or **Try again** if filing failed). "Filing was requested. The register shows when it is filed." A linked document is not filed: it reads **Kept at its existing location**.

**Filing** shows, for example, **Not filed**, **Waiting to file**, **Filed**, **Kept at its existing location**, **Missing** or "Filing failed — …".

Kainow checks filed files and linked documents from time to time. **Check** shows:

| Check | Means |
| --- | --- |
| "Checked …" | The file is as Kainow recorded it. |
| **Changed** | Its content is different. On an approved version: "File changed since approval — this is not the approved content". |
| **Moved** | It is somewhere else now. |
| **Missing** | Kainow cannot find it. |
| **Access denied** | Kainow cannot reach it. |
| "Unverified — last checked …" / "Unverified — never checked" | Kainow could not check it. |

The Project Manager or a Deputy puts it right:

- **Changed**: **Register the changed content as a new version**.
- **Moved** or **Access denied**: **Relink the file**, giving where it is now.
- **Missing**: **Relink the file**, or add a new version from a fresh upload.

A filed file has **Open** and **Download a copy**. A linked document has **Open** only, and opens in SharePoint.

## Asking for approval and approving

*Asking: the Project Manager or a Deputy, while the project is Planned or Active. Approving: the Owner or a Sponsor.*

**Ask for approval** is offered on a Draft version that is filed (or a linked document whose last check found it as recorded), and whose last check is not Changed, Missing or Access denied.

"An Owner or Sponsor approves this exact version under the project's approval policy." "Approving this document does not approve the commitments it mentions."

The request shows under **Waiting for approval** on the output's page, and is approved like any other change (see [Changing approved work](09-changing-approved-work.md)). The version then shows "Approval requested — waiting", and once approved "Approved — request …". Approving a version makes any earlier approved version **Superseded**.

A request ends by itself if the output is withdrawn, declined, deleted or held, or if a later version is approved.

## Who may read it

*Project Manager, Owner or Sponsor; in any project state; only for a submitted or registered output, and only if they can read all the material it was built from. A Deputy cannot.*

| Audience | Who reads it |
| --- | --- |
| **Project-wide** | "everyone who may read the project" |
| **Restricted** | Only the people named. |

An output built from material some of the project cannot read must be **Restricted**, and only people who can read all that material may be named.

To change it, choose **Change who may read it**, pick the **Readers** and give a **Reason**. **Check who gains or loses access** lists both. Then **Confirm the change**. "Who may read it was changed. Sharing in SharePoint follows."

Kainow shares filed files in SharePoint with the readers, for example "Sharing in SharePoint is up to date." Someone without a Microsoft account is listed as not shared in SharePoint, but can still read it in Kainow.

### Access review required

If people in an output's audience can no longer read the material it was built from, the output shows **Access review required**. Until it is reviewed, only the Project Manager, Deputies, the Owner and Sponsors who can read all the material can see it, and no version can be approved.

The Project Manager, the Owner or a Sponsor then chooses:

- **Clear the access review**: "The output goes back to its audience and is shared with them again." Narrow the audience first if needed.
- **Withdraw for the access review**: "Withdrawn is final. Its files stay in storage, shared with nobody."

## Withdrawing and deleting

*Project Manager or Deputy; while the project is Draft, Planned or Active.*

- **Withdraw** (with a reason): "Withdrawn is final. Its files move to the output's own folder, which nobody is given access to. They are not deleted."
- **Delete** (with a reason): "The entry leaves the register and search. Its files in storage are never deleted. It can be restored."

Deleted outputs are listed for the Project Manager and Deputies in **Deleted outputs** on the Outputs tab. "Deleting never removed a file from storage. Restoring puts the entry back in the register." Choose **Restore** and give a **Reason**. Restoring works in any project state. See [Reported secrets, held and deleted items](22-held-and-deleted-items.md).

## Exporting records as CSV

**Export CSV** appears on the **Work** tab (tasks, questions, decisions and risks), on the **Outputs** register, and on a parent project's grid and sub-projects table. It saves what the screen shows, with its filters, as a spreadsheet file.

Exports are **off until the Administrator turns on project exports**. Then a person may export when both:

- they can read the project's content; and
- their role is one of the project's export roles: **the Project Manager, Deputies, the Owner and Sponsors by default**. A project can change this in its Outputs settings, where the Administrator allows.

Otherwise the buttons are not shown. Exports work in any project state, and each one is recorded.

A tasks export has the columns **milestone** (yes or no) and **estimate (hours)** among its others.

The file starts with a few lines saying what it is, the filters, when it was made and what it covers: "All authorised records in the project except deleted ones and any under credential review". A downloaded register export holds every output you may read, which for the Project Manager or a Deputy can include Restricted and submitted ones. A register export saved as an output holds only the outputs everyone in the project may read. Withdrawn outputs are not exported.

**Save as output** (for people who may also submit outputs) saves the export as an output instead. "The CSV is saved as it is now, with the filters on this screen. It is readable by everyone in the project." Choose **A new output**, or (Project Manager and Deputies only) a new version of an existing one. Its **Report type** is **Exports** by default.

## The project's Outputs settings

*Changing them: the Project Manager, the Owner or a Sponsor, for each part the Administrator allows projects to change (all of them by default); the Administrator always; while the project is Draft, Planned or Active. A Deputy cannot.*

The **Outputs** box in the project's **Settings** holds:

- **Output destination**: where outputs are filed, from the destinations the Administrator approved. "None chosen: outputs cannot be filed yet" by default. "Changing it applies to new filings only; filed files stay where they are."
- **Formats it accepts (notes and documents)**: by default TXT, Markdown, DOCX and PDF.
- **Formats it makes (outputs)**: by default Markdown, DOCX, PDF and CSV.
- **Who may export**: any of **Project Manager**, **Deputy Project Manager**, **Owner**, **Sponsor**, **Member**, **Audit grant holders** and **Oversight grant holders**. "Exports also need the Administrator to allow project exports."

Each value says whether it is **Set for this project** or **From the organisation**. A change needs a **Reason**; choose **Save**. "Removing a format affects new imports and new outputs only."

## Rules you will meet

> **Kainow says:** "Only people in the project can submit an output, and not while the project is Deferred or Closed."

> **Kainow says:** "Only the Project Manager or a Deputy can register, decline or change outputs, and not while the project is Deferred or Closed."

> **Kainow says:** "Upload a Markdown, DOCX, PDF or CSV file. Other documents can be registered by link."

> **Kainow says:** "Kainow can only register documents in approved storage locations."

> **Kainow says:** "Choose where this project files its outputs first (Project settings › Outputs)."\
> **Who can help:** the Project Manager, the Owner or a Sponsor, or the Administrator.

> **Kainow says:** "File this version before putting it for approval: approving it now would approve bytes nobody outside Kainow can see."

> **Kainow says:** "The file for this version has changed, is missing or cannot be reached. Put it right before putting it for approval."

> **Kainow says:** "Only the Project Manager or a Deputy can ask for an output to be approved, and only while the project is Planned or Active."

> **Kainow says:** "A later version is already approved, so this earlier version cannot be approved."

> **Kainow says:** "This output is waiting for a review of who may read it. Clear the review before approving a version."

> **Kainow says:** "Only people who can read all the material this output was built from can be in its audience."

> **Kainow says:** "Only the Project Manager, the Owner or a Sponsor can change who may read an output."

> **Kainow says:** "Project exports are turned off. An Enterprise Administrator can turn them on in Access and records settings."

> **Kainow says:** "Your role in this project is not one of those allowed to export its records. A PM, Owner or Sponsor can change this in Project settings › Outputs."

> **Kainow says:** "This project makes no Markdown, DOCX or PDF outputs. A PM, Owner or Sponsor can change this in Project settings › Outputs."

## Related

[AI help](13-ai-help.md) · [Project settings](18-project-settings.md) · [Changing approved work](09-changing-approved-work.md) · [Reported secrets, held and deleted items](22-held-and-deleted-items.md)
