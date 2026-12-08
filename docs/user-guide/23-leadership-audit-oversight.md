# Leadership, Audit and Oversight access

*For people who read rather than run projects: leadership-access holders, and Audit and Oversight grant holders. Also for the Administrators, Owners and Sponsors who grant this access.*

## What this is for

Two kinds of access let someone see project information without taking part in the work:

| | Leadership access | Audit or Oversight access |
| --- | --- | --- |
| **What it shows** | Summary figures for a set of projects, never their content | One project's content, read-only |
| **Scope** | The whole organisation, some departments, or named projects | One project |
| **Given by** | An Enterprise Administrator | An Enterprise Administrator, the project's Owner or a Sponsor |
| **How long** | From a first day to an optional last day | 30 days by default, at most 90 days by default (an Administrator can change both) |
| **To yourself?** | Never | Never approved by yourself, or by whoever recorded the request |

## Leadership access

### Using the Leadership page

If you hold leadership access, **Leadership** appears in the side menu under **Organisation**.

![The Leadership page: one sortable table of projects, with an attention sentence on each row](images/leadership.png)

"A leadership grant shows these summary fields only. It does not give access to a project's content."

- **Tiles**: **Projects shown**, **Missing roles, escalations or deadline reviews** (how many projects carry one of those flags; overdue and blocked tasks are counted in their own tiles), **Overdue tasks**, **Blocked tasks**.
- **Filters**, folded into one line that says what is chosen, such as "Filters: all departments · Planned, Active, Deferred". Open it to change:
  - **Status** (default Planned, Active and Deferred);
  - **Department** (within your scope);
  - **Include archived**.
- **One table, one row per project**, most overdue first. Every column sorts: select its heading. The columns are the project, then **Attention**, then the fields you show (owning department, Project Manager, stage, **Done**, **On time**, overdue, blocked, significant risks). **Attention** is one sentence such as "! Needs attention: 24 overdue tasks, 1 missed milestone, no independent escalation route." or "Nothing needs attention." If you hide a field, the sentence says "Nothing needs attention in the figures shown." rather than claim more than it knows. On a phone each project becomes a compact card: its name and attention sentence, then its figures two or three to a line.
- **Select a project's name** to open its full card in a panel on the right: the flags ("Missing a required role", "No independent escalation recipient", "Deadline review required"), status, contributing departments, planned end, the significant risks themselves, resources, budget, next dates and when the figures were last refreshed. **Esc** or **✕** closes it and puts you back on the name.
- **Choose fields** shows, hides and orders the fields. Project name, Attention flags and Last refreshed always stay.

A card links to the project only if you can already open that project in your own right. Leadership access gives no project access, no notes, discussion or quotes, and no management actions.

A grant for a **department** covers every project that department owns, now and later. If a project moves to another department, it leaves your scope.

### Giving leadership access (Administrators)

**Settings › Leadership access › Give leadership access**:

- **Person**: any active person except yourself.
- **Scope**: **The whole organisation**, **Departments**, or **Named projects**.
- **First day (UTC+8)**, and an optional **Last day**. Access works through the whole last day and ends at midnight UTC+8.
- **Reason** (required).

Each grant can later be given a new end date with **Change end date**, or ended at once with **Revoke**. Both ask for a reason. Revoking ends the access immediately; to restore it, give access again.

> **Kainow says:** "Nobody can grant leadership access to themselves."

## Audit and Oversight access

### What a grant holder can do

An Audit or Oversight grant lets a named person read one project for a stated purpose and a limited time. While it is active, the holder can:

- read the project's tabs: Overview, Discussion, Notes, Proposals, Work, Timeline, Resources, Outputs, People, Settings, Drafts and Feedback;
- ask the AI about the project, privately, while the project is not Deferred or Closed;
- report a suspected secret;
- see deleted content, under **Deleted items**, if the grant was made with **Inspect Deleted Content**.

The holder cannot change anything. Kainow refuses with "Audit and Oversight access is read-only." The project header shows "Audit access (read-only)" or "Oversight access (read-only)".

### Requesting and deciding a grant (Administrators, Owners, Sponsors)

On the project's **People** tab, the access section records a request:

- the person;
- **audit** or **oversight**;
- the purpose and scope;
- the start date and optional end date;
- whether it includes **Inspect Deleted Content** (this cannot be changed later).

Someone other than the person who recorded it, and other than the person it is for, then approves or declines it. A grant can be **extended** (a new end date, at most the maximum length beyond the current one), and **suspended**, **restored** or **revoked**, each of these three with a reason. Nobody may approve, extend or restore their own access.

A grant does not renew itself. It ends on its end date. If the holder's role in the project is On Hold, the grant gives no access either.

> **Kainow says:** "Nobody can approve access for themselves." / "The person who recorded the request cannot also decide it."

> **Kainow says:** "Access can be granted for at most … days at a time."

> **Kainow says:** "Inspect Deleted Content is chosen when access is requested and cannot be changed; record a new request instead."

## Related

[People and roles](15-people-and-roles.md) · [For Enterprise Administrators](24-administrators.md) · [Reported secrets, held and deleted items](22-held-and-deleted-items.md)
