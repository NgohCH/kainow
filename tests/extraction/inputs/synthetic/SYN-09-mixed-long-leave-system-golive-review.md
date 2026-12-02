SYNTHETIC TEST INPUT. Generated for testing. No real persons, organisations or events.

Post Go-Live Review: Sistem Cuti Baharu - Meeting Notes
Tarikh: 21 Disember 2026 (Isnin)
Masa: 2.00 pm - 5.20 pm
Tempat: [Venue], Bilik Gerakan Projek, Aras 4, and online
Chair: Project Sponsor (Pengarah Sumber Manusia)
Notes: Project Coordinator

Attendees:
- Project Sponsor (Pengarah Sumber Manusia) - Chair
- Project Manager (PM)
- HR Lead (Ketua Unit Perkhidmatan, Bahagian Sumber Manusia)
- Payroll Lead (Unit Gaji)
- Service Desk Lead
- IT Security Officer
- Data Lead
- Training Coordinator
- Comms Officer
- Vendor PM (online)
- Vendor Technical Lead (online)
- Wakil Ketua-Ketua Unit (Ketua Unit Logistik)
- Project Coordinator (notes)

Apologies: Finance Analyst (input sent by e-mail, see item 7)

---

1. Opening

Chair buka meeting at 2.05 pm. Dia ucap terima kasih kepada semua team yang terlibat dengan cutover over the weekend of 5-6 December. Go-live of the new leave system happened on Monday, 7 December as planned, dan secara keseluruhan dia rasa go-live tu "successful but bumpy". Purpose meeting hari ni: review two weeks pertama selepas go-live, agree what needs to be fixed before the year-end, and decide on hypercare.

Chair also reminded semua orang that this is the first HR system yang kita deploy to all 2,300 staf sekaligus tanpa pilot, so kita expect some teething problems. Yang penting, kita kena jujur pasal apa yang tak jalan, so kita boleh fix cepat. No blame.

---

2. Go-live summary (PM)

PM bagi overview. Numbers sejak go-live (7 Dec to 20 Dec):
- 2,300 staff accounts created; 2,214 staf dah log in at least once (96%).
- 3,870 leave applications submitted through the new leave system.
- 3,412 approved, 301 pending, 157 rejected or cancelled.
- Service Desk received 486 tickets related to the new leave system. Peak was day 2, with 131 tickets in one day.
- 4 P1 incidents, 11 P2, the rest P3/P4.

Overall, PM kata adoption is good. Most staff boleh apply cuti tanpa masalah. Tapi ada beberapa isu besar yang kena settle, especially SSO login, migrated leave balances, and the payroll interface. PM nak cover each one in turn.

PM also mentioned that the cutover plan itself went mostly okay. Data migration from the old system (the legacy leave module) completed at 3.40 am on Sunday, 6 December, about two hours later than planned, because the reconciliation script ran slower on production data than in UAT. No data lost. Smoke testing was done by the HR team on Sunday afternoon.

Service Desk Lead gave the breakdown of the 486 tickets:
- Login and access problems: 171 (35%), mostly the SSO issue on mobile, plus some staff yang lupa password.
- "How do I" questions: 194 (40%), e.g. how to apply half-day leave, how to cancel an approved application, where to see balance.
- Leave balance disputes: 78 (16%), covered under item 4.
- Approval routing problems: 31 (6%), mostly applications going to the wrong Ketua Unit because the org structure data in the HR system was outdated.
- Others: 12.

On the 4 P1 incidents: two were SSO-related (login loop affecting a large number of users at the same time on day 1 and day 2), one was the payroll interface file failing to generate on the night of 9 December because of a full disk on the integration server, and one was the approval screen timing out for Ketua Unit with more than 50 staff. All four resolved. The full disk was fixed by IT infrastructure the same night, and they have set up monitoring so it won't happen again. The timeout was fixed by the vendor with a database index on 11 December.

Service Desk Lead said average time to resolve P3/P4 tickets is 1.8 days, which is okay, tapi P2 average is 3.4 days, which is too long. Most P2 tickets wait for the vendor because internal Level 2 cannot fix them.

On the approval routing problem, HR Lead explained that the org structure in the HR master data had not been updated after the restructuring in July. Her team corrected 64 reporting lines in the week after go-live. She thinks the data is now mostly correct, tapi cannot guarantee 100%. Kalau ada staf yang application dia pergi ke Ketua Unit yang salah, they should raise a ticket.

Ketua Unit Logistik, on behalf of the Ketua-Ketua Unit, said that dari sisi pengguna, the first week was "agak kelam-kabut" because ramai Ketua Unit tak tahu where to find the approval screen. By the second week it was much better.

---

3. SSO login loop

Vendor Technical Lead explained the SSO issue. Sejak go-live, about 8-10% of users kena "login loop" bila mereka access the new leave system from the mobile browser - they log in, get redirected back to the login page, and keep looping. Desktop browser okay. Root cause: session cookie setting on the identity provider side doesn't match what the new leave system expects on mobile. Vendor dah ada fix, tapi kena test dengan IT Security sebab ia involve perubahan pada cookie and session settings.

IT Security Officer said dia okay with the proposed change in principle, tapi dia nak tengok test evidence dulu before it goes to production. Dia tak nak kita loosen session security just to fix a mobile issue.

Vendor PM: Vendor Technical Lead akan deploy the SSO fix to UAT esok, and vendor will fix the SSO login loop in production by 23 December, subject to IT Security sign-off on the test results.

There was discussion about the mobile app. Original plan was to launch the mobile app for the new leave system (the native app, not the mobile browser) on 4 January. Service Desk Lead said kalau mobile browser pun ada login loop, launching the app before the SSO issue settle will only double the tickets. HR Lead agreed.

Decision: The mobile app launch is postponed and will only go ahead once the SSO login loop fix has been in production for at least one full week without new login loop tickets. No new date set yet.

IT Security Officer also brought up multi-factor authentication. Currently the new leave system uses the same MFA as e-mail, which is fine on desktop. Tapi on mobile browser, some staff get the MFA prompt twice, once for the identity provider and once inside the new leave system, and they think something is wrong. Vendor Technical Lead said that is a side effect of the same cookie issue, and should go away with the SSO fix. IT Security Officer said he'll believe it when he sees it in UAT.

Service Desk Lead asked what Service Desk should tell users with the login loop in the meantime. Vendor Technical Lead said the workaround is to use the desktop browser, or on mobile, to clear cookies and log in using the "request desktop site" option. Service Desk dah share this workaround since day 3, and it works for most people. Tapi staff yang takde akses to a computer, contohnya staf di stor dan bengkel, rely on mobile, so for them the workaround is a pain.

Ketua Unit Logistik confirmed that in his unit, about half the staff work in the stores and rarely use a computer. Some of them have been asking their supervisors to apply leave on their behalf, which is not ideal because the application then shows the supervisor as the person who applied.

Comms Officer asked sama ada dia perlu inform staff pasal mobile app postponement. Chair said ya, but keep it short and don't promise a date.

---

4. Migrated leave balances

HR Lead reported that selepas go-live, 214 staf complained their leave balance in the new leave system doesn't match what they had in the old system. Contoh: a staff had 18 days annual leave balance in the old system but the new leave system shows 13. HR team dah check a sample of 30 cases. In 22 of the 30, the old system was actually wrong (it didn't deduct leave taken in late November, after the data freeze). In the other 8, the new leave system is wrong because carry-forward from 2025 was not migrated properly.

Data Lead said the carry-forward issue affects staff who had carry-forward leave that was approved manually in 2025, outside the old system. These were recorded in a spreadsheet by HR and not in the system, so the migration didn't pick them up.

HR Lead akan semak kesemua 214 kes satu per satu and correct the balances in the new leave system where needed, sometime between 4 and 15 January 2027. Dia minta Data Lead bagi extract yang compare old and new balances for those 214 staff.

Data Lead to provide the balance comparison extract for the 214 staff to HR Lead by 30 December.

Chair asked: what about staff yang belum perasan balance dia salah? HR Lead said itu possible. Hard to say berapa ramai. Kalau balance salah and staff apply cuti based on the wrong balance, nanti ada dispute at year end. Chair said kita perlu decide sama ada nak semak semua 2,300 rekod, or only the ones with manual carry-forward. Tak decide hari ini - HR Lead tak sure how many staff had manual carry-forward in 2025, sebab the spreadsheet itself is incomplete. Should HR review all 2,300 balances, or only staff with manual carry-forward in 2025? This was left open until HR Lead knows the size of the manual carry-forward list.

Someone suggested we might send a general e-mail asking all staff to check their own balance. Comms Officer said boleh, but she's worried it will create a flood of tickets during the holiday period. Not agreed. Maybe in January.

---

5. Year-end carry-forward job

Related to item 4. Vendor Technical Lead explained that the new leave system has a scheduled job that runs at midnight on 31 December to calculate carry-forward from 2026 to 2027, based on policy (max 15 days for most grades, 20 days for some grades). The job was configured in UAT, tapi belum pernah di-test dengan data production-like, sebab UAT data masa tu small.

Payroll Lead was concerned. If the job calculates wrong, then staff will start 2027 with wrong balances, and since leave without pay is calculated from balances, gaji Januari pun boleh affected. Dia cakap this is a real risk because there's no time to fix after 31 Dec - Jan payroll cutoff is 20 January.

Vendor PM: vendor akan run the carry-forward job in UAT against a copy of production data and share the results with HR Lead by 28 December. HR Lead will check a sample of 50 staff against manual calculation.

IT Security Officer asked kalau copy of production data in UAT is okay from a data protection point of view. Vendor PM said the copy will be masked for names and IC numbers, but leave data and grades remain. IT Security Officer said okay, as long as the masking is confirmed before the copy is made. He'll check the masking script.

HR Lead explained the carry-forward policy in a bit more detail for the vendor's benefit. Staff in most grades can carry forward up to 15 days. Staff in the senior grades can carry forward up to 20 days. Separately, staff who could not take leave because of operational needs, with written approval from their Ketua Unit, can apply to carry forward more, up to 30 days, but those are approved case by case by HR and are not calculated by the system. She estimated around 60 to 80 such cases every year. The scheduled job should cap everyone at 15 or 20 days, and HR will add the extra days manually after the job runs.

Vendor Technical Lead confirmed the job is configured that way. Tapi he pointed out that if HR adds days manually after the job, the audit trail in the new leave system will show a manual adjustment for each of those staff, and that's fine, but HR needs to keep the approval letters on file. HR Lead said that's the current practice anyway.

Payroll Lead asked whether the job also forfeits leave above the cap. Vendor Technical Lead said yes, anything above the cap is forfeited automatically and shown in the staff's leave history as "lupus". Some staff will be surprised, especially those who didn't realise their balance was above the cap. Comms Officer said she had already included a reminder about forfeiture in the December newsletter.

There was also a question about who approves the carry-forward results before the job runs in production. HR Lead assumed Pengarah SM. Chair said dia okay to approve, tapi dia akan on leave from 29 Dec to 3 Jan. Chair delegated approval of the carry-forward test results to HR Lead for this year.

---

6. Payroll interface

Payroll Lead explained that the new leave system sends leave without pay (cuti tanpa gaji) and unpaid absences to the payroll system through a nightly file. Sejak go-live, the file ran successfully every night, tapi Payroll Lead found that half-day unpaid leave is being sent as a full day. So far it affects 9 staff, and Payroll has corrected them manually.

Vendor Technical Lead confirmed it's a mapping bug and they know the fix. Tapi the fix needs a change in the interface file format, and Payroll's side kena update juga. Payroll Lead said Unit Gaji can only make changes to their import after the December payroll is finalised, which is 22 December.

The risk: kalau fix tak siap before the January payroll cutoff on 20 January, staff with half-day unpaid leave in January akan kena potong gaji full day, and Payroll would have to correct each one manually again. With more staff using the new leave system in January after the holidays, the number could be much higher than 9.

Vendor PM said the vendor can deliver the interface fix to UAT by 6 January. Payroll Lead said Unit Gaji will test the interface fix end-to-end between 7 and 13 January. Kalau test pass, deploy to production before 15 January.

Payroll Lead also explained why the 20 January cutoff cannot move. The payroll calendar is fixed for the whole year and published to all staff. Bank files must go out three working days before pay day, and the payroll team needs about a week to run and check the payroll before that. If the leave data is not right by 20 January, the only option is to pay first and correct in February, which means overpayments or underpayments that have to be recovered or topped up. Last time this happened, in 2024 with the old system, it took the team two months to clear.

Vendor Technical Lead asked whether Payroll could accept a corrected file manually for January as a fallback, in case the fix is late. Payroll Lead said technically yes, but each manual correction needs two people to check, and if the number is large, that is not feasible in the January peak.

Project Manager asked whether we should freeze all other changes during that period so the interface fix tak terganggu. Discussed under item 8.

---

7. Hypercare and vendor support

PM reminded that original contract has two weeks hypercare after go-live, which ends on 18 December. Mesyuarat steering committee sebelum go-live (on 23 November) decided that hypercare will end on 31 December, with the extra two weeks covered under the existing contract's change budget.

Given the issues above, PM proposed extending hypercare further. Vendor PM said vendor is willing to extend, but will need to check with their management on cost beyond 31 December.

Service Desk Lead strongly supported extension. Dia cakap Level 2 support team (internal) belum cukup trained untuk handle issues on their own, especially the SSO and payroll-related ones. Kalau hypercare tamat 31 Dec, semua escalation akan lambat.

Decision: Hypercare is extended to 29 January 2027, replacing the end date of 31 December agreed at the steering committee on 23 November. During hypercare the vendor keeps two engineers on call during office hours and one on call after hours for P1 only.

Finance Analyst (by e-mail, read out by PM) said she has no objection in principle, tapi she wants to know whether the vendor will charge extra for the extension beyond 31 December, and how much, before she can confirm the budget. Is the hypercare extension beyond 31 December covered by the current contract, or will the vendor charge extra? No one at the meeting could answer this.

PM akan semak contract clauses on hypercare and change budget, and confirm with Vendor PM in writing, by 8 January.

Vendor PM also informed the meeting that the Vendor Technical Lead currently on the project will be leaving the vendor company at the end of January. A replacement has been identified but has not worked on the new leave system before. Kalau handover tak cukup, a lot of knowledge about our configuration will be lost, especially on SSO and payroll interface, and issues after January will take longer to resolve.

Service Desk Lead then gave more detail on the internal Level 2 team. There are four people in Level 2 for HR systems. Two of them attended the vendor's admin training in October, the other two joined the team in November and only had a half-day overview. Since go-live, Level 2 has been able to resolve password and routing issues on their own, tapi anything involving configuration, SSO or the payroll file goes to the vendor. Service Desk Lead's target is for Level 2 to handle at least 70% of tickets without the vendor by the end of hypercare. Currently it's about 45%.

Vendor PM said the vendor can run shadowing sessions where the Level 2 team sit with the vendor engineers while they fix real tickets. That's the fastest way to learn. Service Desk Lead welcomed this, tapi said she cannot release all four people at once because they also support the other HR systems. They agreed to sort out the details between themselves.

HR Lead raised one concern: if hypercare is extended, will the vendor engineers still be on site, or only remote? Vendor PM said remote by default, with one engineer on site two days a week. HR Lead said that's acceptable.

PM asked for a proper handover plan. Vendor PM akan share the handover plan for the Technical Lead replacement, including at least two weeks overlap, by 11 January.

---

8. Change freeze over the holidays

Service Desk Lead pointed out that many IT staff will be on leave between Christmas and New Year, and so will many users. She proposed a change freeze for the new leave system so that only critical fixes are deployed during that period.

There was a short debate. Vendor PM said the SSO fix needs to go in by 23 December, so the freeze should start after that. Payroll Lead said the interface fix will be in UAT by 6 January, but that's UAT only.

Decision: Release freeze on the new leave system production from 24 December 2026 to 4 January 2027. During the freeze only P1 fixes may be deployed, and each P1 fix needs approval from the PM and the IT Security Officer.

Service Desk Lead will put the freeze dates in the change calendar today.

---

9. Approval flow for long leave

HR Lead raised an issue with the approval flow. In the new leave system, all leave applications go to the Ketua Unit for approval, regardless of length. Under the HR policy, cuti lebih 7 hari berturut-turut sepatutnya also need HR approval, because of the impact on staffing. The old system had this two-step flow, tapi it was not configured in the new leave system during the build because the requirement was missed in the business requirements document.

Ketua Unit Logistik said Ketua-Ketua Unit don't mind, as long as HR approval is fast. HR Lead committed that HR will approve within 2 working days.

Decision: Leave applications of more than 7 consecutive days will need two-level approval in the new leave system: first the Ketua Unit, then the HR Lead's unit. This applies to applications submitted from 1 February 2027.

Vendor Technical Lead said configuring the two-level flow is a small change, maybe one or two days of work, tapi kena tunggu freeze habis. Vendor will configure the two-level approval flow in UAT by 18 January.

Comms Officer akan hantar all-staff e-mail explaining the new approval flow, once HR Lead signs off on the wording. Ideally before end of January so staff tahu before 1 February.

Ketua Unit Logistik raised another question: what happens when the Ketua Unit post is vacant, or the Ketua Unit is on long leave? Currently ada at least 6 units where the Ketua Unit post is vacant and someone is "acting" informally, tapi the new leave system doesn't know about it. Leave applications from those units are stuck. Who approves leave for staff in units where the Ketua Unit post is vacant? HR Lead said she needs to check the delegation of authority policy. No answer today. In the meantime, HR is approving those manually, which is not sustainable.

---

10. Contractors and interns

Data Lead raised that the new leave system currently includes only permanent and contract staff on the HR system. Interns and contractors through agencies are not in the new leave system, so their leave is still tracked on paper by their Ketua Unit. There are about 140 such people.

HR Lead said, strictly speaking, contractors' leave is managed by their agency, not by us. Tapi interns are our responsibility. Ketua Unit Logistik said it would be easier for Ketua Unit if everyone was in one system.

IT Security Officer said adding contractors means giving them accounts in our identity provider, which has its own approval process, and he's not keen.

Data Lead added that there is also a reporting issue. Sebab interns are not in the new leave system, the unit leave summary (see item 13) won't include them, so Ketua Unit will still need to combine data from the new leave system with their paper records to see who is away. For units with many interns, like the engineering workshop, this is a real inconvenience.

Ketua Unit Logistik said that in his experience, the paper forms for interns are often lost, and there have been cases where an intern's leave was not recorded at all. He thinks bringing interns into the new leave system would solve that.

HR Lead said she is not against it, tapi interns are usually with us for only three to six months, and creating and removing accounts that often adds work for HR and IT. She would prefer a simpler approach, maybe a shared form, tapi did not propose anything specific.

The meeting did not reach agreement. Should contractors and interns be added to the new leave system, or continue on paper? Chair said this is a policy question and she'll take it to the HR management meeting in January. No owner or date beyond that.

---

11. Old system decommissioning

PM explained that the legacy leave module was set to read-only on go-live, tapi IT Security Officer discovered last week that some HR admin roles can still create records in it. Ada 17 leave records created in the old system after go-live, all by HR admin staff out of habit. These records are not in the new leave system.

If people keep using the old system for new records, data will be split between two systems and balances in the new leave system will be wrong. HR Lead was embarrassed and said she will remind her team, tapi a reminder is not enough.

IT Security Officer akan remove create and edit rights from all roles in the old system, so it is fully read-only, by 23 December.

Data Lead akan migrate the 17 records created after go-live into the new leave system by 30 December.

On decommissioning itself: PM said the plan was to keep the old system read-only for 6 months for reference. Payroll Lead said they need it for audit for the current financial year, but after the year-end audit, no need. Decision: The old system remains read-only until 31 March 2027 and will be decommissioned after that, once the financial year-end audit has confirmed it no longer needs the data. A final archive extract will be kept.

IT Security Officer noted that the old system runs on an operating system version that is already out of vendor support, which is one more reason not to keep it longer than needed. Until decommissioning, it will stay behind the internal firewall with no external access. Data Lead asked where the final archive extract will be stored and who can access it. PM said that's still to be worked out in the decommissioning plan, which he will prepare closer to March. Nobody objected.

---

12. Training and knowledge base

Training Coordinator reported that 1,860 staff (81%) had completed the online module for the new leave system before go-live. All Ketua Unit were invited to a separate approver session; 112 of 148 attended (76%). Those who didn't attend are the ones calling Service Desk the most.

Training Coordinator akan run two drop-in clinics for Ketua Unit who missed the approver session, in the first week of January. Location TBC, probably the training room on Aras 2.

Service Desk Lead said 40% of tickets are "how do I" questions that could be answered by knowledge base articles. Service Desk Lead akan publish 10 knowledge base articles covering the most common questions by the end of next week.

Ketua Unit Logistik asked whether there could be a short video for approvers. Training Coordinator said mungkin, tapi there's no budget for video production. Maybe a screen recording. Not committed.

Training Coordinator also shared feedback from the online module. Most staff found it clear, tapi three topics came up repeatedly in the comments: cancelling an approved leave, applying for emergency leave after the fact, and replacement leave for staff who work on public holidays. Replacement leave in particular is confusing because the rules differ by grade, and the new leave system shows all leave types to everyone, even those not eligible. Data Lead said hiding leave types by grade is possible but needs configuration, and would be a phase 2 item. Everyone agreed it's a nice-to-have, not urgent.

Ketua Unit Logistik said the approver training itself was good, but too long - 2 hours for something that takes 2 minutes to do. Training Coordinator took the point and said the drop-in clinics will be shorter, around 30 minutes each, focused on approving, rejecting and checking team calendars.

---

13. Reporting for Ketua Unit

Ketua Unit Logistik said Ketua Unit can't see a summary of their unit's leave - only individual applications. In the old system, there was a monthly report. Data Lead said the new leave system has a reporting module but it wasn't configured in phase 1.

HR Lead said this is important for planning, especially before school holidays when ramai staf apply cuti serentak. Data Lead akan build a basic unit leave summary report for Ketua Unit, after the two-level approval flow is live, since the report needs to show approval status for both levels.

Nobody asked for a date. Data Lead said realistically February.

HR Lead added that in the meantime, Ketua Unit can use the team calendar view in the new leave system, which shows who is on leave on each day. It is not a summary, tapi it's enough for day-to-day planning. Training Coordinator said she will cover the team calendar in the drop-in clinics. Ketua Unit Logistik said many Ketua Unit don't know the calendar view exists, so that will help.

Payroll Lead asked whether the report could also show unpaid leave by unit, which Payroll currently compiles by hand every month for the finance team. Data Lead said possibly, but he'd rather not add scope to the first version. They agreed to talk about it separately.

---

14. Lessons learned

PM said he'll compile a cutover lessons learned document. Main points so far: (a) UAT data was too small to catch performance and carry-forward issues; (b) manual processes outside the old system (like manual carry-forward) were not captured in requirements; (c) approver training attendance should have been mandatory.

PM akan update the cutover lessons learned document and share it with the steering committee by 15 January.

Chair said a proper lessons learned workshop would be good after hypercare ends. Someone should organise it, tapi not now - everyone is too busy.

---

15. Risks summary (as discussed)

PM summarised the main risks from today's discussion for the risk log:
1. Payroll interface fix not in production before the 20 January payroll cutoff.
2. Year-end carry-forward job producing wrong balances.
3. Knowledge loss when the Vendor Technical Lead leaves at the end of January.
4. Data split between old system and the new leave system if the old system is not made fully read-only.

PM will update the project risk log after the meeting.

---

16. AOB

Comms Officer asked if we should do a "thank you" message to staff for their patience. Chair said nice idea, maybe in January. Not assigned.

Project Coordinator shared early results from the short user satisfaction poll that popped up after staff submitted their first leave application. 1,240 responses so far. 71% rated the new leave system "easy" or "very easy" to use, 19% "neutral", and 10% "difficult" or "very difficult". Most of the negative comments were about the login loop and balances, both of which are being fixed. A few comments said the old system was faster for applying a single day of leave, because the new leave system asks for a reason even for annual leave. HR Lead said the reason field is optional, but it looks mandatory because of the way the screen is designed. Vendor Technical Lead said it's a label change, small, and can be bundled with the next release after the freeze.

Chair was happy with 71%, considering the issues. She said she would share the figure at the management meeting, together with a short summary of what's being fixed.

Vendor PM reminded that the vendor office will be closed on 25 December and 1 January, but on-call engineers remain available for P1.

Meeting ended at 5.20 pm.

Next review: 12 January 2027, 2.00 pm.

---

Action list (as captured by Project Coordinator)

| # | Action | Owner | Due |
|---|---|---|---|
| 1 | Fix SSO login loop in production (after IT Security sign-off on test results) | Vendor PM | 23 Dec 2026 |
| 2 | Provide balance comparison extract for 214 staff | Data Lead | 30 Dec 2026 |
| 3 | Review and correct 214 migrated leave balances | HR Lead | 4 - 15 Jan 2027 |
| 4 | Run carry-forward job in UAT on masked production copy and share results | Vendor PM | 28 Dec 2026 |
| 5 | Check masking script before production copy is made | IT Security Officer | Before copy |
| 6 | Deliver payroll interface fix to UAT | Vendor PM | 6 Jan 2027 |
| 7 | Test payroll interface fix end-to-end | Payroll Lead | 7 - 13 Jan 2027 |
| 8 | Check contract on hypercare extension cost and confirm with vendor in writing | PM | 8 Jan 2027 |
| 9 | Share handover plan for Technical Lead replacement | Vendor PM | 11 Jan 2027 |
| 10 | Put freeze dates in change calendar | Service Desk Lead | 21 Dec 2026 |
| 11 | Configure two-level approval flow in UAT | Vendor PM | 18 Jan 2027 |
| 12 | All-staff e-mail on new approval flow | Comms Officer | After HR Lead signs off wording |
| 13 | Remove create/edit rights in old system | IT Security Officer | 23 Dec 2026 |
| 14 | Migrate 17 post-go-live records into the new leave system | Data Lead | 30 Dec 2026 |
| 15 | Drop-in clinics for Ketua Unit | Training Coordinator | First week of Jan 2027 |
| 16 | Publish 10 knowledge base articles | Service Desk Lead | End of next week |
| 17 | Unit leave summary report | Data Lead | After two-level approval is live |
| 18 | Update cutover lessons learned document | PM | 15 Jan 2027 |
| 19 | Update project risk log | PM | - |
