# Final fixes report
Items 1-3, 5-12 done; item 4 deferred (known-issues files have no release-pass chore section; left, the PR will say it).
Server tests not run (controller): review.http, registry.db, migrate, plus any test covering GET /extractions/:id (review.http covers it, now asserts rejectReason).
Web: 748 pass, build ok. tsc clean.
Notes: held items are excluded from the run view by notHeldSql, so the reason needs no extra masking. Guide 08 now says "a small form with a Reason (optional) box". Guide 03 also gained the batch example. Migration 0054 edited in place (unreleased).
