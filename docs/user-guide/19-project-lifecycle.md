# A project's life: Draft to Closed, stages, resuming and closing

*Everyone in a project can read its status, stage and history. Who may move it depends on the move (see the table below). The Owner or a Sponsor closes and reopens a project; the Project Manager closes it only when an Owner or Sponsor has allowed it.*

## What this is for

Every project has a **status**, which says whether work can happen, and a **stage**, which says where the work has got to. The status moves from **Draft** through **Planned** and **Active** to **Closed**, perhaps with a pause as **Deferred** on the way. The stage moves through the project's own list of stages, such as planning, delivery and review.

Status moves are on the project's **Overview**, in the box **Change the project**. Closing has its own tab, **Closing**. Every move is recorded under **History** on the Overview, with who made it and why.

## The statuses

| Status | Means |
| --- | --- |
| **Draft** | Being set up. People can be invited and proposals written, but nothing can be authorised. |
| **Planned** | The required roles are filled. Proposals can be authorised. |
| **Active** | The work is under way. Tasks, questions and risks move only now. |
| **Deferred** | Paused. Most things are read-only until the project resumes. |
| **Closed** | Finished, with an outcome: **Delivered**, **Partially Delivered** or **Abandoned**. Read-only. |

**Archived** is not a status. It is a mark on a Closed project that changes where it is listed (see Archiving and unarchiving, below).

## Moving a project

The buttons appear in **Change the project** on the Overview, for the people who may use them.

| From | Button | To | Who | Kainow asks |
| --- | --- | --- | --- | --- |
| Draft | **Move to Planned** | Planned | Project Manager, Owner, Sponsor | **Reason (optional)** |
| Draft | **Fast-track to Active** | Active | Project Manager | A **Reason** |
| Planned | **Make Active** | Active | Project Manager, Owner, Sponsor | **Reason (optional)** |
| Planned | **Close as Abandoned** | Closed | Owner, Sponsor | Opens the Closing tab |
| Active | **Defer** | Deferred | Project Manager, Owner, Sponsor | A **Reason** |
| Active | **Close** | Closed | Owner, Sponsor | Opens the Closing tab |
| Deferred | **Resume** | Active | Enterprise Administrator, Project Manager, Owner, Sponsor | A **Reason** and the **Stage to continue in** |
| Deferred | **Close** | Closed | Owner, Sponsor | Opens the Closing tab |
| Closed | **Reopen** | Active | Owner, Sponsor | A **Reason** and the **Stage to continue in** |

After a move: "…: done." No other move exists. A project never goes back to Draft or Planned.

A Project Manager whom an Owner or Sponsor has allowed to close the project has no **Close** button here: they close it through **Prepare closure** on the Overview, which opens the Closing tab. This works from Planned (as Abandoned), Active or Deferred (see Closing a project, below).

A Deputy cannot move the project between statuses. An Enterprise Administrator may **Resume** a Deferred project, but makes no other move.

What each move needs:

- **Move to Planned**: the required roles accepted (a Project Manager, a Member who is not the Project Manager, and an Owner or a Sponsor; their roles may start later). See [People and roles](15-people-and-roles.md).
- **Make Active**, **Fast-track to Active**, **Resume** and **Reopen**: the required roles Active today, and, with seven or more people, nobody holding two of Project Manager, Owner and Sponsor (a Sponsor is not required). The count includes people whose roles start later.
- Closing: see Closing a project, below.

## Stages

The Overview's **Stage** box shows the project's stages as a flow: ✓ done, ● current (with how many days), ○ still to do. A stage may have substages.

**Change stage** (in **Change the project**) is for the Project Manager, while the project is **Active**:

1. Choose **Change stage**.
2. Choose the **Stage**, and a **Substage (optional)** if it has any.
3. Choose **Change stage**. "Stage changed."

A project starts in the first stage of its type. The list of stages belongs to the project: the Project Manager, the Owner or a Sponsor can add, rename or retire stages under **Settings** while the project is Draft, Planned or Active. See [Project settings](18-project-settings.md).

When a project is deferred or closed, its current stage stops ("Stopped when deferred, after … days"). Resuming or reopening asks for the **Stage to continue in**. It starts with the current stage if that is still in use, otherwise the first one, and you may choose another.

## Deferring

**Defer** pauses an Active project. It needs a reason.

While a project is Deferred:

- tasks, questions and risks do not move, and no changes to them can be proposed;
- notes, discussion, proposals and the AI are closed to new work;
- invitations cannot be sent or accepted, but roles can still have their expiry changed, be removed, or be restored from On Hold;
- a deadline review can be prepared (see below);
- the project can be resumed, or closed.

Deferring marks every unfinished task **Deadline review required**.

A parent project's deferral also defers each of its Active sub-projects. See [Parent projects and sub-projects](20-sub-projects.md).

## Resuming

**Resume** makes a Deferred project Active again. Give a **Reason** and the **Stage to continue in**. The required roles must be Active.

Resuming does not wait for new due dates. The project becomes Active straight away, but each task marked **Deadline review required** stays frozen: it cannot be started, unblocked or completed until it has a new, approved due date.

The Project Manager or a Deputy prepares the new dates on the **Deadline review** tab. This can be done while the project is still Deferred, after it has resumed, or both. The Owner or a Sponsor approves them. Work finished during the pause is recorded with **This work was finished during the pause**. See [Changing approved work](09-changing-approved-work.md) for the steps.

## Closing a project

Closing happens on the **Closing** tab. To get there, choose **Close** (or **Close as Abandoned**) in **Change the project**, or **Prepare closure** in the Overview's **Closing and reviews** box.

The project can be closed from **Planned**, **Active** or **Deferred**.

### Who prepares and closes

The Owner or a Sponsor prepares the closure and closes the project.

They can also let the Project Manager do it. In **Closing and reviews** on the Overview, or on the Closing tab, an Owner or Sponsor gives a **Reason for letting the Project Manager close this project** and chooses **Let the PM close this project**. "The Project Manager can now prepare and close this project." The Overview then shows "… may close this project. Allowed by …: …". The Project Manager then uses **Prepare closure** on the Overview (the **Close** buttons under **Change the project** show only for the Owner or a Sponsor), and may close a Planned project too, as Abandoned.

Any Owner or Sponsor can end this with **Take back the Project Manager's permission to close**. It also ends when the project closes or the Project Manager changes. When the Project Manager closes the project this way, each Owner and Sponsor is told by email.

Anyone with a role can open the Closing tab and read the list. Others see: "You can read the closing list. Only an Owner or Sponsor, or the Project Manager when they have allowed it, can prepare the closure."

### Ready to close?

The top box says **Ready** or **Not ready yet**, with "Ready to close." or "… items still need a disposition."

### What happens to each open item

Every open task, question and risk needs a **disposition**: what happens to it at closure. They are listed in three boxes, **Tasks**, **Questions** and **Risks**, each with **Now** and **At closure**. Choose **Choose a disposition** (or **Change the disposition**), pick **What should happen**, give a **Reason**, and choose **Save**.

| Item | Choices |
| --- | --- |
| Task | **Cancel it** or **Keep it outstanding** |
| Question | **Resolve it at closure** (with a **Note**), **Withdraw it**, or **Leave it unresolved** (tick **This affects delivery acceptance** if it does) |
| Risk | **Hand it over to another project**, or **Final acceptance: no further review required** |

- **Cancel it**: "Cancelling is a request, authorised under the approval count, and Close waits until it is." The line shows **Waiting for authorisation** until then.
- **Hand it over to another project**: choose an Active project you can see. That project's Owner or a Sponsor accepts the risk by naming a person responsible and a review date. Until then the line reads "Hand-over waiting for acceptance". If they decline, choose again.
- **Final acceptance** is for the Owner or a Sponsor only.

Completed and cancelled tasks, resolved or withdrawn questions, and resolved risks need nothing. **What is still missing** lists, for each item, why it still blocks closing.

### Choosing the outcome and closing

"Closing makes the project read-only. An Owner or Sponsor can reopen it later, with a reason."

1. Choose the **Outcome**: **Delivered**, **Partially Delivered** or **Abandoned**. A project closed from Planned can only be **Abandoned**.
2. For **Delivered**, tick **The agreed objectives were met**.
3. Give a **Reason**.
4. Choose **Close**. It is available once every item is ready. "The project is closed."

**Delivered** needs every task finished or cancelled, no task kept outstanding, and no unresolved question that affects delivery acceptance. Otherwise choose **Partially Delivered** or **Abandoned**.

Closing marks every task kept outstanding **Deadline review required**. The Overview shows **At closure**: the tasks kept outstanding and the questions left unresolved.

## Reopening

**Reopen** makes a Closed project Active again. Only the Owner or a Sponsor can do it. Give a **Reason** and the **Stage to continue in**. The required roles must be Active.

As after resuming, tasks marked **Deadline review required** stay frozen until each has a new, approved due date. See [Changing approved work](09-changing-approved-work.md).

## Archiving and unarchiving

A Closed project's Overview has an **Archive** box. Archiving changes only where the project is listed: it stays Closed and read-only. On the Projects page, archived projects show only when **Include archived** is ticked.

- **Automatic**: a Closed project is archived automatically 12 months after closing by default; an Administrator can set 1 to 60 months. (The box always says "twelve months".)
- **By hand**: the Project Manager, the Owner or a Sponsor chooses **Archive**, gives a **Reason**, and chooses **Archive** again. "Archived."
- **Unarchive** works the same way. "Unarchived." A project unarchived after its automatic date stays unarchived.

The header shows **Archived** beside the status.

For parent projects and sub-projects, see [Parent projects and sub-projects](20-sub-projects.md).

## Rules you will meet

> **Kainow says:** "That status change is not allowed."\
> **Why:** only the moves in the table above exist.

> **Kainow says:** "Only … can …"\
> **Why:** for example "Only the Owner or a Sponsor can close the project." or "Only the Project Manager can fast-track the project to Active." See the table above.

> **Kainow says:** "A reason is required."

> **Kainow says:** "Choose the stage to continue in."

> **Kainow says:** "The required roles are not all accepted yet. Still needed: …"\
> **What to do:** invite the missing roles on the People tab and wait for them to accept.

> **Kainow says:** "The required roles are not all active yet. Still needed: …"\
> **Why:** a required role has not started yet, has expired, or is On Hold. See [People and roles](15-people-and-roles.md).

> **Kainow says:** "With seven or more people, the Project Manager, Owner and Sponsors must be different people."

> **Kainow says:** "Only the Project Manager can change the stage, and only while the project is Active."

> **Kainow says:** "This task needs a new authorised due date first."\
> **Why:** the project was deferred or closed. See [Changing approved work](09-changing-approved-work.md).

> **Kainow says:** "Closing needs a disposition for every open item: … remain."

> **Kainow says:** "Only an Owner or Sponsor, or the Project Manager when they have allowed it, can prepare the closure."

> **Kainow says:** "Closing can be prepared only while the project is Planned, Active or Deferred."

> **Kainow says:** "A project closed from Planned can only be Abandoned."

> **Kainow says:** "Delivered needs every task finished or cancelled and the objectives confirmed as met."

> **Kainow says:** "Withdraw the waiting cancellation before choosing again."

> **Kainow says:** "Only an Owner or Sponsor can accept a risk with no further review."

> **Kainow says:** "The receiving project must be active."

> **Kainow says:** "The project has no active Project Manager."\
> **Why:** the Project Manager can be allowed to close only while there is an Active one.

> **Kainow says:** "Only the Project Manager, the Owner or a Sponsor can archive a project, and only once it is Closed."

## Related

[Changing approved work](09-changing-approved-work.md) · [People and roles](15-people-and-roles.md) · [Project settings](18-project-settings.md) · [Parent projects and sub-projects](20-sub-projects.md)
