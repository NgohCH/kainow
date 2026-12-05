# Changing approved work: change requests, cancelling and deadline review

*Proposing a change to a task: its assignee, the Project Manager, a Deputy, the Owner or a Sponsor. Replacing or withdrawing a decision: the Owner or a Sponsor. Approving any change: the Owner or a Sponsor.*

## What this is for

Once something is authorised, nobody edits it directly. A change to a task's wording, description, assignee, estimate, dates or "starts after" list is **proposed**, and the Owner or a Sponsor **approves** it. The same goes for adding a subtask, cancelling a task, and replacing or withdrawing a decision. The record's history keeps the before and after, who proposed, who approved, and why.

Moving a task through its statuses (Start, Block, Complete…) is not a change request. See [Tasks and subtasks](07-tasks-and-subtasks.md).

## Proposing a change to a task

These buttons are on the task's page, in its side panel, and on its row in the Work list. They work while the project is **Active** and the task is not finished.

| Button | Form | What you give |
| --- | --- | --- |
| **Propose a change** | "Propose a change to …" | Any of **Wording**, **Description**, **Assignee** (keep, choose another, or **Invite by email…**), **Estimate**, **Planned start**, **Due date**, **Starts after**; plus a **Reason** |
| **Add subtask** | "Propose a subtask" | **Wording**, description, **Assignee**, **Due date** (it starts as the parent's), **Estimate**, **Reason** |
| **Propose cancellation** | "Propose cancelling …" | A **Reason**; for each unfinished subtask, **Cancel it too** or **Keep it open** |
| **Propose follow-up task** | "Propose a follow-up to …" (on a cancelled task only) | **What should follow**, and optionally a description, **Who** and **By when**. It becomes a person's proposal on the Proposals tab |
| **Propose its own due date** | On a copy of a parent project's shared item | A due date for this sub-project only, and a **Reason** |

Every form says: "Nothing changes until the change is authorised. It waits under Waiting for authorisation until then." After sending: "Proposed. It now waits for authorisation."

Kainow warns you, without refusing, when:

- a new due date is already past: "This date is already past, so the task will be overdue as soon as the change is authorised.";
- it falls on a day off: "This is not a working day in this project's calendar. The deadline stays on this date.".

### Two terms added in this release

- **The estimate** is an ordinary term of the task. Write it as "6 h" or "1.5 d" (see [Estimates](07-tasks-and-subtasks.md#estimates)). Clearing the box removes the estimate. The change shows **Now** and **Proposed** in hours.
- **The milestone mark** is a term too: on **Propose a change**, tick or untick **This is a milestone** to mark a task as a milestone or take the mark off (see [Milestones](07-tasks-and-subtasks.md#milestones)). A task with subtasks that are not cancelled cannot be marked. Ticking the box on a task with a planned start clears the planned start in the same change: the form shows "Planned start: none. A milestone has no planned start."

## Changing many tasks at once

The Project Manager and Deputies can change up to 100 open tasks in one step, while the project is Active. Nobody else sees the tick boxes.

1. On the **Work** tab, choose the **List** view. Tick the tasks, or tick **Select all open tasks shown**. Finished and cancelled tasks have no tick box. "You can change at most 100 tasks at once."
2. Choose **Change selected (N)**.
3. Under **What to change**, choose one of:
   - **Assignee**: a person in the project, or an email address, who is invited as a Member as when authorising a task.
   - **Due date**: **Set to a date**, or **Move by working days**. Write a whole number, up to 260 either way. A minus sign moves the date earlier. Working days are counted with this project's own working days and holidays.
   - **Planned start**: the same two ways. A task with no planned start is left out of a move.
   - **Cancel**: each task is cancelled with its unfinished subtasks.
4. Give one **Reason** for the whole batch. It is required.
5. Choose **Check**. Kainow tells you, for example, "12 of 14 tasks can be changed. 2 are left out." and lists each task left out under **Left out**, with why.
6. Choose **Send 12 changes for approval**. Kainow says "12 changes sent for approval, as one batch." The send button works only after you have checked.

Each task gets its own change request, all in one batch with your reason. Nothing changes before approval.

**Approving.** The batch waits under **Waiting for authorisation** on the Work tab as one group, headed for example "Change 12 tasks: due date +5 working days · The plan moved". The Owner or a Sponsor chooses **Approve all**. In **Reviews** and **Needs you** the batch is one row, headed in the same way. That row opens the **Work** tab, not the batch itself. Kainow reports, for example, "12 applied, 0 waiting for more approvals, 1 not approved." and names any task it could not change, with why. With more than one approval required, the other approvers approve the batch too.

Why a task is left out:

- "Has a change waiting already"
- "Planned start would be after the due date"
- "Milestones have no planned start"
- "Finished"
- "Has no planned start to move"
- "Cancelled along with its parent task" (its parent's cancellation, in the same batch, already takes it)

A task's status is not part of this. The assignee moves it with its buttons.

## Changing and stopping a repeating task

The Project Manager, a Deputy, the Owner or a Sponsor can change or stop a repeating task while the project is Active. On the **Work** tab, under **Repeating tasks**, each series has **Change** and **Stop**. They show only when no change is already waiting for that series.

- **Change** opens a form with **Wording**, **Description**, **Assignee**, **Estimate**, the rule, the end, **Create each copy N working days before it's due** and a **Reason**. Choose **Propose the change**. Only the parts you alter are sent. A new rule is judged by what it means: choosing the same days in another order is not a change.
- **Stop** asks for a **Reason for stopping**. Choose **Propose stopping**.

The Owner or a Sponsor approves either as an ordinary change. A change applies to the copies not yet made. Copies already made stay as they are. After a stop, no more copies are made and the existing ones stay. The series history records "Changed the assignee and the estimate: …", "Stopped: …" or, when the change had nothing left to alter by the time it was approved, "Approved, already as asked: …".

A change to an until date that would give more than 104 copies is refused (see below). A stopped or finished series cannot be changed.

## Approving or rejecting a change

Waiting changes appear:

- at the top of the **Work** tab, under **Waiting for authorisation**;
- on the task's page;
- in the Owner's and Sponsors' **Reviews** and **Needs you**.

Each shows:

- what kind of change it is, such as "Change a task", "Cancel a task" or "Replace a decision";
- who proposed it and when;
- a table of **What**, **Now** and **Proposed**;
- the reason;
- how many approvals it has, for example "Approvals 1 of 2: …".

| Button | Who | What happens |
| --- | --- | --- |
| **Approve** | An Owner or Sponsor who has not yet approved it | "Approved: the change has been made." or "Approved. Waiting for … more approval(s)." |
| **Reject** | An Owner or Sponsor | Asks for a **Reason**; "Rejected." |
| **Revise** | The person who proposed it | Opens the form again; earlier approvals no longer count |
| **Withdraw** | The person who proposed it, or the Project Manager | Asks for a **Reason**; "Withdrawn." |

When a change is approved, Kainow checks it again against the record as it is now. If the record has moved on and the change no longer fits, it is refused and nothing changes.

## Replacing or withdrawing a decision

Only the Owner or a Sponsor can do this, on an Active decision, while the project is Active.

- **Propose a replacement**: write **The new decision**, an optional **Rationale**, and **Why replace it**.
- **Propose withdrawal**: write **Why withdraw it**.

Both forms list the open tasks, questions and risks that may depend on the decision, under "Open work that depends on this decision (it will be flagged for review)". Tick those that do.

When the change is approved, each ticked item shows **Review: decision changed**. Kainow does not change or cancel anything by itself. A Project Manager or Deputy reviews each item and chooses **Clear**, with a note on what was reviewed. The Overview counts the items still flagged.

A decision's status is **Active**, **Superseded** (replaced) or **Withdrawn**.

## Deadline review: new due dates after a pause

When a project is **Deferred** or **Closed**, every unfinished task is marked **Deadline review required**. A marked task cannot be started, unblocked or completed until it has a new, approved due date. It does not matter whether the project has since been resumed or reopened.

**Preparing the dates** (Project Manager or Deputy; while the project is Deferred, Closed or Active):

1. Open the **Deadline review** tab (its number shows how many tasks wait), or choose **Deadline review** on the Overview.
2. In **New due dates**, give each task a new date. It must differ from its old date and must not be in the past. A subtask due later than its parent is flagged, not changed.
3. Choose **Send for authorisation**.

**Work finished during the pause:** choose **This work was finished during the pause**. Give the date it was **Finished on**, **How it was finished**, and optional **Evidence**, then send it. The task's assignee, the Project Manager or a Deputy can do this.

**Approving** (Owner or Sponsor): each new date is a change request. The "Review a deadline" item in your **Reviews** opens the project's **Deadline review** tab, which shows the dates waiting for you with **Approve all** for a whole batch. You can also approve each date from the task's page, or under **Waiting for authorisation** on the **Work** tab. Only the Project Manager and Deputies see the form for preparing dates.

An ordinary approved **Propose a change** to a task's due date also clears the mark.

## Rules you will meet

> **Kainow says:** "Only the assignee, the Project Manager, a Deputy, an Owner or a Sponsor can propose changes to this task."\
> **Why:** a Member who is not the task's assignee can see the buttons, but the change is refused.

> **Kainow says:** "This change cannot be proposed while the project is …"\
> **Why:** changes to tasks and decisions are proposed while the project is Active.

> **Kainow says:** "This task already has a change waiting for authorisation."

> **Kainow says:** "A completed or cancelled task cannot be changed; propose a follow-up task instead."

> **Kainow says:** "Change at least one of the wording, the description, the assignee, the due date, the planned start, the tasks it starts after, the milestone mark or the estimate."

> **Kainow says:** "Subtasks go at most two levels deep."

> **Kainow says:** "Choose cancel or keep for each unfinished subtask."

> **Kainow says:** "This task is shared from the parent project: its wording, description and due date are changed on the parent. Propose this sub-project's own due date instead."

> **Kainow says:** "Only an Owner or Sponsor can replace or withdraw a decision."

> **Kainow says:** "Only the person who proposed this change or the Project Manager can withdraw it."

> **Kainow says:** "This change was revised; review the new version."

> **Kainow says:** "Choose a date different from the previous due date." / "Choose a date that is not in the past."

> **Kainow says:** "Only the Project Manager or a Deputy can prepare a deadline review."

> **Kainow says:** "Only the Project Manager or a Deputy can change many tasks at once, and only while the project is Active."

> **Kainow says:** "Choose at most 100 tasks."

> **Kainow says:** "None of the chosen tasks can be changed this way."\
> **Why:** every chosen task was left out. **Check** shows the reason for each.

> **Kainow says:** "Choose the tasks to change." · "Choose what to change." · "Choose the new assignee." · "Give either a new date or a number of working days to move by." · "A reason is required."

> **Kainow says:** "A milestone has no subtasks. Make it an ordinary task first." · "Milestones have no planned start" · "A subtask cannot be a milestone." · "A shared task from the parent project can't be a milestone."

> **Kainow says:** "Only the Project Manager, a Deputy, an Owner or a Sponsor can change or stop a repeating task."

> **Kainow says:** "This repeating task has ended. Propose a new repeating task instead."

> **Kainow says:** "Change at least one of the assignee, the estimate, the rule, the end, the lead time, the title or the description."

> **Kainow says:** "A repeating task can make at most 104 copies. Choose an earlier end date."\
> **Why:** a series makes at most 104 copies. The count starts at the series' first due date.

## Related

[Proposals and authorising](08-proposals-and-authorising.md) · [Tasks and subtasks](07-tasks-and-subtasks.md) · [A project's life](19-project-lifecycle.md)
