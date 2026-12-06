# Project settings

*Anyone in the project can read the Settings tab. Changing a setting: the Project Manager, the Owner or a Sponsor, for the parts the Administrator lets projects change. A Deputy can only read them.*

## What this is for

Most of Kainow's rules come from the organisation: the calendar, reminder timings, file formats, currencies. The project's **Settings** tab shows the values in force for this project, where each comes from, and who may change it. Where the Administrator allows, a project can set some of them for itself.

![The Settings tab: the At a glance table, then the boxes Calendar, reminders and the action-item email, Holidays, Stages, Automatic analysis, Outputs and Finance](images/project-settings.png)

## The layout

The tab starts with **At a glance**: a table of the "Settings in force for this project", with the columns **Setting**, **In force**, **Comes from** (**From the organisation** or **Set for this project**) and **Who may change it**.

Below it, under **Settings**, one box per group:

1. **Calendar, reminders and the action-item email**
2. **Holidays**
3. **Stages**
4. **Automatic analysis**
5. **Outputs**
6. **Finance**: shown only to the Project Manager, Deputies, the Owner, Sponsors and the Administrator.
7. **Contract management**: shown only while the organisation's contract register is On.

Each box summarises its values. Choose **Change…** to edit it, or **Details…** when you may only look; **Close** folds it again. A read-only box says why, for example "The Administrator has not allowed projects to change this setting."

## Who may change what

| Box | Who | When | Needs the Administrator's permission? |
| --- | --- | --- | --- |
| **Calendar, reminders and the action-item email** | Project Manager, Owner, Sponsor | Any project state | Yes, for each of three groups; all **off** by default |
| **Holidays** | Project Manager, Owner, Sponsor | Any project state | Yes: the calendar permission; **off** by default |
| **Stages** | Project Manager, Owner, Sponsor | Draft, Planned or Active, and not archived | No |
| **Automatic analysis** | Project Manager, Owner, Sponsor | Draft, Planned or Active | Yes; **off** by default |
| **Outputs** | Project Manager, Owner, Sponsor; and the Administrator | Draft, Planned or Active | Yes, for each of three parts; all **on** by default |
| **Finance** | Project Manager, Owner, Sponsor; and the Administrator | Draft, Planned or Active | Yes; **on** by default |
| **Contract management** | Project Manager, Deputy | Draft, Planned or Active | Only that the contract register is On; **Not required** by default |

A Deputy, a Member, and Audit and Oversight holders can read these boxes but change none of them. A Deputy also sees the Finance box, read-only.

## Calendar, reminders and the action-item email

This box sets how the project counts days and when Kainow sends reminders:

- **Calendar**: **Day counting** (**Working Days** by default, or **Calendar Days**) and **Working weekdays** (Monday to Friday by default).
- **Reminders and escalation**: **Reminder days before the due date** (7 and 1 by default) and **Escalation delay in days after the due date** (3 by default).
- **Action-item email schedule**: whether the action-item email goes out **Every day** or **Every week**, at what time. Off by default.

The Administrator allows projects to change each of these three groups separately. Each field can **Use the organisation's value** or **Keep the value set for this project**. Every change needs a **Reason for the change**, and **Preview changes** shows which notices in the next 30 days would move, start or stop before you **Save changes**.

The full detail is in [Reminders, notifications and emails](21-reminders-and-emails.md).

## Holidays

"A holiday is not a working day. It moves notices that have not been sent. It never changes a deadline."

The box lists the organisation's holidays (**From the organisation**) and the project's own (**Set for this project**).

1. Give a **Date** and a **Name**, and choose **Preview adding this holiday**. The preview shows which notices would move; it is empty unless the project is Active.
2. Give a **Reason for the change** and choose **Add holiday**.

A project's own holiday can be removed with **Remove**, then **Remove holiday**. The organisation's holidays cannot be removed here.

Who may change holidays follows the calendar permission above.

## Stages

*Project Manager, Owner or Sponsor; while the project is Draft, Planned or Active, and not archived.*

A project's stages come from the template chosen when it was created, for example "From the template …. N stages: …". The project can change its own list; the template is never changed. Moving the project from one stage to the next is done elsewhere (see [Inside a project](06-inside-a-project.md)).

Every change needs a **Reason for the change**, given first: "Give a reason for the change first." Then, on each stage:

- **Move up** and **Move down**: reorder the stages.
- **Rename**: give the **New name** and choose **Save name**. "The new name shows everywhere in this project. The change history keeps the old one, and the template is not changed."
- **Retire**: the stage stays in the history but is no longer in use. The **Current stage** cannot be retired: "This is the current stage. Move to another stage before retiring it."
- **Bring back**: return a **Retired** stage to use.

To add one, use **Add a stage**: a **Stage name** (up to 80 characters), **Substages (optional, one on each line)**, and its **Place in the list**. Choose **Add stage**.

Limits: at most 20 stages in use, and 10 substages per stage. Stage names must differ.

Stage changes are saved without a preview. **Change history** lists each one, with when, who, the change and the reason.

## Automatic analysis

When automatic analysis is on, Kainow has the AI look at a discussion once nobody has posted for a while (the quiet period). The box shows, for example, "Automatic analysis: after 5 minutes without new messages; maximum 2 analyses per thread in any rolling 20 minutes." or "Automatic analysis is off for this project."

The organisation's default is **on**, with a quiet period of **5 minutes**. Where the Administrator allows, the Project Manager, the Owner or a Sponsor can, under **This project**:

- untick or tick **Analyse discussions automatically**;
- set the **Quiet period in minutes**: "A whole number of minutes from 5 to 30."

**Use the organisation's value** goes back to the organisation's setting. Give a **Reason for the change** and choose **Save changes**. "Saved. The change applies from the next check." The limit of 2 analyses per thread in 20 minutes is fixed.

See [Discussion and meetings](12-discussion-and-meetings.md).

## Outputs

The output destination, the file formats the project accepts and makes, and who may export its records. The Administrator allows each of the three parts separately; all are allowed by default. See [Outputs and exports](17-outputs-and-exports.md).

## Finance

Financial tracking, the reporting currency, the warning thresholds and who may read the figures. See [Resources and budget](16-resources-and-budget.md).

## Contract management

Whether the project has a **Contract** section: **Not required** (the default) or **Required**. Change it with a **Reason**. While it is Required, the project's Overview shows the contract it delivers, or is a prerequisite for, with its essentials. Setting it back to Not required hides the section and keeps any link. See [Contracts](26-contracts.md#a-projects-contract).

## The Administrator's switches

The Administrator decides what projects may set for themselves, on the organisation's settings pages (see [For Enterprise Administrators](24-administrators.md)):

| Switch | Default | Lets projects change |
| --- | --- | --- |
| Calendar | Off | **Day counting**, **Working weekdays**, **Holidays** |
| Reminders | Off | Reminder days and escalation delay |
| Action-item email schedule | Off | The scheduled action-item email |
| **Projects may change automatic analysis** | Off | Automatic analysis and its quiet period |
| Output destination | On | **Output destination** |
| Formats | On | **Formats it accepts** and **Formats it makes** |
| Export roles | On | **Who may export** |
| **Projects may manage their own finance settings** | On | The **Finance** box |
| **Let a project's Owners and Sponsors set their own count** | Off | The approval count (see below) |
| AI limits, AI connections | Off | The project's **AI** tab (see below) |
| **Project exports allowed** | Off | Not a project setting: no project can export records until it is on |

Stages have no switch: the Project Manager, the Owner or a Sponsor can always change them while the project is open.

## Settings kept elsewhere

Some project-level settings are not on this tab:

- **Approvals** (on the **Overview** tab): how many approvals each change needs. By default the organisation's count (1) applies. Where the Administrator lets projects set their own, the Owner or a Sponsor chooses 1, 2 or 3, and whether **Requests already waiting** keep their approvals or restart. See [Changing approved work](09-changing-approved-work.md).
- **Record deletion** (on the **Overview** tab): whether the Project Manager may delete and restore tasks, decisions, questions and risks. Only the Owner or a Sponsor can allow it. See [Reported secrets, held and deleted items](22-held-and-deleted-items.md).
- **AI** (its own tab): the project's AI connections and spending limits. See [AI help](13-ai-help.md).

## Rules you will meet

> **Kainow says:** "The Administrator has not allowed projects to change this setting."\
> **Who can help:** an Enterprise Administrator, who can always put the project's calendar, reminder and analysis settings back to the organisation's values.

> **Kainow says:** "Only a Project Manager, Owner or Sponsor can change the project’s notification settings."

> **Kainow says:** "That date is already a holiday."

> **Kainow says:** "Only the Project Manager, the Owner or a Sponsor can change the project's stages, and not while the project is Deferred or Closed."

> **Kainow says:** "This is the current stage. Move to another stage first."\
> **What to do:** move the project to another stage, then retire this one.

> **Kainow says:** "A project can have at most 20 stages in use. Retire one first."

> **Kainow says:** "This project already has a stage with that name."

> **Kainow says:** "The Administrator has not allowed projects to change automatic analysis."

> **Kainow says:** "The Administrator has not allowed projects to choose their own output destination."

> **Kainow says:** "A project needs at least one input format." / "A project needs at least one output format."

> **Kainow says:** "Choose at least one export role."

> **Kainow says:** "Only the Project Manager, the Owner or a Sponsor can change the project's finance settings, and not while the project is Deferred or Closed."

## Related

[Reminders, notifications and emails](21-reminders-and-emails.md) · [Resources and budget](16-resources-and-budget.md) · [Outputs and exports](17-outputs-and-exports.md) · [AI help](13-ai-help.md) · [For Enterprise Administrators](24-administrators.md)
