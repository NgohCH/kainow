# People and roles: the People tab, invitations and handing over

*Everyone who can open a project can read its People tab. Who may invite or change a role depends on the role (see the table below). Only the Project Manager hands over the Project Manager role. Audit and Oversight access is requested by an Enterprise Administrator, the Owner or a Sponsor.*

## What this is for

Everything a person may do in a project comes from the **role** they hold in it. The **People** tab shows who holds which role, from when and until when. It is also where people are invited, where a role is ended or extended, where a member put On Hold is looked into, and where the Project Manager hands the project over.

![The People tab: the tiles, the People table, and the Invite someone form](images/people.png)

## The roles

| Role | What it is for |
| --- | --- |
| **Project Manager** | Runs the project day to day. One person at a time. |
| **Deputy Project Manager** | Helps the Project Manager run the project. There may be several. |
| **Owner** | Accountable for the project. Approves proposals and changes. One person at a time. |
| **Sponsor** | Backs the project. Approves proposals and changes, like the Owner. There may be several. |
| **Member** | Does the work: tasks, notes, proposals. |

An **external partner** (someone from another organisation) can hold only the **Member** role. See [External partners](#external-partners) below.

Audit and Oversight access is not a role. It lets a named person read the project for a limited time. See [Leadership, Audit and Oversight access](23-leadership-audit-oversight.md).

An Enterprise Administrator holds no role in a project just by being an Administrator. They can see a project's People tab and manage some appointments, but they see its content only if they hold a role in it. The header then reads "You manage appointments as an administrator".

### Who appoints whom

| Role | Who may invite for it, change its expiry or remove it |
| --- | --- |
| **Owner** | An Enterprise Administrator |
| **Sponsor** | An Enterprise Administrator or the Owner |
| **Project Manager** | An Enterprise Administrator, the Owner or a Sponsor |
| **Deputy Project Manager** | The Project Manager, the Owner or a Sponsor |
| **Member** | The Project Manager, the Owner or a Sponsor |

A Deputy cannot invite or appoint anyone. The people who invite Members (the Project Manager, the Owner or a Sponsor) also invite external partners, while the Administrator allows external partners.

## The People tab

From top to bottom:

1. **Tiles**: **People with a role** (each person counted once, with how many appointments), **On Hold** (with "Investigation needed" when there is one), **Invitations waiting**, and **Audit and Oversight access** when there is any.
2. **People**: the table of roles.
3. **Hand over**: for the Project Manager only.
4. **Audit and Oversight access**.
5. **Invite someone**: for the people who may invite.
6. **Invitations**: every invitation sent for this project.

### The People table

"Everyone who holds a role in this project", with these columns:

- **Person**: the name and email. An external partner's name carries "External Partner" and their address's domain, for example "Jane Tan · External Partner · partnerco.example". The Project Manager, Deputies, the Owner, Sponsors and Administrators also see each person's phone check (see [External partners](#external-partners)).
- **Role**. In a sub-project, it may also say **Sub-project lead** or **Shared from the parent project**.
- **Dates**: "from … to …".
- **Estimated open effort**: the total of the estimates on the person's open tasks in this project, with the note "The total of estimates on their open tasks here. It doesn't show how busy someone is." "None" shows when they have no estimated open task. It covers this project only. Kainow never adds a person's estimates across projects.
- **State**:

| State | Means |
| --- | --- |
| **Starts later** | Accepted, but the start day has not come yet. |
| **Active** | The person holds the role today. |
| **On Hold** | Held, with its reason (for example "Account disabled"). It gives no access. |
| **Expired** | The expiry date has passed. |

- **Actions**: the buttons below, or "None" if you may not change this role. In a sub-project, rows shared from the parent read "Managed on the parent project".

A role starts at the beginning of its start day. Its expiry date is the last day it counts: it ends at midnight that night (Kainow counts days in UTC+8).

Roles that have been removed, by a manager or by a handover, are not in the table: they are listed under **Earlier appointments**.

## Inviting someone

People join a project only by invitation. The **Invite someone** box shows when you may invite for at least one role and the project is **Draft**, **Planned** or **Active**. It offers only the roles you manage.

1. Fill in:
   - **Work email** (required);
   - **Name (optional)**;
   - **Role** (Member is chosen first, if you may invite Members);
   - **Starts on** (today by default);
   - **Expires on (optional)**.
2. Choose **Send invitation**.

"The person signs in, then accepts. An external partner signs in with a Microsoft or Google account that uses this email address. Unless external partners are allowed, only addresses in an eligible organisation domain can be invited."

When the address you type is not on one of the organisation's email domains and external partners are allowed, the form says before sending: "**This person is outside your organisation.** They will join as an external partner: they see this project like any Member and nothing else in Kainow." Only **Member** is then offered as the role.

Kainow answers "Invitation sent to …. It expires in N days.", where N is the number of days set for invitations: 7 by default; an Administrator can set 1 to 30 days. If the email could not be sent: "The email was not sent. Send again."

A person who has no Kainow account yet gets one the first time they sign in to answer the invitation.

### Answering an invitation

The emailed link opens the **Invitation** page: "You are invited to … as …, from … to …." The person signs in with the invited address, then chooses **Accept** or **Decline**.

- If the role starts today, Kainow opens the project.
- Otherwise: "Accepted. Your role starts on …; the project will appear then."
- On **Decline**: "Declined. The person who invited you can reassign the role."

An invitation cannot be accepted while the project is Deferred or Closed. It can be declined in any project status, but only while it is still waiting: an expired invitation is refused ("This invitation has expired. Ask for a new one."), and so is one that was withdrawn or already answered.

### The Invitations table

"Invitations to this project", with **Email**, **Role**, **Status** and **Actions**. The status is **Waiting** (with when it expires), **Accepted**, **Declined**, **Withdrawn** or **Expired**.

| Button | Shows when | Who | What happens |
| --- | --- | --- | --- |
| **Send again** | Waiting or Expired, and the project is Draft, Planned or Active | The people who may invite for that role | A new link is sent; the old one stops working. "A new invitation was sent to …." |
| **Withdraw** | Waiting, in any project status | The people who manage that role (and the Project Manager, for their own handover) | "Invitation withdrawn." |

### Awaiting Membership on tasks

A task can be given to someone who is not yet in the project: choose **Invite by email…** as its assignee when the task is authorised or changed (see [Proposals and authorising](08-proposals-and-authorising.md) and [Changing approved work](09-changing-approved-work.md)). Kainow sends that person an invitation. As on the invite form, when the address is outside the organisation the form says so before sending ("**This person is outside your organisation.** …"), for the people who may invite Members (the Project Manager, the Owner or a Sponsor).

Until they accept and their role is Active, the task shows **Awaiting Membership**, with the invitation's state when there is one, for example **Awaiting Membership (invitation declined)**. The same label shows when the assignee's role has expired, been removed or put On Hold. Meanwhile the assignee cannot start the task; the Project Manager or a Deputy can still complete it.

## External partners

An **external partner** is someone from another organisation, such as a partner or supplier, invited to a project. Kainow marks every account as either **from the organisation** or **external partner**: an account made for an invitation is marked external partner when its address is not on one of the organisation's email domains. Adding or removing a domain later does not change anyone's mark; only an Enterprise Administrator changes it.

External partners can be invited only while an Enterprise Administrator has turned **Allow external partners** On. While it is Off, an invitation to an outside address is refused.

**What they see.** Inside a project where they are an Active Member, an external partner is a Member like any other: they read the discussion, project-wide notes and minutes, tasks, decisions, questions, risks, outputs, resources, the Timeline and the Gantt chart, and do whatever a Member may do. Restricted material includes them only when they are named in its audience. They see **only the projects they belong to**, and nothing organisation-wide: no Leadership, Analytics, resource catalogue or Settings. They cannot create or duplicate projects, and they have no department.

**Only the Member role.** An external partner can be invited only as a Member, in an ordinary project or a sub-project. Any other appointment (Project Manager, Deputy, Owner, Sponsor, sub-project lead, Audit or Oversight access, Leadership access, Administrator) is refused with "External partners can only be Members."

**How they are shown.** Wherever a project names them (the People tab, task assignees, discussion authors, history, audience pickers, invitation lists, proposers and approvers of changes, AI answers and their sources, summaries and report drafts, the "not shared in SharePoint" list on an output, and leadership pages) their name carries "External Partner" and their address's domain, for example "Jane Tan · External Partner · partnerco.example". Screen readers hear "Jane Tan, external partner, partnerco.example".

**The reminder when sharing.** While a project has an external partner (or an open invitation to one), the screens that share something with the whole project show, above the confirm button: "**This project includes external partners.** People from other organisations will be able to read this. Choose Restricted if they should not." It is a reminder only; no extra click is needed. It shows when publishing notes or minutes, starting a meeting or a discussion thread, sharing an AI answer into a thread, approving a summary for the whole project, setting an output Project-wide and approving submitted minutes.

**The phone check.** External partners sign in with Microsoft or Google (see [Signing in, invitations and your account](02-signing-in.md)). The Project Manager, Deputies, the Owner, Sponsors and Administrators see, under each person who signs in that way, "Phone check: confirmed at last sign-in" or "Phone check: not reported". "Not reported" means Microsoft or Google did not say; it does not mean the person has no phone check. Kainow never refuses a sign-in because of it.

**Removing an external partner** works as for anyone: **Remove** on the People tab. If the Administrator turns external partners Off, existing external partners keep their place until their project's leaders remove them, and open invitations to outside addresses stop working.

## Changing a role

These buttons are in the **Actions** cell of the People table, for the people who manage that role. They work in **every** project status, so a lapsed role can be put right even while the project is Deferred or Closed.

- **Change expiry**: give the **New expiry** and choose **Save**. "Expiry changed."
- **Remove**: "They lose this role straight away. The appointment stays under Earlier appointments." Give a **Reason** and choose **Remove**. "… no longer holds the … role."

There is no button to appoint an existing person directly, or to change a role's start date. To add someone, invite them. To give a removed person their role back, invite them again.

### One Project Manager, one Owner

A project has one Project Manager and one Owner at a time. When someone new accepts either role, the current holder is replaced: at once if the newcomer starts today. If the newcomer starts later, the current holder's role ends on the day before, and the newcomer takes over on their start day.

## Holds and findings

When an Administrator disables a person's account, each of that person's roles is put **On Hold** with the reason "Account disabled". Every tab of the project then shows "A member is On Hold — investigation needed." with **Open People**. The Project Manager is told; if the person on hold is the Project Manager, the Owner and Sponsors are told instead.

On an On Hold row:

| Button | Who | What you give |
| --- | --- | --- |
| **Record finding** | The Project Manager, or anyone who manages that role | The **Finding**, and a **Recommendation**: **Restore the membership** or **Remove the membership**. "Finding recorded." |
| **Show findings** | The same people | Lists each finding with its author and recommendation. |
| **Restore** | The people who manage that role | A **Reason for restoring**. "…'s … role is restored." |

The account must be enabled by an Administrator before the role can be restored. To end the role instead, use **Remove**.

## Handing over the Project Manager role

The **Hand over** box shows only to the Active Project Manager, while the project is Draft, Planned or Active. "Name the new Project Manager. You stay Project Manager until they accept."

1. Choose **Hand over the project**.
2. Give the **Work email of the new Project Manager**. They accept through an emailed link, which says when it expires: after the number of days set for invitations.
3. Choose **Your role afterwards**: **Deputy Project Manager**, **Member** (the default) or **Leave the project**. A parent project has no Members, so there choose Deputy or Leave.
4. Choose **Send handover**.

"Handover sent to …. It expires in N days. You stay Project Manager until they accept." The handover shows in the Invitations table as **Project Manager (handover)**, and you may **Withdraw** it while it waits. Only one handover can wait at a time.

When the new Project Manager accepts:

- they become Project Manager from that day;
- your Project Manager role ends, with the reason "Handed over";
- you take the role you chose;
- any permission to close the project, or to delete records, that the Owner or a Sponsor had given the Project Manager ends.

## Required roles and small teams

Before a project can go ahead it needs:

- a **Project Manager**;
- a **Member** who is not the Project Manager;
- an **Owner** or a **Sponsor**.

A parent project of sub-projects needs no Member, and cannot have one.

Moving to **Planned** needs these roles accepted (Starts later or Active). Moving to **Active**, resuming and reopening need them Active. A Draft may be incomplete. Once a project is past Draft, a role that would leave one of these empty cannot be removed until a replacement is arranged.

If a required role goes missing while the project is Active (for example because it expired), the project shows "This project is missing …. Existing work continues, but proposals cannot be approved until the role is filled." Everything else carries on.

**Small teams.** In a team of fewer than seven people, one person may hold more than one of Project Manager, Owner and Sponsor. With seven or more people (counting those whose role starts later, but not Audit or Oversight holders), each of these must be held by a different person. Kainow checks this on every change of role and before the project becomes Active.

## Audit and Oversight access

The **Audit and Oversight access** box shows to an Enterprise Administrator, the Owner and Sponsors, and to everyone once any access exists (holders see the table but no buttons). "Read-only access for a set period: 30 days by default, at most 90 at a time. Someone other than the person who recorded the request approves it."

**Record a request** asks for the **Person** (one of the project's people), the **Kind** (**Audit** or **Oversight**), **Starts on**, **Ends on**, the **Purpose**, the **Requested scope** and whether to **Include Inspect Deleted Content**. Another manager then chooses **Approve** or **Decline**. Approved access can be extended, suspended, restored and revoked.

The defaults (30 days, at most 90) can be changed by an Administrator; the box always shows 30 and 90. See [Leadership, Audit and Oversight access](23-leadership-audit-oversight.md) for the full detail.

## Rules you will meet

> **Kainow says:** "Only … can invite for the … role, and not while the project is Deferred or Closed."\
> **Why:** each role has its own managers (see the table above), and invitations are sent only while the project is Draft, Planned or Active.

> **Kainow says:** "Only … can manage the … role."

> **Kainow says:** "That address is not in an eligible organisation domain."\
> **Who can help:** an Enterprise Administrator, who keeps the organisation's list of email domains.

> **Kainow says:** "That address is not in an eligible organisation domain. External partners are not allowed in this organisation."\
> **Why:** the address is outside the organisation, and the Administrator has not allowed external partners.

> **Kainow says:** "External partners can only be Members."\
> **Why:** an external partner cannot hold any other role or access.

> **Kainow says:** "An invitation is already waiting; send it again instead."

> **Kainow says:** "That person already holds this role in the project; extend or change its dates instead."

> **Kainow says:** "The expiry cannot be before the start." / "Membership dates cannot be before the project was created."

> **Kainow says:** "This invitation has expired. Ask for a new one."\
> **What to do:** ask the person who invited you to choose **Send again**.

> **Kainow says:** "Invitations cannot be accepted while the project is Deferred or Closed."

> **Kainow says:** "This invitation was sent to a different email address."\
> **What to do:** sign in with the address the invitation was sent to.

> **Kainow says:** "Arrange a replacement first. Without this appointment the project would be missing …"\
> **Why:** removing or shortening this role would leave a required role empty. Invite the replacement first.

> **Kainow says:** "Those dates would give the project two Project Managers at the same time."

> **Kainow says:** "With seven or more people, the Project Manager, Owner and Sponsors must be different people."

> **Kainow says:** "This membership was revoked; invite the person again instead."

> **Kainow says:** "The account is disabled; an Administrator must enable it first."

> **Kainow says:** "Only the Project Manager or a manager of this role can record a finding."

> **Kainow says:** "A parent project has no Members; invite them to a sub-project."

> **Kainow says:** "A sub-project's Project Manager, Owner and Sponsors are the parent project's. Appoint them on the parent project."\
> **Why:** see [Parent projects and sub-projects](20-sub-projects.md).

> **Kainow says:** "A handover is already waiting; send it again or withdraw it."

> **Kainow says:** "A handover can only be made while the project is Draft, Planned or Active."

> **Kainow says:** "Only the current Project Manager can hand over the project."

## Related

[Leadership, Audit and Oversight access](23-leadership-audit-oversight.md) · [A project's life](19-project-lifecycle.md) · [Parent projects and sub-projects](20-sub-projects.md) · [For Enterprise Administrators](24-administrators.md)
