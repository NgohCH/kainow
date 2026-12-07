# 5. User journey assessment

**Baseline:** 7 December 2026. The "after" columns are filled in when Phase D ends.

## How the journeys were counted

| Measure | What it counts |
|---|---|
| **Interactions** | Clicks, taps, choices and presses of a submit button. Typing into a field counts once for that field. Signing in, and menus opened only to look, are not counted. |
| **Fields** | All the fields shown, then the ones that must be filled ("required"). |
| **Transitions** | Changes of page address. A form or side panel opening in place is not a transition. |

**Method** (the last column of each table says which was used):

- **Walked:** done by hand in the browser on the seeded test installation.
- **Read:** counted from the screens' code and the baseline screenshots.

No timings with real people were taken, so "time to complete" stays **Not assessed**. The acceptance document (§10) requires real newcomers for that.

**Target from the brief:** common operations in 3 interactions or fewer where practical, leaving out governance and security steps that must stay.

## Baseline

| # | Journey (who) | Interactions | Fields shown / required | Transitions | Decision points | Clarity, error prevention, recovery | Method |
|---|---|---|---|---|---|---|---|
| 1 | First-time sign-in (anyone) | 3 (email, request a code, enter the code) + landing | 1 / 1, then 1 / 1 | 1 | 0 | Clear. A first-sign-in notice is shown once. Administrator and PM setup guides are in open PRs #66 and #67, not on this branch | Walked |
| 2 | Create a project (PM-to-be) | Projects → New project → form → Create: 3 + fields | About 8 / 3 | 2 | Template, department | Clear. PR #67 adds a guided setup. Left alone here to avoid a clash | Read |
| 3 | Add a project member (PM) | Project → People → Invite → name, email, role → Send: 4 + fields | 4 / 3 | 2 | Role | Clear. The expiry days are stated after sending | Read |
| 4 | Define project roles (PM, Owner) | Same form, choosing the role. Owner and Sponsor are invited by an Owner, a Sponsor or the Administrator | 4 / 3 | 2 | Role | Rules explained in the form | Read |
| 5 | Create a task or subtask (PM or Member proposes; Owner or Sponsor authorises) | **Proposer:** project → Proposals → "Propose something" → text → Propose = **5**. **Approver:** Reviews → Open → Authorise → assignee → due date → Authorise = **6** | **10 / 1** for the proposer ("Who" and "By when" are free text); 3 / 3 for the approver | 2 + 2 | Kind ("Action") | **Hidden:** nothing on Work or My tasks. "Action" means a task. Who and when are typed twice (U05). Subtask: task page → Add subtask (3 + fields) | Walked |
| 6 | Assign responsibility (Owner or Sponsor, at authorisation) | Part of journey 5 (a people list) | – | – | Assignee | A list of the project's people, with no search for large teams | Walked |
| 7 | Update a task's status (assignee) | Home → task → Start: **2** | 0 | 1 | Which action | Six equal buttons; no main button (U14) | Walked |
| 8 | Create a milestone or deliverable (PM) | As journey 5, ticking "Milestone"; outputs under More → Outputs | As journey 5 | 2 | – | The milestone tick is one of 10 fields | Read |
| 9 | Review the project timeline (anyone) | Project → Timeline: 2 (opens on the Gantt) | – | 2 | View | A good Gantt, with a List equivalent | Read |
| 10 | Find delayed activities (PM) | Home → "Overdue in my projects" **is not on the PM's Home**. Projects → `has=overdue`, or project → Work: 3 | – | 2–3 | – | Overdue counts disagree on the Overview (U03) | Walked |
| 11 | Report a blocker (assignee) | Task → Block → reason → Block: **3** + reason | 1 / 1 | 1 | – | Clear. The reason shows on the board | Read |
| 12 | Review and approve a decision (Owner or Sponsor) | Reviews → Open → Authorise → (fields) → Authorise: **4–5** | 0–2 | 2 | Authorise or Reject | **The form opens below a 40-row table, away from the row (U06).** Home said 0 waiting (U01) | Walked |
| 13 | Review project progress (Sponsor) | Project → Overview: 1 | – | 1 | – | Three scopes of "due" and two of "blocked" (U03). No stated health (U10). 40 proposal links first (U07) | Walked |
| 14 | Manage risks and issues (PM) | Project → Work → scroll past the board to Risks → row → Propose a change: 4 | Several | 2 | – | Risks sit below the task board, with ISO dates (U13) | Read |
| 15 | Search (anyone) | Type in the top bar → Enter → result: **2** + typing | 1 | 2 | – | Fast. The PM's results page is 7,800 px for "budget" | Walked |
| 16 | Review notifications (anyone) | Bell → page → item: 2. Clearing 133 means 133 Mark read buttons, or Mark all read | – | 2 | – | No grouping. Nearly all "Urgent" (U12) | Walked |
| 17 | Manage project hierarchies (parent's PM) | Parent → Sub-projects → New sub-project: 3 + fields | Few | 2 | – | Walked by the sister branch's audit | Read |
| 18 | Close and accept deliverables (PM, Owner) | Overview → Manage this project → Prepare closure → Closing page → dispositions → Close: 5+ | Per task | 2 | Outcome | Governance steps are required and stay | Read |
| 19 | Contract obligations | Register Off in the seed | – | – | – | **Not assessed** | – |
| 20 | Review audit and governance records (Audit holder) | Project → More → History: 3. Decisions and approvals are on Work and Proposals | – | 2–3 | – | No single governance view (U16) | Walked |

**Journeys over the 3-interaction target** (leaving out governance steps):
- **5:** the proposer's part is 5, and the approver retypes fields.
- **10:** 3, but only when the person knows where to look.
- **12:** 4–5.
- **14:** 4.
- **20:** 3, spread over several tabs.

## After

Filled in at the end of Phase D, with the same method, beside each baseline figure.
