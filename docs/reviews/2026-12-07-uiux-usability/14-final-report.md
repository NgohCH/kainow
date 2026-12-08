# 14. Final UI/UX implementation report

**Branch:** `TheLord/uiux-usability-bc7d80` (with `main` merged in on 8 December 2026). **Dates:** 7–8 December 2026.
**Decisions:** D177 (the attention statement, option A), D178 (starting pages by role) and D179 (the Go to box and navigation keys, on by default). The Product Owner approved all three on 7 December 2026.

## 14.1 What was asked and what was done

The brief asked for an audit of Kainow's interface against usability, role fit, accessibility and speed, then the agreed improvements, with evidence before and after. All four phases are complete:

| Phase | Done |
|---|---|
| A. Audit | Findings U01–U24 ([01](01-uiux-audit-report.md)), benchmarking ([02](02-competitive-benchmarking.md)), and baselines for journeys, accessibility and performance ([05](05-user-journey-assessment.md), [08](08-accessibility-assessment.md), [09](09-performance-comparison.md)) |
| B. Proposal | 13 changes in 5 slices ([03](03-improvement-roadmap.md)), role-based experience ([06](06-role-based-experience.md)) and design-system additions ([04](04-design-system.md)). Approved 7 December 2026 |
| C. Build | All 5 slices, in 8 commits, each leaving the product working |
| D. Validation | "After" measurements, screenshots, the accessibility walk, the full server suite, the guide, and this report |

## 14.2 Findings and what became of them

| Finding | Outcome |
|---|---|
| U01 Home's review count disagreed with the menu | **Fixed.** One list of review kinds (now also Owner and Sponsor requests from #66), asserted on both server and web |
| U02 Wrong meaning labels on Home tiles | **Fixed.** Significant risks use `attention`, and On time has no status colour |
| U03 Overview counts without scope | **Fixed.** Every count says its scope |
| U04 Leadership needed opening each project | **Fixed.** A sortable table with an attention column and the card in a side panel. On a phone, see 14.5 |
| U05 Creating a task hidden, fields asked twice | **Fixed.** **Propose a task** on Work, My tasks and the task page, with Who and By when chosen. Authorise starts filled in |
| U06 Authorise far from its row | **Fixed.** In a side panel beside the row |
| U07 "Needs attention" unlimited | **Fixed.** 5 per kind, then "Show all" |
| U08 One Home for every lead | **Fixed.** Starting pages for PM (lead), Owner and Sponsor (decides), and Audit (audits) (D178) |
| U09 Phone task below the first screen | **Fixed.** Title 439 → 150 px, Start 966 → 308 px |
| U10 No project attention sentence | **Fixed** with option A (D177): facts only, no health word |
| U11 Repeated reads on project tabs | **Fixed.** 0 repeats on every project tab (1–3 before) |
| U12 Notifications 7,700 px | **Fixed.** Grouped by project and kind, with Mark this group read: 4,350 px at most |
| U13 Work tab clutter | **Fixed.** Mine filter, dates in words, single headings, row tools under More |
| U14 Six equal task buttons | **Fixed.** One main action, first |
| U15 Work for others shown as yours | **Fixed.** Plain text and no review colour where the person cannot act |
| U16 No governance view for Audit | **Mostly fixed.** An audits starting page with Proposals and decisions, Work and Change history links. "Recent governance activity" was not built: it needs a new endpoint |
| U17 Administrator's Projects page | **Fixed.** Search, state filter and role counts. On a phone 17,673 → 10,228 px |
| U18 Home repeats itself | **Fixed.** Needs you leaves your own tasks to My tasks when both are shown. Two tile columns on a phone |
| U19 No keyboard route | **Fixed.** The Go to box and navigation keys (D179) |
| U20 Needs you not in the menu | **Fixed**, with a count |
| U21 Reviews a flat list of 160 | **Fixed.** By project, 6,129 → 1,258 px for a PM |
| U22 Analytics 22,934 px | **Fixed.** Panels fold, only the first is read: 7,971 px |
| U23 AI allowance in red | **Fixed.** Muted until it runs low |
| U24 10 projects in the side menu and 9 tabs on lead pages | **Not addressed.** No slice covered it. The phone task page folds the tabs (U09), but the laptop menu and tabs are unchanged. Listed as a follow-up |

## 14.3 Evidence

- **Journeys** ([05](05-user-journey-assessment.md)): proposing a task 5 → 3 interactions, with 1 required field instead of retyping. Approving 4–5 → 3, and finding delayed work 3 → 1–2. A new 2-interaction route to any page, project or task. Still over target: journey 14 (risks, 4) and proposing from the Work tab (4).
- **Screens** ([07](07-screenshot-gallery.md)): 16 before-and-after pairs.
- **Accessibility** ([08](08-accessibility-assessment.md)): see §8.5 for the "after" walk.
- **Speed** ([09](09-performance-comparison.md)): unchanged, with every screen settling in about 0.28 s or less. Repeated reads are gone from the project tabs, and several pages are much shorter.
- **Regression** ([10](10-regression-test-evidence.md)): web and server suites, and the accessibility walk.
- **Release** ([11](11-release-impact-assessment.md)): no migration, additive API changes, permissions unchanged.

## 14.4 Guides updated (deliverables 12 and 13)

- **User guide:** chapters 01, 03, 04, 05, 06, 07, 08, 21, 23 and 25, the member quick start and "Rules you will meet" describe the new screens. The screenshots are retaken and the PDF rebuilt.
- **Administrator guide:** chapter 24 (Analytics panels fold) and chapter 05 (All projects search, state filter and role counts).

## 14.5 What is not done, and follow-ups

- **Leadership on a phone** is longer than before (6,811 → 11,052 px), because the table shows every summary field for each of 40 projects. **Choose fields** shortens it. A phone-only summary view would shorten it further; that is a design choice for the Product Owner.
- **U24**: the side menu's project list and the lead's 9 tabs are unchanged.
- **Audit's "Recent governance activity" list** (D178) needs a new endpoint.
- **The PM starting page has 8 tiles**, not 9, because of D146's cap. "My current projects" can be added by hand.
- **The Administrator's Projects page reads `/go-live/summary` twice.** This comes from the setup guide merged from `main` (#66), not from this branch.
- **Five moderate `npm audit` findings** on `glob`, through `exceljs` (§10.5 of [10](10-regression-test-evidence.md)), are below CI's threshold. They clear when `exceljs` publishes a release with newer `archiver`.
- **Not assessed:** time to complete with real people (acceptance §10), and the screen-reader and zoom audit planned for January ([08](08-accessibility-assessment.md) §8.4).
