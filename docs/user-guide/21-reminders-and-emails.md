# Reminders, notifications and emails

*For everyone. Changing a project's reminders and email schedule: the Project Manager, the Owner or a Sponsor, if the Administrator allows it.*

## What this is for

Kainow tells people what needs them: reminders before a task is due, escalations when it is late, and notices about reviews and changes. Notices arrive in Kainow (the bell) and, depending on your choice, by email. A Project Manager, Owner or Sponsor can also send everyone an **action-item email** listing their open tasks.

## The bell and the Notifications page

The **bell** in the top bar shows how many notices you have not read. Choose it to open **Notifications**:

- **By project**: one box per project, the project with the newest notice first, then **Other notices** for anything not about a project you can open. Inside each box the notices are grouped by kind, such as **Overdue tasks**, **Due dates set in the past** or **Reminders**, newest first. Each kind shows 5 notices, then **Show all**.
- Each notice shows its time and text, and links to what it is about. Opening the link marks it read.
- **Mark read** marks one notice read; **Mark this group read** marks every unread notice in that project's box; **Mark all read** marks them all.
- Notices marked **Urgent** are escalations, unavailable assignees, and due dates set in the past.
- A notice about a project you can no longer open reads "You no longer have access to this project".
- **Mentions** shows only the notices that someone mentioned you in a discussion or meeting message; **All** shows everything again.

Your **email preferences** and **away dates** are on **My profile**, under **Notifications**. The Notifications page links there.

**Email preferences**: for each project where you hold a role, choose one of:

- **Daily, urgent immediately** (the default);
- **Every notice immediately**;
- **Daily only**;
- **Off**.

**Away dates**: no notice emails are sent to you on these dates; they are sent after you return. A scheduled action-item email is simply skipped for you on those days. While you are away, or if your email preference is Off, overdue, subtask-past-its-parent and needs-a-new-assignee notices meant for you also go to someone else who can act on them, as well as to you.

## What Kainow sends, and when

These run only for **Active** projects. Times are 09:00 UTC+8 on working days, unless the project counts calendar days.

| Notice | When | To whom |
| --- | --- | --- |
| **Reminder** | 7 days and 1 day before the due date (by default), counted in working days. If that day is not a working day, the reminder comes on the working day before. | The task's assignee |
| **Overdue** (escalation) | Once the task is 3 days overdue (by default), on the next working day. Sent once per overdue spell. | See below |
| **Subtask past its parent's deadline** | When an unfinished subtask passes its parent's due date | The Project Manager (or the Owner and Sponsors, if the assignee is the Project Manager) |
| **Due date set in the past** | When a due date is approved that has already passed | The assignee and the Project Manager |
| **Risk review due**, **missed** | On the review date (the working day before, if it falls on a day off), and the morning after if missed | The risk's responsible person and the Project Manager |
| **Task needs a new assignee** | When the assignee's role goes On Hold, expires or is revoked, or their invitation is declined or expires | The Project Manager; else the Owner and Sponsors; else the Administrators, with no task details |
| **Mentioned** | At once, when a message that mentions you is posted, or edited to mention you for the first time | The person mentioned |

Who receives an overdue escalation:

| The late task's assignee is… | The escalation goes to |
| --- | --- |
| A Member or a Deputy | The Project Manager |
| The Project Manager | The Owner and Sponsors |
| The Owner or a Sponsor | The other Owners and Sponsors, and the Project Manager |

The assignee is never the only recipient of their own escalation. If combined roles in a small team leave nobody else, Kainow shows **No independent escalation recipient** on the project, with the tasks concerned. It does not invent a recipient, and it does not tell the Administrator.

Completed and cancelled tasks, tasks waiting for a deadline review, and shared copies nobody has been assigned get no reminders.

**Mentions** are the one notice that isn't about a task or risk. The bell shows it at once, in any project state. By email it is not urgent: with the default choice it comes in your daily email, and with **Every notice immediately** at the next sweep. Like other notice emails, it waits while the project is not Active. If the message is hidden, deleted or held for a security check before the email goes, or you can no longer read the thread, the email is not sent. See [Discussion and meetings](12-discussion-and-meetings.md#mentioning-someone).

**A repeating task's skipped copy** is one more notice that isn't about a due date. When a copy cannot be made because its assignee can no longer be assigned tasks, the Project Manager and Deputies get one bell notice a day for that series: "Library refurbishment: a copy of the repeating task 'Weekly stock check' was not made. Jo Tan can no longer be assigned tasks here; change the assignee." It is never emailed. See [Repeating tasks](07-tasks-and-subtasks.md#repeating-tasks).

**While a project is Deferred or Closed**, reminders and escalations stop. When it becomes Active again, the Project Manager and each person with open tasks get one summary of the work to check, not a backlog of missed notices. Reminders restart from the new approved due dates.

## The action-item email

*Project Manager, Owner or Sponsor; while the project is Active.*

On the project's **Overview**, under **Action-item email**, choose **Send action-item email**. Kainow shows:

- the **Subject**;
- **Goes to**: how many people;
- **As at**: the time;
- your own copy as a preview.

Choose **Confirm and send**. Each person receives **Your open tasks** first (overdue first), then **Other open tasks in this project**.

It goes to everyone with an active role in the project, except people who are away that day. It still goes to people who have set their email preference to Off. If there are no open tasks: "Nothing to send: no open tasks". The project's **Email delivery** box shows whether it went out.

It can also be sent on a schedule, **Every day** or **Every week** at a chosen time. This is off by default. It is set in the project's **Settings**, if the Administrator allows projects to schedule it.

## The project's calendar and reminders

The project's **Settings** tab has two boxes for this:

- **Calendar, reminders and the action-item email**:
  - **Day counting**: **Working Days** or **Calendar Days**;
  - **Working weekdays**;
  - **Reminder days before the due date**: one to three numbers, 1–30;
  - **Escalation delay in days after the due date**: 1–10;
  - the **Action-item email schedule**.
- **Holidays**: days off for this project, besides the organisation's. "A holiday is not a working day. It moves notices that have not been sent. It never changes a deadline."

Each value says whether it comes **From the organisation** or is **Set for this project**, and who may change it.

- A project uses the organisation's values unless the Administrator has allowed projects to change that group: the calendar, the reminders, or the email schedule. All three are off by default.
- Where allowed, the Project Manager, the Owner or a Sponsor makes the change. A Deputy cannot.
- Every change needs a reason. **Preview changes** first shows which notices in the next 30 days would move, start or stop.
- A deadline on a day off stays where it is; Kainow only warns.

## Rules you will meet

> **Kainow says:** "The Administrator has not allowed projects to change this setting."

> **Kainow says:** "Only a Project Manager, Owner or Sponsor can change the project’s notification settings."

> **Kainow says:** "Only the Project Manager, Owner or a Sponsor can send action-item emails, and only while the project is Active."

> **Kainow says:** "Each reminder must be 1–30 days before the due date." / "At most 3 reminders, each on a different day."

## Related

[Project settings](18-project-settings.md) · [Tasks and subtasks](07-tasks-and-subtasks.md) · [For Enterprise Administrators](24-administrators.md)
