# Kainow in ten minutes

*For everyone. Read this first.*

## What Kainow is for

Kainow turns what people say in meetings and discussions into work that someone is accountable for.

You give Kainow your meeting notes or minutes, or talk in a project's discussion. Kainow's AI reads them and **proposes** tasks, decisions, questions and risks. Each proposal quotes the exact words it came from. A person with the authority to approve then checks each proposal against those words and **authorises** it, or rejects it. Only then does it become a real record, with one person responsible and a due date.

From then on, everyone in the project can see who is doing what, by when, and what happened along the way.

## Four ideas that explain almost everything

**1. The AI proposes; people authorise.**
Nothing the AI writes counts until a person authorises it. AI proposals always carry the label **✦ AI proposed** and a dashed outline, so you can tell them from authorised work at a glance. The AI never invents a person or a date: if the notes do not name one, the field stays empty until a person fills it in.

**2. Every record shows where it came from.**
An authorised task links back to its proposal, and the proposal links to the passage in the notes or the message it came from. Changes to approved work are proposed and approved too, and every change is kept in the record's **History**. Nothing is silently overwritten.

**3. What you can see and do follows your role.**
Your role in a project decides what you can do there: a Member, for example, works on their own tasks, while only an Owner or a Sponsor authorises proposals. Being an Enterprise Administrator does **not** let you read a project's content: Administrators run Kainow, they do not see inside projects unless they also hold a role there.

**4. The project's state decides what can change.**
A project in **Draft** is being set up; in **Active**, work happens; in **Deferred** or **Closed**, it is read-only except for a few repair and review actions. When Kainow refuses something, the project's state is often the reason.

## The roles

Everyone in a project holds one of these roles. In a small team (fewer than seven people), one person may hold more than one of the Project Manager, Owner and Sponsor roles.

| Role | What they do | Who appoints them |
| --- | --- | --- |
| **Member** | Does the work assigned to them: starts, blocks and completes their own tasks, proposes things, takes part in discussion. | The Project Manager, the Owner or a Sponsor |
| **Project Manager** | Runs the project day to day: adds notes and runs the AI, invites people, keeps tasks moving, prepares reviews. Exactly one per project. | An Enterprise Administrator, the Owner or a Sponsor (the person who creates a project becomes its first Project Manager, except for the organisation's very first project) |
| **Deputy Project Manager** | Helps the Project Manager with most day-to-day work, such as moving tasks, reopening them and moderating discussion. Optional, and there can be several. | The Project Manager, the Owner or a Sponsor |
| **Owner** | Is accountable for the project. **Authorises proposals** and approves changes. At most one per project. | An Enterprise Administrator |
| **Sponsor** | Sponsors the project. **Authorises proposals** and approves changes, like the Owner. There can be several. | An Enterprise Administrator or the Owner |
| **Audit** or **Oversight** | Not a role but a time-limited grant to **read** a project, for example for an audit. Read-only. | An Enterprise Administrator, the Owner or a Sponsor, never the person themself |

Two more kinds of access sit outside projects:

- **Enterprise Administrator:** sets up and runs Kainow for the whole organisation: people, departments, AI, email, storage, backups. No access to project content as such.
- **Leadership access:** a time-limited grant that shows a person summary figures for a set of projects (for example, all projects of one department), without their content.

### Every project needs three people before it can start

Before a project can move out of Draft, it needs:

- exactly one **Project Manager**;
- at least one **Member** who is a different person from the Project Manager;
- an **Owner** or at least one **Sponsor**.

If one of these goes missing while the project is Active (for example, someone's access expires), the project shows a warning, work carries on, but **nothing new can be authorised** until the role is filled again.

With **seven or more people** in a project, the Project Manager, the Owner and the Sponsors must all be different people.

## The life of a project

A project's **status** says whether it is operating:

| Status | What it means |
| --- | --- |
| **Draft** | Being set up. People can be appointed; nothing can be authorised yet. |
| **Planned** | Everyone needed has accepted. Proposals can be authorised. |
| **Active** | Work is under way. Tasks move, questions are answered, risks are managed. |
| **Deferred** | Paused, with a reason. Read-only, apart from repairs and preparing new due dates for the restart. |
| **Closed** | Finished, with an outcome: **Delivered**, **Partially Delivered** or **Abandoned**. Read-only. A Closed project is archived automatically after a while (12 months by default). |

Separately, a project has a **stage**, such as Initiation, Planning or Execution. The stages come from the **type of project** chosen when it was created (General, Software development, Event and others). The stage says where the project is in its own life; it does not limit what you can do.

## Finding your way

![Kainow's Home page, with the side menu on the left and the top bar across the top](images/home.png)

1. **Side menu** (left). Under **Work**: **Home**, **My tasks**, **Needs you** and **Reviews** (each with a number when something waits for you) and **Projects**. Press **Ctrl + K** to go to a page, project or task by name, or **?** for the other keys (see [My profile](25-my-profile-and-display.md#appearance)). Then **Your projects**: the current projects you belong to, so you can jump straight in. Then **Organisation** and, for Administrators, **Administration**. You only see the items you can use. On a narrow screen, the side menu folds away behind the **Menu** button.
2. **Search** (top bar). Finds words in the projects you can see: notes, discussion, records and proposals. Inside a project, it searches that project only.
3. **Notifications bell.** Shows how many notices you have not read. Your email choices and away dates are on the same page.
4. **Your name** (top right) opens the person menu: **My profile**, **Arrange my Home page**, **Sign out** and **Sign out everywhere**. Your colour scheme, light or dark, and other display choices are on **My profile**.

Inside a project, the AI spending meter may also appear in the top bar, showing how much AI allowance is left this month.

### The pages you will use most

- **Home** greets you with number boxes, charts and short lists: **Needs you** (what is overdue, waiting for your review or decision, blocked, or due soon), **My tasks** and **My projects**. Every number opens the list behind it, and you can arrange the page yourself.

- **My tasks** lists your tasks in every project, overdue first, as a board or by project or by due date.
- **Reviews** lists everything waiting for your review or decision: for an Owner or Sponsor, proposals to authorise; changes to approve, minutes to publish, answered questions to confirm.
- **Projects** lists your current projects and, under **History**, Deferred and Closed ones. **New project** is here too.

### Inside a project

![A project's Work tab: the project's name and status at the top, the tabs below it, and the tasks as a board](images/work-board.png)

Each project page starts with its header: the name, its status (for example **Active**), the owning department, the Project Manager, the stage and **your** role. Warnings, such as a missing role, appear here too.

Below the header are the project's **tabs**. The ones most people use:

| Tab | What is on it |
| --- | --- |
| **Overview** | The project's figures, its stage, its forecast finish, and the buttons that move it from one status to the next. |
| **Discussion** | The project's conversation threads and meetings, with AI-drafted minutes. |
| **Notes** | Meeting notes and minutes added to the project, each with its versions. |
| **Proposals** | Everything proposed, by the AI or by people, waiting to be authorised or already decided. A number shows how many wait. |
| **Work** | The authorised tasks, as a board or a list, with decisions, questions and risks below. A number shows how many tasks are overdue. |
| **Timeline** | The project's tasks as a Gantt chart, with Kainow's forecast and the critical path. |
| **Resources** | People, equipment and facilities the project needs, and its budget if it tracks one. |
| **Outputs** | Reports and documents the project produces, and their approval. |
| **People** | Who holds which role, invitations, and Audit or Oversight access. |
| **Settings** | The project's own settings, such as stages, calendar and reminders. |

Some people see more tabs, such as **AI**, **Drafts**, **Assist review**, **Feedback**, **Closing** or **Deadline review**, when their role and the project's state call for them.

Tasks have one of five statuses: **Not started**, **In progress**, **Blocked**, **Completed** and **Cancelled**. **Overdue** and **Due soon** are labels Kainow works out from the due date; nobody sets them by hand.

## Dates and times

- Every date and time in Kainow is in **UTC+8**. The footer of every page says so.
- **Due soon** means due between today and seven days ahead, counted the way the project's calendar counts days: **working days** by default (Monday to Friday, without the holidays your organisation has set), or calendar days if the project counts those.
- **Overdue** means the due date has passed and the task is not finished.

## Where to go next

- New to Kainow as a team member? Read [Your first week as a Member](quick-start-member.md).
- Running a project? Read [Your first week as a Project Manager](quick-start-project-manager.md).
- Approving work? Read [Your first week as an Owner or Sponsor](quick-start-owner-sponsor.md).
- Setting Kainow up? Read [Your first week as an Enterprise Administrator](quick-start-administrator.md).
- Kainow said no and you want to know why? See [Rules you will meet](rules-you-will-meet.md).
- A word you do not know? See the [Glossary](glossary.md).
- Looking for one screen or task? The [contents](README.md#contents) lists every chapter.
