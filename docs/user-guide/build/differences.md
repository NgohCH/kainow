# Where the app and the documents differ

This list is for the Product Owner, not part of the guide. The guide follows the app. For each point, decide whether the app or the documents should change. The documents are the Product Summary (PS), the Permission Matrix (PMx) and the Consolidated Specification (CS). File references are to `app/`.

## Sign-in and sessions

1. **No idle timeout and no warning before the session ends.** CS §4 and D67 ask for a 30-minute idle timeout, a 12-hour maximum, a warning first, and drafts kept. The app has only the fixed 12-hour session. When it ends, actions show a bare "Unauthorized" and nothing takes the person back to sign-in until they reload (`src/auth/auth.guard.ts:66`). The guide tells people to reload and sign in again.
2. **Sign-in settings are fixed in code.** These are the code's 10 minutes, the 5 attempts, the 30-minute lockout and the 12-hour session. CS §13 gives the Administrator authority over them, but there is no screen or setting (`src/config.ts:46-52`). The guide says they are fixed in this version.
3. **The hub's "Access and records" box promises "Sign-in, sessions…"**, but its page has no sign-in or session settings. Its "Approvals" box mentions "how long approvals wait", and no such setting exists. Its "Resources and finance" box mentions "rates", and no such setting exists either (`web/ui/settings.ts`).
4. **Lockout is never stated.** After five wrong codes the account locks for 30 minutes, but the screen keeps saying "Invalid or expired code". It also says "a code is on its way" when none is sent. This is deliberate (it hides who has an account), and the guide explains it.

## Invitations and roles

5. **Invitation validity.** PS §5 says seven days. The app makes it a setting (7 by default, 1–30), yet the confirmation after inviting always says "It expires in seven days" (`web/views/ProjectPage.tsx:1163`).
6. **Revoking invitations.** PS and PMx say the Project Manager revokes them. In the app, any manager of the invited role can revoke any unanswered invitation, in any project state.
7. **The missing-role flag** blocks approvals only while the project is Active (PS §4 does not limit it).
8. **The seven-person count** includes people whose role has not started yet. It excludes Audit and Oversight holders.
9. **Delegated closure.** The Project Manager may close the project when an Owner or Sponsor allows it (decided in D72). The Permission Matrix still lists Owner or Sponsor only.
10. **Planned → Active** is open to the Owner and Sponsors as well as the Project Manager. PS §7 says Project Managers manage these moves.

## Tasks and approvals

11. **The keyboard hint on the review screen says "a approves".** The **a** key actually opens the Authorise form; it approves nothing by itself. The **r** key rejects at once, without asking for a reason (`web/views/Review.tsx`). The guide describes what the keys do.
12. **Any assignee moves their own task**, not only Members (PS §4 says "Member — may mark their own tasks complete").
13. **Several buttons are shown to people the server then refuses.** These are the proposal buttons outside Active and for Members who are not the assignee, and the evidence buttons for Members who are not the assignee. **New project** is shown to everyone.
14. **Deadline review.** The Owner or Sponsor approves each new date from the Work tab or from Reviews. "Approve all" is on the Deadline review tab, which only the Project Manager and Deputies can open.
15. **Questions.** A Deputy may also resolve or reopen a question. Only the requester or the Project Manager may withdraw one.
16. **Risks.** Resolving a risk asks for a note only; there is no evidence attachment (CS §6 asks for evidence where available). Accepting a risk requires a review date, but the form does not mark that field as required. The refusal comes only after sending.

## Pages and screens

17. **A page you may not open shows Home**, with no message (`web/App.tsx:384`).
18. **Customise shows "Leadership card fields" to everyone**, including people without Leadership access.
19. **Colour scheme and light or dark are on My profile.** They are not in the person menu, as D128 described.
20. **Home lists current projects only.** Deferred and Closed projects are behind an "N in History" link.
21. **A Deputy's AI meter shows only their own allowance**, because only the Project Manager, Owner and Sponsors may see a project's AI usage.

## Administration

22. **The email provider is set when Kainow is installed**, not in the app (PS §13 says "configurable email providers").
23. **Fallback AI models are chosen in each project**, not by the Administrator.
24. **Analytics drill-down lists records only in projects where the Administrator also holds a role.**

## Possible product bugs noticed while taking the screenshots

25. **Reviews leaves out a person's proposal waiting for authorisation.** The page says it lists proposals, but a Member's waiting proposal did not appear in the Owner's Reviews. A waiting "Change a task" row also does not name the task.
26. **The discussion status says "Analysis at … if no new messages" while AI spending is not set up**, so the analysis can never run. It should read "Blocked — …".
27. **An overdue task on the Gantt says "Can slip 30 working days".** Slack on a task that is already late looks wrong.
28. **Leadership shows "With attention flags 0"** next to an overdue and a blocked task. This may be intended (flags are missing roles, escalation and deadline review), but it reads oddly.
29. **"Give feedback on this draft" is offered on versions a person edited.** Kainow then refuses: "Only AI output can be flagged; this version was written by a person."
30. **The "Reported." message after reporting a secret says the project's reviewers were told.** In fact only the Administrators, the author and any named holder are told at that moment.
31. **"Review a deadline" in an Owner's or Sponsor's Reviews links to the Deadline review tab, which refuses them** ("Only the Project Manager or a Deputy can prepare a deadline review."). They can approve each date from the Work tab, but never reach **Approve all**.
32. **New proposals never appear in Reviews or Needs you.** They appear only on the Proposals tab, although Reviews' heading says "Proposals, minutes, questions and deadline reviews waiting for you."
33. **Home's "Questions for me" is described as "Questions waiting for your answer" in Add to your page.** It counts questions the person asked that have been answered and wait for them to confirm (its note on Home says "Answered, waiting for you to resolve").
34. **Home's Needs you list shows the five items that have waited longest, not the most urgent.** It takes the queue in date order and groups those five by urgency, so an overdue task can be left out while older reviews are shown.
