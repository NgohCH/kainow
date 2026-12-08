# 6. Role-based experience specification (Phase B proposal)

**Status: approved by the Product Owner on 7 December 2026 (D177 option A, D178, D179). Sections 6.2–6.5 built on 8 December 2026 (slice 3); the Audit page's "Recent governance activity" list was not built (it needs a new endpoint), and the PM page keeps 8 tiles (D146), leaving "My current projects" to be added by hand.**

This document says what each role should see first, what it answers, and what it is built from. It answers findings U04, U08, U10, U15 and U16 of the [audit report](01-uiux-audit-report.md).

## 6.1 Principles

1. **Every first screen answers four questions in order:** what needs me, what is at risk, what is coming, where do I go next.
2. **A role sees work it can act on in the review colour; work for others is plain text with no status label** (U15). Visibility does not change. Only the emphasis does.
3. **Starting pages are built only from tiles, charts and lists that already exist** (`app/web/src/homeItems.ts`, mirrored in `app/src/home/home-items.ts`). No new figures are invented.
4. **A saved Home layout is never overwritten.** A new starting page applies to people who never customised Home, and to anyone who presses "Reset to my role's default".
5. **The interface follows the server's permissions; it never replaces them.** Hiding a tile or a button does not stop the server checking the action.
6. **A person with several roles gets the page of their highest-responsibility role**, in this order: organisation (Administrator or leadership grant) → Owner or Sponsor → PM → Audit or Oversight → Member. They can add any tile they are allowed to have (as today, through Customise).

## 6.2 How Kainow tells the roles apart

Today Home knows three things about a person (`HomeGroups` in `app/src/home/home.service.ts:131`):
- `projects`: they can read at least one current project;
- `lead`: they hold a lead role (PM, Owner or Sponsor) in at least one;
- `org`: they have an organisation-wide view (Administrator or leadership grant).

So PM, Owner and Sponsor share one page, and an Audit holder (who reads projects but leads none) gets the Member page.

**Proposed:** Home's `groups` gains two fields, both computed from roles and grants the server already loads:
- `decides`: true when the person is Owner or Sponsor of at least one current project;
- `audits`: true when the person holds an active Audit or Oversight grant and no membership role in that project.

This is an **additive** change to the Home response. Existing fields keep their meaning, and older web builds ignore the new ones. No schema change.

## 6.3 Starting pages

The tile keys are those in `homeItems.ts`. "New" means new to that role's starting page, not a new tile.

### Project member (unchanged except wording)

| Tiles | Charts | Lists |
|---|---|---|
| My overdue tasks · Due soon · My blocked tasks · Finished in 30 days · Waiting for my review | My tasks by state · My tasks due, week by week | Needs you · My tasks · My projects |

Change: "Waiting for my review" now counts proposals too (change 1.1). On a phone the tiles use a two-column grid (change 4.3).

### Project manager

| Tiles | Charts | Lists |
|---|---|---|
| My overdue tasks · Due soon · Waiting for my review · **Overdue in my projects (new)** · Blocked in my projects · My current projects · On time in my projects · Significant risks · Open questions | Progress of my projects · Tasks due in my projects · Tasks by state in my projects | Needs you · My tasks · My projects |

Answers journey 10 ("find delayed activities") from Home in 2 interactions.

### Project owner and project sponsor (new page)

Owners and Sponsors decide: they authorise proposals, approve changes and accept closure. Their page puts decisions first.

| Tiles | Charts | Lists |
|---|---|---|
| **Waiting for my review or decision** · Questions for me · Significant risks · Overdue in my projects · Blocked in my projects · On time in my projects · My current projects | On time by project · Progress of my projects | Needs you (review and decisions first) · My projects |

```
Good morning, Sam                                  Monday 7 December 2026
┌──────────────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐
│ Waiting for my review│ │ Questions    │ │ Significant  │ │ Overdue in   │
│ or decision      40  │ │ for me    2  │ │ risks    16  │ │ my projects 9│
│ ◆ Review   Open ›    │ │ ◆ Review  ›  │ │ ! Attention ›│ │ ⚠ Overdue  › │
└──────────────────────┘ └──────────────┘ └──────────────┘ └──────────────┘
Needs you
  ▾ Review and decisions (40)
     Load Project 01 — 32 proposals, 1 change              [Open ›]
     Load Project 02 — 7 proposals                          [Open ›]
  ▸ Overdue (3)
My projects
  Load Project 01   Needs attention: 5 overdue, 2 significant risks   ›
  Load Project 02   Nothing needs attention                            ›
```

The "Needs attention" line per project is the attention statement of D177 option A (see §6.5). If the Product Owner does not choose option A, the line shows the existing figures instead ("Overdue 5 · Blocked 2 · Risks 2").

### Senior management (leadership grant): the Leadership table

The organisation starting page is unchanged (organisation tiles, then the person's own). The **Leadership page** changes from 40 collapsed cards to one table (change 3.2):

```
Leadership                       Filters: all departments · Active ›    [Export]
┌──────────────────┬────────────┬──────────┬───────┬────────┬────────┬────────┬──────────────┬───────────────────────┐
│ Project ↕        │ Department │ PM       │ Stage │ Done   │On time │Overdue↓│ Significant  │ Attention             │
│                  │            │          │       │        │        │        │ risks        │                       │
├──────────────────┼────────────┼──────────┼───────┼────────┼────────┼────────┼──────────────┼───────────────────────┤
│ Load Project 07  │ Operations │ A. Lead  │ Build │ 42%    │ 31%    │ 38     │ 3            │ ! No independent      │
│                  │            │          │       │        │        │        │              │   escalation          │
│ Load Project 01  │ Finance    │ B. Lead  │ Plan  │ 18%    │ 50%    │ 20     │ 2            │ ! Deadline review due │
│ …                │            │          │       │        │        │        │              │                       │
└──────────────────┴────────────┴──────────┴───────┴────────┴────────┴────────┴──────────────┴───────────────────────┘
Selecting a row opens its full card (budget, resources, milestones, risks) in a side panel.
```

- **Data:** every column comes from the existing leadership summary (`app/src/leadership/summary.service.ts:151–170`): `name`, `owningDepartment`, `projectManager`, `stage`, `taskCompletion`, `onTime`, `overdue`, `blocked`, `significantRisks.count`, `nextDates.milestones`, `attentionFlags`. No API change.
- **Default sort:** overdue, highest first. Every column sorts.
- **On a phone** (below 768 px): each project becomes a compact row with name, attention and the three counts; selecting it opens the card.
- **Budget and resources** stay in the card, shown only where they are tracked, exactly as today.

### Audit and Oversight (new page)

Audit and Oversight holders examine; they do not act. Their page lists what they may examine and goes straight to the records (U16).

```
Good morning, Jo                     Audit access (read-only) until 31 January 2027
Projects you may examine
┌──────────────────┬──────────────────┬──────────────┬─────────────────────────────────────────┐
│ Project          │ Access           │ Until        │ Go to                                   │
├──────────────────┼──────────────────┼──────────────┼─────────────────────────────────────────┤
│ Load Project 01  │ Audit            │ 31 Jan 2027  │ Decisions › Approvals › Change history ›│
└──────────────────┴──────────────────┴──────────────┴─────────────────────────────────────────┘
Recent governance activity in these projects  (authorisations, approvals, changes; last 30 days)
  4 Dec  Proposal authorised by S. Sponsor — "Prepare site survey"       ›
  …
```

- **No tiles about their own tasks or reviews**, because they have none.
- "Decisions", "Approvals" and "Change history" link to the existing project pages (the Work tab's decisions, the Proposals tab filtered to decided, and More → History). No new page is needed for the links.
- "Recent governance activity" reads the project history the Audit holder can already open. If, in Phase C, that history cannot be read across several projects without a new endpoint, this list is dropped and only the table is built (no new API added for it without asking).
- Their access dates come from the grant they already hold.

### Administrator

Unchanged starting page (organisation tiles, the go-live and backup banners). Two related changes elsewhere: the Projects page becomes a filtered table (change 4.5) and Analytics folds its report groups (change 4.6).

## 6.4 What each role sees on a project's Overview

| Role | Attention statement | Counts | Proposals |
|---|---|---|---|
| Member | Shown | Each count states its scope: "in this project" or "yours" | Plain text: "Proposals waiting for the Owner or Sponsor 40" |
| PM | Shown | As Member | Plain text (the PM proposes and prepares, but does not authorise) |
| Owner, Sponsor | Shown | As Member | Review colour: "Waiting for your authorisation 40", at most 5 listed, then "and 35 more ›" |
| Audit, Oversight | Shown | As Member | Plain text; "Audit access (read-only)" stays in the facts panel |

## 6.5 The attention statement (D177, option A, recommended)

One sentence at the top of the Overview and in each Leadership row and each "My projects" row. It is built only from facts Kainow already computes for that project:

| Fact | Source | Words |
|---|---|---|
| Overdue tasks | `overdue` | "5 overdue tasks" |
| Blocked tasks | `blocked` | "2 blocked tasks" |
| Missed milestones | `nextDates.milestones` with `state: 'missed'` | "1 missed milestone" |
| Significant risks | `significantRisks.count` | "2 significant risks" |
| A lead role is empty | `attentionFlags.missingRole` | "no Sponsor" (or the missing role) |
| No independent escalation | `attentionFlags.noIndependentEscalation` | "no independent escalation route" |
| A deadline review is due | `attentionFlags.deadlineReview` | "deadline review due" |

- If any fact applies: **"! Needs attention: 5 overdue tasks, 1 missed milestone, 2 significant risks."** Each part links to the filtered list.
- If none applies: **"Nothing needs attention."** as plain text with no status label (not "✓ On track", which would be a judgement Kainow has no rule for).
- The order is fixed (the table above), so the sentence reads the same way on every project.

Options B and C, and why A is recommended, are in [03 §3.7](03-improvement-roadmap.md#37-decisions-needed-from-the-product-owner).

## 6.6 What stays the same for every role

- The side menu, top bar, breadcrumb, project header and tabs (D175, D176), plus "Needs you" in the menu (change 4.2).
- Customise on Home, with the same tile catalogue and the same rules on who may add which tile.
- Every permission. A role that cannot authorise still cannot authorise, whatever its page shows.

## 6.7 How it will be checked (Phase D)

- `tests/uiux/measure.mjs` already signs in as member, PM, Owner, Sponsor, leadership, Audit and Administrator. It will be re-run for the "after" screenshots and figures at 4 sizes, with axe.
- Web tests for `defaultLayout` per role (five pages and the order of precedence in §6.1.6), and that saved layouts are untouched.
- A server test that `decides` and `audits` are set correctly, and that Home's review count equals the menu's.
