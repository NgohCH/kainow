# Proposals and authorising

*Anyone with a role in the project can see proposals and propose things. The Project Manager, the Owner and Sponsors can correct AI proposals. Only the Owner and Sponsors authorise or reject.*

## What this is for

Nothing becomes a task, decision, question or risk until a person with authority **authorises** it. Proposals come from two places:

- **the AI**, which reads published notes and minutes and analysed discussion, and proposes items with the exact words it based them on;
- **people**, who use **Propose something**.

This chapter covers both, the review screen, the Authorise form, and how many approvals a project needs.

## The Proposals tab

Above the tab, Kainow reminds you when nothing can be authorised:

- "Nothing can be authorised while the project is a Draft. Start the project to authorise proposals: fill its required roles on the People tab, then move it to Planned or Active on the Overview."
- "Nothing can be authorised while the project is Deferred. Resume the project to authorise proposals."
- "Nothing can be authorised while the project is Closed. Reopen the project to authorise proposals."

![The Proposals tab: AI runs waiting for review, then proposals from people](images/proposals-tab.png)

**Proposals from AI** lists each AI run under **Waiting for review**:

- the source and its version;
- when the run finished;
- how many proposals wait, for example "3 of 5";
- **Review** to open it.

Runs with nothing left waiting are under **Reviewed**. You see only runs on sources you may read: a Restricted note's run is hidden from people outside its audience.

**Proposals from people** lists what people proposed, each labelled "Human proposal — no discussion source, by …".

## The review screen

![The review screen: proposals on the left, the notes on the right with each quoted passage highlighted](images/review-screen.png)

The heading reads **Review proposals**, with a running count: "3 to review, 1 approved, 1 rejected". Under it: "From …, version …. Approving a proposal confirms the quoted passage in this version says it."

- **Left:** the proposals. Each has a dashed outline and the **✦ AI proposed** tag, its position ("1 of 5"), its type (**Task**, **Decision**, **Question** or **Risk**), its wording, the owner as written, and its due date. Below that are the quoted passage, **Open this passage in its source**, and the buttons.
- **Right:** the notes, with every quoted passage highlighted. Choose a passage to select its proposal. On a narrow screen, **Show in the notes** opens the notes on their own.

**Keys:**

- **j** and **k** move between proposals.
- **a** opens the Authorise form for the selected proposal. Nothing is authorised until you confirm it there.
- **r** opens the reject form for the selected proposal (see below).

The screen's hint says "Keys: j and k move, a opens Authorise, r rejects."

### Due dates in proposals

The AI writes the due date as the notes word it, and Kainow works out the real date:

- "Notes say "12 December" → 12 Dec 2026 (from the meeting date you entered, …)".
- "Needs a date: …", with the reason: no due given; no year and no meeting date; relative wording and no meeting date; a period or repeat, not a deadline; and so on.
- "Waits on: …", when the work waits on an event rather than a date.

If the notes do not give the meeting date, a banner asks for it: "The notes do not give a meeting date. Enter it to work out the due dates". The Project Manager, the Owner or a Sponsor enters it, and Kainow works the dates out again. A task that still needs a date cannot be authorised until someone chooses **Add a date** or **Correct…**.

### Correcting a proposal

The Project Manager, the Owner or a Sponsor can fix a proposal before it is authorised. They can do this while the project is Draft, Planned or Active.

1. Choose **Correct…** on the proposal.
2. Change the **Type**, **Wording**, **Owner**, **Due, as worded**, or the **Due dates** (a range is fine; the latest day is the deadline). Alternatively, fill in **Or waits on an event**.
3. Give a **Reason**. It is required when the type changes, and optional otherwise.
4. Choose **Save**.

Saving sends the proposal back to review, and any approvals already given are set aside. The quoted passage never changes, and the AI's original is kept. The proposal now shows **✎ Changed by a person**, and its **Change history** lists each correction (who, their role, when, what changed, why), ending with what the AI first wrote and which model wrote it.

Once a proposal is authorised, it can no longer be corrected here. The record is changed through **Propose a change** instead.

### Quotes Kainow cannot find, or finds twice

> **Kainow says:** "This quote is not in the notes. The model may have made it up, so it cannot be approved."\
> **What to do:** reject it. If the work is real, propose it yourself.

> **Kainow says:** "The quote appears … times in the notes. Choose the passage meant."\
> **What to do:** pick the right place from the list. **Authorise** becomes available once you have chosen.

## People's proposals

Anyone with a role in the project can propose something while the project is Draft, Planned or Active.

### Propose a task

The quickest way to suggest new work. **Propose a task** is on:

- the **Work** tab, beside the **Tasks** heading;
- **My tasks**, at the top (choose the **Project** first);
- a task's page, as **Propose a follow-up task** (its description starts "Follow-up to …"; not on a cancelled task, which has its own follow-up proposal).

A panel opens on the right, with the page still visible beside it:

1. Write the **Task**.
2. Optionally choose **Who** from the project's people (or leave **Not decided yet**) and **By when** in the date box.
3. **More details** holds the description, **This is a milestone**, **Planned start**, **Starts after** and **Estimate**. To propose a repeating task, use **Propose something** on the Proposals tab.
4. Choose **Send proposal**. "Proposed. The Owner or a Sponsor reviews it."

What you type is kept as a draft on this device, one per project. **Keep as draft**, the ✕ button or Esc closes the panel without losing it; it is back the next time you open the panel ("Your unsent draft is back."). **Discard draft** throws it away.

When the Owner or a Sponsor authorises it, the person and date you chose are already filled in. They can change them. Nothing becomes a task until they authorise it.

### Propose something

1. On the **Proposals** tab, choose **Propose something**.
2. Choose the **Kind**: **Task**, **Decision**, **Question** or **Risk**.
3. Write **What you propose**. For a task you can add:
   - a **Description**;
   - **Who (optional)**, chosen from the project's people, and **By when (optional)**, in the date box;
   - **This is a milestone** ("A milestone marks a point in the project, such as a hand-over or a go-live. It has a date and no length."). A milestone has no planned start, so the planned start is not offered while the box is ticked, and it cannot repeat;
   - a **Planned start**;
   - the tasks it **Starts after**;
   - an **Estimate**, such as "6 h" or "1.5 d" (see [Estimates](07-tasks-and-subtasks.md#estimates));
   - **Repeats**, to make it a repeating task (see [Repeating tasks](07-tasks-and-subtasks.md#repeating-tasks)).
4. Choose **Propose**. "Proposed. The Owner or a Sponsor reviews it."

The proposal appears in the **Reviews** page and **Needs you** of the project's Owner and Sponsors (while the project is Planned or Active), as "Authorise a proposal: …". An AI run's waiting proposals appear there too, as one row such as "Review 3 proposals from Kick-off notes".

It is labelled "Human proposal — no discussion source" with your name. It becomes a record only when the Owner or a Sponsor authorises it.

## Authorising

Only the **Owner** or a **Sponsor** can authorise, and only while the project is **Planned** or **Active**. Choose **Authorise** on a proposal, or press **a** on the review screen. On the **Proposals** tab, **Authorise** and **Reject** open in a panel on the right, so the row you chose stays in view; ✕ or Esc closes it and puts you back on that row's button.

![The Authorise form open under a task proposal](images/authorise-form.png)

The form, **Authorise this proposal**, depends on the kind:

| Kind | Fields |
| --- | --- |
| **Task** | **Accountable person** (required), **This is a milestone** (for a person's proposal; ticked already when it was proposed as one), **Due date** (required), **Planned start (optional)** (not offered while **This is a milestone** is ticked), **Starts after (optional)**, **Estimate**, **Description (optional)**. "The notes name: …" reminds you who the notes named. |
| **Question** | **Requester (who needs the answer)**. It defaults to you. |
| **Risk** | **Severity** (Low, Medium, High or Critical), **Risk Responsible Person (optional)**. |
| **Decision** | **Rationale (optional)**. |

More about the task fields:

- If the accountable person is not in the project yet, choose **Invite by email…**. Kainow sends them an invitation as a Member, and the task shows **Awaiting Membership** until they accept.
- When the notes name several people ("Ann and Ben"), **Split into subtasks for the other people named** is ticked. Each person gets a subtask with its own wording, assignee and due date. Untick it to keep one task.
- A due date on a weekend or holiday is allowed. Kainow warns: "This is not a working day in this project's calendar. The deadline stays on this date."

Choose **Authorise**. The record appears on the **Work** tab, linked both ways to its proposal and to the passage it came from.

For a repeating task the form says "Repeats …. The due date is the first copy's." and the date is labelled **First due date**. The planned start, the **Starts after** list and the subtask choices are switched off. Authorising it authorises the whole series.

**Reject** on an AI proposal (or **r** on the review screen) opens a small form with a **Reason (optional)** box (up to 500 characters). The reason is shown on the rejected proposal, where other reviewers can read it. Choose **Reject** to reject it, or **Cancel** (or press Escape) to go back. Rejecting a person's proposal also asks for a **Reason**. A rejected AI proposal can still be authorised later. A rejected person's proposal cannot: "This proposal was rejected."

### Authorise several

When more than one person's action proposal is waiting, the Owner or a Sponsor sees **Authorise several**. It is for people's actions only, never AI proposals.

1. Tick the actions (**Select all**, or **Select the first 100** when more than 100 wait).
2. Give each one an **Assignee** and a **Due date**, and the same for any copied subtasks.
3. Choose **Authorise … actions**.

Each is authorised on its own: one that fails does not undo the others. The result says, for example, "4 of 5 accepted", and names the one that failed and why.

## Reviewing an imported batch

Tasks imported from a spreadsheet (see [Importing tasks](05-projects.md#importing-tasks)) are not listed one by one under **Proposals from people**. They sit together under **Imported task lists** on the Proposals tab, one line for each file:

> Imported from tasks.xlsx · 48 tasks · by Aisyah Rahman, 5 Dec 2026, 10:00 am

"48 tasks" counts the tasks in the file. Subtask rows are inside their tasks and are not counted on their own.

Under it Kainow says what is left, for example "48 waiting for approval." When the project needs more than one approval it adds "1 of 2 approvals given." After you approve, it says "You have approved this import."

The Owner or a Sponsor chooses **Review import**. The Project Manager and Deputies can **Withdraw this import** (see below).

In **Reviews** and **Needs you** of the Owner and Sponsors, the import is one row, such as "Imported from tasks.xlsx · 48 tasks waiting", which opens the Proposals tab. When the project needs more than one approval, the row leaves the list of each approver once they have approved, and stays for those who have not. On the **Work** tab, an import waiting for more approvals shows under **Waiting for authorisation** as one group, with a link to **Review import** on the Proposals tab rather than **Approve all**: an import is always approved as a whole, from **Review import**.

### Authorising the whole batch

**Review import** opens a table, **Tasks waiting in this import**, in the order of the file's lines. Each row shows its **Line**, **Task**, **Assignee**, **Due date** (such as "23 Dec 2026"), **Planned start**, **Estimate** (such as "1.5 d (12 h)") and **Starts after**, and **◆ Milestone** where it is one. Each subtask is listed under its task, with its own assignee, due date and estimate; it is left out with its task. You cannot change anything here: the file's values are the terms, and you authorise exactly what you see.

1. Tick **Leave out** on any task that should stay waiting. A task that starts after a task you leave out waits as well.
2. Choose **Authorise 46 tasks** (the number is the tasks not left out).

Kainow does it in one step. Rows that start after others are made after them. Afterwards it lists each row:

- **Authorised**: "It is now on the Work tab."
- **Waiting for more approvals**: "Another Owner or Sponsor can approve it."
- **Not authorised**, with the reason, for example when the assignee's invitation cannot be sent. That row stays waiting. Every row that starts after it stays waiting too and says "Waits for row 4".
- **Left out**: "It stays waiting for a later decision."

The summary reads, for example, "12 authorised, 2 waiting for more approvals, 1 not authorised, 3 left out." No task is made with a link dropped. When a held row is authorised later, the rows waiting for it can be authorised with their links.

Tasks left out stay as proposals in the batch. Choose **Review import** again to authorise them, or correct, reject or withdraw them one at a time.

**More than one approval.** Each approver approves the batch once. The tasks are made when the count is met, and each task's history names every approver. While the project is a Draft, "Imported tasks are authorised once the project is Planned or Active."

### Correcting, rejecting and withdrawing one task

Under **Correct, reject or withdraw a single task (N)**, each waiting row has the actions you may use (a Deputy, for example, sees **Withdraw a single task (N)**):

- **Correct**: change the **Task**, **Due date** or **Assignee**, give a **Reason**, and choose **Save the correction**. The Project Manager, the Owner or a Sponsor can do this.
- **Reject**: for the Owner or a Sponsor. It asks for a **Reason**.
- **Withdraw**: for the person who imported it, the Project Manager or a Deputy.

A correction sets aside every approval already given to the batch, and Kainow says so: "This import changed after 2 approvals. It needs approving again." (For one approval: "This import changed after 1 approval. It needs approving again.") The Overview's **History** box lists imports, corrections and withdrawals under **Imports and corrections**.

## How many approvals a project needs

- By default, **one** approval: your click on **Authorise** is that approval, and the record is made at once.
- An Enterprise Administrator can require **2** or **3** for the organisation. They can also let each project's Owner and Sponsors set their own count, shown on the project's Overview under **Approvals**.
- With more than one, the proposal waits, for example "Waiting for 1 more approval. Another Owner or Sponsor can approve it …". Each approval must come from a different person who is an Active Owner or Sponsor. One person holding both roles counts once.
- The count is fixed when the request is made. Whoever changes it later (the Administrator, or the project's Owner or a Sponsor where allowed) chooses whether waiting requests keep their count or restart.
- Approving your own proposal is allowed if you are an Owner or Sponsor.

## Rules you will meet

> **Kainow says:** "Only the Owner or a Sponsor can approve or reject proposals, and only while the project is Planned or Active."

> **Kainow says:** "The project is missing a required role, so proposals cannot be approved until it is repaired."\
> **Why:** while an Active project lacks an Active Project Manager, a Member who is not the Project Manager, or an Owner or Sponsor, nothing new can be approved. Rejecting still works.\
> **What to do:** fill the role on the **People** tab.

> **Kainow says:** "Not enough approvers: needs …, the project has …."\
> **What to do:** appoint another Sponsor, or ask your Administrator about the count.

> **Kainow says:** "A task needs one assignee and a due date before it can be authorised."

> **Kainow says:** "This action needs a due date, a date range or the event it waits on before it can be approved."

> **Kainow says:** "That account is disabled; an Administrator must enable it first."

> **Kainow says:** "This person already has a Member appointment here; extend or restore it on the People tab, then choose them."

> **Kainow says:** "Only the Project Manager, Owner or a Sponsor can edit proposals, and not while the project is Deferred or Closed."

> **Kainow says:** "This import changed after 2 approvals. It needs approving again."\
> **Why:** someone corrected a task in the batch, so the approvals given to the old version no longer count.\
> **What to do:** approve the batch again.

> **Kainow says:** "Imported tasks are authorised once the project is Planned or Active."

> **Kainow says:** "Waits for row 4"\
> **Why:** this task starts after row 4 of the file, and row 4 has no task yet because it was left out or could not be authorised.

> **Kainow says:** "Only an Owner or Sponsor of this project can approve."

> **Kainow says:** "Some rows to leave out are not waiting rows of this import. Load the import again and choose again."

> **Kainow says:** "Only an imported proposal waiting for approval can be corrected here." · "Only an imported proposal waiting for approval can be withdrawn here."

> **Kainow says:** "Only the person who imported these tasks, the Project Manager or a Deputy can withdraw them." · "Nothing in this import is waiting for approval." · "This proposal was withdrawn."

> **Kainow says:** "Give a reason for changing the type."

> **Kainow says:** "This proposal has been authorised; its record changes only through an amendment."

## Related

[Changing approved work](09-changing-approved-work.md) · [Notes and minutes](11-notes-and-minutes.md) · [Tasks and subtasks](07-tasks-and-subtasks.md)
