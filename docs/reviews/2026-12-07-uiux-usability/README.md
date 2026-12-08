# UI/UX usability engineering, December 2026

Branch `TheLord/uiux-usability-bc7d80`, built on the design-system branch `TheLord/ui-design-audit` (D174–D176, merged to `main` as #68), with `main` merged in on 8 December 2026. Merged into `main` on 8 December 2026 as #69 (merge commit f261391), with every CI check passing. The brief came from the Product Owner on 7 December 2026.

## Deliverables

| # | Deliverable | File | Status |
|---|---|---|---|
| 1 | UI/UX audit report | [01-uiux-audit-report.md](01-uiux-audit-report.md) | Phase A done |
| 2 | Competitive benchmarking report | [02-competitive-benchmarking.md](02-competitive-benchmarking.md) | Phase A done |
| 3 | UI/UX improvement roadmap | [03-improvement-roadmap.md](03-improvement-roadmap.md) | Approved 7 December 2026 (D177–D179); all 5 slices built 8 December 2026 |
| 4 | Design system documentation | [04-design-system.md](04-design-system.md) | Done: the additions as built, and how to build a screen |
| 5 | User journey assessment | [05-user-journey-assessment.md](05-user-journey-assessment.md) | Done: baseline and after |
| 6 | Role-based experience specification | [06-role-based-experience.md](06-role-based-experience.md) | Approved 7 December 2026; built 8 December 2026 |
| 7 | Before-and-after screenshot gallery | [07-screenshot-gallery.md](07-screenshot-gallery.md) | Done: 16 pairs |
| 8 | Accessibility assessment | [08-accessibility-assessment.md](08-accessibility-assessment.md) | Done: baseline and after |
| 9 | Performance comparison | [09-performance-comparison.md](09-performance-comparison.md) | Done: baseline and after |
| 10 | Regression test evidence | [10-regression-test-evidence.md](10-regression-test-evidence.md) | Done |
| 11 | Release impact assessment | [11-release-impact-assessment.md](11-release-impact-assessment.md) | Done |
| 12 | Updated user guide | `docs/user-guide/` | Done: chapters updated, screenshots retaken, PDF rebuilt |
| 13 | Updated administrator guide (where affected) | `docs/user-guide/24-administrators.md`, `05-projects.md` | Done |
| 14 | Final UI/UX implementation report | [14-final-report.md](14-final-report.md) | Done |

## Re-running the measurements

`tests/uiux/measure.mjs` runs on a load-test-seeded scratch database. See the header of the script. It signs in as one person per role and writes `results.json` and screenshots at 4 sizes. `tests/uiux/shrink.mjs` reduces screenshots before they are committed.
