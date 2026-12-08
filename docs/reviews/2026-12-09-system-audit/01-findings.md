# 01. Findings

Paths are under `app/web/src` unless they start with `app/src` (the server). "Reproduced" means seen in a browser on the test install on 9 December 2026; "confirmed" means read on both the web and the server side; "likely" means the code path is certain but depends on timing.

Severity: **high** = someone is misled about an approval, a refusal is hidden, a request is sent that nobody pressed, or work is lost without warning; **medium** = wrong or misleading for some people or states, or a dangerous action without a confirmation; **low** = minor, wording, or rare.

## 1. Automated checks on main 20f14a5

| Check | Result |
|---|---|
| Browser smoke test (`tests/browsers/smoke.mjs`), Chrome, 41 steps | **41/41 at desktop 1280, phone 390 and tablet 820** |
| Measurement walk with axe (`tests/uiux/measure.mjs`), 7 roles × main screens × 4 sizes | **263 states, 0 axe violations**, no sideways scroll, no failed request, none slower than 3 s, 4 repeated reads |
| Accessibility walk (`tests/a11y/audit.mjs`), fresh database, wide and narrow, light, dark and colour schemes | **708 states, 0 violations, 0 browser faults**; board edges at least 3.42:1 |

Automated rules miss most of what follows: every high finding passes them.

## 2. High (5)

### H1. A second authoriser is told "Authorised" when someone else had already authorised it, and their choices are dropped
Confirmed. `views/Review.tsx:85-94`, `views/HumanProposals.tsx:418-422`, `authoriseMany.ts:154-156`; server `app/src/changes/handlers.ts:205-206`, `app/src/records/records.service.ts:283-285`, `app/src/records/records.controller.ts:20-28`.
Owner A and Sponsor B have the same proposal open. A authorises it (assignee X, due 10 Jan); B, on a stale page, authorises it with assignee Y, due 3 Feb. The server finds the record A made and answers 200 with it (the `created: false` flag is dropped by the controller). B reads "Authorised: a task is now on the Work tab." Nothing says someone else did it first, or that Y and 3 Feb were not applied.
**Fix:** return `alreadyAuthorised: true` and say "Already authorised by <name>; your choices were not applied", with a link to the record.

### H2. A refused Authorise or Reject on Proposals from people is shown behind the side panel
Reproduced. `views/HumanProposals.tsx:139-150, 303, 398-453`; `ui/SidePanel.tsx:20` (`showModal`); `views/AuthoriseForm.tsx:189-194, 312-319`.
With the proposal rejected meanwhile, pressing Authorise in the side panel got 409 "This proposal was rejected." The message was drawn outside the dialog, 2,042 px above the view and under the modal backdrop, so it is neither seen nor announced; the panel stays open with no message.
**Fix:** show the error inside the panel (an `error` prop on AuthoriseForm and the reject form).

### H3. Deadline review: "This work was finished during the pause" also sends the "New due dates" form
Confirmed in code. `views/DeadlineReview.tsx:147, 193-196, 77-89, 213-214`.
The reconcile form sits inside the outer form, and its submit only calls `preventDefault`, so the event bubbles. A PM who has typed new dates for tasks A and B but not sent them, and then sends "finished during the pause" for task C, also sends A's and B's dates for authorisation. With no dates typed, a 400 "Choose a new date for at least one task." appears beside "Sent for authorisation."
**Fix:** move the reconcile form out of the outer form (or stop the event).

### H4. The idle warning cannot be seen or pressed while a side panel, the Go to box or the phone's person menu is open
Likely. `App.tsx:614, 740-741, 561-563`; `ui/AppShell.tsx:184-186`; `ui/SidePanel.tsx:181`; `ui/GoToBox.tsx:335`; `views/IdleWarning.tsx:224-229, 246`.
The warning is an ordinary element inside the page. A side panel opened with `showModal()` puts everything else under its backdrop and makes it inert, so the warning is hidden, cannot take focus and is not announced. While it is open, typing in the panel is not counted as activity, so the session ends and the text being written in the panel is lost.
**Fix:** make the warning its own modal `<dialog>`, outside the page body.

### H5. An Audit or Oversight request can only name someone who is already in the project
Confirmed. `views/ProjectAccessPanels.tsx:364-366, 381-392`; server `app/src/projects/grants.service.ts:79-100`.
The Person list is the project's own memberships, who already see the project; the auditor from another department, who needs the grant, is not there. The server accepts any enabled account that is not an external partner (seen working through the API on the test install). External partners are in the list but refused by the server.
**Fix:** choose from enabled organisation accounts (not external partners) through a read Owners and Sponsors may use.

## 3. Medium (23)

| # | Finding | Where | Seen | Fix |
|---|---|---|---|---|
| M1 | **Focus order on a phone's task page.** Below 900 px `.facts-panel { order: -1 }` shows Actions first, but the page order still has the description, Evidence and History first: keyboard and screen-reader users meet them before Actions (WCAG 1.3.2, 2.4.3) | `styles.css:961`; `views/TaskPage.tsx` | Reproduced (Actions drawn at 432 px, Evidence at 1,228 px, reverse in the page) | Put the facts panel first in the page on a phone (render order), not by CSS `order` |
| M2 | **"Mine" shows no tasks in the Work tab's List view** ("No task matches this filter") | `views/Work.tsx:375` (board passes `meId` at :251) | Reproduced | Pass `meId` |
| M3 | **A note typed in one task action carries into the next.** Type a Completion note, Cancel, press Unblock: "How was it resolved?" holds the Completion note | `views/Work.tsx:780-781, 833-844` (`TaskActions`) | Reproduced | Clear `note` and `override` on Cancel and when another action opens |
| M4 | **Opening "Propose a follow-up task" saves a draft even if nothing is typed**; the next follow-up (on another task) and Propose a task open with "Follow-up to “A”." | `views/ProposeTask.tsx:26-30, 42`; `proposeTask.ts` | Confirmed | Compare with the panel's own starting form; keep follow-up drafts per task |
| M5 | **A task both overdue and blocked counts twice in Needs you.** After blocking an overdue task, Home says "All 3 items that need you" and the board shows Overdue (1), Blocked (1), Due soon (1) for 2 tasks | Needs you counts (`homeItems.ts`, `app/src/dashboards/personal.service.ts`) | Reproduced | Count tasks once (or say "3 reasons, 2 tasks") |
| M6 | **Proposals from people is a 61-row list, oldest first**: the 17 already authorised come before the first of the 40 waiting; no status filter; 9,871 px at 1280 | `views/HumanProposals.tsx` | Reproduced | Waiting first (or a status filter), authorised folded |
| M7 | Approving a repeating-task change in Work's "Waiting for authorisation" leaves the Repeating tasks box stale (old rule, Change and Stop hidden until reload) and shows the request twice | `views/Work.tsx:367, 508-513, 623`; `views/RepeatingTasks.tsx:178-188, 240-252` | Confirmed | Leave `task_series` out of the top box, or reload the series |
| M8 | On the Timeline, an approval in the side panel does not refresh the Reschedule box, and the reverse | `views/Timeline.tsx:186-187, 222-232`; `views/Reschedule.tsx` | Likely | One reload counter for both |
| M9 | Deadline review "Approve all": one click approves a whole batch, no count or confirmation, identical buttons for different batches | `views/DeadlineReview.tsx:75, 91-106, 178-180` | Confirmed | Name each batch with its count; confirm |
| M10 | AI review: after a 409 caused by another reviewer the card is not refreshed and the error is at the top of the page | `views/Review.tsx:96-98, 192-193, 320, 635-651` | Confirmed | Reload the run on 409; show the refusal at the card |
| M11 | Notifications: a project's counts and "Mark this group read" cover only the 30 notices loaded; the rest stay unread | `views/Notifications.tsx:98-128, 244-249`; server page size 30 | Confirmed | Mark a project read on the server; counts from the server |
| M12 | Notifications: switching All and Mentions while a read is on its way can put All's notices under Mentions | `views/Notifications.tsx:159-185, 238-241` | Confirmed | Drop answers for a filter no longer chosen |
| M13 | Minutes: the Publish confirmation follows a newer AI draft that arrives by polling, so an unread version can be published | `views/MinutesPanel.tsx:83-84, 151-158, 291-305` | Confirmed | Keep the version number in the confirmation |
| M14 | AI page: a monthly limit of 0, or a project limit cleared, shows as healthy ("Within the limit", "No limit saved"), although the server then refuses every request | `views/AiAdmin.tsx:421-469`; `ai.ts:526-538`; server `app/src/spend/spend.service.ts:265-266` | Confirmed | Show "No allowance" in the failing style; count it under Needs attention |
| M15 | Output page and Lessons: no busy state, so a double click adds two versions (which cannot be removed) or two lessons | `views/OutputPage.tsx:349, 384, 414, 557, 598`; `views/Lessons.tsx:108, 239` | Confirmed | Disable while sending |
| M16 | Access grants: the form always sends a 30-day end and says "at most 90", but both are Administrator settings; with a 14-day maximum the default is refused | `views/ProjectAccessPanels.tsx:357, 372, 376`; server `app/src/organisation/access-settings.ts` | Confirmed | Send the limits with the project, or leave the end to the server |
| M17 | New project: a contributing department ticked before it becomes the owning department stays selected, hidden; the server refuses and nothing shows why (also in the setup guide's step 1) | `views/NewProjectForm.tsx:59, 93, 105-116` | Confirmed | Drop it from the contributing list when chosen as owner |
| M18 | Email delivery: Resend stays on a failed email after it was resent, so a second click sends it twice; the failed count keeps it | `views/Deliveries.tsx:17-28, 108-117, 172`; `deliveries.ts` | Confirmed | Read `resendOf`; show "Resent" |
| M19 | Security review: "My grants" lists everyone's grants when the reviewer is also an Administrator | `views/SecurityReview.tsx:399-431` | Confirmed | Filter by requester |
| M20 | Invitation: Decline is one click, cannot be undone, and sits beside Accept (a PM handover included) | `views/Invitation.tsx:39-55, 116-119` | Confirmed | Confirm first |
| M21 | Organisation: removing an email domain is one click, with no reason and no word on what stops (open invitations, New project, colleagues become outside) | `views/Organisation.tsx:151-168` | Confirmed | Confirm with what it affects |
| M22 | A setup or recovery link that cannot be checked for any reason (502 while the API starts, network, 429) says it is dead and to run the setup command again, which supersedes a good link | `views/Setup.tsx:17, 22-27` | Confirmed (web) | "Could not check this link" with Retry |
| M23 | Email delivery shows "✓ Set up" on the Settings overview while the provider is "Log only (nothing is sent)" | `views/SettingsHub.tsx`, settings summary | Reproduced | Show "Not sending" as needing attention |

## 4. Low (35)

| # | Finding | Where |
|---|---|---|
| L1 | On a phone, Block and the other task forms open at the very bottom, under Evidence, far from the Actions pressed | Task page (reproduced) |
| L2 | Home's Needs you: "Nothing else needs you now." directly above "All 2 items that need you" | `ui/HomeList.tsx` (reproduced) |
| L3 | A member sees the project's "40 needs review" on the Proposals tab, which they may not review | `ui/BinderTabs.tsx` (reproduced) |
| L4 | Lateness in mixed units: "Overdue 23 days" on Home, "Overdue by 17 working days" on the task | Home and task page (reproduced) |
| L5 | Confirmation wording "Block: done." / "Unblock: done." | `views/Work.tsx` (reproduced) |
| L6 | Needs you group heading read as "Overdue11 item" (count twice, no separator) | `ui/TaskGroups.tsx` (reproduced) |
| L7 | Lead's Home mixes scopes: risks "in the 8 projects you lead", overdue "in your 12 projects" (4 as Member only) | Home tiles (reproduced) |
| L8 | `#/leadership` without a grant: "Ask the project's Project Manager" — leadership access comes from the Administrator | `App.tsx` refusal line (reproduced) |
| L9 | A Sponsor's Home says "the 1 project you lead" | Home tiles (reproduced) |
| L10 | Reviews offers "Authorise several on …'s Proposals tab" when the tab will not show it (only risks and decisions waiting) | `reviews.ts:82` (reproduced) |
| L11 | Closing: if Lessons fails to load, neither the Close form nor "Continue without lessons" appears | `views/Closing.tsx:146-155` |
| L12 | Held case: "Mark more" does not reload Possible copies | `views/HeldReview.tsx:149-152, 355, 380` |
| L13 | History tab: Restore succeeds silently and focus is lost | `views/ProjectHistory.tsx:221` |
| L14 | "Approve all" (Work, Reschedule) has no busy guard; a double click can end with "0 applied … not approved" after success | `views/Work.tsx:388-397`; `views/Reschedule.tsx:83-92` |
| L15 | The archive wording says "twelve months", but the delay is a setting | `views/ProjectAccessPanels.tsx:47-51` |
| L16 | Leadership with every status unticked says "no status chosen" but lists Planned, Active and Deferred | `leadership.ts:154-188` |
| L17 | My profile's Notifications link loses its scroll once the profile loads | `views/MyProfile.tsx:38-43` |
| L18 | Quick changes to an email choice can leave the screen showing a choice the server did not keep | `views/EmailAndAway.tsx:166-178` |
| L19 | "Holidays in <year>" uses the browser's year, not UTC+8 | `views/NotificationSettings.tsx:368-369` |
| L20 | AI connections: the reason box is never cleared, so the next change records an old reason | `views/ProjectAi.tsx:169-193` |
| L21 | Text typed while a message is posting is wiped | `views/Thread.tsx:198-212` |
| L22 | Escape anywhere on the project page closes the Ask panel and loses the question | `views/AskPanel.tsx:95-103` |
| L23 | Mentions: "@jose" does not find "José", "@obrien" not "O'Brien"; two people with the same name look identical | `mentions.ts:28-31` |
| L24 | After reporting a suspected secret in a draft or an Ask answer, the text stays on screen | `views/DraftView.tsx:230`; `views/AskPanel.tsx:253` |
| L25 | One failed poll stops the SharePoint sharing poll for good | `views/OutputPage.tsx:58-84` |
| L26 | A note whose version cannot be read, or a missing version number, shows "Loading" for good | `views/NoteDetail.tsx:97-101, 136, 245` |
| L27 | Sign-in settings: saving the Microsoft details closes the box and drops a secret typed in the next form | `views/SignInSettings.tsx` |
| L28 | Update start time is checked against the browser clock, though the server judges by its own | `views/Operations.tsx:381, 388, 407` |
| L29 | An old "the test did not work" stays beside "Saved." on Sign-in settings | `views/SignInSettings.tsx`; `signInSettings.ts:49-60` |
| L30 | The name, holiday and domain forms have no double-click guard (a 409 can show after a success) | Organisation, Holidays |
| L31 | Removing a logo and retiring a department need no confirmation (both easy to undo) | Organisation, Departments |
| L32 | The code step's only way to a new code is "Use a different email" | Sign-in |
| L33 | A reply to malformed JSON is sent without the security headers the other replies carry | Server error path |
| L34 | Settings in force (project): "Action-item email schedule: Set for this project" beside "The Administrator has not allowed projects to change this" | Project Settings (reproduced) |
| L35 | The web bundle is one 1.56 MB file (431 KB compressed); Vite warns on every build | `vite` build |

## 5. Checked and found sound

- **Isolation and permissions in the screens:** every control checked is shown to the same people the server allows (records, bulk change, change requests, delete and restore, stages, sub-projects, shared items, finance, resources, contracts, Administrators, role requests, submissions, assist review). Admin pages are routed only for Administrators and the server refuses others.
- **Dates:** "today", overdue and due-soon use UTC+8 throughout and match the server; day strings are never shifted.
- **Stale answers:** the board, My tasks, Needs you, Search, Analytics, the Go to box and the Overview drop late replies; the preference saver never undoes a later save.
- **Text from people and organisations** (messages, notes, names, logos, release notes, emails) is shown as text: no raw HTML anywhere; Markdown links go only to `#/` addresses.
- **Edit conflicts (409)** on messages, minutes and drafts keep the person's text and rebase it.
- **Keys:** navigation keys are off while typing and while a dialog is open; the review screen's keys skip fields and dialogs.
- **Money and figures** come from the server as decimal strings; zero and missing budgets differ.
- **Secrets** are write-only; Reveal Original drops the text on hide.

## 6. Suggested order

1. H1, H2, H3 (governance screens that mislead or send unasked), with the private security findings.
2. H4, H5, M1 (a session lost with work in it; a grant that cannot be given; phone focus order).
3. M2, M3, M4, M5, M6 (everyday task work and counts people rely on).
4. The confirmations (M9, M20, M21) and the double-click guards (M15, L14, L30).
5. The rest by area.
