# System audit: UI/UX, usability and bugs, 9 December 2026

An audit of Kainow as it stands on `main` (20f14a5, after #69 and #70), asked for by the Product Owner on 9 December 2026: "Do a full audit of the system from both aspect of UI/UX as well as usability of the system, any bugs that may have overlooked." A penetration test followed; its report is kept privately, because this repository is public (see "Security" below).

Nothing here changes the product. Each finding names the code, a way to see it happen, and a fix in one line, so it can be approved and scheduled.

## How it was done

| Part | What | Where it ran |
|---|---|---|
| Automated walks | The browser smoke test (41 steps at desktop, phone and tablet), the measurement walk with axe (7 roles × every main screen × 4 sizes) and the full accessibility walk | Fresh test databases seeded with the load-test data (200 people, 40 projects, 3,000 tasks) and an empty one for the accessibility walk |
| Code review | Six reviewers, one area each (shell and personal screens; project workspace; review and governance; discussion, AI and outputs; portfolio, people and resources; administration and sign-in), each reading the web code and the server code it calls | `app/web/src`, `app/src` |
| Hand walk | A member, a project lead (PM and Owner), a Sponsor and the Administrator, at 1280 px and on a phone, doing real work: blocking and unblocking a task, authorising a proposal, the Work filters, Reviews, Settings | The seeded test install |
| Reproduction | Every finding that could be shown in a browser was reproduced before it was rated; the rest are confirmed by reading both sides | As above |

## Results in brief

- **The automated checks are clean on today's main.** Smoke 41/41 at three sizes; measurement walk 263 screen states with 0 axe violations, no sideways scroll, no failed request, none slower than 3 s; accessibility walk 708 screen states with 0 violations and 0 browser faults.
- **63 findings from reading and walking**: 5 high, 23 medium, 35 low. None loses stored data or opens one project to another person; the high ones mislead someone about an approval, hide a refusal, send a request nobody pressed, or end a session without warning.
- **What is sound** is listed per area in [01](01-findings.md) §5, so the coverage is visible.

| File | Contents |
|---|---|
| [01-findings.md](01-findings.md) | Every finding, by severity, with the code, the scenario and a fix; the checks that passed |

## Security

The penetration test (authorisation, isolation between projects, sign-in, sessions, CSRF, injection, uploads, headers) was run on a local test install only. Its report holds working exploit steps, so it is **not** in this public repository; the Product Owner has it privately. In brief: no critical issue and no leak between projects; 1 high and 3 medium issues, all in governance rules or sign-in, with fixes proposed. They should be fixed before go-live and, if wanted, tracked as private GitHub security advisories rather than public issues.
