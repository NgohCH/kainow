# Discussion and meetings

*Reading: anyone with a role in the project, or an Audit or Oversight grant. Posting: anyone with a role, while the project is Draft, Planned or Active. Moderating: the Project Manager and Deputies. Publishing minutes: the Project Manager, Deputies, the Owner and Sponsors.*

## What this is for

The **Discussion** tab is the project's shared conversation. It has two kinds of thread:

- a **discussion**, for talking something through, always open to the whole project;
- a **meeting**, typed as it happens, from which the AI drafts **minutes**. A meeting can be Restricted.

Kainow's AI also reads discussions, after a quiet spell, and proposes tasks, decisions, questions and risks from them.

![The Discussion tab with a thread, its messages and the analysis status line](images/discussion.png)

## Threads

**To start one:** choose **New thread**, give a **Title**, then choose **Start thread**. "Everyone in the project can read and write in a thread."

**To write:** type in **Write a message** (plain text, up to 10,000 characters; do not paste passwords or keys) and choose **Post**. To reply to a particular message, choose **Reply** on it.

Messages from people have a solid outline and their name. AI answers shared into the thread have a dashed outline and the ✦ AI answer label. Draft minutes have a thicker dashed outline and a ▤ label.

| Button | Who |
| --- | --- |
| **Edit** | The author, on their own message. Earlier versions are kept, and the message shows "edited". |
| **Delete** | The author, on their own message; the Project Manager or a Deputy, on anyone's. A reason is needed. |
| **Hide** / **Unhide** | The Project Manager or a Deputy. A reason is needed. Readers see "Hidden by …: …"; the author still sees their text. |
| **Restore** | The Project Manager or a Deputy, for a deleted message. |

Hiding or deleting a message also affects AI output built on it. Private AI answers that used it are withdrawn; shared answers and drafts go to review.

## Mentioning someone

To call someone into a discussion or a meeting, mention them in your message.

1. In **Write a message** (or while editing your message), type **@**.
2. A list opens with the people who can read this thread: everyone in the project for a Project-wide thread, or the people a Restricted meeting names plus the Project Manager, Deputies, Owner and Sponsors. Keep typing to narrow it.
3. Choose a name with the mouse, or with **↑** and **↓** and then **Enter** (or **Tab**). **Escape** closes the list and leaves what you typed.

The name then shows in the message as **@** and the person's name. An external partner's name carries their label, for example "@Jane Tan · External Partner · partnerco.example".

When you post, each person you mentioned gets a notice in their bell, "<your name> mentioned you in '<thread title>'", which opens your message. It also goes in their notice emails, as their email preferences say (see [Reminders, notifications and emails](21-reminders-and-emails.md)).

- **A mention never lets anyone read more.** You can only mention people who can already read the thread. To bring someone else in, a Project Manager, Deputy, Owner or Sponsor adds them to the meeting's audience first.
- **Editing** your message tells only the people you have newly mentioned. Nobody is told twice about the same message.
- **Hiding or deleting** a message sends nothing more about it. An email not yet sent is dropped.
- At most 20 people in one message. Mentioning yourself sends nothing.
- Typing @ in the middle of a word, such as an email address, does not open the list. A plain "@name" that you didn't choose from the list is just text and tells nobody.
- Mentions work in discussion and meeting messages only, not in notes, minutes, task descriptions or proposals. There is no @everyone.

## Meetings

1. Choose **Start meeting**.
2. Give a **Title** and the **Meeting date** (today by default).
3. Choose **Who can read**:
   - **Project-wide**;
   - **Restricted**: the Project Manager, Deputies, Owner and Sponsors, plus the people you name. Only the Project Manager, a Deputy, the Owner or a Sponsor can start a Restricted meeting.
4. Choose **Start meeting**.

During the meeting:

- People type in it like a thread.
- The **Meeting** box records who is **Present**.
- **End meeting** closes it for good: no more messages, edits or changes to who was present, and a final draft of the minutes is requested. The person who started the meeting can end it, and so can the Project Manager, a Deputy, the Owner or a Sponsor.

A meeting and its published minutes share one audience. The Project Manager, the Owner or a Sponsor can change it under **Who can read this** (see [Notes and minutes](11-notes-and-minutes.md)).

### Minutes

The **Draft minutes** box under a meeting holds the minutes as they are drafted:

- **Draft minutes** asks the AI for a draft from the messages so far. The AI also drafts automatically after a quiet spell, and once more when the meeting ends.
- Every draft is labelled "AI draft — not official minutes". Each version says which messages it covers. **Compare version …** shows what changed between two versions.
- **Edit** (or **Write minutes**) lets the meeting's starter, the Project Manager, a Deputy, the Owner or a Sponsor change the text and **Save as a new version**. Once a person has edited the minutes, automatic drafts stop. A new AI draft would not include people's edits.
- **Publish** (the Project Manager, a Deputy, the Owner or a Sponsor) makes the chosen version the official minutes. They become a note of kind "Minutes — from meeting", with the meeting's audience. If automatic analysis is on, the AI then reads them for proposals.
- **Submit for publication**: the meeting's starter, if they cannot publish, sends the minutes to a reviewer instead.

## Automatic analysis and its status line

At the top of every thread and meeting, a status line says what the AI is doing:

| Status | Means |
| --- | --- |
| "Up to date — last analysed …" | Nothing new to read. |
| "Analysis at … if no new messages" | Waiting for a quiet spell. |
| "Limit reached — next eligible …" | Already analysed twice in the last 20 minutes. |
| "Queued" / "Running" | Under way. |
| "Paused — …" | For example the project is Deferred, a person edited the minutes, or analysis is off for the project. |
| "Blocked — …" | For example no AI allowance, or AI is not set up for this project. |
| "Blocked: AI spending is not set up." | The organisation's AI spending settings have not been approved yet, so no analysis can run. |

Under it, Kainow states the rule in force: "Automatic analysis: after 5 minutes without new messages; maximum 2 analyses per thread in any rolling 20 minutes."

- The quiet period is 5 minutes by default. An Administrator can set 5 to 30 minutes, and can let projects choose their own.
- The limit of two analyses in 20 minutes is fixed.
- Automatic analysis is on by default once the project's AI is set up.

On a discussion, anyone who can post can also ask:

- **Analyse now**;
- **Analyse selected messages** (tick up to 50);
- **Analyse again anyway**, after Kainow warns that nothing is new.

Meetings have no analyse buttons; they have **Draft minutes**. Proposals from discussions appear on the **Proposals** tab like any others, each pointing at the message it came from.

## Rules you will meet

> **Kainow says:** "Only people in the project can post, and not while the project is Deferred or Closed."

> **Kainow says:** "Not posted: this looks like it contains … Remove it and post again."

> **Kainow says:** "This meeting has ended."

> **Kainow says:** "Only the Project Manager or a Deputy can hide or delete messages written by others, and not while the project is Deferred or Closed."

> **Kainow says:** "Only the Project Manager, a Deputy, the Owner or a Sponsor can start a Restricted meeting, and not while the project is Deferred or Closed."

> **Kainow says:** "The audience of a discussion cannot be changed. Only a meeting and its minutes can have theirs changed."

> **Kainow says:** "No new messages since the last analysis; analysing again may repeat earlier proposals."

> **Kainow says:** "Only the person who started the meeting can submit its minutes."

> **Kainow says:** "<name> can't see this thread. Add them to its audience first, or remove the mention."

> **Kainow says:** "A message can mention at most 20 people."

## Related

[Notes and minutes](11-notes-and-minutes.md) · [AI help](13-ai-help.md) · [Proposals and authorising](08-proposals-and-authorising.md)
