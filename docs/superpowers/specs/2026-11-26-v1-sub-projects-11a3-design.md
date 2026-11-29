# Sub-project 11a.3: sub-projects under a parent project

Status: Approved by the Product Owner, 26 November 2026. Built before v0.1, before 11a.4 (Gantt chart).

## 1. Why

The Product Owner runs pieces of work that repeat the same checklist across many teams. Two examples:

- **Full Accreditation of 10 programmes.** Each programme has its own team preparing the paperwork. The checklist is the same for every programme, but each programme's content differs. The Project Manager must see all of them at once.
- **A nationwide product roll-out.** Each branch delivers the same project locally, and HQ watches the progress of the whole roll-out.

Today each would be 10 or 200 separate projects. The leadership would have to be appointed in each one, a checklist change would be made in each one, and there is no combined view.

**Scope change.** The Intent Card and the Consolidated Specification leave "advanced portfolio planning" outside V1.0. The Product Owner brought sub-projects into V1.0 on 26 November 2026, so this design needs a new decision, D144. Everything else outside scope stays outside.

## 2. Goals, non-goals, anti-goals

**Goals:**
- A parent project holds sub-projects. The work happens in the sub-projects.
- The parent's Owner, Sponsor and Project Manager lead every sub-project, set once.
- An item added on the parent goes into every sub-project. An item added in one sub-project stays there.
- The parent shows the combined progress of every sub-project.

**Non-goals:**
- More than one level: a sub-project cannot have sub-projects.
- Turning an existing project into a parent or a sub-project.
- Moving a sub-project to another parent.
- One sub-project's tasks depending on another's (the Gantt chart's "starts after" links stay inside one project).
- Combined budgets as spending authority.

**Anti-goals:**
- One sub-project's team sees anything of another sub-project.
- A rule becomes wider for an existing ordinary project.
- A date or status changes without the approvals Kainow requires today.

## 3. Approaches

1. **Each sub-project is a real project linked to its parent (chosen by the Product Owner).** Everything a project has keeps working: Work board, task page, reviews, exports, lifecycle and permissions. The shared leadership holds real roles in each sub-project, kept in step from the parent. Each shared item is a real task in each sub-project, tied to the parent's item.
2. **One project split into teams.** Rejected: every screen, search, export, email and AI path would need new team walls, and one missed spot leaks a programme's work.
3. **Separate copied projects with a summary page.** Rejected: an item added once could not reach every sub-project, and a leadership change would be made N times.

## 4. The parent project

- **Creating it.** A person who may create projects makes a project and marks it "Parent of sub-projects" at creation. The mark cannot be added or removed later.
- **Leadership.** The parent has the usual Owner, Sponsor and Project Manager appointments, plus the Deputies and the Audit/Oversight grants allowed today.
- **No ordinary members or tasks.** The parent has no Member role and no tasks of its own. Its lifecycle gates need its leadership appointments only; the usual "a Member who is not the Project Manager" requirement does not apply to a parent. It holds:
  - the shared items (§6);
  - the combined views (§8);
  - the announcements space (§10);
  - its own stages, holidays and settings, which sub-projects inherit as their starting point.
- **Lifecycle** (states as today: Draft, Planned, Active, Deferred, Closed, archived):
  - Sub-projects may be created and worked in only while the parent is Planned or Active.
  - Deferring the parent defers every Active sub-project under today's deferral rules, each with the parent's reason recorded in its own history. Draft and Planned sub-projects keep their state but cannot move forward while the parent is Deferred.
  - Resuming the parent does not resume its sub-projects; each resumes under today's rules (deadline review included).
  - There is no closure cascade. Each sub-project is closed under today's rules (outcome and the disposition of unfinished work). The parent can close only when every sub-project is Closed or Deferred.
  - Archiving follows today's rule (Closed projects only): the parent can be archived only when it and every sub-project are Closed, and archiving it archives them all. A Deferred sub-project must be closed first.
- **Limits.** At most 300 sub-projects per parent (my call; see §14).

## 5. Sub-projects

- **Who creates one.** The parent's current Project Manager, from the parent. The name must be unique among the parent's sub-projects, ignoring case.
- **What it starts with:**
  - every live shared item, with its current due date (as authorised tasks once the sub-project is Planned or Active; a Draft sub-project receives them on moving to Planned);
  - the parent's stages (starting in the first), holidays, required approvals, notification and output settings;
  - the leadership.
- **Its own roles.** A sub-project may have its own Deputy Project Managers. One of them, invited to the sub-project itself (not one of the parent's Deputies), is marked as the **sub-project lead**; the marker is set and moved by the parent's Project Manager. Leads and Members are invited to the sub-project as today, by the people who may invite for that role.
- **Separation of roles.** The rule "role separation must hold before the seventh participant activates" applies per sub-project, counting the shared leadership. Since only the parent can change the leadership, the parent shows which sub-projects are blocked by it, and refuses to combine roles while any sub-project has seven or more participants.
- **Lifecycle.** A sub-project has its own state. It can be deferred or closed alone, for example when a programme withdraws, by the people allowed to today. A Deferred or Closed sub-project is shown apart in the parent's totals, not counted as late.
- **What its members see of the parent:**
  - the parent's name;
  - the common part of shared items (§6);
  - the announcements space.
  
  They see nothing of any other sub-project, not even its name.

## 6. Shared items

- **What they are.** A shared item is a task defined on the parent. It has:
  - a **common part**, owned by the parent: title, description, due date, start date (from 11a.4), stage and the "starts after" links between shared items;
  - a **local part**, owned by each sub-project: assignee, status and its history, notes, evidence (§7), subtasks, and its blocked reason.
- **Adding one.** Anyone on the parent who may propose a task proposes the shared item. The parent's Owner or Sponsor authorises it once, under the approval policy of the parent. On authorisation it appears as a task in every sub-project that is Planned or Active (Draft ones receive it on moving to Planned), with no assignee. In each sub-project the lead or the Project Manager gives it its first assignee without approval (Product Owner decision, 26 November 2026); the history records who assigned it. Until then the copy shows "Not assigned" and cannot be started. Any later change of assignee is an amendment needing approval, as today.
- **Changing the common part.** Changes go through "Propose a change" on the parent, approved once. They then apply to every copy that is not Completed or Cancelled. Each copy's history records the change with the parent's approval.
- **Different dates for one sub-project.** The sub-project proposes a change to that copy's start or due date. The shared Owner or Sponsor approves it under the sub-project's approval settings, and the copy shows "Own dates" from then on. A later change to the parent's dates does not override own dates; it is listed for review on the parent instead.
- **Removing one.** Removal is approved on the parent with a reason. It cancels every copy that is not Completed, giving the reason. Completed copies stay as they are.
- **Status.** Status is set locally, by the same actions and rules as any task. The parent never sets a copy's status.
- **Local items.** A task added inside a sub-project is an ordinary task of that sub-project only, as today.
- **Late sub-projects.** A sub-project created later receives every live shared item at its current common part.
- **Limits.** At most 500 shared items per parent (my call; see §14).

## 7. Evidence on a task

- **What it is.** A task (shared copy or local) gains an **Evidence** list. Each line links to:
  - a version of one of the project's sources (notes, minutes, uploaded documents), or
  - one of the project's approved outputs.
- **Uploading.** "Add evidence" can upload a file. The upload becomes a project source through today's import path (the formats, size limits, credential check and protected storage), then is linked.
- **Who.** Anyone who may update the task may add evidence. This is a new action limited to evidence for that task: an upload made this way becomes a source of kind "Evidence", readable by the sub-project's participants (the default source audience). It does not let a Member import other sources. Removing a line is recorded in the history, and the source itself is not deleted.
- **Visibility.**
  - People see an evidence line only when they may read its source.
  - Elsewhere it shows as "Evidence you cannot open".
  - The parent's views show only how many lines each copy has ("✓ 2 files"), never names or content.

## 8. Combined views on the parent

The parent has these tabs: **Overview**, **Grid**, **Sub-projects**, **Shared items**, **Announcements**, **Timeline** (with the Gantt chart from 11a.4), **Settings**.

### Grid

- **Layout.** One row per shared item, ordered by stage then due date. One column per sub-project, 10 per page with page buttons.
- **Each cell** shows the copy's status with its symbol and word, plus labels: Overdue, Due soon, Own due date, Blocked, and the evidence count. Opening a cell opens that copy's task page, under its normal access rules.
- **Sorting.** Columns sort by name, progress, overdue count, blocked count, due-soon count or last activity, ascending or descending. The default is most overdue first.
- **Filters.** State filters (default: Draft, Planned and Active sub-projects) and status filters.
- **Local items.** Below the shared rows, a single line per sub-project gives its local items' counts by status, linked to its Work tab.
- **At 375 px.** One sub-project at a time, picked from a list that shows each one's progress and overdue count. There is no sideways page scroll.
- **For screen readers.** It is a real table with row and column headers.

### Sub-projects

A sortable, paged table of sub-projects with columns: lead, state, progress (% of shared items completed), overdue, blocked, due soon, last activity. Deferred and Closed sub-projects are in their own section.

### Overview

Totals across the open sub-projects:
- items by status;
- overdue and blocked counts;
- the five sub-projects most behind;
- budget and resource totals, shown to the shared leadership only.

### Exports

The grid and the sub-projects table export as CSV under today's export rules and roles (D106). A Status report output covers all sub-projects. Neither ever includes evidence content, notes or local item titles.

## 9. Who sees what

- **Shared leadership** (Owner, Sponsor and Project Manager on the parent, and the parent's Deputies) sees the parent and every sub-project, as if a member of each.
- **A sub-project's own people** see their sub-project as today, plus the parent items listed in §5.
- **Leadership's real roles.** The shared leadership holds real memberships in each sub-project.
  - They are created and changed only from the parent, all sub-projects in one transaction (access must never be half-changed), with each sub-project's history recording it.
  - They cannot be removed from inside a sub-project.
  - An expiry or revocation on the parent applies to every sub-project at once.
- **Audit and Oversight** granted on the parent cover every sub-project. Granted on a sub-project, they cover only that one.
- **Leadership dashboards** count a parent and its sub-projects without double counting (sub-projects are the units of work).
- **Search, Home, Needs you, My tasks, digests, notifications, AI** all follow these walls.
  - A Member of Programme A never meets Programme B in any of them.
  - AI analysis runs per sub-project. The parent's announcements space is a separate source with its own audience.

## 10. Announcements space on the parent

- **What it is.** One discussion space on the parent, using today's discussion features.
- **Who reads.** Everyone reads the leadership's posts: the shared leadership, and every active member of every open sub-project.
- **Who posts new threads.** The shared leadership only.
- **Replies** (Product Owner decision, 26 November 2026). A member's reply is seen only by the shared leadership and by the members of the replier's own sub-project. No sub-project ever sees another's replies or names.
- **AI.** AI analysis of this space follows today's settings on the parent, and its proposals become parent proposals (shared items), never items in a sub-project.

## 11. Notifications and approvals

- **Reviews and Needs you.** For the shared leadership, these group items by sub-project under the parent. Several may be authorised at once, as D140 already allows; each is authorised separately and failures are named.
- **Digests.** The shared leadership gets one digest per parent covering all its sub-projects, not one per sub-project.
- **When a sub-project loses its lead.** The parent's Project Manager is its effective lead until a new one is appointed. The vacancy shows on the Sub-projects table.

## 12. Projects list and menu

- **Projects list.** A parent shows with its sub-project count. Sub-projects are listed under their parent, folded, and the search finds them.
- **Side menu.** Lists a parent (not each sub-project) for the shared leadership, and the person's own sub-project for its members.
- **Addresses.**
  - The parent keeps the usual `#/projects/<id>/…` addresses.
  - A sub-project's pages are its own project's addresses.
  - The new tabs are `#/projects/<id>/grid`, `…/sub-projects`, `…/shared-items` and `…/announcements`.

## 13. Verification

- **Server tests** for every rule above. Leak tests must cover sibling sub-projects across every read path (records, search, Home, My tasks, Needs you, digests, notifications, exports, AI material, history, the menu's project list).
- **Transaction tests** for leadership changes across N sub-projects, all or nothing. Shared-item changes are applied per sub-project through the job queue: each sub-project all or nothing, progress shown on the parent ("Applied to 198 of 200"), and any sub-project that refuses (for example a required-role vacancy, D03) is named with its reason and retried when it clears.
- **Load.** A parent with 300 sub-projects and 500 shared items: the grid page answers within 2 s, and authorising one shared item completes within 30 s or is queued with progress shown.
- **Accessibility audit and browser smoke** of the new tabs at 1200 and 375 px, Light and Dark.
- **Records.** Decision D144 (with the scope change and the walls), catalogue entries for the limits, and migrations from 0042.

## 14. Product Owner decisions after the builder check (26 November 2026)

- The first assignee of a shared copy is given by the sub-project lead or the Project Manager without approval; later changes need approval.
- In the announcements space, replies are seen only by the leadership and the replier's own sub-project.

## 15. Builder's calls (Claude's, for the Product Owner to check)

- The limits: 300 sub-projects and 500 shared items per parent.
- The parent has no Members and no tasks of its own.
- Evidence links project sources and outputs; uploads become sources (rather than a new file store).
- Only the leadership starts announcement threads.
- A parent deferral or closure cascades; resumption does not.
- An own due date survives later parent date changes, which are listed for review instead.
- Sub-projects cannot see each other's names.
- The parent needs only its leadership to become Planned or Active.
- No closure cascade; deferral cascades to Active sub-projects only.
- One local Deputy per sub-project is marked as its lead, by the parent's Project Manager.
- Shared items reach a sub-project once it is Planned.
- Shared-item changes fan out per sub-project through the queue; leadership changes are one transaction.
- A Member may upload evidence for a task they may update, as an "Evidence" source only.
- The marker "Parent of sub-projects" is fixed at creation.
