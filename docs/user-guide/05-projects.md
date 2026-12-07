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
- **History**: two tables, or the line "No deferred or closed projects." when there are none.
  - **Deferred**, with the day each project was deferred and the reason.
  - **Closed**, with the day each closed and its outcome (**Delivered**, **Partially Delivered** or **Abandoned**).
- **Include archived (…)**, with a count, shown when you have archived projects. A Closed project is archived automatically after 12 months by default, and can be archived earlier by its Project Manager, Owner or a Sponsor. Tick it to see archived projects too.

When you come from a number on Home, the page shows one table of the projects behind that number, labelled for example "Showing: projects with overdue tasks", with a column **Behind this number** giving each project's count and a line above it such as "3 projects have overdue tasks (12 tasks)". The counts add up to Home's number. Choose **✕** on the label to see every project again.

A parent project's row has **Show its sub-projects**, which opens the list of its sub-projects under it.

Enterprise Administrators also see a **Project Manager** column and a box **All projects**, a table of every project with its state, department and role holders. **Search** finds a project by name or department, and **State** shows one state; the line beside them says how many are shown, such as "13 of 40 projects". Role holders are a count, such as "PM, Owner, Sponsor, 4 members": select it to see who. An Administrator manages the Owner, Sponsor and Project Manager appointments from there, but sees a project's content only if they hold a role in it.

When you are in no project: "You are not in any project yet. Create one, or accept an invitation from its Project Manager, Owner or a Sponsor."

## How to create a project

1. Choose **New project**. It shows only if you may create a project now: the organisation's first project is created by an Enterprise Administrator, and later ones by an Administrator or anyone at an eligible email domain. External partners never see it. If you have never been a Project Manager, **New project** takes you to the setup guide instead (see [The setup guide](#the-setup-guide)); the form below is its first step. Everyone else gets the form on this page.
2. Fill in:
   - **Name** (required, up to 200 characters).
   - **Purpose** (required).
   - **Owning department** (required). The department the project belongs to. Only an Enterprise Administrator can change it later.
   - **Contributing departments (optional)**. Other departments taking part.
   - **Type of project**. It decides the project's list of stages. **General** is the default. The others offered as standard are Software development, Product sales, Research project, Syllabus development, Marketing campaign and Event, and your Administrator may add more. The form shows the stages of the type you choose.
   - **Planned end (optional)**.
   - **Parent of sub-projects**. Tick it only for work that repeats one checklist across many teams, such as programmes or branches. This cannot be changed later. See [Parent projects and sub-projects](20-sub-projects.md).
   - **Contract management** and a **Contract** section (only when your organisation uses the contract register). Choose **Required** if the project delivers a contract, or must be finished before one is signed. A contract handler can pick the contract here. Anyone else enters its number or reference, which becomes a request that a handler confirms. The section stays hidden while it is **Not required**, the default. See [Contracts](26-contracts.md#a-projects-contract).
3. Read the box **Importing tasks** above the button. It says:
   > **Importing tasks.** You can import tasks from a spreadsheet for 24 hours after you create this project. Imported tasks join the project's proposal and are approved together, in one batch, by the Owner or a Sponsor. After 24 hours, tasks are added only by proposing them one at a time.
4. Choose **Create project**.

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

## The setup guide

*For a new Project Manager. Anyone may use it; it opens by itself only for someone who has never been a Project Manager and is not an Enterprise Administrator.*

A new project starts as a Draft with a long Overview and many tabs. The setup guide walks you through the four things a project needs at the start, in order, and ends with a plain list of what is still missing before the project can be made Planned. It uses the same rules as the ordinary pages: it adds nothing of its own, and nothing is authorised while the project is a Draft.

### Who gets it

- **A person who has never been a Project Manager** goes to the guide when they choose **New project**.
- **Anyone who has ever been a Project Manager** (in any project, in any state) gets the plain form. It ends with the line "New to running a Kainow project? Use the setup guide.", which opens the guide.
- **An Enterprise Administrator** always gets the plain form, with the same line. The organisation's first project, which an Administrator creates, never offers the guide.
- The guide is not for a parent of sub-projects. Step 1 says "Setting up a parent of sub-projects? Use the plain form."

### The four steps

The page is called **Set up your project**. A list of the four steps shows where you are, and each finished step becomes a link once the project exists. Each step saves as you go, so you can leave and come back.

1. **Define the project.** The same form as in [How to create a project](#how-to-create-a-project), with the same checks, except that **Parent of sub-projects** is not offered. Choose **Save and continue**. This creates the Draft, and you become its Project Manager.
2. **Assign responsibility.**
   - **Who holds a role now** and **Invitations waiting** show who is already in.
   - **Invite someone** is the ordinary invitation form, for the roles you may invite (Deputy Project Manager and Member). Each invitation is sent when you choose **Send invitation**.
   - **Owner and Sponsor** explains the difference between them (see [Owner or Sponsor?](15-people-and-roles.md#owner-or-sponsor)). You may not invite an Owner or a Sponsor yourself, so the form **Ask for an Owner or Sponsor** raises a request instead (see [Asking for an Owner or Sponsor](15-people-and-roles.md#asking-for-an-owner-or-sponsor)). If you are also an Enterprise Administrator, you invite them in the ordinary form and there is no request form.
   - You may continue with nothing done here. The last step says what is missing.
3. **First commitments.** Kainow explains: "These become proposals. Nothing is a task until the Owner or a Sponsor authorises it, and that can happen only once the project is Planned or Active." For each commitment, fill in **What** (required), **Who (optional)**, **By when (optional)** and, if it applies, tick **This is a milestone**, then choose **Add**. Each one is filed as a proposal straight away, the same as **Propose something** on the Proposals tab (see [Proposals and authorising](08-proposals-and-authorising.md)). **Proposals waiting** lists them. For estimates, dependencies and repeating tasks, use the Proposals tab.
4. **Review.** A summary, each part with a link to change it: **The project** (its name, purpose, departments, type, planned end and contract), **People** (who holds a role, invitations waiting and requests for an Owner or Sponsor), **Proposals waiting**, and **Before this project can be Planned**. That last list says **Done** or **Not yet** for each of: "An Owner or Sponsor holds a role" and "A Member holds a role". An invitation that nobody has accepted yet shows "Not yet" with the note "Invited, not yet accepted". Choose **Finish setup**.

After **Finish setup**, the Overview opens with a line such as "Setup finished. Before the project can be made Planned, it still needs an Owner or Sponsor and a Member to hold a role.", or "Setup finished. Nothing is missing before the project can be made Planned."

### Skipping, leaving and coming back

- On step 1, **Skip the guide and use the plain form** opens the Projects page with the plain form ready.
- On steps 2 and 3, **Continue** goes to the next step; on steps 3 and 4, **Back** goes to the one before; on step 4, **Finish setup** closes the guide. **Finish later** goes to the project's Overview and leaves the guide waiting for you. **Hide setup for this project** closes the guide for good. Nothing you have already saved is undone either way.
- While the project is a Draft that you created through the guide, and you have neither finished nor hidden its setup, its Overview shows the box **Set up this project**. **Continue setup** takes you to the first step not yet done: step 2 if you have sent no invitation or request, otherwise step 3 if no proposal is waiting, otherwise step 4. **Hide** closes the guide; the notice reads "The setup guide is hidden for this project. Nothing you saved in it was undone."
- A project you created with the plain form never shows the box. The guide's page keeps working for the project's Project Manager while the project is Draft, Planned or Active.

> **Kainow says:** "This project's setup is done from its own pages."> **Why:** you are not this project's Project Manager, or it is Deferred or Closed. Open the project and use its tabs.

> **Kainow says:** "You cannot create a project now."> **Why:** you may not create a project at the moment. See [How to create a project](#how-to-create-a-project).

> **Kainow says:** "Only the Project Manager can finish or hide the setup."> **Why:** the guide belongs to the project's Project Manager.

## How to duplicate a project

A project's Project Manager can start a new project from an existing one, so as not to retype its stages, tasks and settings. Parent projects and sub-projects cannot be duplicated.

1. Open the project and choose **Duplicate project** at the top.
2. The page **Duplicate project** fills everything in from the original. Nothing is created until you choose **Create project**.
3. Under **What must be different**, give a new **Name**, a different **Planned end** (or tick **No planned end**) and the **Purpose**: change it, or confirm it is still correct.
4. Optionally list up to ten **Old terms to look for**, such as a customer's name or a year. Every text that holds one is marked. Change it, or tick **Still correct**. The list itself is not stored.
5. Check **Details**, **Settings**, **Tasks**, **Risks** and **Resources**. Untick what should not be copied.
6. **What you still need to change** counts what is left. When it reaches nothing, choose **Create project**.

The form carries the same **Importing tasks** box, worded "…for 24 hours after the new project is created…". The new project gets its own 24 hours, counted from when it is created.

The copy is a new **Draft** with you as its only member and its Project Manager:

- Tasks and risks are copied as **proposals**, without people, dates or progress. An Owner or Sponsor authorises them in the new project once it has started, giving each task its person and due date. **Authorise several** does many at once.
- **Never copied:** people, notes, discussions, decisions, questions, outputs, files, history, budget, AI settings, access and change requests. The original is not changed.
- The new project shows where it was copied from, but only to people who may open the original. Others see "Copied from another project".

> **Kainow says:** "Something in the original is under review for a suspected credential. Create the copy when the review has ended."\
> **Why:** a suspected password or key in the original must be cleaned first, so that it is not copied.

> **Kainow says:** "Only the Project Manager can duplicate a project."

## Importing tasks

A new project, a sub-project and a duplicate each have a **24-hour window** after they are created. In that window the Project Manager and Deputies can load a task list from a spreadsheet instead of proposing each task by hand. Nobody else can: not Members, not the Owner or Sponsors, and never an external partner. A parent project takes no tasks, so it has no import.

The 24 hours count in every state, but tasks can be imported only while the project is Draft, Planned or Active (not while it is Deferred or Closed). Imported tasks are not tasks yet. They become **proposals**, together in one batch, and the Owner or a Sponsor authorises them with one action once the project is Planned or Active. See [Reviewing an imported batch](08-proposals-and-authorising.md#reviewing-an-imported-batch).

### Where to start

Open the project's **Work** tab. While the window is open, the Project Manager and Deputies see a line such as "Import closes in 17 h 40 min (at 14:05, 6 Dec)" and a button **Import tasks**. The time is UTC+8. When the window closes, the button goes. The project's history records "The import window closed."

### The file

- An **.xlsx** file (the first visible sheet is read) or a **.csv** file saved as UTF-8, with a comma between columns.
- At most 2 MB, and at most 500 rows by default. Your Administrator can change the row limit (see [For Enterprise Administrators](24-administrators.md#the-settings-hub)).
- Row 1 holds the headings. They may be in any order and in any capital letters. A heading Kainow does not know is ignored. Blank rows are ignored and not counted.
- Formulas are read as the values they last showed. They are never worked out again. Hidden sheets are ignored.

Choose **Download the template** for a spreadsheet with the headings and one example row. The columns are:

| Heading | Needed | What goes in it |
| --- | --- | --- |
| **Ref** | No | Your own short name for the row, such as A1. It is used by **Subtask of** and **Starts after**. Each Ref may appear once. |
| **Task** | Yes | The title, up to 2,000 characters. |
| **Description** | No | Up to 4,000 characters. |
| **Subtask of** | No | The Ref of a top-level task in the same file. A subtask cannot have subtasks in a file. |
| **Assignee email** | Yes | The person accountable. |
| **Due date** | Yes | As 2027-01-29, or an Excel date. |
| **Planned start** | No | The same format. It must not be after the due date. |
| **Starts after** | No | Refs, separated by semicolons, of top-level rows in the same file. At most 20. |
| **Estimate** | No | As in [Estimates](07-tasks-and-subtasks.md#estimates): "6 h", "6", "1.5 d". |
| **Milestone** | No | **yes**, or empty. A milestone row has no planned start, is not a subtask and has no subtasks. |

### Check, then import

1. Choose **Import tasks**. Under **Task list file**, choose your file, then choose **Check the file**. Nothing is saved yet.
2. Read the table **Rows in** your file. Each row shows its **Line**, its **Status** (**Ready** or **Needs fixing**) and the **Reason**. The line number is the row's header, so a screen reader reads it with every cell.
3. Read the summary, for example "48 rows ready, 2 need fixing." Rows that need fixing are left out of the import. Fix them in the file and import it again within the window.
4. Choose **Import the 48 ready rows**. Kainow says "Imported 48 tasks as one batch." and lists the rows it left out. **Choose another file** starts again.

Each assignee address is matched like this:

- A person already in the project is matched to them.
- Any other address at the organisation's eligible domains is **Ready (will be invited as Member)**. The invitation goes when the task is authorised.
- An address outside the organisation is **Ready (will be invited as an external partner)** while your Administrator allows external partners. Otherwise it **Needs fixing**.

You can import again while the window is open. Each file becomes a batch of its own.

### Withdrawing an import

Until the Owner or a Sponsor authorises it, the person who imported the batch, the Project Manager or a Deputy can choose **Withdraw this import** on the Proposals tab and give a reason. Every waiting row is withdrawn. A single row can be withdrawn the same way.

### Rules you will meet

The reasons a row **Needs fixing**:

> **Kainow says:** "Task missing" · "Task is too long (up to 2,000 characters)" · "Description is too long (up to 4,000 characters)" · "Assignee email missing" · "Not an email address: …" · "Due date missing"

> **Kainow says:** "Not a date: 31/31/2026"\
> **What to do:** write the date as 2027-01-29, or use a date cell.

> **Kainow says:** "Planned start is after the due date" · "Milestones have no planned start" · "Milestone must be yes or empty"

> **Kainow says:** "Estimate: Write an estimate in hours or days, such as 6 h or 1.5 d."

> **Kainow says:** "Ref used twice: A3" · "Subtask of must name a top-level row: B7" · "A milestone can't be a subtask or have subtasks" · "Only top-level rows can start after other rows"

> **Kainow says:** "Starts after a Ref that isn't in the file: B7" · "Starts after must name a top-level row: B7" · "A row can start after at most 20 rows"

> **Kainow says:** "These rows start after each other in a circle: 4, 9, 12"\
> **What to do:** remove one of the links in the file.

> **Kainow says:** "Its task needs fixing (row 3)" · "Starts after a row that needs fixing (row 3)"\
> **Why:** a subtask, or a row that starts after another, cannot go in without the row it depends on.

> **Kainow says:** "This address is outside your organisation, and external partners aren't allowed"\
> **Who can help:** an Enterprise Administrator, who decides whether external partners are allowed.

> **Kainow says:** "That account is disabled; an Administrator must enable it first." · "This person already has a Member appointment here; extend or restore it on the People tab, then choose them."

The refusals about the file or the window:

> **Kainow says:** "Choose an .xlsx or .csv file." · "The file is larger than 2 MB."

> **Kainow says:** "This file isn't a readable .xlsx file." · "The file has no visible sheet." · "The spreadsheet expands to more than 20 MB. Save it with fewer sheets or rows, or as .csv." · "The spreadsheet has too many parts to read. Save it again as a plain .xlsx or .csv."\
> **What to do:** open the file in a spreadsheet program and save it again as a plain .xlsx, or as .csv.

> **Kainow says:** "Save the file as CSV UTF-8 and try again." · "A quotation mark in row 5 is never closed."

> **Kainow says:** "The first row needs a "Task" heading." · "The heading Due date appears twice."

> **Kainow says:** "The file has more than 500 rows. Split it, or ask an Enterprise Administrator about the limit."

> **Kainow says:** "No rows are ready to import. Fix the rows listed and try again."

> **Kainow says:** "Importing tasks is open for 24 hours after a project is created. Propose tasks one at a time instead."\
> **Why:** the window has closed, for good.

> **Kainow says:** "Only the Project Manager or a Deputy can import tasks, and not while the project is Deferred or Closed."

> **Kainow says:** "A parent project has no tasks of its own. Propose the work as a shared item: each sub-project receives a copy."

## Related

[Inside a project](06-inside-a-project.md) · [A project's life](19-project-lifecycle.md) · [People and roles](15-people-and-roles.md)
