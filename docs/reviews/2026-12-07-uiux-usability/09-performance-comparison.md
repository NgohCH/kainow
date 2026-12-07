# 9. Performance comparison

**Baseline:** 7 December 2026. The "after" figures are added in Phase D, from the same walk on the same data.

## Conditions

- **Machine:** the build PC, running Windows 11 Pro. The API (`node dist/main.js`) and the worker ran locally, and PostgreSQL ran in the `kainow-testdb` container.
- **Data:** the load-test seed: 200 people, 40 Active projects, 3,000 tasks, 1,600 waiting proposals, 300 notes and 120 threads.
- **Browser:** Chrome (installed channel), driven by Playwright from `tests/uiux/measure.mjs`, with a fresh context for each size and the cache warm after the first load.
- **"Settled"** means no API request in flight and no "Loading" status for 400 ms. The 400 ms of quiet is not counted in the figure.
- **"Requests"** counts API fetches only, not the bundle, fonts or images.
- **This is not a load test.** For load, see `docs/operations/load-test.md` and the 10b report.

## Baseline (laptop 1366×768; figures are the range across the 7 roles)

| Screen | Settled (ms) | API requests | Repeated reads | Page height (px) |
|---|---|---|---|---|
| First load (Home, cold) | 128–260 | 13–14 | 0 | 1,472–2,359 |
| Home (return visit) | 31–40 | 0 (read once by the shell) | 0 | 1,472–2,359 |
| My tasks | 46–111 | 3 | 0 | 771–1,992 |
| Needs you | 34–96 | 3 | 0 | 771–1,919 |
| Reviews | 36–153 | 4 | 0 | 771–6,129 |
| Projects | 37–109 | 4–5 | 0 | 847–4,836 |
| Notifications | 34–101 | 5 | 1 | 1,812–7,733 |
| Search ("budget") | 37–107 | 3 | 0 | 1,179–7,980 |
| Leadership | 103 | 4 | 0 | 6,579 |
| Analytics (Administrator) | 107 | 11 | 0 | 22,934 |
| Project Overview | 205–224 | 14–20 | 1–3 | 2,905–4,301 |
| Project Work | 110–210 | 10–13 | 3 | 4,352–5,232 |
| Project Timeline (Gantt) | 80–109 | 6–8 | 0 | 3,582–3,686 |
| Project Proposals | 98–120 | 11–13 | 2 | 3,925–3,972 |
| Project People | 44–117 | 4–6 | 0 | 1,511–2,210 |
| Project Settings | 93–153 | 10–15 | 0 | 1,858–2,751 |
| Task page | 93–147 | 7–9 | 0 | 887–1,239 |

**What the baseline shows.**
- **Speed is good today.** Every screen settled in about 0.25 s or less, so no screen needs pagination or virtualisation for speed at this volume.
- **The costs are elsewhere:**
  - **Repeated reads** on the project tabs:
    - Work reads `changes?status=pending` four times.
    - The Overview reads `closure`, `deadline-review` and `dashboard` twice each.
    - Every tab change reads the header's three reads again.
  - **Page length.** Long pages (Reviews and Notifications at about 6,000–7,700 px for a PM, Analytics at 22,934 px) cost people scrolling time, not computer time.
- **Phone page heights** (375 px): Project Work is 8,795–10,530 px, the Overview 6,386–9,036 px, and the Administrator's Projects 17,673 px.

The raw figures are in [`before/measurements.json`](before/measurements.json).

## After

Added in Phase D.
