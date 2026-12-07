# Your first week as an Enterprise Administrator

*For Enterprise Administrators. About fifteen minutes to read.*

The Enterprise Administrator sets Kainow up for the organisation and keeps it running: the organisation's name and email domains, departments, Administrators, AI models and spending limits, email, storage, backups and updates.

Being an Administrator does **not** let you read inside projects. You can see a project's header and its People tab, and appoint some roles, but its notes, discussion and records are visible to you only if you also hold a role in it.

If you have not yet, read [Kainow in ten minutes](01-kainow-in-ten-minutes.md) first. Installing the server is described in the installation guide (`INSTALL.md` in the Kainow repository); this page starts once it is installed. Whoever installs Kainow works through the pre-flight checklist (`PREFLIGHT.md`, next to `INSTALL.md`) with you: it lists what must be ready on install day, what must be done within 14 days and what is needed before go-live.

## 1. Accept the setup link and register the organisation

Whoever installs Kainow sends the first Administrator a one-time **setup link** by email. It lasts 7 days.

1. Open the link and sign in with the code Kainow emails you.
2. Kainow shows **Set up your organisation**. Give the organisation's **Name**, at least one **email domain** (people can be invited only at these), and at least one **department**. Logos are optional.
3. Choose **Finish setup**. Until you do, nobody else can use Kainow. Kainow then opens the **Setup guide**.

## 2. Follow the Setup guide

The **Setup guide** (side menu) lists everything from **Finish setup** to go-live, in the same four stages as the pre-flight checklist. Kainow ticks most lines itself. Server lines tell you which section of `INSTALL.md` to ask your installer about; lines done in Kainow open the right page, which has a **Back to the setup guide** link. Two lines only you can know, the keys' recovery copies and the HTTPS sign-off, you **Confirm** on the guide. Until the first backup succeeds, the guide shows how many of the 14 days are left. See [The Setup guide](24-administrators.md#the-setup-guide).

## 3. Work through the go-live checklist

Open **Settings**, then **Go-live checklist** (the Projects page also shows "Go-live: … steps done"). It has 14 steps. Kainow ticks most of them itself when they are done; a few you confirm with **Mark done**. Microsoft sign-in, logos and storage are optional and can be skipped. Step 2, **Set up Microsoft sign-in and turn off everyday emailed codes (optional)**, is done on **Settings › Sign-in**: enter the Microsoft details, run **Test Microsoft sign-in**, then turn everyday emailed codes Off (see [Sign-in and external partners](24-administrators.md#sign-in-and-external-partners)). Without Microsoft 365, skip it: everyone keeps signing in with an emailed code. To let people from other organisations join projects, set up Google (or Microsoft accepting other organisations) and turn on **Allow external partners** under **Access and records**.

The checklist covers, among others: appointing a **second Administrator**, recording the **recovery custodian**, sending a **test email**, setting the **working weekdays and holidays**, completing a **test restore of a backup**, creating a real department, admitting real users and launching the first real project. It closes by itself when everything needed is done.

Under **Also needed before the checklist closes** it lists what it cannot close without: the protected key installed on the server, and Kainow's own limited database account (see [The database accounts](24-administrators.md#the-database-accounts)). Both are done on the server by whoever installed Kainow.

**Backups have 14 days.** Kainow gives a new installation 14 days from **Finish setup** to make its first successful backup. For the first 10 days nothing warns you; **Operations** shows the date it is due. From day 10 you get one reminder a day, by email and in Kainow. From day 14, if there is still no backup, you get an urgent notice and a warning band across your pages until one succeeds. Updates are refused until a backup succeeds, during the 14 days too.

> **Kainow says:** "Only 1 active administrator. Add a second one now, and agree who holds recovery."\
> **Why:** if the only Administrator is locked out, nobody can run Kainow. Keep at least two.\
> **What to do:** add one under **Settings › Administrators**.

## 4. Learn the Settings hub

![The Settings hub: boxes grouped under Organisation and people, Work rules, Connections and Running Kainow](images/settings-hub.png)

**Settings** in the side menu opens the hub. Each box shows a setting's current values and a state: **Set up**, **Needs attention**, **Failing**, **Not in use** or **Could not check**. Choose a box to open its page: **At a glance** first, then each setting with a **Change…** button. Most changes ask for a reason, and every change is recorded with the old and new values.

The four groups:

- **Organisation and people:** Organisation (name, logos, colour, recovery custodian), Administrators, Departments, Email domains, Leadership access.
- **Work rules:** Approvals, Reminders and email, Access and records, Resources and finance, Report types, Stage templates.
- **Connections:** AI, Email delivery, Storage.
- **Running Kainow:** Operations, Go-live checklist, Escalated feedback, and Security review (shown only if you are also a designated security reviewer).

## 5. Set up AI

AI does nothing until three things exist: an approved model, spending limits, and a connection in each project.

1. Under **Settings › AI**, approve at least one model: its provider (OpenAI or Anthropic), its identifier, its prices, its data terms and the kinds of work it may do.
2. Save the **spending limits**. Until you do, every AI request is refused. A **blank limit means no AI allowance at all, never unlimited**. You can add a daily limit, a limit for each person, and a ceiling on any project's limit.
3. Each project then needs its own connection with its own API key, and its own limits. By default an Administrator sets these. You can let projects manage their own (**Projects may set AI limits**, **Projects may manage AI connections**).

The top bar shows the organisation's AI spend this month.

> **Kainow says:** "AI spending is not set up, so extraction is off"\
> **Why:** no spending limits have been saved yet.\
> **What to do:** save them under **Settings › AI**.

## 6. Decide the work rules

Look at each **Work rules** box once, before people start:

- **Approvals:** how many Owners or Sponsors must approve (1 by default, up to 3), and whether projects may set their own count.
- **Reminders and email:** working days or calendar days, the working weekdays (Monday to Friday by default), holidays, reminders (7 and 1 days before by default) and escalation (3 days after the due date by default).
- **Access and records:** automatic archiving (12 months after closing by default), Audit and Oversight grant lengths (30 days by default, and at most 90 days by default; you can change both), invitation validity (7 days by default) and whether project exports are allowed (off by default).
- **Stage templates:** the types of project people choose from. Seven come ready-made.

## 7. People and departments

- Everyone except Administrators joins through a **project invitation**. Add Administrators under **Settings › Administrators**.
- **Disable** an account there when someone leaves. They are signed out at once, their project roles go **On Hold**, and each Project Manager is asked to look into it. Nobody is ever deleted, so the history stays complete. The last active Administrator cannot be disabled.
- When a Project Manager asks for an Owner or Sponsor, it shows under **Needs you** as "Appoint an Owner: suggested …"; open it and use **Invite them** on the People tab. See [When a Project Manager asks for an Owner](24-administrators.md#when-a-project-manager-asks-for-an-owner).
- Only you can appoint a project's **Owner**, move a project to another **owning department**, and give **Leadership access**.

## 8. Watch Operations

**Operations** (side menu) shows backups, restore drills, disk space and updates. Backups and drills are run on the server on a schedule; this page shows whether they worked.

- A warning band appears across the top of your pages when a backup has failed or is overdue, or a disk is filling up. In the first 14 days after setup, a backup that has not been made yet is not overdue: see **Backups have 14 days** above.
- If free disk space falls too low, Kainow switches to **protective read-only mode**: everyone can read, nothing can be changed. Only an Administrator can choose **Resume normal use**, and only once the checks pass.
- Updates are installed only when an Administrator approves one exact release, with a start time at least 15 minutes ahead. Everyone is emailed beforehand.

## What you cannot do as an Administrator

| You want to… | Why not, and who can |
| --- | --- |
| Read a project's notes, discussion or records | Only people with a role or an Audit or Oversight grant in that project |
| Authorise proposals | Only the project's Owner or Sponsors |
| Give yourself Leadership access or a security grant | Nobody can grant access to themselves; another Administrator can |
| Change sign-in code length, lockout or session length | They are fixed in this version: codes last 10 minutes, 5 wrong codes lock an account for 30 minutes, a session ends after 30 minutes without use, and in any case after 12 hours |

More of these are in [Rules you will meet](rules-you-will-meet.md).

## Where to read more

[For Enterprise Administrators](24-administrators.md) · [Leadership, Audit and Oversight access](23-leadership-audit-oversight.md) · [AI help](13-ai-help.md) · [Reminders and emails](21-reminders-and-emails.md) · [Reported secrets, held and deleted items](22-held-and-deleted-items.md)
