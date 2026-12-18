-- Two lookups that read a whole table (docs/performance/2026-12-review.md, finding 3); indexes only, no data changes.
-- The Work tab's "followed by" column looks up the follow-up of each task it lists: without this index PostgreSQL read
-- every task of the organisation once per listed row (14.6 ms for 75 rows of 3,000 tasks; 1.0 ms with it).
CREATE INDEX tasks_follows_idx ON tasks (follows_task_id) WHERE follows_task_id IS NOT NULL;
-- A project's decisions (its list, dashboard counts, reports and exports) are read by project; tasks and risks already
-- have such an index.
CREATE INDEX decisions_project_idx ON decisions (project_id);
