# Inside a project: the header, the tabs and the Overview

*For everyone in a project. What each person sees depends on their role.*

## What this is for

Every project page has the same frame: a **header** with the project's name and key facts, then **tabs**. The first tab, **Overview**, summarises the project and holds the buttons that move it from one status to the next.

![A project's Overview: the header, the tabs, and the project's stage, tasks and figures](images/overview.png)

## The header

The header stays at the top on every tab:

- the project's **name** and **status** (Draft, Planned, Active, Deferred or Closed), and **Archived** if it is;
- **Owning department**, and any **Participating departments**;
- **Project Manager**;
- **Stages** (the type of project) and **Stage** (the current one, with how many days it has run, or "Stopped when deferred" or "Stopped when closed");
- **You**: your role, or "Audit access (read-only)", or "You manage appointments as an administrator";
- on a sub-project, **Part of** (its parent) and its **Sub-project lead**;
- **Origin**, if the project was copied from another.

Buttons at the top right:

| Button | Who sees it |
| --- | --- |
| **Duplicate project** | The Project Manager (not on a parent project or a sub-project) |
| **Ask about this project** | Anyone who can read the project |
| **Add notes** | The Project Manager, a Deputy, the Owner and Sponsors, while the project is Draft, Planned or Active |
| **Submit notes** | Members, in place of Add notes |

Warnings appear under the header when needed:

- "This project is missing … Existing work continues, but proposals cannot be approved until the role is filled." This shows only while the project is Active.
- "A member is On Hold — investigation needed."
- "No independent escalation recipient". This appears when combined roles leave nobody independent to receive a late-task escalation.

## The tabs

| Tab | What it holds | Who sees it |
| --- | --- | --- |
| **Overview** | This page | Everyone who can open the project |
| **Discussion** | Threads and meetings | Anyone with a role or an Audit or Oversight grant |
| **Notes** | Meeting notes and minutes, with versions | The same |
| **Proposals** | AI and people's proposals; the number shows how many wait | The same |
| **Work** | Tasks, questions, decisions and risks; the number shows overdue tasks | The same |
| **Timeline** | Gantt chart, stage bars and a list | The same |
| **Resources** | Resources the project needs; its budget, if tracked | Everyone who can open the project |
| **Outputs** | Reports and documents, and their approval | Anyone with a role or a grant |
| **People** | Roles, invitations, Audit and Oversight access | Everyone who can open the project |
| **Settings** | The project's own settings | Everyone who can open the project (most are read-only for most people) |
| **AI** | The project's AI connections, limits and use | Project Manager, Deputy, Owner, Sponsor, Administrator |
| **Drafts** | AI-drafted reports | Anyone with a role or a grant |
| **Assist review** | Shared AI answers and summaries to review | Project Manager, Deputy, Owner, Sponsor |
| **Feedback** | Feedback on AI output | Anyone with a role or a grant |
| **Deleted items** | Deleted content, for inspection | Audit or Oversight holders whose grant includes it |
| **Closing** | Preparing the project's closure | Whoever may prepare it (usually the Owner or a Sponsor) |
| **Deadline review** | New due dates after a pause | Project Manager, Deputies, Owner and Sponsors, while tasks wait for one (only the Project Manager and Deputies prepare dates) |

A **parent project** has its own set of tabs: Overview, Grid, Sub-projects, Shared items, Announcements, Timeline, Settings, People, Outputs and AI. See [Parent projects and sub-projects](20-sub-projects.md).

You can change how the tabs look (boxes or dividers) on My profile.

## The Overview tab

From top to bottom:

1. **What needs attention, then counts and Needs you in this project.** First one sentence, such as "! Needs attention: 5 overdue tasks, 1 missed milestone, 2 significant risks.", built only from figures Kainow already keeps: overdue and blocked tasks, missed milestones, significant risks, an empty required role, no independent escalation route and a deadline review due. Each part that has a list behind it is a link. With none of them it says "Nothing needs attention." Kainow does not judge whether a project is "on track". Then a row of boxes, each saying what it counts: **Tasks done**, **Overdue in this project**, the proposals waiting (**Waiting for your authorisation** if you are the Owner or a Sponsor, otherwise **Proposals waiting for the Owner or Sponsor**, in plain text because it is not yours to do) and **Due in the next 14 days**. Then **Needs you in this project**: your own Needs you items for this project. "Nothing in this project needs you now." when there are none.
2. **Stage.** The project's stages as a flow: ✓ done, ● current (with how many days), ○ still to do. Then the substage, the **Planned end**, and the **Forecast** ("Forecast finish … (planned end …)" with **See the Gantt chart**) when Kainow has one.
3. **Tasks.** A bar of completed, in progress, blocked and not started tasks, and **Open Work**. Under the bar: "Next milestone: Go live, 13 Nov 2026 (in 3 working days)" or "No milestones"; "Missed milestones: 2", which opens the **Work** tab at **Missed milestones**; and, when tasks have estimates, "Estimated effort: 42 d open · 18 d done · 6 tasks without an estimate". See [Milestones](07-tasks-and-subtasks.md#milestones) and [Estimates](07-tasks-and-subtasks.md#estimates).
4. **Due in the next 14 days.** The unfinished tasks due soon, with their assignee and status.
5. **About.** The purpose, departments, planned end and, once closed, the outcome. **Edit details** lets the Project Manager, Owner or a Sponsor change the name, purpose and planned end (not while Deferred or Closed). Only an Enterprise Administrator can move a project to another department.
6. **Figures**:
   - **Task progress**: **Task completion** and **On-time completion** (for example "32 of 40 tasks due so far are done (80%)"). Completion counts tasks without subtasks, plus subtasks, and leaves out cancelled ones.
   - **At a glance**: stage, planned end, overdue, blocked, **Due within 7 days** (by the project's calendar), pending invitations.
   - **Decisions**, **Questions**, **Risks** (a table by severity) and **Resources**.
   - **Finance**, if tracked.
   - **About these figures** explains what was counted.
7. **Change the project.** The buttons that move the project between statuses, such as **Move to Planned**, **Make Active**, **Defer**, **Resume**, **Close** and **Reopen**. For the Project Manager, while the project is Active, there is also **Change stage**. See [A project's life](19-project-lifecycle.md).
8. **Closing and reviews.** Items flagged after a decision changed, tasks waiting for new due dates, **Prepare closure**, and whether the Project Manager may close the project.
9. **History.** Every stage period and status change, with who made it and why. Under **Imports and corrections** it also lists task imports, their authorisation, corrections and withdrawals, and "The import window closed."

Depending on your role, further boxes appear on the Overview. These include held items, deletion delegation, approvals, action-item email, email delivery, archiving and the department move. Each is described in its own chapter.

> **Kainow says:** "Only the Project Manager, Owner or a Sponsor can change the project's details, and not while it is Deferred or Closed."

> **Kainow says:** "Only the Project Manager can change the stage, and only while the project is Active."

## Related

[Tasks and subtasks](07-tasks-and-subtasks.md) · [A project's life](19-project-lifecycle.md) · [Project settings](18-project-settings.md)
