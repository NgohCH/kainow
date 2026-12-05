# Projects: the list, new projects, duplicating and History

*Everyone sees their own projects. Anyone at an eligible email domain may create one (an Enterprise Administrator creates the organisation's first). Only a project's Project Manager may duplicate it.*

## What this is for

The **Projects** page lists every project you take part in, by state. It is where you create a new project, and where Deferred and Closed projects are kept, under **History**.

![The Projects page: counts by state, then the table of current projects](images/projects.png)

## What you see

- **Counts by state.** Five tiles show how many of your projects are **Draft**, **Planned**, **Active**, **Deferred** and **Closed**. Choose a tile to show only that state; choose it again, or **Show every state**, to clear the filter.
- **Current projects** (Draft, Planned and Active), with these columns:
  - **Project**. Under the name: your role ("You: Project Manager"), how many of your tasks are open, and whether it is a parent ("Parent of 3 sub-projects") or a sub-project ("Sub-project of …").
  - **State**, **Owning department**, **Stage**.
  - **Progress**, for example "62% (31 of 50 tasks)".
  - **Needs attention**: overdue and blocked counts, "Missing a required role", "Deadline review required", "A member is On Hold: investigation needed", or "Nothing".
- **History**: two tables.
  - **Deferred**, with the day each project was deferred and the reason.
  - **Closed**, with the day each closed and its outcome (**Delivered**, **Partially Delivered** or **Abandoned**).
- **Include archived (…)**, with a count, shown when you have archived projects. A Closed project is archived automatically after 12 months by default, and can be archived earlier by its Project Manager, Owner or a Sponsor. Tick it to see archived projects too.

When you come from a number on Home, the page shows one table of the projects behind that number, labelled for example "Showing: projects with overdue tasks", with a column **Behind this number** giving each project's count and a line above it such as "3 projects have overdue tasks (12 tasks)". The counts add up to Home's number. Choose **✕** on the label to see every project again.

A parent project's row has **Show its sub-projects**, which opens the list of its sub-projects under it.

Enterprise Administrators also see a **Project Manager** column and a box **All projects**, which lists every project with its role holders. An Administrator manages the Owner, Sponsor and Project Manager appointments from there, but sees a project's content only if they hold a role in it.

When you are in no project: "You are not in any project yet. Create one, or accept an invitation from its Project Manager, Owner or a Sponsor."

## How to create a project

1. Choose **New project**. It shows only if you may create a project now: the organisation's first project is created by an Enterprise Administrator, and later ones by an Administrator or anyone at an eligible email domain. External partners never see it.
2. Fill in:
   - **Name** (required, up to 200 characters).
   - **Purpose** (required).
   - **Owning department** (required). The department the project belongs to. Only an Enterprise Administrator can change it later.
   - **Contributing departments (optional)**. Other departments taking part.
   - **Type of project**. It decides the project's list of stages. **General** is the default. The others offered as standard are Software development, Product sales, Research project, Syllabus development, Marketing campaign and Event, and your Administrator may add more. The form shows the stages of the type you choose.
   - **Planned end (optional)**.
   - **Parent of sub-projects**. Tick it only for work that repeats one checklist across many teams, such as programmes or branches. This cannot be changed later. See [Parent projects and sub-projects](20-sub-projects.md).
3. Choose **Create project**.

When you choose a type, the form may show a box **Lessons from earlier <type> projects**. It lists up to 10 lessons that earlier projects of that type passed on, newest first. Each shows whether to **Repeat** or **Avoid** something, its words, and where it came from, such as "from Harbour survey, closed March 2027". Choose **Show all (N)** to see them all. The box shows nothing else of those projects: no links and no people. It appears only when there are lessons to show. See [Lessons learned](19-project-lifecycle.md#lessons-learned).

The project opens. It is a **Draft**, in the first stage of its type, and you are its **Project Manager**. Next:

- appoint an Owner or Sponsor and at least one Member (see [People and roles](15-people-and-roles.md));
- move the project to Planned (see [A project's life](19-project-lifecycle.md)).

> **Kainow says:** "An Enterprise Administrator creates the first project."\
> **Why:** the organisation's very first project is set up by an Administrator, who then appoints its people. After that, anyone eligible may create projects.

> **Kainow says:** "Your email domain is no longer eligible; ask an Administrator."\
> **Why:** only people at the organisation's email domains may create projects.

> **Kainow says:** "Choose an active owning department."\
> **Why:** the department was retired, or none was chosen. Only an Enterprise Administrator adds departments.

> **Kainow says:** "Choose a type of project that is still offered."\
> **Why:** that type of project has been retired by an Administrator.

## How to duplicate a project

A project's Project Manager can start a new project from an existing one, so as not to retype its stages, tasks and settings. Parent projects and sub-projects cannot be duplicated.

1. Open the project and choose **Duplicate project** at the top.
2. The page **Duplicate project** fills everything in from the original. Nothing is created until you choose **Create project**.
3. Under **What must be different**, give a new **Name**, a different **Planned end** (or tick **No planned end**) and the **Purpose**: change it, or confirm it is still correct.
4. Optionally list up to ten **Old terms to look for**, such as a customer's name or a year. Every text that holds one is marked. Change it, or tick **Still correct**. The list itself is not stored.
5. Check **Details**, **Settings**, **Tasks**, **Risks** and **Resources**. Untick what should not be copied.
6. **What you still need to change** counts what is left. When it reaches nothing, choose **Create project**.

The copy is a new **Draft** with you as its only member and its Project Manager:

- Tasks and risks are copied as **proposals**, without people, dates or progress. An Owner or Sponsor authorises them in the new project once it has started, giving each task its person and due date. **Authorise several** does many at once.
- **Never copied:** people, notes, discussions, decisions, questions, outputs, files, history, budget, AI settings, access and change requests. The original is not changed.
- The new project shows where it was copied from, but only to people who may open the original. Others see "Copied from another project".

> **Kainow says:** "Something in the original is under review for a suspected credential. Create the copy when the review has ended."\
> **Why:** a suspected password or key in the original must be cleaned first, so that it is not copied.

> **Kainow says:** "Only the Project Manager can duplicate a project."

## Related

[Inside a project](06-inside-a-project.md) · [A project's life](19-project-lifecycle.md) · [People and roles](15-people-and-roles.md)
