## Result of 2026-12-18

_measured on Dev PC, API in Docker (1 GB, 2 CPU cap), DB in Docker (1 GB, 2 CPU, shared_buffers 256MB), worker on host; not a hardware guarantee_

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

- 10 virtual people at once for 15 minutes, think time 5–20 s, journey seed 1.
- From 2026-12-18T03:20:19.283Z to 2026-12-18T03:35:37.885Z; 2,044 requests in 702 journeys.
- Journeys started: browse 247, read 82, write 104, dashboards 77, search 63, approve 52, extract 37, analytics 40.

### Aims

| Aim | Target | Measured | Result |
|---|---|---|---|
| Page reads (GET) | p95 under 1 s | 35 ms | met |
| Saves (POST/PUT/PATCH/DELETE) | p95 under 2 s | 24 ms | met |
| Errors | none, other than expected refusals | 0 | met |
| AI queue | 2 places honoured, none lost or failed, no wait while a place is free (allowance 5.0 s) | 37 requested, 37 succeeded, 0 failed, 0 lost; at most 2 at once; longest wait with a free place 0.9 s | met |
| Email queue | every email sent within 5 minutes | 5 produced, 5 sent, 0 not sent; slowest 2.1 s | met |

Every aim was met.

### Response times by activity

| Activity | Requests | Errors | Expected refusals | p50 ms | p95 ms | p99 ms |
|---|---|---|---|---|---|---|
| browse | 988 | 0 | 0 | 24 | 35 | 40 |
| read | 410 | 0 | 0 | 8 | 12 | 14 |
| write | 209 | 0 | 0 | 14 | 36 | 39 |
| dashboards | 154 | 0 | 0 | 28 | 38 | 45 |
| search | 63 | 0 | 0 | 31 | 37 | 39 |
| approve | 105 | 0 | 0 | 12 | 21 | 23 |
| extract | 75 | 0 | 0 | 18 | 27 | 60 |
| analytics | 40 | 0 | 0 | 18 | 21 | 23 |
| all | 2044 | 0 | 0 | 13 | 35 | 39 |

### Errors

None.

### Expected refusals

None.

### AI and email jobs

| Queue | Jobs | Wait p50 | Wait p95 | Wait max | Run p50 | Run p95 |
|---|---|---|---|---|---|---|
| AI (extraction, fake provider) | 37 | 0.2 s | 0.5 s | 5.3 s | 5.5 s | 7.9 s |
| Email (created to sent) | 5 | 2.0 s | 2.1 s | 2.1 s | – | – |

### Database

- Connections (most seen, sampled every 5 s): 28 open, 11 running a statement at once.
- Size before 43.8 MB, after 45.1 MB.
- Slowest statements (pg_stat_statements, mean time):

| Mean ms | Calls | Statement |
|---|---|---|
| 14.5 | 551 | `SELECT t.id, t.parent_id AS "parentId", t.depth, t.title, t.assignee_id AS "assigneeId", COALESCE(u.display_name, $5) AS "assigneeName", u.outside AS "assigneeO` |
| 8.3 | 1 | `SELECT t.project_id AS "projectId", t.id, t.parent_id AS "parentId", t.title, t.assignee_id AS "assigneeId", to_char(t.due_on, $2) AS "dueOn", t.status, t.deadl` |
| 4.3 | 63 | `WITH hits AS ( SELECT d.* FROM (SELECT * FROM search_documents UNION ALL SELECT * FROM search_output_documents) d WHERE d.project_id = ANY($1::uuid[]) AND d.kin` |
| 2.7 | 10 | `SELECT to_char(date_trunc($5, t.due_on + $6), $7) AS week, count(*)::int AS n FROM tasks t WHERE t.project_id = ANY($1::uuid[]) AND (t.deleted_at IS NULL AND (t` |
| 2.0 | 10 | `SELECT to_char(date_trunc($4, t.authorised_at AT TIME ZONE $5), $6) AS week, count(*)::int AS n FROM tasks t WHERE t.project_id = ANY($1::uuid[]) AND (t.deleted` |
| 1.8 | 2 | `SELECT pg_database_size(current_database()) AS n` |
| 1.6 | 1 | `SELECT k AS key FROM unnest($1::text[]) AS k WHERE NOT EXISTS (SELECT $2 FROM notification_triggers t WHERE t.key = k)` |
| 1.5 | 33 | `SELECT p.id, p.name, p.status, d.name AS "owningDepartment", COALESCE(json_agg(json_build_object( $1, u.display_name, $2, COALESCE(u.outside, $3), $4, CASE WHEN` |
| 1.3 | 16 | `SELECT b.id, b.project_id AS "projectId", b.cursor, b.kind, b.state AS "meetingState", b.project_status AS "projectStatus", u.n AS "unanalysedCount", u.newest A` |
| 1.0 | 10 | `SELECT to_char(date_trunc($4, a.at AT TIME ZONE $5), $6) AS week, count(*)::int AS n FROM (SELECT x.authorised_at AS at FROM tasks x WHERE x.project_id = ANY($1` |

### Worker lag (job created to job started)

| Queue | Jobs | p95 | Max |
|---|---|---|---|
| ai | 37 | 0.3 s | 0.4 s |
| analysis | 16 | 2.0 s | 2.0 s |
| email | 17 | 2.0 s | 2.0 s |
| quarantine.clean-waiting | 16 | 2.0 s | 2.0 s |
| shared_items.outbox | 16 | 2.0 s | 2.0 s |
| storage | 37 | 1.0 s | 1.2 s |
| storage.outbox | 16 | 2.0 s | 2.0 s |
| sweep | 16 | 2.0 s | 2.0 s |
