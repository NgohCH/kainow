# Questions, decisions and risks

*Anyone in the project reads them. Who acts depends on the record, as set out below. Every change happens only while the project is Active.*

## What this is for

Besides tasks, a project records three other kinds of authorised record. They all come from proposals and appear in tables on the **Work** tab:

- **Questions**: something someone needs answered.
- **Decisions**: something the project has agreed.
- **Risks**: something that could go wrong, and what is being done about it.

Each table has **Export CSV** and **Save as output** for the people allowed to export. Each record has **Open its proposal**, **Report a suspected secret** and, for the Owner or a Sponsor (or the Project Manager, if they have delegated it), **Delete**.

## Questions

Columns: **Question**, **Status**, **Requested by**, **Answers and actions**.

| Status | Means |
| --- | --- |
| **Open** | Waiting for an answer. |
| **Answered** | Someone has answered; the requester has not yet confirmed it. |
| **Resolved** | The answer is confirmed. |
| **Withdrawn** | No longer needed. Final; a renewed question is a new record. |

| Button | Who | When |
| --- | --- | --- |
| **Answer** (**Your answer**) | Anyone with an Active role in the project | Open or Answered. Several answers are kept, each with its author. |
| **Resolve** | The person who asked, the Project Manager or a Deputy | Answered |
| **Reopen** (**Why reopen it?**) | The person who asked, the Project Manager or a Deputy | Resolved |
| **Withdraw** (**Why withdraw it?**) | The person who asked, or the Project Manager | Open or Answered |

An answer does not resolve a question by itself. When your question is answered, it appears in your **Reviews** for you to confirm.

> **Kainow says:** "Answered is not Resolved: the requester, Project Manager or a Deputy confirms the answer."

> **Kainow says:** "Only the requester or the Project Manager can withdraw a question."

> **Kainow says:** "This question is no longer open for answers."

## Decisions

Columns: **Decision**, **Status**, **Authorised** (by whom and when), **Details and actions**.

| Status | Means |
| --- | --- |
| **Active** | In force. |
| **Superseded** | Replaced by a newer decision; both link to each other. |
| **Withdrawn** | No longer in force. |

The Owner or a Sponsor can **Propose a replacement** or **Propose withdrawal**. Work that depended on the decision is flagged for review, never changed automatically. See [Changing approved work](09-changing-approved-work.md).

## Risks

Columns:

- **Risk**;
- **Status**;
- **Severity** (**Low**, **Medium**, **High** or **Critical**);
- **Responsible** (the Risk Responsible Person, or "No responsible person yet");
- **Review on** (the next review date, or "Not set");
- **Details and actions**.

| Status | Means |
| --- | --- |
| **Open** | Recognised; nothing done yet. |
| **Mitigating** | Something is being done to reduce it. |
| **Accepted** | The project carries on knowing it is there, with a review date. |
| **Resolved** | No longer a risk. |

| Button | Who | Kainow asks |
| --- | --- | --- |
| **Start mitigating** (from Open) | The Risk Responsible Person, the Project Manager or a Deputy | **What is being done?**; optionally the **Mitigation**, responsible person and **Review date** |
| **Update** (Open or Mitigating) | The same | The same |
| **Accept exposure** (Open or Mitigating) | The Owner or a Sponsor | **Why accept the remaining exposure?**, plus a responsible person and a **Review date (required)** (both needed) |
| **Approve resolution** | The Owner or a Sponsor | **How was it resolved?** (a note only; in this version you cannot attach evidence to a resolution) |
| **Reopen** a resolved risk | The Risk Responsible Person, the Project Manager or a Deputy | **Why reopen it?** |
| **Reopen** an accepted risk | The Owner or a Sponsor only | **Why reopen it?** |

A risk's review date brings reminders. The responsible person and the Project Manager are told before the date, and again if the review is missed.

When a project closes, each open risk is either finally accepted or **handed over** to another Active project. The receiving project accepts it by naming a responsible person and a review date. A risk's details then say "Handed over from …" or "Handed over to …".

> **Kainow says:** "Accepting a risk needs a responsible person and a review date."\
> **Why:** an accepted risk must still be looked at again. The form marks the review date as required; choose a responsible person too.

> **Kainow says:** "Only the Owner or a Sponsor can accept a risk."

> **Kainow says:** "Only the Owner or a Sponsor can reverse an acceptance."

> **Kainow says:** "A risk moves to Mitigating only from Open."

> **Kainow says:** "Records change only while the project is Active."

## Related

[Proposals and authorising](08-proposals-and-authorising.md) · [Changing approved work](09-changing-approved-work.md) · [A project's life](19-project-lifecycle.md)
