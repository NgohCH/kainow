# For Enterprise Administrators: setup, the Settings hub, Analytics, Operations and Security review

*For Enterprise Administrators. Security review is also for people an Administrator designates as security reviewers.*

## What this is for

This chapter is the reference for everything an Enterprise Administrator does. For a first-week walkthrough, start with [Your first week as an Enterprise Administrator](quick-start-administrator.md).

An Administrator sets up and runs Kainow. An Administrator does **not** see inside projects:

- You see a project's header, its **Overview**, **People**, **Resources**, **Settings** and **AI** tabs, and its role holders.
- You see its notes, discussion and records only if you also hold a role there.
- You do not authorise proposals.

## Setting up the organisation

**The setup link.** Whoever installs Kainow runs the server's setup command, which emails the first Administrator a one-time link, valid for 7 days. Signing in with it makes you the first Enterprise Administrator.

**Set up your organisation.** Until this is done, nothing else opens; everyone else sees "Kainow is being set up. Try again later."

1. **Organisation name**, then **Save name**.
2. **Email domains**: at least one. People can be invited only at these domains. A domain alone admits nobody: each person still needs an invitation.
3. **Departments**: at least one.
4. **Logos** (optional):
   - a wide logo, PNG or JPEG, 2 to 6 times as wide as high and at least 40 pixels high, used on the sign-in page, emails and reports;
   - a square logo, at least 64 × 64 pixels, used in the page header and the browser tab;
   - each up to 512 KB.
5. **Finish setup**. Your organisation's name and logos then replace Kainow's, everything opens, and Kainow takes you to the **Setup guide**.

> **Kainow says:** "Add at least one email domain." / "Add at least one department." / "Give the organisation a name."

## The Setup guide

**Setup guide** (side menu, under Administration, and in the Settings hub under **Running Kainow**) walks you from **Finish setup** to go-live in four stages, the same as the pre-flight checklist (`PREFLIGHT.md`): **Install day: on the server**, **Within 14 days: backups and updates**, **In Kainow: you do these** and **Before go-live**. It shows how many of its 16 lines are done; Microsoft sign-in, logos and storage are optional and counted apart.

Each line reads **Done**, **Not done**, **Skipped** (optional lines) or, for the two lines only a person can know, **You confirm** and then **Confirmed**, with a sentence on why it matters and one place to act:

- **Server lines** (the limited database account, the protected key, the first backup, the daily schedule, a restore drill, the updater) name the section of `INSTALL.md`. Ask whoever installed Kainow; Kainow ticks each one itself when it can see it done. The daily schedule counts as done once a backup has succeeded in the last 24 hours and every disk has a recent reading.
- **Lines done in Kainow** open the page where they are done, which then shows **Back to the setup guide**.
- **Lines you mark done on the go-live checklist** (recovery custodian and recovery test, the sender mailbox, the test email, working weekdays and holidays) show the checklist's tick and link to it. The guide never ticks them separately, so the two never disagree.
- **AI** is done once a model is approved and the spending limits are saved. It does not hold up go-live.
- **Two lines you confirm here**: the recovery copies of the protected key and the backup key are with the recovery custodian, and HTTPS works at Kainow's address with the firewall and network signed off. Choose **Confirm** (with an optional note of up to 200 characters) or **Withdraw**. Each is recorded with who and when, and in the audit trail. They do not hold up go-live.

Until the first backup succeeds, the top of the guide says when it is due and how many of the 14 days are left. Nothing needs saving or resuming: the guide is worked out afresh each time you open it. Once the go-live checklist closes, the guide says **Kainow is live** and leaves the side menu; the checklist is the record from then on.

## The go-live checklist

**Settings › Go-live checklist** lists 14 steps to complete before people use Kainow. The Projects page shows "Go-live: … of … steps done" until it closes.

Each step reads **Not done**, **Done** or **Skipped**, with who did it and when. Kainow ticks most steps itself; a few you confirm with **Mark done** (with an optional note). **Skip** is offered only for the three optional steps (2, 3 and 13).

1. Register your organisation: its name and email domains *(Kainow ticks it)*.
2. Set up Microsoft sign-in and turn off everyday emailed codes *(optional; ticked when both are done; see [Sign-in and external partners](#sign-in-and-external-partners)). Skip it if your organisation does not use Microsoft 365: everyone then keeps signing in with an emailed code.*
3. Upload your organisation's logos *(optional)*.
4. Appoint a second Enterprise Administrator *(ticked when two are active)*.
5. Nominate the recovery custodian and test the recovery procedure *(you confirm; record the custodian first)*.
6. Set up the Microsoft 365 sender mailbox and its permissions, with an auto-reply saying it is not monitored *(you confirm)*.
7. Send a test email and check that it arrived *(you confirm; send it first from Email delivery)*.
8. Set the working weekdays and this year's holidays *(you confirm)*.
9. Configure daily encrypted backups and complete a test restore *(ticked when a restore drill passes)*.
10. Create a real department *(ticked)*.
11. Admit real users *(ticked when someone other than an Administrator is active)*.
12. Launch the first real project *(ticked when a project becomes Active)*.
13. Connect storage and approve the source area *(optional)*.
14. Schedule the updater *(ticked when the server's updater has run)*.

The checklist also needs two things on the server that nobody ticks: the **protected key** installed, and api and worker running on their own **limited database account** (see [The database accounts](#the-database-accounts)). Until each holds, it is listed under **Also needed before the checklist closes**. The checklist closes by itself once everything needed is done; it is then a read-only record. A tick is taken back if its condition stops holding, for example if the second Administrator is disabled.

## When a Project Manager asks for an Owner

A Project Manager cannot invite an Owner or a Sponsor, so they can ask. Every request still waiting appears under **Needs you** on your Home page (in **Review and decisions**), in every Draft, Planned or Active project, whether or not you hold a role in it. The item names the project and the suggestion:

> Appoint an Owner: suggested Jane Tan (jane@example.org)

or "Appoint a Sponsor" when the Project Manager named nobody. A Sponsor request is also shown to the project's Owner.

**What to do:** choose the item. It opens the project's **People** tab, where the box **Owner and Sponsor** shows the request, its suggestion and note. Choose **Invite them**, check the filled-in form and choose **Send invitation**. You may also ignore a suggestion and invite someone else. The ordinary rules apply: the email must be at an eligible domain, and the person must accept.

- Once you have sent the invitation, the request reads "Invitation sent, waiting for them to accept" and leaves your Needs you.
- When the person accepts, the request closes.
- If they decline, or the invitation is withdrawn or expires, the request returns to your Needs you.
- If the request is no longer wanted, the Project Manager withdraws it.

See [Asking for an Owner or Sponsor](15-people-and-roles.md#asking-for-an-owner-or-sponsor). As an Administrator you never see the request form: you invite an Owner or Sponsor directly.

## The Settings hub

![The Settings hub: boxes grouped under Organisation and people, Work rules, Connections and Running Kainow](images/settings-hub.png)

**Settings** in the side menu opens the hub: "Organisation-wide settings. Project settings live inside each project."

- A count line at the top: "… set up · … need attention · … failing · … not in use".
- **Search settings** finds a setting by name or purpose.
- Each box shows its state (**Set up**, **Needs attention**, **Failing**, **Not in use** or **Could not check**) and up to three current values.

Choose a box to open its page. Each page starts with **At a glance**, then one box per setting with **Change…**. Most changes ask for a reason, and each page keeps a **Change history** of who changed what, from what to what, and why.

### Organisation and people

| Box | What you set there |
| --- | --- |
| **Organisation** | The name; the logos; the **organisation colour**, from which Kainow makes its colour scheme (a colour too light for white text is refused; a reason is needed); the **recovery custodian**, the person who can restore Administrator access if every Administrator is locked out. The same page holds **Automatic analysis**, **Security reviewers**, **Quarantine cases** and grant requests (see below). |
| **Administrators** | Everyone with an account: whether they are from the organisation or outside, their role, department, last sign-in and linked accounts, account state, and **Disable** or **Enable**. **Change** a person's mark and **Unlink** a sign-in account (see [Sign-in and external partners](#sign-in-and-external-partners)). **Add an administrator** with a name and work email. Everyone else joins through project invitations. Keep at least two active Administrators: the last active one cannot be disabled. You can also set anyone's department here. |
| **Departments** | Add, rename, retire and bring back departments. A retired department stays on existing projects but cannot be chosen for new ones. At least one must stay active. |
| **Email domains** | The domains people may be invited at. At least one must stay. |
| **Leadership access** | Give a person summary figures for the whole organisation, some departments, or named projects. See [Leadership, Audit and Oversight access](23-leadership-audit-oversight.md). |

**Disabling someone** signs them out at once. Their project roles go **On Hold**, and each Project Manager is asked to look into it. Nobody is deleted, so the history stays complete. Enabling the account again does not lift the holds; each project restores the role.

### Work rules

| Box | Settings, with defaults |
| --- | --- |
| **Approvals** | **Approvals needed**: 1, 2 or 3 (default 1). **Let a project's Owners and Sponsors set their own count** (default off). When you change the count, you choose whether waiting requests **keep** their approvals or **restart**. |
| **Reminders and email** | **Day counting**: Working Days (default) or Calendar Days. **Working weekdays** (Monday to Friday). **Holidays**. **Reminder days before the due date** (default 7, 1). **Escalation delay** after the due date (default 3 days, 1–10). How often Kainow checks for notices (default every 15 minutes). **What projects may change for themselves**: the calendar, the reminders, the action-item email schedule (all off by default). You can preview a change before saving it. |
| **Access and records** | **Automatic archive delay after closing** (12 months; 1–60). **Audit/Oversight default grant length** (30 days; 1–90). **Audit/Oversight maximum length per grant or extension** (90 days; 1–365). **Project invitations** validity (7 days; 1–30). **Allow external partners** (off). **Analytics export allowed** (on). **Project exports allowed** (off). Changing the archive delay first shows which Closed projects would be archived or unarchived. |
| **Task settings** | **Hours in a working day** (default 8; 1 to 24): what "1 d" means when someone writes an estimate in days. Estimates already saved stay as they are. **Most rows in one import** (default 500; 1 to 2,000): a spreadsheet with more rows than this is refused. Choose the numbers, give a **Reason for the change** and choose **Save**. The page keeps a **Change history**. |
| **Resources and finance** | The shared **resource catalogue** and who else may maintain it; **Projects may manage their own finance settings** (on); **Enabled currencies** (MYR, SGD, USD); **Default currency** (MYR); **Default warning thresholds** (80% and 100%). |
| **Sign-in** | Microsoft and Google sign-in, everyday emailed codes, and the External partners state. See [Sign-in and external partners](#sign-in-and-external-partners). |
| **Report types** | The kinds of report people file outputs under; the name is also the folder name. Seven come ready-made: Status reports, Decisions and actions, Risk summaries, Specifications, Minutes, Exports, Other. |
| **Stage templates** | The **types of project** people choose when creating one. Seven come ready-made. Editing a template never changes existing projects. At least one must stay active. |

### Connections

| Box | What you set there |
| --- | --- |
| **AI** | Approved models: provider (OpenAI or Anthropic), model identifier, prices, data terms, the kinds of work each may do, and whether it may receive restricted material. **Spending limits** in MYR: monthly, optional daily, optional per person, an optional ceiling on any project's limit, and the exchange rate. A **blank limit means no AI allowance, never unlimited**, and until limits are saved every AI request is refused. **AI requests at once**: attempts per request (default 3), seconds to wait (default 120), requests at once across Kainow (default 2). Whether **projects may set AI limits** and **manage AI connections** (both off by default). Usage by project, person and connection: counts and amounts only, never what was asked. |
| **Email delivery** | Whether Kainow's emails are getting through: the provider (set when Kainow is installed), recent sends and failures, **Resend**, and **Send test email** to your own address. |
| **Storage** | The Microsoft 365 connection (SharePoint and OneDrive), the destinations where outputs are filed and source files kept, storage Administrators, approved file formats, and what projects may choose. A secret is entered once and never shown again. |

### Running Kainow

| Box | |
| --- | --- |
| **Operations** | See below. |
| **Go-live checklist** | See above. |
| **Setup guide** | See above. Shown in the side menu until the go-live checklist closes. |
| **Escalated feedback** | Feedback on AI output that Project Managers passed on to you, without any discussion text or AI output. |
| **Security review** | Shown only if you are also a designated security reviewer. |

## Sign-in and external partners

**Settings › Sign-in** says how people sign in: "your organisation's Microsoft account for staff, Microsoft or Google for external partners, and emailed codes for setup and recovery." At a glance it shows **Microsoft**, **Google** (each **Set up**, **Not set up** or **Failing**), **Everyday emailed codes** (On or Off) and **External partners** (Allowed or Not allowed). Each change asks for a reason and is kept in the change history. INSTALL.md describes the app registrations at Microsoft and Google.

- **Microsoft sign-in**: the **Tenant ID**, the **Application (client) ID**, the **client secret** and **Accepts other organisations** (needed for external partners with Microsoft accounts). Copy the **redirect address** shown into the app registration. The secret is stored encrypted and never shown again.
- **Google sign-in**: the **Client ID** and the **client secret**, for external partners with Google accounts.
- **Test Microsoft sign-in** is a real sign-in: you go to Microsoft and come back signed in with it. **Test Google sign-in** checks the connection only and shows the address Google returned. A failed test says why on the page. Start a sign-in or a test in one tab at a time.
- **Everyday emailed codes**: On after installation, so nobody is locked out. Once your own Microsoft test has worked, turn them Off: Kainow refuses until Microsoft is set up and you signed in to this session with Microsoft ("Sign in with Microsoft first, so we know it works for you."). While Off, codes still work for setup and recovery.
- The **phone check** for staff is made compulsory by your Microsoft administrator in Microsoft Entra (Conditional Access, or security defaults) for the Kainow application. Microsoft then enforces it on every staff sign-in.

The sign-in times are not on this page, because they are fixed in this version: an emailed code lasts 10 minutes, five wrong codes lock an account for 30 minutes, and a session ends after 30 minutes without use or 12 hours after sign-in.

If Microsoft or Google stops answering, every Enterprise Administrator gets an urgent notice (at most one an hour) pointing to this page.

**Allow external partners** is on **Settings › Access and records**, in the **External partners** box. It is Off at first, and can be turned On only once Google sign-in, or Microsoft sign-in accepting other organisations, is set up. Before you turn it Off, the box shows how many external partners keep their place and how many open invitations will stop working; nothing is removed automatically.

**A person's mark and linked accounts** are on **Settings › Administrators**. The **From** column says **Organisation** or **External Partner · domain**; the **Sign-in** column shows the last sign-in, the linked accounts ("Linked: Microsoft") and the phone check.

- **Change** switches a person between the organisation and external partner, with a reason. It signs them out and unlinks their Microsoft and Google accounts; they sign in again under the new rules. A person who holds a role external partners cannot hold is refused, and a person moved to the organisation needs an address on one of its email domains.
- **Unlink** removes one linked Microsoft or Google account, with a reason, for example when the person has lost access to it. It signs them out; their next sign-in links again under the usual rules.

## The contract register

**Contract register** is a box on the **Access settings** page, with an On/Off control and a reason. It is Off at first, and while it is Off every contract page answers as if it did not exist and no reminders are sent. Once it is On, choose **Set up categories and groups** to name the contract categories (any may be marked **Financial**), make contract access groups, and give each group **Handle** or **Read** on chosen categories. You manage the structure only; you see no contract unless a group you belong to gives you a right. The reminder days and the other numbers are in the same box. See [Contracts](26-contracts.md#for-enterprise-administrators-setting-it-up).

## Analytics

**Analytics** in the side menu shows counts and project names across the organisation: "Records are listed in a drill-down only in projects where you are a participant." So a drill-down lists records only from projects where you also hold a role; elsewhere you see the counts only.

- **Filters**:
  - **Period** (default the last 12 weeks);
  - **Department**, and **Owned or contributed**;
  - **Project status** (default Planned, Active and Deferred);
  - **Include archived**.
- **Panels**: **Project progress**, **Project problems**, **System problems** (emails, AI, jobs, security, storage), **Trends**, **Resources and finance**, **AI usage** and **Operations**. Each panel folds: only the first is open when the page opens (and the one a Home number named, if any). Select a panel's name to open or close it; a closed panel is not read. Choose a figure to drill down.
- **Saved views** keep your filters and layout, under a name. **Arrange panels and columns** reorders and hides them. Views are yours alone and never show more than you could see without them.
- **Download CSV** on each panel, unless **Analytics export allowed** is off ("Analytics export is turned off."). Each export is recorded.
- **Definitions** explains every measure and every recorded event.

## Operations

**Operations** shows backups, restore drills, disk space, updates and Kainow's health.

- **Status strip**: last backup, last restore drill, each disk, **Protective mode**, last update check.
- **Backups**: the latest runs and how long they are kept (30 days by default). Backups and drills run on the server on a schedule. There is no button for them here.
- **Restore drills**: the latest drill, measured against the 4-hour target.
- **Storage**: each disk's use and growth, and the **safe floor** of free space on the database disk (default 5 GB). Kainow warns at 80% and 90% use by default.
- **Protective mode**: if free space falls below the safe floor, Kainow becomes read-only for everyone to protect the data. To end it, choose **Resume normal use** and give a reason. Five checks must pass: the disk was measured in the last 10 minutes, there is enough free space, the database answers, the database structure matches, and no backup is running. Then choose **Confirm**.
- **Updates**: **Check now** looks for a newer signed release. **Approve update** schedules it for at least 15 minutes ahead (and at most 30 days), with an **Expected length** (default 30 minutes) and a reason. Everyone is emailed. The update takes its own backup first and stops if that fails. You can **Change time** or **Cancel the update** until it starts.
- **Backup and storage settings**: backup retention (7–365 days), the warning and critical levels, the safe floor, and how long diagnostic readings are kept.

A warning band across the top of your pages ("Backups: …", "Storage: …", **Open Operations**) appears when a backup has failed or is overdue, or a disk is filling up. A new installation has **14 days** from **Finish setup** for its first backup: nothing warns for the first 10 days, and **Operations** shows the date it is due. From day 10 each Administrator gets one reminder a day, by email and in Kainow, with the days left. From day 14 a missing backup brings an urgent notice and the warning band. A disk that has never been read is not shown in the band during those 14 days either.

> **Kainow says:** "Updates are refused until a backup succeeds. See Backups above."

> **Kainow says:** "Updates are refused while Kainow is read-only."

> **Kainow says:** "Kainow cannot resume normal use yet: some checks did not pass."

## The database accounts

Kainow's server uses two database accounts. Whoever runs the server sets them up (INSTALL.md, "The database accounts"). You don't manage them in Kainow, but you should know what they protect and how to tell they are right.

- **The superuser, `kainow`,** owns the database. Only the server's own maintenance steps use it: applying updates, backups and restores, and the restore drill. Its password stays on the server.
- **The application account, `kainow_app`,** is the one Kainow itself uses while people work. It can read and write records, but it cannot change the database's structure. It can also never alter or remove an entry in the audit trail.

**Why it matters.** The audit trail and the other history records are append-only: Kainow adds entries and never rewrites them. Someone holding the superuser's password could switch that protection off. Because the part of Kainow that people reach over the network holds only the application account, a break-in there cannot rewrite or erase the record of who did what.

**How to tell it is right.** The go-live checklist will not close while Kainow is connected as the superuser. If **Run api and worker on their own limited database account** appears under **Also needed before the checklist closes**, ask whoever runs the server to set `KAINOW_APP_DB_PASSWORD` and restart Kainow.

**What to agree with whoever runs the server:**

- The superuser's password (`POSTGRES_PASSWORD`) is known only to them, is kept only in the server's `.env` file, and is never handed to api or worker.
- The database is not reachable from outside the server.
- Anyone who can run Docker on the server, or read `.env`, is trusted like the superuser. Keep that group small, and remove people from it when they leave.
- The application account is never given more rights than Kainow sets up for it.

> **Kainow says (go-live checklist):** "Run api and worker on their own limited database account"

## Security review

When someone reports a suspected password or key, the item is held and cleaned. See [Reported secrets, held and deleted items](22-held-and-deleted-items.md). Inside a project, its Project Manager, Owner or a Sponsor reviews the cleaned item. Nobody in the project ever sees the original.

Opening an **original** is separate. It needs:

1. **A designated security reviewer.** An Administrator designates them on the **Organisation** page, under **Security reviewers**, with a reason. Nobody can designate themselves.
2. **A request.** The reviewer opens **Security review** (side menu), and under **Ask to open originals** chooses the cases, a **Purpose** and the **Hours of access** (default 24).
3. **Approval by a different Administrator.** It is given on the Organisation page. Nobody can decide or extend their own request.
4. **Each reveal confirmed and recorded.** With a current grant, **Reveal original** asks the reviewer to tick that they are viewing a quarantined credential for the stated purpose. Every reveal is recorded with their name. No copy, download, email or AI action is offered.

A reviewer with a grant may also **Release unchanged** when the text was not a secret after all.

> **Kainow says:** "You cannot decide your own request; another Administrator must."

> **Kainow says:** "You need a current approved grant naming this case to open its originals."

## Rules you will meet

> **Kainow says:** "The last active administrator cannot be disabled"

> **Kainow says:** "That email is not on one of the organisation's email domains"

> **Kainow says:** "The organisation needs at least one active department." / "The organisation needs at least one email domain."

> **Kainow says:** "At least one template must stay active, so the last one cannot be retired."

> **Kainow says:** "Default grant length (… days) cannot be longer than the maximum (… days)."

> **Kainow says:** "Set up Microsoft sign-in first, and sign in with Microsoft yourself, before turning everyday emailed codes Off."

> **Kainow says:** "This person holds roles that external partners cannot hold: …."\
> **Why:** a person who holds a role other than Member, a grant or a designation cannot be changed to an external partner until it ends. Contract roles count too: owner or PIC of a contract, PIC of an open obligation, or membership of a contract access group (see [Contracts](26-contracts.md)).

> **Kainow says:** "This person's email address is not on one of the organisation's approved domains."\
> **Why:** only a person at one of the organisation's email domains can be changed to from the organisation.

> **Kainow says:** "Hours in a working day must be 1–24, with at most two decimals." · "Most rows in one import must be a whole number, 1–2000."\
> **Why:** the Task settings page checks both numbers before it saves.

> **Kainow says:** "The safe floor must be lower than the free space on the database disk now, or Kainow would turn read-only at once."

## Related

[Your first week as an Enterprise Administrator](quick-start-administrator.md) · [Contracts](26-contracts.md) · [Leadership, Audit and Oversight access](23-leadership-audit-oversight.md) · [Rules you will meet](rules-you-will-meet.md)
