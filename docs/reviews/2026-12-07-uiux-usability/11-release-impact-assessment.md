# 11. Release impact assessment

**Branch:** `TheLord/uiux-usability-bc7d80`, with `main` merged in on 8 December 2026 (PRs #66, #67 and #68).
**Decisions:** D177 (the attention statement), D178 (starting pages by role) and D179 (the "Go to" box and navigation keys). The Product Owner approved all three on 7 December 2026.

## 11.1 What changes for people

| Who | What they will notice | Finding |
|---|---|---|
| Everyone | **Needs you** is in the side menu, with a count. On Home it no longer lists your own overdue, blocked and due-soon tasks again when **My tasks** is on the page | U18, U20 |
| Everyone | **Notifications** are grouped by project and then by kind, five to a group, with **Mark this group read**. Email and away settings moved to **My profile → Notifications** | U12 |
| Everyone | **Ctrl + K** (or **/**) opens a **Go to** box for pages, projects and tasks. **G** then **H**, **T**, **R** or **N** goes to Home, My tasks, Reviews or Needs you, and **?** lists the keys. Keys do nothing while you type in a box, and they can be turned off on My profile. **No key acts on a record** | U19, D179 |
| Everyone | Overview counts say what they count ("Overdue in this project", "Due in the next 14 days"). An Overview starts with one **Needs attention** sentence, built from its own figures, with no health word | U03, U10, D177 |
| Everyone | A task page has one **main action** button. On a phone, the task's title and its actions come first, and the project's tabs fold under **Tabs** | U09, U14 |
| Members | Others' proposals show as plain text, not as review-coloured links they cannot act on. **Propose a task** opens in a side panel from Work, My tasks and the task page, with **Who** and **By when** chosen from lists | U05, U15 |
| Members | The Work tab gets a **Mine** filter. Risk review dates are in words. **Report a suspected secret** is under each row's **More** | U13 |
| Project Managers | Home starts with their own and their projects' overdue, blocked and due-soon work. **Reviews** is grouped by project. **Authorise** opens beside its row, not below the table | U06, U08, U21, D178 |
| Owners and Sponsors | A **"decides"** starting page: reviews and questions first, then risks and the on-time figure. The review tile counts proposals, and Owner and Sponsor requests (from #66) | U01, U08, D178 |
| Audit and Oversight holders | An **"audits"** starting page, and on their projects links to Proposals and decisions, Work and Change history | U16, D178 |
| Senior management (Leadership grant) | **Leadership** is a sortable table (overdue first), with a project's card in a side panel and the filters folded | U04 |
| Enterprise Administrator | **All projects** has a search box, a state filter and role counts. **Analytics** panels fold, and only the first is read when the page opens | U17, U22 |

**Starting pages only change for people who never arranged their Home.** A person who has saved their own layout keeps it (D146). Anyone can choose **Put back the default** when arranging Home to take the new starting page.

## 11.2 Data, API and permissions

- **No database migration.** The branch adds no migration. `main`'s 0063 and 0064 come from #66.
- **One dependency pin:** `exceljs` now uses the patched `unzipper` 0.12.5, for a high-severity advisory (GHSA-2756-j7rr-9464). Excel imports behave as before; see [10](10-regression-test-evidence.md) §10.5.
- **Stored preferences:** `keys.navigation` is added to the existing JSON preferences. Older stored preferences have no such key, so they read as `true` (on), as D179 decides. Nothing is rewritten.
- **API changes are additive.** `GET /dashboard/home` gains:
  - `groups.decides` and `groups.audits`;
  - `besidesTasks` on the Needs you value;
  - `significantRisks` and `grant` on My projects rows;
  - the tile tone `attention` (high and critical risks, which used to be marked "overdue", U02).

  No field is removed or renamed. Only Kainow's own web client reads this endpoint.
- **Counts:** the "Waiting for your review or decision" tile now also counts `proposal` (U01) and `role_request` (#66) items. It therefore gives the same number as the side menu's Reviews count.
- **Permissions: unchanged.** Every action still goes through the same server checks. Hiding a control (others' proposals, the Audit links) changes what is shown, not what is allowed. The Go to box's task results come from the existing `/search` endpoint, so they show only what the person can already open. No key approves, completes, authorises or deletes anything.
- **Performance:** the project screens read each piece of data once (U11): Work's four reads of pending changes became one, and a tab change no longer reads the header again. Folded Analytics panels are not read until opened. The figures are in [09 Performance comparison](09-performance-comparison.md).

## 11.3 Risks and how they are covered

| Risk | Likelihood | Cover |
|---|---|---|
| Someone relies on the old place of email and away settings | Medium | The Notifications page links straight to **My profile → Notifications**. The user guide (21, 25 and the member quick start) says where they are now |
| Navigation keys clash with a screen reader's or browser's own keys | Low | Single-letter keys are ignored while typing and while any dialog is open. Ctrl + K is the only modified key. Anyone can turn the keys off on My profile. The manual screen-reader audit planned for January covers it ([08](08-accessibility-assessment.md) §8.4) |
| A Sponsor or Audit holder misses a tile they had before | Low | Only people who never arranged their Home see the new starting page. Every tile is still in "Add to your page" |
| The PM page has 8 tiles, not the 9 proposed | Known | D146 caps a starting page at 8 tiles. "My current projects" can be added by hand (recorded in D178) |
| Audit's "Recent governance activity" list | Not built | It needs a new endpoint, so it is left out of this release (recorded in D178 and [06](06-role-based-experience.md)) |

## 11.4 Release and rollback

- **Release:** an ordinary web and API release with no migration. The release notes should name the moved email and away settings, and the keys with how to turn them off.
- **Rollback:** redeploy the previous version. With no migration, nothing needs to be undone in the database. A stored `keys.navigation` value is ignored by older versions.
- **Training:** the changed user-guide chapters are listed in [14 Final report](14-final-report.md). The guide's screenshots of Home, Leadership, Reviews, the task page, Authorise and Notifications are refreshed.
