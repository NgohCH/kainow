## Result of 2026-12-18

_measured on Dev PC; API in Docker capped 256 MB / 1 CPU (heap 160 MB); DB in Docker capped 512 MB / 1 CPU (shared_buffers 128MB); worker on host (heap 160 MB); think 1-3 s (about 6x normal pace); not a hardware guarantee_

### Machine

| | |
|---|---|
| Operating system | Windows_NT 10.0.26300 |
| CPU | 12th Gen Intel(R) Core(TM) i7-1260P (16 logical cores) |
| Memory | 32 GB |
| Disk | NVMe SSD |
| Docker | Docker 29.9.2 |
| Node | v24.22.1 |
| Database | PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) |

### Parameters

- 10 virtual people at once for 10 minutes, think time 1–3 s, journey seed 1.
- From 2026-12-18T03:42:57.945Z to 2026-12-18T03:52:59.549Z; 8,630 requests in 2,881 journeys.
- Journeys started: browse 1020, read 410, write 395, dashboards 291, search 250, approve 214, extract 146, analytics 155.

### Aims

| Aim | Target | Measured | Result |
|---|---|---|---|
| Page reads (GET) | p95 under 1 s | 37 ms | met |
| Saves (POST/PUT/PATCH/DELETE) | p95 under 2 s | 20 ms | met |
| Errors | none, other than expected refusals | 0 | met |
| AI queue | 2 places honoured, none lost or failed, no wait while a place is free (allowance 5.0 s) | 146 requested, 146 succeeded, 0 failed, 0 lost; at most 2 at once; longest wait with a free place 103.9 s | missed |
| Email queue | every email sent within 5 minutes | 345 produced, 345 sent, 0 not sent; slowest 64.8 s | met |

Missed: AI queue. Reported to the Product Owner, who decides.

### Response times by activity

| Activity | Requests | Errors | Expected refusals | p50 ms | p95 ms | p99 ms |
|---|---|---|---|---|---|---|
| browse | 4080 | 0 | 0 | 29 | 39 | 77 |
| read | 2050 | 0 | 0 | 8 | 11 | 15 |
| write | 791 | 0 | 0 | 13 | 36 | 44 |
| dashboards | 582 | 0 | 0 | 29 | 40 | 53 |
| search | 250 | 0 | 0 | 28 | 38 | 71 |
| approve | 429 | 0 | 0 | 10 | 19 | 24 |
| extract | 293 | 0 | 0 | 16 | 23 | 46 |
| analytics | 155 | 0 | 0 | 17 | 21 | 27 |
| all | 8630 | 0 | 0 | 12 | 36 | 62 |

### Errors

None.

### Expected refusals

None.

### AI and email jobs

| Queue | Jobs | Wait p50 | Wait p95 | Wait max | Run p50 | Run p95 |
|---|---|---|---|---|---|---|
| AI (extraction, fake provider) | 146 | 3.2 s | 50.9 s | 159.6 s | 5.4 s | 7.6 s |
| Email (created to sent) | 345 | 23.9 s | 64.3 s | 64.8 s | – | – |

### Database

- Connections (most seen, sampled every 5 s): 41 open, 8 running a statement at once.
- Size before 38.7 MB, after 48.0 MB.
- Slowest statements (pg_stat_statements, mean time):

| Mean ms | Calls | Statement |
|---|---|---|
| 21.2 | 1 | `SELECT n.id, n.user_id AS "userId", n.project_id AS "projectId", n.urgent, n.summary, n.link, n.trigger_id AS "triggerId", t.fire_at AS "fireAt", t.record_kind ` |
| 16.9 | 2260 | `SELECT t.id, t.parent_id AS "parentId", t.depth, t.title, t.assignee_id AS "assigneeId", COALESCE(u.display_name, $5) AS "assigneeName", u.outside AS "assigneeO` |
| 8.8 | 1 | `SELECT t.project_id AS "projectId", t.id, t.parent_id AS "parentId", t.title, t.assignee_id AS "assigneeId", to_char(t.due_on, $2) AS "dueOn", t.status, t.deadl` |
| 4.9 | 250 | `WITH hits AS ( SELECT d.* FROM (SELECT * FROM search_documents UNION ALL SELECT * FROM search_output_documents) d WHERE d.project_id = ANY($1::uuid[]) AND d.kin` |
| 3.1 | 40 | `SELECT to_char(date_trunc($5, t.due_on + $6), $7) AS week, count(*)::int AS n FROM tasks t WHERE t.project_id = ANY($1::uuid[]) AND (t.deleted_at IS NULL AND (t` |
| 2.1 | 40 | `SELECT to_char(date_trunc($4, t.authorised_at AT TIME ZONE $5), $6) AS week, count(*)::int AS n FROM tasks t WHERE t.project_id = ANY($1::uuid[]) AND (t.deleted` |
| 1.7 | 2 | `SELECT pg_database_size(current_database()) AS n` |
| 1.5 | 109 | `SELECT p.id, p.name, p.status, d.name AS "owningDepartment", COALESCE(json_agg(json_build_object( $1, u.display_name, $2, COALESCE(u.outside, $3), $4, CASE WHEN` |
| 1.2 | 12 | `SELECT b.id, b.project_id AS "projectId", b.cursor, b.kind, b.state AS "meetingState", b.project_status AS "projectStatus", u.n AS "unanalysedCount", u.newest A` |
| 1.1 | 40 | `SELECT to_char(date_trunc($4, a.at AT TIME ZONE $5), $6) AS week, count(*)::int AS n FROM (SELECT x.authorised_at AS at FROM tasks x WHERE x.project_id = ANY($1` |

### Worker lag (job created to job started)

| Queue | Jobs | p95 | Max |
|---|---|---|---|
| ai | 147 | 5.2 s | 16.2 s |
| analysis | 12 | 2.0 s | 2.0 s |
| email | 13 | 1.9 s | 1.9 s |
| quarantine.clean-waiting | 12 | 2.0 s | 2.0 s |
| shared_items.outbox | 12 | 2.0 s | 2.0 s |
| storage | 596 | 80.1 s | 87.2 s |
| storage.outbox | 12 | 2.0 s | 2.0 s |
| sweep | 12 | 2.0 s | 2.0 s |

### Conditions

- 6 emails of the run were cancelled by the app (not counted as produced).
