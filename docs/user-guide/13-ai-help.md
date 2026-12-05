# AI help: asking questions, drafts, feedback and spending

*Asking and drafting: anyone with a role in the project, while it is Draft, Planned or Active; Audit and Oversight holders may ask privately. Reviewing shared AI output: the Project Manager and Deputies. The AI tab: the Project Manager, Deputies, the Owner, Sponsors and Administrators.*

## What this is for

Besides proposing records from notes, Kainow's AI can:

- **answer questions** about the project, from what you are allowed to read;
- **draft reports**: a status report, a decisions and actions log, a risk summary, a specification, or a free-form draft.

Everything the AI writes is labelled as AI output and is never official until a person approves it. Every AI request counts against spending limits.

AI that reads notes and discussions to propose records is covered in [Proposals and authorising](08-proposals-and-authorising.md), [Notes and minutes](11-notes-and-minutes.md) and [Discussion and meetings](12-discussion-and-meetings.md).

## Asking a question

1. On any project page, choose **Ask about this project** at the top. A panel opens: "Answers use only what you can read in this project. Each one is AI output: check the sources."
2. Type **Your question** (up to 500 characters; do not paste passwords or keys) and choose **Ask**.
3. The question shows "Waiting to start", then "Looking through the project", then the answer, labelled "AI answer — check the sources".

How Kainow answers:

- Kainow first searches the project itself, using only passages you may read: records, current notes and minutes, discussion messages you can see, and approved summaries. The AI writes its answer only from those passages.
- **Sources used** lists every passage. Each is marked "(cited in the answer)" or "(looked at, not cited)" and links to where it came from. A marker such as [P1] in the answer jumps to its source.
- If nothing matches, Kainow says "Nothing in this project matched your question" and shows what it searched for. No AI request is made, and nothing is charged.

**Your questions are private.** Only you see them; not even the Project Manager does.

Each time an answer is shown, Kainow checks that you can still read every passage it used. If not, the answer reads "This answer used information you can no longer read". If a passage the answer used is later deleted, hidden or restricted, the private answer is withdrawn and disappears, question and all.

### Sharing an answer into a thread

Under an answer, choose a thread or meeting in **Share into**, then choose **Share**. Only the person who asked can share, and only into an open thread.

Kainow shares only if everyone in that thread may read every passage the answer used. If someone may not, it says "This answer used information some people in this thread cannot read." and offers **Re-answer for this thread**. That asks again using only what the whole thread may read, and shares the new answer once it is ready.

In the thread, a shared answer has a dashed outline and the "AI answer" tag. A Project Manager or Deputy may **Hide** it, with a reason. Then only they and the person who asked see its content; others see who hid it and why. If something it used is later removed, a shared answer is held for review (see below).

## Drafts

The **Drafts** tab holds reports and specifications written by the AI: "Each one is an AI draft, not approved."

**To request one:**

1. Choose **New draft**.
2. Pick the **Kind of draft**:

   | Kind | Sections |
   | --- | --- |
   | **Status report** | Summary, Progress, Overdue and blocked, Due in the next 14 days, Recent decisions, Open questions, Significant risks |
   | **Decisions and actions log** | Decisions, Actions |
   | **Risk summary** | Open risks, Review dates, Changes in the period |
   | **Specification** | Purpose, Scope, Requirements, Constraints, Open questions, Decisions referenced |
   | **Free-form** | One section, from your brief |

3. Add a **Title** (required for free-form).
4. Set a **Period**. It starts as the last 14 days for the first three kinds.
5. For a specification or free-form draft, add a **Brief** and **Choose 1 to 10 sources or threads**.
6. Choose **Draft it**.

Facts from records, such as names, dates and statuses, are written by Kainow itself. The AI writes only the narrative around them, citing its sources. An empty section reads "Nothing to report."

**Working with a draft:**

- **Versions**: every version is kept. AI versions are tagged "AI draft — not approved". A version a person edited reads "Edited by …".
- **Edit**: change the newest version's text (Markdown) and **Save as a new version**.
- **Regenerate**: make a fresh AI version. Only the person who requested the draft can do this, and a new AI version does not include people's edits.
- **Compare versions**: shows the lines added and removed between two versions.
- **Download Markdown**.
- **Share** or **Unshare**: a draft is private to the person who requested it until shared. Shared, it is visible to everyone who may read the project's content and every source the draft used.
- **Submit as output**: start an output from it. See [Outputs and exports](17-outputs-and-exports.md).

Who can change a draft: the person who requested it; and the Project Manager or a Deputy once it is shared.

## Assist review

The Project Manager, Deputies, the Owner and Sponsors see an **Assist review** tab.

- **Answers and drafts to review** (Project Manager and Deputies). These are shared answers and drafts that used something since removed: hidden, deleted, restricted, held for a suspected secret, and so on. Until someone decides, only the Project Manager and Deputies see them. **Clear** shows the item again; each person still sees only what they may read. **Withdraw** hides it for good, and the record is kept. Both ask for a reason.
- **Summaries to review** (Project Manager, Owner and Sponsors). Shareable summaries of restricted material that wait for approval, or whose access needs checking. See [Notes and minutes](11-notes-and-minutes.md).

## Feedback on AI output

Wherever the AI wrote something, there is a way to flag it:

- **Give feedback on this AI answer**;
- **Give feedback on this draft**;
- **Give feedback on version …** for AI-drafted minutes;
- **Report a problem with this analysis**;
- **Flag this proposal**.

**Give feedback on this draft** shows only on a version the AI wrote. A version a person edited has no such button, because feedback is only for what the AI wrote.

Choose **What was wrong?** (**Incorrect**, **Missed item**, **Misleading** or **Other**), write a **Correction note**, and **Send feedback**. "The Project Manager sees it. It does not change this output, train a model or change a setting."

The **Feedback** tab lists feedback with its status: **Open**, **Reviewed** or **Closed**. The Project Manager and Deputies see all of it; others see only their own. The Project Manager and Deputies move items along (**Mark as reviewed**, **Close**, **Reopen**, each with a note). They can **Escalate to Administrator** when the problem is with the AI setup or the provider. The Administrator receives only the note, the project, the category, the model and the run.

Only AI output can be flagged. A draft version a person edited still shows the button, but Kainow then refuses: "Only AI output can be flagged; this version was written by a person."

## The project's AI tab

The **AI** tab shows how the project uses AI. Three boxes:

- **Connections**: "Each connection is one approved model with one of this project's own keys. AI requests try them in this order and move on to the next when one is unavailable."
  - Each has a **State**: **Ready**, **Unchecked**, **Key rejected**, **Disabled**, **Model withdrawn**, **Waiting for the protected key**, or **Key unreadable — enter it again**.
  - **Add a connection**: choose an approved model, give a **Label** and the **API key**, and a **Reason**. The key is checked at once, stored encrypted, and never shown again.
  - Rows have **Move up** / **Move down** (the order), **Replace key**, **Check key**, **Disable** and **Enable**. A connection cannot be deleted, only disabled.
- **Limits**: the project's **Monthly limit in MYR**, an optional **Daily limit**, an optional **Limit for each person in this project, per month**, and the attempts and wait per request. A project may only lower the last two below the organisation's values. "Blank or zero means no allowance, never unlimited." A project with no limits saved has no AI allowance.
- **Usage**: this month's and today's confirmed, uncertain and reserved amounts, by person, by kind of work and by connection. Counts and amounts only, never a prompt or answer. Usage is visible to the Project Manager, the Owner and Sponsors, but not to Deputies.

**Who can change connections and limits:** an Enterprise Administrator; and the Project Manager, the Owner or a Sponsor, if the Administrator allows projects to (two separate switches). For everyone, Administrators included, changes are possible only while the project is Draft, Planned or Active. **Disable** works in any state.

## Spending: why AI may say "Blocked"

Every AI request reserves a cautious estimate of its cost before it runs. It must fit every limit that applies:

- the organisation's monthly limit, and its daily and per-person limits if set;
- the project's monthly limit, and its daily and per-person limits if set.

Months and days start at midnight UTC+8. If an outcome is unknown, for example after a timeout, the estimate stays counted until the real cost is known.

Inside a project, the top bar shows a meter:

- for the Project Manager, Owner and Sponsors: "This project's AI allowance left this month: MYR … of MYR …";
- for others with a personal limit: "Your AI allowance left in this project this month: …".

**My AI use** (side menu) shows your own use by project.

When a request cannot run, Kainow says why, after "Blocked — " or "AI answer unavailable: ". For example:

- "there is no AI allowance";
- "the project has no AI allowance";
- "not enough of the project AI allowance is left";
- "you have no personal AI allowance in this project";
- "AI is not set up for this project";
- "no AI connection in this project can be used for this right now".

Where you may manage the project's connections, a link reads "Open Settings › AI to set up connections and limits."

## Rules you will meet

> **Kainow says:** "Only people in the project can ask the AI, and not while the project is Deferred or Closed."

> **Kainow says:** "A question must be 1 to 500 characters."

> **Kainow says:** "This answer used information some people in this thread cannot read."\
> **What to do:** choose **Re-answer for this thread**.

> **Kainow says:** "Only the person who requested this draft can regenerate it."

> **Kainow says:** "This draft is waiting for review."

> **Kainow says:** "The Administrator has not allowed projects to manage their own AI connections."

> **Kainow says:** "The Administrator has not allowed projects to set their own AI limits."

> **Kainow says:** "The Administrator's ceiling for a project's monthly AI limit is MYR …"

> **Kainow says:** "AI keys cannot be saved until the protected key is installed. See INSTALL.md."\
> **Who can help:** an Enterprise Administrator; the server needs its protected key.

## Related

[Proposals and authorising](08-proposals-and-authorising.md) · [Discussion and meetings](12-discussion-and-meetings.md) · [For Enterprise Administrators](24-administrators.md)
