# Sub-project 11a.4: Gantt chart, forecasting and critical path

Status: Draft for the Product Owner's approval, 26 November 2026. Built after 11a.3 (sub-projects) and before v0.1.

## 1. Why

The Project Manager needs to answer one question: **"Will we finish on time, and if not, what is holding us up?"** From the chart they should learn:
- what is late, or will be late, and by how much;
- which work overlaps;
- what is waiting on what;
- on a parent project, which sub-project is heading past the deadline.

**Scope change.** On 24 November 2026 the Product Owner kept a Gantt chart outside V1.0 and accepted the read-only Timeline bars instead (D132). The Intent Card also lists Gantt as outside scope. On 26 November 2026 the Product Owner brought the Gantt chart into V1.0, with forecasting and critical path. This needs a new decision, D145, which supersedes that part of D132. The Bars view stays.

## 2. Goals, non-goals, anti-goals

**Goals:**
- tasks can have planned start dates and several "starts after" links;
- a Gantt chart on each project's Timeline;
- automatic forecasts when something slips;
- one-click rescheduling that the Owner or Sponsor approves;
- the critical path with each task's slack;
- one summary bar per sub-project on a parent.

**Non-goals:**
- dragging bars;
- comparing against a saved baseline;
- links other than "finish, then start";
- lags or leads;
- links between projects or sub-projects;
- resource levelling;
- exporting the chart as an image;
- effort or hours.

**Anti-goals:**
- An approved date changes without the Owner's or Sponsor's approval. Rule Q05, "flag, never adjust automatically", holds for approved dates.
- Colour alone carries meaning.
- The page scrolls sideways at 375 px.
- Someone sees a task they cannot read today.

## 3. Approaches

1. **Kainow forecasts, a person approves (chosen by the Product Owner).** Forecast dates are calculated and shown at once, and they never count as commitments. "Reschedule" turns them into a single proposal for the Owner or Sponsor, approved in one click.
2. **Dates move by themselves.** Rejected by the Product Owner: deadlines nobody approved, and it would break the approval rules for every project.
3. **Flag only, no calculation.** Rejected: the Product Owner asked for automatic rescheduling.

## 4. Start dates and links

- **Planned start (optional).**
  - Set when the task is proposed or authorised, and changed through "Propose a change", like the due date.
  - It must be on or before the due date.
  - Shown on the task page, the side panel, the list and the CSV export.
  - Copied tasks and shared items carry it as part of their common part.
- **"Starts after" links.**
  - This is a new relation. Today's "follows / followed by" link (a follow-up to a Cancelled task, D133) stays as it is and is not used for scheduling.
  - A task may start after up to 20 tasks in the same project.
  - Links are set when the task is proposed and changed through "Propose a change", with history.
  - A link that would make a loop is refused, naming the loop.
  - A link to a Cancelled or Deleted task is ignored in the calculations and shown as "starts after a cancelled task".
- **Durations** count working days by the project's calendar (D139's working weekdays and holidays). A task with a planned start lasts from its start to its due date. A task with none counts as lasting one working day ending on its due date, and is marked "No start date".

## 5. The Gantt chart

- **Where.** The Timeline tab's views become Gantt (first), Bars (today's D132 bars) and List. The choice is remembered per person, as in C116.
- **Rows.** One row per task the reader may see, grouped by stage, with subtasks under their parent. Columns show name, assignee, start, due and status.
- **Bars.**
  - The approved bar runs from the planned start to the due date.
  - Status is shown with symbol and word: Not started, In progress, Blocked, Completed (with its completed-on date), Overdue.
  - A dotted forecast bar is drawn beside it when the forecast differs, labelled "Forecast: 4 working days late".
  - There is a "Today" line.
  - The window and month marks are as in D132.
  - Zoom: week, month or quarter.
- **Links.** Arrows from each task to the tasks that start after it. A task planned to start before a task it starts after is forecast to finish gets "⚠ Starts before <task> ends".
- **Critical path.** Tasks on it are marked "◆ Critical", and their arrows are drawn heavier. Every other open task shows "Can slip n working days".
- **Interaction.** Opening a bar opens the task in the side panel (11a.2) or on its page. There is no dragging. Dates change only through actions.
- **Accessibility.** As with D132, the drawing is hidden from screen readers, which read a text summary. The summary covers the finish forecast, the number late, the critical tasks and any warnings. The List view is the full equivalent and gains start, forecast and slack columns. At 375 px the chart scrolls sideways inside its own box, never the page.
- **Size.** Smooth with 500 tasks: drawn within 2 s.

## 6. Forecasting

- **When it runs.** Kainow recalculates a project's forecast whenever any of these change:
  - a task's dates, links or status;
  - the calendar;
  - the day (each morning in UTC+8).
- **How a task's forecast finish is set:**
  - **Completed:** its completed-on date.
  - **Open and past its due date:** today, or its due date if later. It stays overdue until done.
  - **Otherwise:** its due date, pushed later when a task it starts after is forecast to finish later. It then starts the next working day after that task's forecast finish and keeps its own duration.
- **The project's forecast finish** is the latest forecast finish of any open task. It is shown with the planned end on the Overview and above the chart: "Forecast finish 14 March (planned end 28 February)".
- **What forecasts are not.** Forecasts are never commitments. They do not change due dates, reminders, overdue labels, "Due soon", dashboards or deadline reviews. Those keep using approved dates.

## 7. Reschedule

- **Who starts it.** When any open task's forecast differs from its approved dates, people who may propose task changes see "Reschedule". That is the Project Manager, Deputy and Owner/Sponsor by today's rules.
- **What it makes.** One proposal listing every affected task: old start and due → new start and due, with the reason ("starts after Curriculum map, forecast 4 working days late").
- **Before sending,** the proposer can take tasks out.
- **Approval.** The Owner or Sponsor approves it in one click, or takes tasks out first, under the approval policy (approvals counted as today). Each task's change is recorded in its history with the shared approval.
- **If a task changed meanwhile.** Its line is refused and named; the others go ahead.
- **Deferred or Closed projects.** Reschedule is not offered. Deadline review (Q05) stays as it is.
- **On a sub-project.**
  - Rescheduling a shared item's copy sets its "own dates" (11a.3 §6), approved under the sub-project's approval settings.
  - On the parent, Reschedule covers the shared items' common part for every copy that has no own due date.

## 8. Critical path

- **Which tasks are critical.** Among open tasks, the ones with zero slack, on the chain that sets the project's forecast finish. Ties show every such chain.
- **Slack.** A task's slack is how many working days its forecast finish can move without moving the project's forecast finish. It is shown on its row, the task page and the List view.
- **Where it is worked out.** Per project, so on a sub-project it covers that sub-project. Links never cross projects.

## 9. On a parent project

- **Rows.** The parent's Gantt view shows one summary row per sub-project, 10 per page, with the grid's sort options (11a.3 §8). Each row has:
  - a bar from its earliest planned start to its latest due date;
  - % done;
  - its forecast finish, "Forecast: n working days late" when beyond the parent's planned end;
  - a "◆ Finishes last" mark on the sub-projects with the latest forecast finish.
- **Expanding a row** shows that sub-project's shared items with their forecasts. The sub-project's local items are counted, not listed.
- **The parent's forecast finish** is the latest of its open sub-projects'.

## 10. Server and records

- **Server.**
  - The timeline reply gains planned starts, links, forecasts, slack and critical marks, limited to the tasks the reader may see.
  - The calculation never reads tasks the reader cannot see in a way that reveals them. The project forecast is counted over every task, but only on projects where the reader may read every task's dates.
  - Others get the forecast finish without the critical chain.
- **Storage.**
  - Forecasts are calculated on request and cached per project; they are never stored as dates.
  - A new table holds the "starts after" links. The existing follow-up link is unchanged.
- **Records.**
  - Decision D145, and the supersession of part of D132.
  - Catalogue entries for the 20-link limit and the morning recalculation time.
  - Migrations continue after 11a.3's.

## 11. Verification

- **Pure tests** of forecasting and critical path: chains, ties, loops refused, holidays, a missing start date, Completed, Cancelled and overdue tasks.
- **Reschedule tests:** the proposal and its approval, a line refused after a concurrent change, approval rules, and Deferred or Closed projects.
- **Leak tests:** a reader who may not see some tasks.
- **Performance:** 500 tasks with 1,000 links, calculation under 500 ms on the server and the chart drawn within 2 s.
- **Accessibility audit and browser smoke** at 1200 and 375 px, Light and Dark.
- **The walkthrough** on the demo.

## 12. Builder's calls (Claude's, for the Product Owner to check)

- Only "finish, then start" links, at most 20 per task, and no lags.
- A task without a start date lasts one working day.
- An overdue open task is forecast to finish today.
- Forecasts recalculate on every change and each morning.
- Reschedule is offered to those who may propose task changes.
- The parent shows sub-project summary rows, not every task.
- Forecasts never change reminders or overdue labels.
- Readers with partial task access see the forecast finish but not the critical chain.
