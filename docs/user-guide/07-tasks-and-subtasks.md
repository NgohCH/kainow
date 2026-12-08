# Tasks and subtasks: the Work tab and the task page

*Anyone in the project can read tasks. The assignee, the Project Manager and Deputies move them. The assignee, the Project Manager, a Deputy, the Owner or a Sponsor can propose changes; the Owner or a Sponsor approves them.*

## What this is for

A task is a piece of authorised work, with one person accountable for it and a due date. Tasks come from authorised proposals (see [Proposals and authorising](08-proposals-and-authorising.md)). They live on the project's **Work** tab. Each also has its own page.

![The Work tab as a board: columns Not started, In progress, Blocked, Completed](images/work-board.png)

## The Work tab

From top to bottom:

1. **Waiting for authorisation.** Changes proposed to tasks, decisions and risks, waiting for the Owner or a Sponsor. A change to many tasks at once appears as one group. See [Changing approved work](09-changing-approved-work.md).
2. **Tasks.** As a board or a list. The Project Manager and Deputies also see here, while the project is Active, the tick boxes and **Change selected (N)** (see [Changing many tasks at once](09-changing-approved-work.md#changing-many-tasks-at-once)). In a project's first 24 hours they also see the import line and **Import tasks** (see [Importing tasks](05-projects.md#importing-tasks)).
3. **Repeating tasks.** Tasks that come back on a rule. See [Repeating tasks](#repeating-tasks) below.
4. **Questions**, **Decisions**, **Risks**: tables. See [Questions, decisions and risks](10-questions-decisions-risks.md).

Each section has **Export CSV** and **Save as output** for the people the project allows to export. See [Outputs and exports](17-outputs-and-exports.md).

### The board

Choose **View**: **Board** (the default) or **List**. With Board, choose **Columns**: **By status** (the default) or **By assignee**. Kainow remembers your choice.

**By status** has four columns: **Not started**, **In progress**, **Blocked** and **Completed**.

- **Completed** shows the last 30 days and starts folded.
- Cancelled tasks, and tasks completed earlier, are in the list view. A line on the board says how many there are.
- Overdue tasks come first in each column. A column shows ten boxes, then **Show more**.

**By assignee** has one column per person. Shared copies with nobody assigned yet come first, under **Not assigned**.

Each box shows:

- the title;
- labels such as **Overdue**, **Due soon**, **Change waiting**, **Deadline review required** or **◆ Milestone**;
- the due date and the assignee;
- for a parent task, how many subtasks are done;
- for a blocked task, its reason.

Subtasks sit inside their parent's box with their own labels.

Choose a box to open the task in a **side panel** beside the board, with everything the task page has. **Open full page** opens the task page itself; **Close** or Escape closes the panel. There is no dragging: a task moves only through its buttons.

On a narrow screen the board shows one column at a time; pick it from **Column**.

### The list

**List** shows every task, each subtask under its parent, with these columns:

- **Task**;
- **Status**, with the task's labels;
- **Assignee**, with "The notes say: …" when the notes named someone differently;
- **Start** and **Due**, with the project's calendar;
- **Details and actions**: the source quote, **Open its proposal**, the task's buttons and **History**.

The **Show** box above the list chooses **All tasks**, **Mine** (the tasks assigned to you), **Milestones only** or **Missed milestones**.

When there are no tasks: "No tasks yet. Authorise an action on the review screen to create one."

## The task page

Open a task by its title, or choose **Open full page** in the side panel. The page has these boxes:

![A task's page: status and dates, description, source, evidence, subtasks, actions and history](images/task-page.png)

**On a phone** (a screen narrower than 768 px), the task comes first. The project's header is one line: the project's name, its state and a **Tabs** button. **Tabs** shows the project's tabs, its buttons (such as **Ask about this project**) and its facts; select it again to hide them. The task's **Actions**, with its main action, come straight after its title, then its status and dates.

1. **Status and dates**:
   - what the status means (for example "Blocked: the work cannot continue. The due date has not moved.");
   - for a blocked task, the reason, who blocked it and when;
   - the **Assignee**, **Due**, **Planned start**, **Starts after**, **Forecast finish** and **Slack** (see [Timeline and Gantt](14-timeline-and-gantt.md));
   - the **Estimate**, when there is one (see [Estimates](#estimates));
   - **Repeats**, for a copy of a repeating task: "Part of a repeating task: every Monday, until 30 Jun 2027", linking to the repeating task;
   - **Authorised by**;
   - links to its parent and to the tasks it follows.
2. **Description**: written by a person, never by the AI.
3. **Source**: the quoted passage it came from and **Open its proposal**.
4. **Evidence**: files, notes and approved outputs showing the work.
5. **Subtasks**.

   A box with nothing in it is not shown: one line says what is empty, such as "No description, source or subtasks yet." 
6. **Waiting for authorisation**: a change waiting for this task, if any.
7. **Actions**: the buttons below. The next step for the task is the main (filled) button and comes first: **Start** for a task not started, **Complete** for one in progress, **Unblock** for a blocked one. **Propose cancellation** is a red button. **Propose a follow-up task**, beside the title, opens **Propose a task** for a new task that follows this one (see [Propose a task](08-proposals-and-authorising.md#propose-a-task)).
8. **History**: every step, with who and when. Changes show before and after.

### Task statuses

| Status | Means |
| --- | --- |
| **Not started** | Nobody has begun the work yet. |
| **In progress** | The work is under way. |
| **Blocked** | The work cannot continue. The due date has not moved. |
| **Completed** | The work is finished. |
| **Cancelled** | The work will not be done. Final: renewed work needs a new task. |

**Overdue** (past due and not finished) and **Due soon** (due within seven days, counted the way the project's calendar counts days (working days by default)) are labels Kainow works out. You never set them.

### Moving a task

| Button | From | Who | Kainow asks |
| --- | --- | --- | --- |
| **Start** | Not started | The assignee, Project Manager, Deputy | Nothing |
| **Block** | Not started, In progress | The assignee, Project Manager, Deputy | **Why is it blocked?** |
| **Unblock** | Blocked | The assignee, Project Manager, Deputy | **How was it resolved?** |
| **Complete** | Not started, In progress, Blocked | The assignee, Project Manager, Deputy | A **Completion note** |
| **Reopen** | Completed | Project Manager, Deputy | **Why reopen it?** |

These buttons work only while the project is **Active**. The Owner and Sponsors move a task only when it is assigned to them. Audit and Oversight holders only read.

### Other buttons

- **Propose a change**: a different wording, description, assignee, estimate, planned start, due date or "starts after" list.
- **Add subtask**.
- **Propose cancellation**.
- **Propose follow-up task**: for a cancelled task, which is final.
- **Report a suspected secret**, under **More** on each task, decision, question and risk on the Work tab: see [Reported secrets, held and deleted items](22-held-and-deleted-items.md).
- **Delete**: the Owner or a Sponsor, or the Project Manager if they have delegated it.

**Propose a change**, **Add subtask** and **Propose cancellation** show only while the project is **Active**, and only to the task's assignee, the Project Manager, a Deputy, the Owner or a Sponsor. **Propose follow-up task** shows to anyone with a role in the project while it is Draft, Planned or Active. Kainow shows a button only when it would let you use it.

There is no button to cancel a task outright. Cancelling is proposed and then approved. See [Changing approved work](09-changing-approved-work.md).

## Subtasks

- A task can have subtasks, and they can have subtasks of their own: **two levels at most**. Deeper work becomes a task of its own.
- Each subtask has its own assignee and due date. A subtask due after its parent shows **Due after its parent task**.
- A parent task is completed only once every subtask is **Completed** or **Cancelled**. A Project Manager or Deputy may complete it anyway with an **Override reason**; the unfinished subtasks stay as they are, and the history records the override.
- Reopening a subtask also reopens its completed parent (and grandparent).
- When a parent is cancelled, each unfinished subtask is either cancelled too or kept open. A kept one shows **Parent cancelled**.

## Evidence

The **Evidence** box shows what proves the work. While the project is Active, the task's assignee, the Project Manager, a Deputy, the Owner or a Sponsor can (the buttons show only to them, and not on a cancelled task):

- **Add evidence**: upload a file (text, Markdown, Word or PDF, up to 10 MB). It becomes a document of the project.
- **Link a note or document**: a published note, minutes or document of the project, at a chosen version.
- **Link an approved output**.
- **Remove** a line. The file stays in the project, and the history records the removal.

People see an evidence line only if they may open what it links to. Otherwise it reads "Evidence you cannot open".

## Milestones

A **milestone** marks a point in the project, such as a hand-over or a go-live. It has a date and no length.

- A milestone is a top-level task. It has one date, its due date. It has no planned start of its own and no subtasks.
- It shows everywhere with the diamond and the word: **◆ Milestone**. The word always goes with the diamond.
- It may start after other tasks, and other tasks may start after it. The forecast treats it as a task that takes no time.
- Its assignee completes it like any task, with evidence where the project asks for it.
- An open milestone past its date shows **Missed**, not a number of days overdue.
- A task is marked as a milestone with the tick box **This is a milestone**, which says: "A milestone marks a point in the project, such as a hand-over or a go-live. It has a date and no length." It is on **Propose a task** (under **More details**), on **Propose something** (for a task), on **Authorise** (ticked already when the proposal was a milestone), and on **Propose a change**. An imported task is marked by putting **yes** in its **Milestone** column (see [Importing tasks](05-projects.md#importing-tasks)).
- While the box is ticked, the form shows "Planned start: none. A milestone has no planned start." instead of the planned start, and **Authorise** creates no subtasks. On a milestone, **Add subtask** is not offered. Untick the box (by proposing a change) to make it an ordinary task again.
- The box cannot be ticked on a subtask, on a task shared from a parent project, on a copy of a repeating task, or on a task with subtasks that are not cancelled. The form then says why under the box.

Where milestones show:

- **Work** tab: **◆ Milestone** on the task, and the **Show** box with **Milestones only** and **Missed milestones**.
- **Overview**: "Next milestone: Go live, 13 Nov 2026 (in 3 working days)", or "No milestones", and "Missed milestones: 2", which opens the **Work** tab at **Missed milestones**.
- **Timeline**: see [Timeline and Gantt](14-timeline-and-gantt.md).
- **Leadership** summaries: the next three milestones and any missed ones, each with its date and state. See [Leadership, Audit and Oversight access](23-leadership-audit-oversight.md).

## Estimates

An **estimate** is how much work someone thinks a task or subtask holds, in hours or working days. Kainow adds estimates up and shows the totals. It does nothing else with them.

**Writing one.** Proposals, the Authorise form (for the task and for each subtask), **Propose a change** and **Add subtask** have a box **Estimate**. Write "6 h", "6", "1.5 d" or "1.5 days". A bare number means hours. A working day is 8 hours unless your Administrator has set another number. Kainow keeps hours and shows the other way as you type, for example "That is 1.5 d (12 h)." Leave the box empty for no estimate. An estimate must be more than 0 and at most 9999 hours. Changing the estimate of an approved task is a change like any other: the Owner or a Sponsor approves it.

**Where totals show:**

- **Task page**: "Estimate: 2 d. Subtasks: 1.5 d. Total: 3.5 d". Cancelled subtasks are left out.
- **Overview**: "Estimated effort: 42 d open · 18 d done · 6 tasks without an estimate". Milestones are not counted among the tasks without an estimate.
- **People** tab: a column **Estimated open effort**, with the note "The total of estimates on their open tasks here. It doesn't show how busy someone is."
- **Timeline**: "Estimate: 2 d (16 h)" in a task's row label.
- **Export CSV** of tasks: the columns **milestone** (yes or no) and **estimate (hours)**.

An estimate is never a judgement. Kainow does not add one person's estimates across projects, does not colour a high total and does not say whether anyone can take more on.

## Repeating tasks

A **repeating task** is a task that comes back on a rule: every Monday, on the 1st of each month, every 3 working days. A person proposes it once. The Owner or a Sponsor authorises it once, and that authorises the whole series. A daily job then creates each copy as an ordinary authorised task.

**Proposing one.** On the **Proposals** tab, choose **Propose something**, kind **Task**, and turn on the switch **Repeats**. It is off by default. Then choose:

- **How often**: **Weekly**, **Monthly** or **Every N working days**.
  - Weekly: tick the days under **Repeats on**, Monday to Friday.
  - Monthly: **Day of the month**, 1 to 28, or **Last working day**.
  - Every N: **Every how many working days (1 to 60)**.
- **End**: **Until a date** (**Last due date**) or **For a number of times** (**How many times (at most 104)**). A series makes at most 104 copies.
- **Create each copy N working days before it's due (0 to 30)**. The default is 5.

Kainow reads the rule back in words: "Repeats every Monday, until 30 Jun 2027." The planned start and **Starts after** are switched off while **Repeats** is on, with the note "A repeating task can't be a milestone, have subtasks, have a planned start or start after other tasks."

**Authorising.** The Owner or a Sponsor authorises it as one task: the person accountable and the due date. The due date is the first copy's. The authorised repeating task appears under **Repeating tasks** on the **Work** tab, and the first copy is made at once if it falls within its lead time.

**The copies.**

- Every day at 02:45 (UTC+8), Kainow makes each copy that is within its lead time and does not exist yet. It does this for an Active or Planned project.
- A copy is kept as simple as its series: it can't be made a milestone, given subtasks or given tasks to start after (Kainow refuses with the same words, such as "A repeating task can't be a milestone."), so **Add subtask** is not offered on it. Its wording, assignee, due date and estimate can be changed like any task's.
- A copy has the series' assignee and estimate. Its history says "Created from the repeating task '…', approved by … on …", naming every approver when the project needed more than one.
- A due date that falls on a day off moves to the working day before it. The first copy can therefore fall earlier than the due date that was authorised.
- Kainow tells copies apart by the date the series scheduled them for, not by the due date shown. If you move one copy's due date, the series neither makes a second copy for that date nor loses one.
- **Deferred, Closed or read-only for protection:** no copies are made. Copies whose date has gone by are not made up afterwards. The series history says, for example, "Skipped 3 copies while the project was Deferred".
- **When the assignee can no longer take tasks** (their role ended or is On Hold, or they are an external partner and external partners are no longer allowed): no copy is made. The series history says "Skipped the copy due 8 Dec 2026: Jo Tan can no longer be assigned tasks here". The Project Manager and Deputies get one notice a day for the series. The series carries on, and the next copies come once someone changes the assignee.
- When the last copy has been made, the series history says "Finished: the last copy was made." If every remaining date had already passed, it says "Finished: no copies are left to make."

**Changing or stopping it.** See [Changing approved work](09-changing-approved-work.md#changing-and-stopping-a-repeating-task).

## Rules you will meet

> **Kainow says:** "Tasks change only while the project is Active."

> **Kainow says:** "Only the assignee, the Project Manager or a Deputy can do this."

> **Kainow says:** "A note is required."\
> **Why:** every move except Start is recorded with a short note, so the history explains it.

> **Kainow says:** "The assignee must be an Active member to start this task."\
> **Why:** the task's assignee has not accepted their invitation yet (the task shows **Awaiting Membership**), or their role is On Hold or has ended. Meanwhile only the Project Manager or a Deputy can complete it.

> **Kainow says:** "Finish the subtasks first, or record an override."

> **Kainow says:** "This task needs a new authorised due date first."\
> **Why:** the project was deferred or closed, and the task waits for a new approved due date. See [A project's life](19-project-lifecycle.md).

> **Kainow says:** "This shared task has no assignee yet. The sub-project lead or the Project Manager gives it one first."

> **Kainow says:** "A milestone has no subtasks. Make it an ordinary task first."\
> **Why:** a milestone is one point in time. Turn it into an ordinary task, then add subtasks.

> **Kainow says:** "Milestones have no planned start"\
> **Why:** a milestone has a due date and nothing else. A change that marks a task as a milestone has to clear its planned start in the same change.

> **Kainow says:** "A subtask cannot be a milestone." · "Only a task can be a milestone." · "A parent project's shared items cannot be milestones." · "Choose whether this is a milestone."

> **Kainow says:** "Write an estimate in hours or days, such as 6 h or 1.5 d." · "An estimate must be more than 0 and at most 9999 hours."

> **Kainow says:** "Only a task can have an estimate." · "A parent project's shared items cannot have an estimate."

> **Kainow says:** "A repeating task can't be a milestone." · "A repeating task can't have subtasks." · "A repeating task can't have a planned start." · "A repeating task can't start after other tasks."\
> **Why:** a repeating task, and each copy it makes, stays simple. Turn **Repeats** off, or propose these as ordinary tasks.

> **Kainow says:** "Only an action can repeat." · "Choose how often it repeats." · "Choose the days of the week it repeats on." · "Choose a day of the month from 1 to 28, or the last working day." · "Choose how many working days apart, from 1 to 60." · "Choose one end: until a date, or a number of times." · "Create each copy 0 to 30 working days before it's due."

> **Kainow says:** "A repeating task can make at most 104 copies." (for a number of times) or "A repeating task can make at most 104 copies. Choose an earlier end date." (for an end date)

> **Kainow says:** "Choose a first due date that is not in the past." · "Choose an end date on or after the first due date."\
> **Why:** these are checked when the Owner or a Sponsor authorises the proposal. The first due date is the one given there, moved to the working day before it if it falls on a day off.

> **Kainow says:** "Only the task's assignee, the Project Manager, a Deputy, the Owner or a Sponsor can add or remove evidence, and only while the project is Active."

> **Kainow says:** "A cancelled task takes no evidence."

## Related

[Changing approved work](09-changing-approved-work.md) · [My tasks and Reviews](04-my-tasks-and-reviews.md) · [Timeline and Gantt](14-timeline-and-gantt.md)
