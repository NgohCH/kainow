# Notes and minutes

*Adding notes and having the AI read them: the Project Manager, Deputies, the Owner and Sponsors. Submitting notes for review: Members. Changing who can read a note: the Project Manager, the Owner or a Sponsor. Everyone in a note's audience can read it.*

## What this is for

The **Notes** tab keeps the project's meeting notes and minutes. These are the sources the AI reads to propose tasks, decisions, questions and risks. Notes are versioned: a change makes a new version, and every proposal points at the exact version and passage it came from.

Each note has an audience:

- **Project-wide**: everyone in the project can read it. This is the default.
- **Restricted** (shown as "Source restricted"): only the Project Manager, Deputies, the Owner, Sponsors and the people named can read it.

![The Notes tab: each note with its kind, its audience and when it last changed](images/notes.png)

Each row shows the title, its kind and audience, and when it last changed. The kinds are:

- **Notes**;
- **Submitted notes**;
- **Minutes — from meeting**;
- **Shareable summary**;
- **Evidence — uploaded for a task**.

## Adding notes

*Project Manager, Deputy, Owner or Sponsor; while the project is Draft, Planned or Active.*

1. Choose **Add notes**, at the top of any project page or on the Notes tab.
2. Choose **Paste text** (give a **Title** and paste the **Meeting notes**), or **Upload a file**.
   - Accepted files: text, Markdown, Word or a PDF with selectable text, up to 10 MB.
   - Scanned PDFs are not supported.
   - The project's Settings may switch some formats off.
3. Choose **Add notes**. The note's page opens.

Notes added this way are **Project-wide**. The AI does not read them by itself. Choose **Find decisions and actions** when you want proposals (see below).

## Submitting notes (Members)

A Member uses **Submit notes** instead. The form is the same, plus **Audience you suggest** (**Project-wide** or **Restricted**).

"Submitted notes are seen only by you and the Project Manager, Deputies, Owner and Sponsors until one of them publishes them or returns them with a reason."

A reviewer opens the submission from **Reviews** and chooses either:

- **Publish**, choosing the audience; or
- **Return with a reason**. The person who submitted it sees the reason, can **Add a new version**, and it goes back for review.

Once published, the AI reads it automatically if automatic analysis is on for the project.

## The note's page

- The note's kind and history, for example who drafted, edited and published minutes.
- **Version 1**, **Version 2** and so on. Each says how it was added (pasted, uploaded as a file, or published from meeting minutes) and when.
- **Download the original file**, for uploads.
- **Add a new version**: the old version is kept, and proposals keep pointing at the version they came from. Kainow refuses a version identical to the last one.
- **Who can read this**: the audience, and **Change who can read** (see below).
- **Proposals from this version**: **Find decisions and actions**, or **Run again**.
- **Delete** and **Report a suspected secret**.

## Having the AI find proposals

*Project Manager, Deputy, Owner or Sponsor.*

Under **Proposals from this version**, choose **Find decisions and actions**. "Kainow sends this version to an AI model, then shows each proposal beside the passage it quoted. Nothing is saved as approved until you approve it."

The run shows "Waiting to start", then "Reading the notes", then "Ready to review", with how many proposals it found. Choose **Review** to open the review screen (see [Proposals and authorising](08-proposals-and-authorising.md)). That screen is also where the meeting date is given, so dates like "by 12 December" can be worked out.

If the run cannot go ahead, it says why. For example:

- "Blocked — AI is not set up for this project", or another spending reason (see [AI help](13-ai-help.md));
- "Not sent to the AI: the notes appear to contain … Remove it and upload the notes as a new version.";
- "Held — suspected credential, under review".

Members and grant holders also see the button, but Kainow refuses them.

## Who can read a note

**Change who can read** is for the Project Manager, the Owner or a Sponsor, while the project is open. A Deputy cannot change it.

1. Choose **Project-wide**, or **Restricted** and tick the **People who can also read**.
2. Choose **See who gains and loses access**. Kainow lists both.
3. Give a **Reason** and choose **Confirm change**.

Changing the audience does not take back anything people have already read, downloaded or received. People who join the project later can read every Project-wide note, earlier ones included.

### Shareable summaries of restricted notes

A Restricted note, or a Restricted meeting, may hold something others need to know. The Project Manager, a Deputy, the Owner or a Sponsor can ask the AI for a summary that can be shared more widely:

1. Choose **Draft shareable summary**.
2. Say **Who is the summary for?**, and list anything to **Leave out**.
3. Choose **Draft the summary**.

Kainow always leaves out personal matters about named people, prices, amounts, contract terms and credentials. It marks any leave-out phrase or name still in the draft. Each mark must be removed by editing, or ticked **Intended**.

The Project Manager, the Owner or a Sponsor then chooses **Approve for sharing**. Kainow first shows exactly who gains access. The approved summary becomes a note labelled "Shareable summary", "Summary approved for sharing". The original's own audience never widens.

If the original's audience is later narrowed, or the original (or a message in a summarised meeting) is deleted or hidden, the summary shows **Access review required**. The Project Manager, the Owner or a Sponsor then confirms or withdraws it, on the **Assist review** tab.

## Deleting and restoring a note

The Project Manager, the Owner or a Sponsor can **Delete** a note, with a reason. Nothing is erased: the note is hidden, kept out of search and of any further AI processing, and can be restored. Records that came from it stay, and keep their history.

To restore it, go to the project's **Overview**, then **History**, then **Deletions and restorations**, and choose **Restore**. Kainow first lists who will be able to see it again. "Restored. Nothing was started, sent or changed because of it."

## Rules you will meet

> **Kainow says:** "Only the Project Manager, a Deputy, the Owner or a Sponsor can add notes or run extraction, and not while the project is Deferred or Closed."\
> **What to do:** as a Member, use **Submit notes**.

> **Kainow says:** "No selectable text was found in this PDF. Scanned PDFs are not supported yet; use a PDF with selectable text."

> **Kainow says:** "This project does not accept … files. A PM, Owner or Sponsor can change this in Project settings › Outputs."

> **Kainow says:** "This text is identical to the latest version, so no new version was made"

> **Kainow says:** "A submission is analysed only after a reviewer publishes it."

> **Kainow says:** "An extraction of this version is already queued or running"

> **Kainow says:** "Only the Project Manager, Owner or a Sponsor can change who may read this, and not while the project is Deferred or Closed."

> **Kainow says:** "Every marked phrase or name must be removed by editing or ticked Intended before this version can be approved."

## Related

[Discussion and meetings](12-discussion-and-meetings.md) · [Proposals and authorising](08-proposals-and-authorising.md) · [AI help](13-ai-help.md)
