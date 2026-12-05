# Reported secrets, held items and deleted items

*Reporting a suspected secret: anyone who can read the item. Reviewing and releasing a held item: the Project Manager, the Owner or a Sponsor. Possible copies: the Project Manager or a Deputy. Deleting and restoring: depends on the kind of item (see the table below).*

## What this is for

Two things can take an item out of sight:

- **A suspected secret.** Someone spots a password, key or other credential in a note, message, task or output, and reports it. Kainow holds the item at once and removes the text.
- **A deletion.** Someone with the right removes a record, note, message or output, with a reason.

In both cases **nothing is ever erased**. A deleted item is hidden and can be restored. A held item is cleaned and released. The history keeps who did what, when and why.

## Reporting a suspected secret

*Anyone who can read the item, including Audit and Oversight holders; in any project state.*

**Report a suspected secret** is on outputs, notes, minutes, messages, tasks, decisions, questions, risks, proposals, AI answers, drafts, summaries and feedback.

1. Select the secret in the text, then choose **Report a suspected secret**. Or open the form and paste it into **The secret text**, "at least 4 characters, exactly as it appears".
2. Say **Why you think it is a secret**, in 1 to 1,000 characters. Do not type the secret here.
3. If you know, name **Who holds this credential?** "The person named is told at once, so they can revoke or rotate it."
4. Choose **Report and hold**.

"Reported. The item is held while the text is removed from every copy. The Administrators have been told, and so have the item's author and any named holder. If the text is found in other places, the Project Manager and Deputies are told too."

### What happens at once

- The item is **held**, marked "Held — suspected credential, under review". Until the case is released, it does not go back to its usual readers; the reviewers see only the cleaned text.
- The text is removed from the item and from every stored copy. Each removal shows as "[credential removed]".
- If the same text appears elsewhere in the project, those places are masked at once, as **possible copies** (see below).
- Every Administrator, the person who wrote the item, and the credential holder you named get an urgent notice, in Kainow and by email. The notice never contains the secret.
- If possible copies were found, the Project Manager and Deputies get an urgent notice in Kainow.

"Kainow cannot recall copies already sent outside it." If the credential is real, the person who holds it should revoke or change it.

### Labels you may see

| Label | Means |
| --- | --- |
| "Held — suspected credential, under review" | The item is held while the text is removed. |
| "Credential removed — under review" | The item has been cleaned and waits for review. |
| "Possible credential removed — awaiting check" | Another place held the same text and was masked; the Project Manager or a Deputy checks it. |
| "Waiting for the protected key" | Kainow cannot clean the item until its protected key is installed. The Administrator handles this. |

A held item cannot be deleted or restored until it is released.

## Reviewing a held item

*Project Manager, Owner or Sponsor who can read the item; in any project state. A Deputy cannot.*

The project's **Overview** shows **Held for review** when there is anything to review: "Suspected credentials reported in this project. You see the cleaned text only, never the original." Each case shows what was held, who reported it and when, and its state: **Held, being cleaned**, **Cleaned, under review**, **Released** or **Released unchanged (false alarm)**.

Open a case to see the reporter, the **Reason given** and the **Cleaned text**. "Each removed credential shows as [credential removed], boxed and underlined. The original is not shown here." Under **What you can do**:

- **Mark more**: if more secret text remains, select it in the cleaned text (or paste it, at least 4 characters) and choose **Remove it**. Kainow cleans it, and masks any other places that held it, as possible copies for the Project Manager or a Deputy to check. They are told.
- **Release**: give a reason and choose **Release**. "The cleaned item and its confirmed copies go back to the people who could read them. The reporter and the Project Manager are told." The cleaned text stays cleaned. "Withdrawn AI outputs do not come back, and a hidden summary stays hidden until it is confirmed."

A case cannot be released while its item waits for the protected key.

## Possible copies

*Project Manager or Deputy; in any project state.*

The **Overview** shows **Possible copies awaiting check**: "The text reported as a suspected credential also appeared in these places. They were masked at once; confirm or dismiss each."

Open the case's **Possible copies**. The text itself is never shown. For each place:

- **Confirm selected**, if it held the secret: "N confirmed as copies. They stay cleaned and are released with the case."
- **Dismiss — not the secret**, if it did not: "N dismissed. Their original text is back in place."

Tick at least one place first.

If the case is released while places are still unchecked, the release counts them as confirmed copies, so they stay masked.

## The security reviewer route

Nobody in the project ever sees the original text. If the original must be seen, for example to confirm what leaked, a security reviewer designated by an Administrator asks for time-limited access to open it. Each reveal is confirmed and recorded with the reviewer's name, and nothing can be copied, downloaded, emailed or sent to the AI. See [For Enterprise Administrators](24-administrators.md).

## Deleting and restoring

Each deletion needs a **Reason (1 to 1,000 characters)**. "The reason is kept in the project history. Nothing is erased: the item is hidden and can be restored."

A deleted item leaves lists and search, and the AI no longer uses it. What came from it, such as records from a deleted note, stays.

| Item | Delete | Restore |
| --- | --- | --- |
| Tasks, decisions, questions, risks | The Owner or a Sponsor, or the Project Manager if they have been allowed (see below); while the project is Draft, Planned or Active | The same people; in any project state |
| Notes, minutes, shareable summaries | The Project Manager, the Owner or a Sponsor; while the project is open | The Project Manager, the Owner or a Sponsor; in any project state |
| Messages in a discussion or meeting | Your own messages, while you can post; anyone's, the Project Manager or a Deputy; while the project is open | The Project Manager or a Deputy; in any project state |
| Outputs | The Project Manager or a Deputy; while the project is open | The Project Manager or a Deputy; in any project state |

A Deputy cannot delete or restore records, notes, minutes or summaries.

A task, decision, question or risk can be deleted only once it is finished:

- a task that is **Completed** or **Cancelled**;
- a decision that is **Superseded** or **Withdrawn**;
- a question that is **Resolved** or **Withdrawn**;
- a risk that is **Resolved**, or **Accepted** with "No further review required".

Some special cases:

- Deleting a task also deletes its subtasks, so they must be finished too. A task with unfinished subtasks cannot be deleted: "Cancel or complete every subtask before deleting this task."
- A subtask of a deleted task comes back only after its parent: "Restore the parent task first."
- A discussion transcript is not deleted as a whole: delete its messages instead.
- A deleted message shows to readers as "Deleted by …: …". See [Discussion and meetings](12-discussion-and-meetings.md).
- Deleting an output never removes its files from storage. See [Outputs and exports](17-outputs-and-exports.md).

### Where to restore

- **Records, notes, minutes and summaries**: on the project's **Overview**, under **History**, then **Deletions and restorations**. Each line says what kind of item was deleted, by whom, when and why, for example "3 Dec 2026 — A task was deleted by … — "…"". Titles are shown only to people with Inspect Deleted Content. **Restore** appears for people who may restore it.
- **Messages**: in their thread. "A deleted message is restored from its thread by the Project Manager or a Deputy."
- **Outputs**: **Deleted outputs** on the Outputs tab.

Before restoring, Kainow shows "These people will be able to see it again", or "No one at present: nobody can read it under the current audience rules." Then: "Restored. Nothing was started, sent or changed because of it."

### Letting the Project Manager delete records

By default "Only an Owner or Sponsor may delete and restore tasks, decisions, questions and risks." On the project's **Overview**, the **Record deletion** box lets them change this:

- **Allow the Project Manager to delete records**, with a reason. "It applies to the current Project Manager and ends by itself if the Project Manager changes. Each Owner and Sponsor gets a notice whenever it is used."
- **Take back record deletion**. "Any Owner or Sponsor may do this."

The box reads **Project Manager allowed** or **Owners and Sponsors only**. Only the Owner or a Sponsor can allow it or take it back, in any project state.

## The Deleted items tab

*Audit and Oversight holders whose access includes Inspect Deleted Content.*

Inspect Deleted Content is chosen when the access is requested and cannot be changed later (see [Leadership, Audit and Oversight access](23-leadership-audit-oversight.md)). With it, the project has a **Deleted items** tab:

"Read-only. Your access includes Inspect Deleted Content for this project, and each time you open one is recorded. These items are not searched, summarised or used to answer questions."

The list shows each **Item**, its **Kind** and when it was **Deleted**. Opening one shows who deleted it, when and why, and its content: the text, or for a task its status, assignee and due date, and so on. A deleted message has **Open its thread**. **Restore** appears only if you may also restore it under the rules above.

## Rules you will meet

> **Kainow says:** "Mark the suspected secret: text of at least 4 characters that appears exactly in the item as it is now."

> **Kainow says:** "Do not repeat the suspected secret in the reason."

> **Kainow says:** "This item is already held for a suspected credential."

> **Kainow says:** "This text appears in N other places in the project, too common to be a credential. Mark a longer, more exact part."

> **Kainow says:** "Only the Project Manager, the Owner or a Sponsor can review and release an item held for a suspected credential."

> **Kainow says:** "Only the Project Manager or a Deputy can confirm or dismiss possible copies of a suspected credential."

> **Kainow says:** "This case cannot be released until its item is cleaned: it is waiting for the protected key."\
> **Who can help:** an Enterprise Administrator.

> **Kainow says:** "Held — suspected credential, under review. It can be deleted or restored once the case is released."

> **Kainow says:** "Only the Owner or a Sponsor, or the Project Manager they delegated it to, can delete a record, and not while the project is Deferred or Closed."\
> **Who can help:** the Owner or a Sponsor, who can also allow the Project Manager in the **Record deletion** box.

> **Kainow says:** "Only the Project Manager, the Owner or a Sponsor can delete a source, and not while the project is Deferred or Closed."

> **Kainow says:** "Only the Project Manager or a Deputy can restore a message."

> **Kainow says:** "Cancel this task before deleting it."\
> **Why:** a task can be deleted only once it is Completed or Cancelled.

> **Kainow says:** "Withdraw or supersede this decision before deleting it."

> **Kainow says:** "Resolve or withdraw this question before deleting it."

> **Kainow says:** "Resolve this risk, or accept it with no further review, before deleting it."

> **Kainow says:** "Cancel or complete every subtask before deleting this task."

> **Kainow says:** "Restore the parent task first."

> **Kainow says:** "A discussion transcript is not deleted directly; delete its messages instead."

> **Kainow says:** "Only the Owner or a Sponsor can delegate record deletion to the Project Manager or end it."

## Related

[Discussion and meetings](12-discussion-and-meetings.md) · [Leadership, Audit and Oversight access](23-leadership-audit-oversight.md) · [For Enterprise Administrators](24-administrators.md) · [Outputs and exports](17-outputs-and-exports.md)
