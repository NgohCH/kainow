# Tasks and subtasks: the Work tab and the task page

*Anyone in the project can read tasks. The assignee, the Project Manager and Deputies move them. The assignee, the Project Manager, a Deputy, the Owner or a Sponsor can propose changes; the Owner or a Sponsor approves them.*

## What this is for

A task is a piece of authorised work, with one person accountable for it and a due date. Tasks come from authorised proposals (see [Proposals and authorising](08-proposals-and-authorising.md)). They live on the project's **Work** tab. Each also has its own page.

![The Work tab as a board: columns Not started, In progress, Blocked, Completed](images/work-board.png)

## The Work tab

From top to bottom:

1. **Waiting for authorisation.** Changes proposed to tasks, decisions and risks, waiting for the Owner or a Sponsor. See [Changing approved work](09-changing-approved-work.md).
2. **Tasks.** As a board or a list.
3. **Questions**, **Decisions**, **Risks**: tables. See [Questions, decisions and risks](10-questions-decisions-risks.md).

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
- labels such as **Overdue**, **Due soon**, **Change waiting** or **Deadline review required**;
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

When there are no tasks: "No tasks yet. Authorise an action on the review screen to create one."

## The task page

Open a task by its title, or choose **Open full page** in the side panel. The page has these boxes:

![A task's page: status and dates, description, source, evidence, subtasks, actions and history](images/task-page.png)

1. **Status and dates**:
   - what the status means (for example "Blocked: the work cannot continue. The due date has not moved.");
   - for a blocked task, the reason, who blocked it and when;
   - the **Assignee**, **Due**, **Planned start**, **Starts after**, **Forecast finish** and **Slack** (see [Timeline and Gantt](14-timeline-and-gantt.md));
   - **Authorised by**;
   - links to its parent and to the tasks it follows.
2. **Description**: written by a person, never by the AI.
3. **Source**: the quoted passage it came from and **Open its proposal**, or "No quote from a note or discussion."
4. **Evidence**: files, notes and approved outputs showing the work.
5. **Subtasks**.
6. **Waiting for authorisation**: a change waiting for this task, if any.
7. **Actions**: the buttons below.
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

- **Propose a change**: a different wording, description, assignee, planned start, due date or "starts after" list.
- **Add subtask**.
- **Propose cancellation**.
- **Propose follow-up task**: for a cancelled task, which is final.
- **Report a suspected secret**: see [Reported secrets, held and deleted items](22-held-and-deleted-items.md).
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

> **Kainow says:** "Only the task's assignee, the Project Manager, a Deputy, the Owner or a Sponsor can add or remove evidence, and only while the project is Active."

> **Kainow says:** "A cancelled task takes no evidence."

## Related

[Changing approved work](09-changing-approved-work.md) · [My tasks and Reviews](04-my-tasks-and-reviews.md) · [Timeline and Gantt](14-timeline-and-gantt.md)
