# Assessment set

The synthetic inputs used to check real-model extraction before the v0.1.0 test release (acceptance spec O16). Every input is invented: no real person, organisation, place or meeting. People appear by role or as "Orang A"-style placeholders; venues as "[Venue]".

The expected items in `expected/*.json` are DRAFTS ("DRAFT, not adjudicated"). The Product Owner and a second reviewer agree them before any score counts (R19).

Where the notes state an item twice (discussion and action table, or a risk summary), the second wording is listed as `draftAlsoKeys`. The scorer ignores it. The review sheet (`make-review.mjs`) shows each one; a phrase becomes `alsoKeys`, and counts, only after both reviewers confirm the model's output captured the item by meaning.

`score.test.mjs` checks this table against the files: every `key`, `alsoKeys` and `draftAlsoKeys` phrase is found verbatim in its input, and every `key` exactly once (so it is distinctive); the word count is within 5% of the Words column; the item count equals the Items column; the coverage rules below hold; and every phrase quoted in a row's "non-commitments (...)" list is found verbatim in that input. Words are counted the way `report.mjs` counts them (whitespace-separated, whole file).

## Matrix

| ID | File | Language | Words | Items | Size bucket | Meeting type | What it tests |
|---|---|---|---|---|---|---|---|
| SYN-01 | SYN-01-bahasa-melayu-course-registration.md | Bahasa Melayu | 291 | 7 | 5-20 | Course registration committee, formal minutes | Approval condition on a decision (Ketua Jabatan); written-approval exception; owners named by placeholder; action list restating the discussion |
| SYN-02 | SYN-02-mixed-bm-english-timetable-results.md | Mixed | 252 | 7 | 5-20 | Timetable and results check, informal notes | Code-switching within sentences; a postponement decision; a prohibition ("No one should announce"); escalation risk |
| SYN-03 | SYN-03-english-document-pilot-minutes.md | English | 322 | 8 | 5-20 | Pilot review, formal minutes with action table | Conditional decision; open question waiting on Legal; "no decision was made" on funding; table of actions |
| SYN-04 | SYN-04-english-short-newsletter-checkin.md | English | 202 | 3 | short (under 5) | Short check-in, informal | Non-commitments ("We might", "someone should look into", "It would also be nice"); an open question with no owner |
| SYN-05 | SYN-05-bahasa-melayu-short-travel-claims.md | Bahasa Melayu | 203 | 4 | short (under 5) | Short unit meeting | Non-commitments ("Mungkin kita boleh", "seseorang patut", "tiada sesiapa yang ditugaskan"); event-dependent due ("Selepas borang baharu diluluskan"); rule with approval exception |
| SYN-06 | SYN-06-mixed-open-day-committee.md | Mixed | 679 | 17 | 5-20 | Event planning committee | A decision replacing the previous meeting's venue; approver condition on a budget (Dekan approves only if...); event-dependent dues; a date range ("antara 4 hingga 8 Januari"); actions with no stated owner (passive voice); "Tiada keputusan dibuat" on a lucky draw |
| SYN-07 | SYN-07-english-long-records-programme-board.md | English | 5473 | 35 | 21-40 + long | Quarterly programme board, long formal minutes with action table | Long input; decision replacing an earlier one (scanning lots; go-live date); conditional decision (tranche 3 only if error rate below 0.5%); decision subject to Sponsor sign-off; reassigned action; date range; event-dependent dues; four open questions; risks also restated in a risk section; many non-commitments ("It might also be worth", "Someone should probably", "We might need to", "It may be worth", "Nothing was arranged") |
| SYN-08 | SYN-08-bahasa-melayu-long-curriculum-committee.md | Bahasa Melayu | 5257 | 23 | 21-40 + long | Faculty curriculum committee, long formal minutes with action table | Long input in formal Malay; decision replacing an earlier one (14 to 16 weeks); decision "tertakluk kepada kelulusan Senat"; recorded dissent; owner named only as "Pengerusi"; date range; event-dependent dues; "Mesyuarat tidak membuat keputusan"; general encouragement that is not an action ("galakan dan bukan arahan"); non-commitments ("Mungkin kita boleh pertimbangkan", "Seseorang patut", "Ada baiknya jika", "Kita mungkin boleh") |
| SYN-09 | SYN-09-mixed-long-leave-system-golive-review.md | Mixed | 5453 | 38 | 21-40 + long | System go-live review, long working notes with action list | Long input with heavy code-switching; decision replacing an earlier one (hypercare end date); conditional decision (mobile app only after a week without new tickets); delegated approval; ranges; event-dependent dues; "No owner or date"; risks restated in a summary list; non-commitments ("we might send", "Maybe in January", "Not committed", "Someone should organise it", "Not assigned") |
| SYN-10 | SYN-10-english-office-move-working-group.md | English | 717 | 14 | 5-20 | Working group, informal notes | Decision replacing last meeting's desk plan; decision tied to an event ("within two weeks after handover"); ranges; "ASAP" and "this week" dues; owner implied, not named, for a follow-up notice; agreed idea with no owner (walk-through); non-commitments ("We might look at", "Someone should probably check", "It would be nice") |
| SYN-11 | SYN-11-bahasa-melayu-procurement-committee.md | Bahasa Melayu | 456 | 10 | 5-20 | Procurement committee, formal numbered minutes | Decision replacing an earlier one (sebut harga to tender terbuka); decision with approval conditions (a) and (b) and a fallback; event-dependent due ("sebelum ia ditandatangani"); open question on funding; minutes correction that is not a decision |
| SYN-12 | SYN-12-mixed-short-lab-walkabout.md | Mixed | 225 | 6 | 5-20 | Quick bullet notes after a walkabout | Terse code-switched bullets; "hari ini" and "next Friday" dues; a range ("first two weeks of January"); open question; non-commitments ("Maybe kita buat new labels nanti", "Someone should update", "Tak assign kat sesiapa") |

## Coverage

| Rule (task brief) | Inputs | Met |
|---|---|---|
| Each language at least 3 times | English: SYN-03, 04, 07, 10. Bahasa Melayu: SYN-01, 05, 08, 11. Mixed: SYN-02, 06, 09, 12 | Yes (4 each) |
| At least 3 inputs of 5,000-8,000 words | SYN-07 (5,473), SYN-08 (5,257), SYN-09 (5,453) | Yes |
| At least 2 short meetings under 5 items | SYN-04 (3), SYN-05 (4) | Yes |
| At least one input with 21-40 items | SYN-07 (35), SYN-08 (23), SYN-09 (38) | Yes |
| At least 2 with deliberate non-commitments | SYN-04, 05, 07, 08, 09, 10, 12 | Yes |

## Deliberate non-items

These passages are written to look like items but are not, by Kainow's rules. They are not in the expected files. A reviewer should note whether the model proposed them; a proposal from one of them is still "supported" (its quote is verbatim) but is a false positive for the human marking.

- SYN-04: reader survey ("We might add"), mailing list check ("someone should look into"), photos ("It would also be nice").
- SYN-05: briefing session ("Mungkin kita boleh adakan"), meal allowance review ("seseorang patut menyemak semula ... tiada sesiapa yang ditugaskan").
- SYN-06: lucky draw ("Tiada keputusan dibuat"). The minutes confirmation is not a decision.
- SYN-07: second reviewer for the matching rules (3.13), service-area survey (4.10), drop-in sessions and one-page guide (7.6), intranet pages (7.8), temporary call handlers (9.7), general request to review medium risks (10.8), lessons-learned session (11.1). The purchase-order reminder (11.2) is a notice, not a new action. The minutes correction in 2.1 is an action for the Board Secretary (A1), not a decision. Borderline, left for the reviewers: action log format (2.5: "The Board Secretary agreed to look at it but no change was formally asked for").
- SYN-08: lab teaching assistants (4.8), student briefing before the accreditation visit (5.8), agreement template review (6.9), priority registration (7.6), in-class feedback time (8.5, "galakan dan bukan arahan"), lecture recordings (9.4), longer paper-review period (10.4), peer mentoring (11.6). Borderline, left for the reviewers: Chair to mention the lab computers at the faculty management meeting (13.5: "beliau akan menyebutnya dalam mesyuarat pengurusan fakulti"; the "no guarantee" is about the funding, not the mention), heads of department asked to keep lecturers on site (5.11), coursework marks reminder at department meetings (10.7).
- SYN-09: general "check your balance" e-mail ("we might send"), approver video ("Not committed"), lessons-learned workshop ("Someone should organise it"), thank-you message ("Not assigned"), hiding leave types by grade (phase 2). Borderline, left for the reviewers: HR approving within 2 working days (item 9), deploy to production before 15 January if the test passes (item 6), Chair sharing the poll figure at the management meeting (item 16), PM's decommissioning plan "closer to March" (item 11), Training Coordinator covering the team calendar in clinics (item 13).
- SYN-10: desk booking app ("We might look at"), lockers ("Someone should probably check"), walk-through ("no one was asked to arrange it"), welcome event ("It would be nice").
- SYN-11: correction of the previous minutes (Perkara 1).
- SYN-12: new cabinet labels ("Maybe kita buat ... nanti"), emergency contact list ("Someone should update ... Tak assign kat sesiapa").
