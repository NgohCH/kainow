// "Starts after" links between tasks of one project (11a.4, D145, spec §4): storing, checking and reading them.
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { UUID } from '../common/uuid7';
import { isCalendarDate } from '../extraction/due';
import { shown } from '../dashboards/project-dashboard.service';
import { DELETED_LINK, liveRecordSql } from '../history/deleted-sql';
import type { ProjectContext } from '../projects/access.service';
import type { TaskStatus } from '../records/tasks';
import { findLoop } from './loops';

/** Most tasks one task may start after (C120). */
export const MAX_START_LINKS = 20;
export const TOO_MANY_START_LINKS = `A task can start after at most ${MAX_START_LINKS} tasks.`;
export const START_LINK_OTHER_PROJECT = 'A task can only start after another task of the same project.';
export const START_LINKS_FORM = 'List the tasks it starts after by their ids.';
/** How a task that is held for review, and not yet cleaned, is written in a loop message: never by its title. */
export const UNSEEN_TASK = 'a task you cannot see';
export const startLoop = (titles: string[]) => `This would make a loop: ${titles.join(' → ')}`;

type Db = Pool | PoolClient;

/** Held for review and not yet cleaned, Deleted or not: such a task is never named, listed or shown by its id. */
const heldSql = (alias: string): string =>
  `(${alias}.held_case_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM quarantine_cases hq WHERE hq.id = ${alias}.held_case_id AND hq.state = 'cleaned'))`;

/** The ids a request gives, each once, in order; anything but a list of ids is refused. */
export function readStartLinks(v: unknown): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !UUID.test(x))) throw new BadRequestException(START_LINKS_FORM);
  return [...new Set(v as string[])];
}

/**
 * Replaces a task's whole "starts after" list (in the caller's transaction). The ids given are what the person sees:
 * a link to a task held for review and not yet cleaned is kept even when not listed, since they cannot see it, and it
 * counts toward the limit. Refuses more than 20, a task that is not a non-deleted task of the same project, and a loop.
 */
export async function setStartLinks(
  c: PoolClient,
  ctx: ProjectContext,
  taskId: string,
  afterIds: string[],
  userId: string,
  at: Date,
): Promise<{ added: string[]; removed: string[] }> {
  const projectId = ctx.project.id;
  const given = [...new Set(afterIds)];
  if (given.length > MAX_START_LINKS) throw new BadRequestException(TOO_MANY_START_LINKS);
  // One project's links change one request at a time, so two requests cannot each close half of a loop.
  await c.query(`SELECT pg_advisory_xact_lock(hashtext('task_start_links'), hashtext($1::text))`, [projectId]);
  await c.query(`SELECT 1 FROM tasks WHERE id = $1 FOR UPDATE`, [taskId]);
  const current = (
    await c.query<{ id: string; live: boolean }>(
      `SELECT l.after_task_id AS id, NOT ${heldSql('a')} AS live
         FROM task_start_links l JOIN tasks a ON a.id = l.after_task_id WHERE l.task_id = $1`,
      [taskId],
    )
  ).rows;
  const unseen = current.filter((r) => !r.live).map((r) => r.id);
  const wanted = [...new Set([...given, ...unseen])];
  if (wanted.length > MAX_START_LINKS) throw new BadRequestException(TOO_MANY_START_LINKS);
  // A link already there stays as it is (a Deleted or held target included); a new one must be a live task of this
  // project (neither Deleted nor held uncleaned), in any status. The same answer for another project's task, a held
  // one and no task at all: a held task is never linked anew.
  const fresh = given.filter((id) => !current.some((r) => r.id === id));
  if (fresh.length > 0) {
    const ok = (
      await c.query<{ id: string }>(`SELECT t.id FROM tasks t WHERE t.id = ANY($1::uuid[]) AND t.project_id = $2 AND ${liveRecordSql('t')}`, [fresh, projectId])
    ).rows;
    if (ok.length !== fresh.length) throw new BadRequestException(START_LINK_OTHER_PROJECT);
  }
  // Links through a Deleted task are ignored in the calculations (spec §4), so they cannot close a loop either.
  const edges = (
    await c.query<{ t: string; a: string }>(
      // Driven by the project's links (not a join of tasks with tasks), so the plan stays small whatever the
      // planner believes about the tasks table, e.g. many tasks made in one transaction (an import batch).
      `SELECT l.task_id AS t, l.after_task_id AS a FROM task_start_links l
        WHERE l.project_id = $1 AND l.task_id <> $2
          AND NOT EXISTS (SELECT 1 FROM tasks d WHERE d.id IN (l.task_id, l.after_task_id) AND d.deleted_at IS NOT NULL)`,
      [projectId, taskId],
    )
  ).rows.map((r) => [r.t, r.a] as [string, string]);
  const loop = findLoop(edges, wanted.map((a) => [taskId, a] as [string, string]));
  if (loop) {
    const named = (
      await c.query<{ id: string; title: string; live: boolean }>(
        `SELECT x.id, ${shown('x', 'task', 'title')} AS title, ${liveRecordSql('x')} AS live FROM tasks x WHERE x.id = ANY($1::uuid[])`,
        [loop],
      )
    ).rows;
    const byId = new Map(named.map((r) => [r.id, r.live ? r.title : UNSEEN_TASK]));
    const titles = [...loop, loop[0]].map((id) => byId.get(id) ?? UNSEEN_TASK);
    throw new ConflictException(startLoop(titles));
  }
  const before = new Set(current.map((r) => r.id));
  const after = new Set(wanted);
  const added = wanted.filter((id) => !before.has(id));
  const removed = current.map((r) => r.id).filter((id) => !after.has(id));
  if (removed.length > 0) await c.query(`DELETE FROM task_start_links WHERE task_id = $1 AND after_task_id = ANY($2::uuid[])`, [taskId, removed]);
  for (const id of added) {
    await c.query(`INSERT INTO task_start_links (task_id, after_task_id, project_id, added_by, added_at) VALUES ($1, $2, $3, $4, $5)`, [taskId, id, projectId, userId, at]);
  }
  return { added, removed };
}

export interface StartLink {
  id: string;
  title: string;
  status: TaskStatus | 'deleted';
}

/**
 * What each task starts after, as every reader may see it: a target held for review and not yet cleaned (Deleted or not)
 * is never listed; a Deleted one is listed as deleted, without its title; the others by their shown title.
 */
export async function startLinksFor(db: Db, taskIds: string[]): Promise<Map<string, StartLink[]>> {
  const out = new Map<string, StartLink[]>();
  if (taskIds.length === 0) return out;
  const { rows } = await db.query<{ taskId: string; id: string; title: string; status: TaskStatus | 'deleted' }>(
    `SELECT l.task_id AS "taskId", a.id,
            CASE WHEN a.deleted_at IS NOT NULL THEN '${DELETED_LINK}' ELSE ${shown('a', 'task', 'title')} END AS title,
            CASE WHEN a.deleted_at IS NOT NULL THEN 'deleted' ELSE a.status END AS status
       FROM task_start_links l JOIN tasks a ON a.id = l.after_task_id
      WHERE l.task_id = ANY($1::uuid[]) AND NOT ${heldSql('a')}
      ORDER BY l.added_at, a.due_on, a.id`,
    [taskIds],
  );
  for (const { taskId, ...link } of rows) out.set(taskId, [...(out.get(taskId) ?? []), link]);
  return out;
}

/** Each id as a reader may see it named: its shown title, "a deleted record", or "a task you cannot see" (and no id). */
export async function namedTasks(db: Db, ids: string[]): Promise<Map<string, { id: string | null; title: string }>> {
  const out = new Map<string, { id: string | null; title: string }>();
  if (ids.length === 0) return out;
  const { rows } = await db.query<{ id: string; title: string; deleted: boolean; held: boolean }>(
    `SELECT x.id, ${shown('x', 'task', 'title')} AS title, x.deleted_at IS NOT NULL AS deleted, ${heldSql('x')} AS held FROM tasks x WHERE x.id = ANY($1::uuid[])`,
    [ids],
  );
  // Held first: a Deleted task that is also held is unseen, not "a deleted record" with its id.
  for (const r of rows) {
    out.set(r.id, r.held ? { id: null, title: UNSEEN_TASK } : r.deleted ? { id: r.id, title: DELETED_LINK } : { id: r.id, title: r.title });
  }
  for (const id of ids) if (!out.has(id)) out.set(id, { id: null, title: UNSEEN_TASK });
  return out;
}

export const START_AFTER_DUE = 'The planned start must be on or before the due date.';
const DATE_FORM = 'Dates must be in the form YYYY-MM-DD.';

/** A planned start as a request gives it: a date, or null (none) for null or blank. */
export function readPlannedStart(v: unknown): string | null {
  if (v === null || v === '') return null;
  if (!isCalendarDate(v)) throw new BadRequestException(DATE_FORM);
  return v;
}

/** Refuses a planned start after the due date (both 'YYYY-MM-DD'). */
export function checkStartBeforeDue(plannedStart: string | null, dueOn: string): void {
  if (plannedStart !== null && plannedStart > dueOn) throw new BadRequestException(START_AFTER_DUE);
}
