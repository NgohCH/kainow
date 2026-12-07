# UI/UX usability engineering, December 2026

Branch `TheLord/uiux-usability-bc7d80`, built on the design-system branch `TheLord/ui-design-audit` (D174–D176). The brief came from the Product Owner on 7 December 2026.

## Deliverables

| # | Deliverable | File | Status |
|---|---|---|---|
| 1 | UI/UX audit report | [01-uiux-audit-report.md](01-uiux-audit-report.md) | Phase A done |
| 2 | Competitive benchmarking report | [02-competitive-benchmarking.md](02-competitive-benchmarking.md) | Phase A done |
| 3 | UI/UX improvement roadmap | [03-improvement-roadmap.md](03-improvement-roadmap.md) | Phase B draft, for the Product Owner's approval. Building waits for the design-system PR to be merged |
| 4 | Design system documentation | [04-design-system.md](04-design-system.md) | Phase B draft of the additions; full documentation in Phase C |
| 5 | User journey assessment | [05-user-journey-assessment.md](05-user-journey-assessment.md) | Baseline done; "after" in Phase D |
| 6 | Role-based experience specification | [06-role-based-experience.md](06-role-based-experience.md) | Phase B draft, for the Product Owner's approval |
| 7 | Before-and-after screenshot gallery | [07-screenshot-gallery.md](07-screenshot-gallery.md) | "Before" done |
| 8 | Accessibility assessment | [08-accessibility-assessment.md](08-accessibility-assessment.md) | Baseline done |
| 9 | Performance comparison | [09-performance-comparison.md](09-performance-comparison.md) | Baseline done |
| 10 | Regression test evidence | 10-regression-test-evidence.md | Phase D |
| 11 | Release impact assessment | 11-release-impact-assessment.md | Phase D |
| 12 | Updated user guide | `docs/user-guide/` | Phase C/D |
| 13 | Updated administrator guide (where affected) | `docs/user-guide/24-administrators.md`, quick start | Phase C/D |
| 14 | Final UI/UX implementation report | 14-final-report.md | Phase D |

## Re-running the measurements

`tests/uiux/measure.mjs` runs on a load-test-seeded scratch database. See the header of the script. It signs in as one person per role and writes `results.json` and screenshots at 4 sizes. `tests/uiux/shrink.mjs` reduces screenshots before they are committed.
