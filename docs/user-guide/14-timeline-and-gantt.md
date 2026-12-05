# Timeline and Gantt: forecasts, the critical path and Reschedule

*Reading: anyone with a role in the project or an Audit or Oversight grant. Reschedule: the Project Manager, a Deputy, the Owner or a Sponsor, while the project is Active. Approving a reschedule: the Owner or a Sponsor.*

## What this is for

The **Timeline** tab shows the project's work against the calendar. Kainow uses each task's planned start, its due date and the tasks it waits for to work out a **forecast**: when each task, and the project, will really finish.

A forecast is never a commitment. Due dates, reminders, overdue labels and dashboards always use the **approved** dates. When forecasts and approved dates drift apart, **Reschedule** turns the forecasts into one proposal for the Owner or a Sponsor to approve.

Choose a **View**: **Gantt** (the default), **Bars** or **List**. Kainow remembers your choice.

## Planned starts and "Starts after"

Two optional fields on a task feed the schedule. They are set when a task is proposed or authorised, and changed through **Propose a change**:

- **Planned start**: when the work is planned to begin. It must be on or before the due date. Without one, the task counts as one working day ending on its due date, and shows **No start date**.
- **Starts after**: up to 20 other tasks of the same project that must finish first ("finish, then start"). Kainow refuses a loop and names it, for example "This would make a loop: A → B → A".

Durations count **working days** in the project's calendar.

A **milestone** has no planned start and no length: it is a point on its due date. It may start after other tasks, and other tasks may start after it. See [Milestones](07-tasks-and-subtasks.md#milestones).

## The Gantt view

![The Gantt chart: one bar per task, forecast bars dotted, arrows between tasks, and a Today line](images/timeline-gantt.png)

Above the chart: "Forecast finish … (planned end …)". **Zoom**: **Week**, **Month** (the default) or **Quarter**. Zoom is not remembered: it goes back to Month each time the Gantt opens.

- One row per task you may see, grouped by stage, with subtasks (↳) under their parent.
- A solid bar for the approved dates, from the planned start to the due date.
- For a milestone, a small diamond on its date instead of a bar, labelled "◆ Milestone · Go live · 13 Nov 2026". The diamond is never alone: the word **Milestone** is always in the label.
- A **dotted bar** for the forecast, when it differs: "Forecast: 4 working days late".
- Arrows from each task to the tasks that start after it.
- Beside each bar: its status, then labels:
  - **◆ Critical**: on the chain that sets the project's finish; it cannot slip without moving the finish. Its arrows are heavier.
  - **Can slip n working days**: how far an open task can slip without moving the finish.
  - **Overdue by n working days**: an open task whose due date has passed, counted in the project's working days (at least 1). An overdue task shows this instead of **◆ Critical** or **Can slip**.
  - **⚠ Starts before … ends**: its planned start is before a task it waits for is due to finish.
  - **No start date**.
  - **Missed**: an open milestone past its date. It shows this word as its status, with no slack and no forecast.
  - **Estimate: 2 d (16 h)**: the task's estimate, when it has one. It is a total of what someone wrote down, not a judgement of anyone's time.
- A **Today** line.

Choose a task's name or bar to open it in the side panel, with its **Planned start**, **Starts after**, **Forecast finish** and **Slack** (for an overdue task, "Overdue by n working days" instead). You can act on it there as on the Work tab. There is no dragging: dates change only through approved changes.

While a task of the project is held for a suspected secret and not yet cleaned, Kainow still shows the forecast finish, but no critical path or slack.

### How the forecast is worked out

- A completed task finishes on the day it was completed.
- An open task past its due date is forecast to finish today, or on the next working day if today is not one.
- Any other task finishes on its due date. If a task it waits for is forecast to finish later, it is pushed later too: it starts the next working day and keeps its length.
- A milestone takes no time. It falls on its due date, or on the day the last task it waits for is forecast to finish, if that is later. A task after a milestone starts the next working day. The critical path treats a milestone as a step of zero length, so its slack is worked out as for any task.
- The project's forecast finish is the latest forecast among its open tasks.

Forecasts are worked out again after any change and each day.

## The Bars view

**Bars** shows the project's stages as bars on a date axis, from three months back to six months ahead. A **Today** line runs across it, and markers show:

- ▲ task due dates;
- ◆ milestones, in their own row labelled **◆ Milestones**, each with the word **Milestone** and its title;
- ◇ risk reviews;
- ▼ resources needed by;
- ⚑ the planned end.

**Show** chooses which markers appear. Milestones follow the choice for task due dates. Below the bars, one box per month lists every dated item. The Bars view has no forecast and no Reschedule.

## The List view

The same rows as the Gantt, as a table, with **◆ Milestone** shown in a milestone's row and "On its due date" as its start: **Task**, **Stage**, **Assignee**, **Start**, **Due**, **Forecast** ("As approved", "Finished", or the forecast dates and how late), **Slack** ("Overdue by n working days" for an overdue task, and sorting by Slack puts overdue tasks first), **Status**, and **Starts after and warnings**.

## Reschedule

When open tasks are forecast to finish on other dates than the approved ones, the Project Manager, a Deputy, the Owner or a Sponsor sees **Reschedule (n)** above the chart. It appears only while the project is Active.

![The Reschedule form: each task with its approved dates, new dates and why](images/reschedule.png)

1. Choose **Reschedule (n)**. "These tasks are forecast to finish on other dates than the approved ones. Each ticked line becomes a change for the Owner or a Sponsor to approve; nothing moves until then."
2. Each line shows the **Approved dates**, the **New dates** and **Why**, for example "starts after Order the new shelving, forecast 4 working days late" or "overdue". Untick any line to leave it out. A task that already has a change waiting cannot be included.
3. Choose **Send for approval**.

The batch waits on the Timeline as **Reschedule waiting for approval**, and in the Owner's and Sponsors' **Needs you**.

- The Owner or a Sponsor chooses **Approve all**. With more than one approval required, the others approve too.
- Either can **Take out** one line, with a reason.
- A line whose task changed in the meantime is refused and named; the others go ahead.
- Each task's history records the shared approval.

A reschedule cannot be revised: withdraw it and send a new one.

On a Deferred or Closed project there is no Reschedule. Unfinished tasks get new dates through deadline review instead (see [Changing approved work](09-changing-approved-work.md)).

## On a parent project

On a parent project, the Gantt shows **one row per sub-project**, ten to a page:

- a bar from the sub-project's earliest planned start to its latest due date;
- how much is done;
- its forecast finish;
- **◆ Finishes last** on the sub-project that finishes last.

Sort it as on the Grid. The ▸ before a sub-project's name opens its shared items with their forecasts. A sub-project's name opens its own Timeline.

Reschedule on a parent proposes new dates for the shared items' common part.

## Rules you will meet

> **Kainow says:** "The planned start must be on or before the due date."

> **Kainow says:** "A task can start after at most 20 tasks."

> **Kainow says:** "A task can only start after another task of the same project."

> **Kainow says:** "Reschedule is offered only while the project is Active."

> **Kainow says:** "This task's dates changed after the reschedule was proposed."

> **Kainow says:** "A reschedule cannot be revised. Withdraw it and send a new Reschedule instead."

> **Kainow says:** "Only people with a role in this project, or an Audit or Oversight grant on it, can see its schedule."

## Related

[Tasks and subtasks](07-tasks-and-subtasks.md) · [Changing approved work](09-changing-approved-work.md) · [Parent projects and sub-projects](20-sub-projects.md)
