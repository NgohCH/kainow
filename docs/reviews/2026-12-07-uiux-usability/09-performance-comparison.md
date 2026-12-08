# 9. Performance comparison

**Baseline:** 7 December 2026. **After:** 8 December 2026, from the same walk on the same data, on the finished branch with `main` merged in.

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

## After (laptop 1366×768; the range across the 7 roles, baseline → after)

| Screen | Settled (ms) | API requests | Repeated reads | Page height (px) |
|---|---|---|---|---|
| First load (Home, cold) | 128–260 → 180–279 | 13–14 → 13–15 | 0 → 0 | 1,472–2,359 → 1,504–2,578 |
| Home (return visit) | 31–40 → 25–41 | 0 → 0 | 0 → 0 | 1,472–2,359 → 1,504–2,578 |
| My tasks | 46–111 → 45–112 | 3 → 3–4 | 0 → 0 | 771–1,992 → 771–1,992 |
| Needs you | 34–96 → 38–102 | 3 → 4–5 | 0 → 0 | 771–1,919 → 771–1,919 |
| Reviews | 36–153 → 38–110 | 4 → 4–5 | 0 → 0 | 771–6,129 → **771–1,258** |
| Projects | 37–109 → 39–126 | 4–5 → 4–6 | 0 → 0–1 | 847–4,836 → **771–3,268** |
| Notifications | 34–101 → 32–52 | 5 → 3–4 | **1 → 0** | 1,812–7,733 → **771–4,350** |
| Search ("budget") | 37–107 → 31–105 | 3 → 3–4 | 0 → 0 | 1,179–7,980 → 1,179–7,980 |
| Leadership | 103 → 94 | 4 → 4 | 0 → 0 | 6,579 → **3,639** |
| Analytics (Administrator) | 107 → 42 | **11 → 7** | 0 → 0 | 22,934 → **7,971** |
| Project Overview | 205–224 → 148–242 | 14–20 → 13–18 | **1–3 → 0** | 2,905–4,301 → 2,863–3,777 |
| Project Work | 110–210 → 80–163 | **10–13 → 7–11** | **3 → 0** | 4,352–5,232 → 4,073–4,968 |
| Project Timeline (Gantt) | 80–109 → 100–119 | 6–8 → 6–9 | 0 → 0 | 3,582–3,686 → 3,582–3,686 |
| Project Proposals | 98–120 → 63–125 | 11–13 → 9–12 | **2 → 0** | 3,925–3,972 → 3,928–4,119 |
| Project People | 44–117 → 6–129 | 4–6 → 4–7 | 0 → 0 | 1,511–2,210 → 1,668–2,367 |
| Project Settings | 93–153 → 93–116 | 10–15 → 10–16 | 0 → 0 | 1,858–2,751 → 1,858–2,751 |
| Task page | 93–147 → 92–196 | 7–9 → 7–10 | 0 → 0 | 887–1,239 → 887–1,246 |

**Phone (375 px), page height:**

| Screen | Baseline | After |
|---|---|---|
| Home | 3,087–4,934 | 2,425–4,904 |
| Task page | 1,661–2,193 | 1,038–1,571. The title is 150 px and Start 308 px down (439 and 966 before) |
| Project Overview | 6,386–9,036 | 6,169–7,605 |
| Project Work | 8,795–10,530 | 8,515–10,242 |
| Projects (Administrator) | 17,673 | 10,228 |
| Leadership | 6,811 | 11,052 (see below) |

**What changed.**
- **Speed is unchanged.** Every screen still settles in about 0.28 s or less. The small differences either way are within the run-to-run spread of a single walk.
- **Repeated reads are gone from every project tab** (U11). Work's four reads of pending changes are one, the Overview's doubled reads are single, and a tab change no longer reads the header again.
  - The one repeat left is the Administrator's Projects page, which reads `/go-live/summary` twice. That read comes from the setup guide merged from `main` (#66), not from this branch. It is listed as a follow-up in [14 Final report](14-final-report.md).
- **One request more on some pages** (My tasks, Needs you, Reviews and Projects, for some roles). None of these reads is repeated, and the pages settle as fast as before.
- **Analytics reads 4 fewer requests on opening**, because folded panels are not read until they are opened (U22).
- **Pages are much shorter where people read most:**
  - Reviews for a Project Manager: 6,129 → 1,258 px (grouped by project, U21);
  - Notifications: 7,733 → 4,350 px (grouped, U12);
  - Analytics: 22,934 → 7,971 px (U22);
  - the Administrator's Projects on a phone: 17,673 → 10,228 px (U17).
- **Leadership on a phone is longer than before** (6,811 → 11,052 px). The new table (U04) shows every summary field for all 40 projects. On a phone each row is a compact card, about 250 px, with its figures three to a line. The first version of these cards was 18,334 px, and Phase D tightened them. **Choose fields** shows fewer fields and shortens the page. On a laptop, Leadership halved (6,579 → 3,639 px).
- **No failed request, no axe violation and no sideways scroll** in any of the 263 screen states of the walk.

The raw figures are in [`after/measurements.json`](after/measurements.json).
