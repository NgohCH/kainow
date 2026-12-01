# Newcomer test protocol (v0.1)

How to observe a newcomer using Kainow for the first time, and what to record (design section 5.6; O16; User Journeys sections 4, 6 and 10). The results go into `docs/release/newcomer-<date>.md` and rows R-50 to R-55 of `docs/release/v0.1-acceptance.md`.

**v0.1 has one newcomer and one reference reviewer.** O16 requires at least five newcomers. Every result from this protocol is therefore recorded as **Partly assessed** (D127), with the figures as measured. Nothing from it is recorded Passed in v0.1.

## Roles

- **Newcomer**: someone who has not used Kainow, its user guide or its screens before. Not a builder, not the Product Owner.
- **Reviewer**: the reference reviewer, for the review-time measurement (journey 3). Also new to the review screen, if possible; say in the record whether they had seen it.
- **Observer**: the person running the session and filling in the record sheet (the Product Owner, or Claude watching a shared screen with the Product Owner present). The observer does not help (see "No coaching").

## Before the session

- An installation at `v0.1.0-rc.1` or later, reachable by the newcomer. For journeys 2 and 3, a **prepared project**: the newcomer's accounts invited and accepted, the project Active, AI set up with a working connection, one task assigned to the member account, one discussion thread with a message. User Journeys section 6: the first useful loop is timed in a prepared project, and the preparation is disclosed in the results.
- For journey 1, a clean VM (or the newcomer's own), with nothing installed but the operating system.
- For journey 3, a synthetic meeting note from `tests/extraction/inputs/synthetic/` (never a real meeting), chosen in advance and named in the record, with its item count and size band.
- A stopwatch or clock with seconds. Screen recording only if the newcomer agrees to it separately (consent, below).
- The record sheet below, printed or open, one copy per journey.

## Consent

Read this to the newcomer (or give it to them to read) before anything starts, and record their answer, the date and time:

> We are testing Kainow, not you. We would like to watch you use it for the first time, to find where it is hard to use. We will note what you do, how long each step takes, where you get stuck and any questions you ask. We will not record your name in the results: you will be "Newcomer 1". Nothing you type will be real work: the notes are made up, and the accounts are test accounts.
>
> We will not help you while you work, because we want to see where Kainow itself is unclear. If you are stuck, you can ask for help; we will note that we helped and then help you. You can stop at any time, without giving a reason, and you can ask us to delete what we wrote about you.
>
> [If screen recording is wanted] We would also like to record your screen, only to check our timings. The recording is kept by the Product Owner, not published, and deleted once the results are written. You can say no to the recording and still take part.
>
> Do you agree to take part? [And to the screen recording?]

Record: "Consent given: yes / no. Screen recording: yes / no. Date and time." Without a yes, do not start.

## No coaching

The observer does not explain, hint, point, or answer "is this right?". The newcomer may use only what Kainow and INSTALL.md (journey 1) or Kainow alone (journeys 2 and 3) show them. Silence is fine; if they think aloud, let them.

**What counts as assistance** (each one is recorded, with the step and the time it happened):

- any answer to a question about how to do something, where something is, or whether something worked;
- pointing at the screen, or naming a button, tab, menu or section;
- confirming or correcting a choice ("yes, that one", "not there");
- giving a value they could not find (a code, a link, a password, a command);
- fixing something for them (typing, clicking, editing a file);
- telling them a step is finished, or that they can move on;
- any hint by tone or gesture the observer notices they gave.

**Not assistance:** reading the consent and the task cards below; saying "please carry on" or "take your time"; answering a question that is not about using Kainow (for example where the toilet is); stopping the session when the newcomer asks.

**When the newcomer asks for help or has been stuck for 5 minutes on one step**, the observer asks "Would you like help?" and helps only after a yes, recording the assistance. A step with any assistance is not "unaided", and a first useful loop with any assistance does not count against the five-minute aim as unaided.

## Task cards

Give the newcomer one card at a time. The card says what to achieve, not how.

### Journey 1: Installer

> Install Kainow on this computer using `INSTALL.md` from the release, and take it all the way to going live: the **Go-live checklist** in Kainow shows as closed. Use the test settings we give you for email, Microsoft sign-in and storage.

Steps to time (each from the moment they start it to when its check passes): Where to install (VM preparation), Get the code and verify the release, settings file, build and start, first Administrator and sign-in, set up your organisation, protected key, backups and the restore drill, updater settings, Microsoft sign-in, email, first project, go-live checklist closed.

Ends when: the checklist shows closed. Also record each INSTALL.md place that was wrong, unclear or missing a step: these become fixes (runbook Task 13).

### Journey 2: Member

> You are a member of the project "Example project". Find the task that is assigned to you and complete it. Then reply to the discussion in the project.

Ends when: the task shows Completed and the reply is posted.

### Journey 3: Management and review

> You lead the project "Example project". Add the meeting note we give you, ask Kainow to find the decisions and actions in it, and then review what it proposes: authorise the ones that are right, with an owner and a due date for each action, and reject the rest. Then show us who is responsible for what.

Ends when: every proposal has been authorised or rejected, and the newcomer shows the authorised responsibilities (the project's Work tab or the task list). This is the **first useful loop** (UJ-01).

**Reviewer time.** After journey 3, the reviewer reviews a second run of a note of a different size band (if available) on their own, timed the same way. Record the size band and item count with each review time.

## Timing boundaries (User Journeys section 6)

| Measure | Start | Finish |
| --- | --- | --- |
| Generation | The newcomer submits the note for processing. | The complete proposal set is shown for review, or a clear failure. |
| Active human review | The reviewer begins inspecting the proposals. | The last authorise or reject decision. Interruptions and system waits recorded apart. |
| First useful loop | The newcomer begins supplying the note, in the prepared project. | The newcomer can see the resulting authorised responsibilities. Includes system waits and navigation. |

Sign-in, invitation and project setup are recorded as separate results (journey 1 and the preparation), never inside the first useful loop.

## Record sheet

One sheet per journey. Copy it into `docs/release/newcomer-<date>.md`.

**Session:** date ______ · installation version ______ · device and browser ______ · network ______ · newcomer: Newcomer 1 · observer ______ · consent: yes / no · recording: yes / no · prepared project described: ______

**Journey:** 1 Installer / 2 Member / 3 Management and review

| Step | Start (hh:mm:ss) | End (hh:mm:ss) | Duration | Completed? (yes / no / abandoned) | Errors (what happened, what the screen said) | Assistance (what was given, at what time) | Observations (hesitations, misunderstandings, what they said) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |

**Journey 3 only:**

| Measure | Value |
| --- | --- |
| Note used (input id), words, expected items, size band (under 5 / 5–20 / 21–40) | |
| Generation time | |
| Proposals shown | |
| Active review time (User Journeys section 6: from starting to inspect the generated set to the last decision); interruptions and waits recorded apart | |
| Active review time for the proposal set, with the set's proposal count and size band, against about two minutes | |
| Corrections made before authorising (owner, date, wording, type) | |
| Proposals authorised / rejected / left | |
| Errors the reviewer caught; errors that were authorised anyway | |
| Did they tell proposals from authorised records? (observed, with the moment) | |
| **First useful loop time** | |
| Against the aim of under five minutes, unaided | met / missed by ___ / not unaided (assistance at ___) |

**Reviewer time (the reference reviewer):**

| Run (input id, size band, proposals in the set) | Active review time for the set | Against about two minutes for the set | Interruptions and system waits (apart) | Corrections | Notes |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

Review time is always measured **per proposal set**, as User Journeys section 6 defines active human review, and reported with the set's proposal count and size band; it is never divided into a per-proposal figure for comparison with the aim.

**After the session:** what the newcomer said was easiest and hardest (in their words, without names); anything they asked to be deleted (and confirmation it was).

## Reporting

- Report every attempt, including failed and abandoned ones; never only the best one.
- State each aim and the measured result beside it: first useful loop under five minutes unaided; generation about one minute; review about two minutes, by size band (a 5-item review is not a 40-item review). A miss is reported with its conditions, not averaged away.
- Disclose the preparation (prepared project, accounts, AI already set up) and the single newcomer.
- Each status is **Partly assessed** in v0.1, with the evidence link to `newcomer-<date>.md`.
