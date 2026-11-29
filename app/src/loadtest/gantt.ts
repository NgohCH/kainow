import type { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { ADMIN_EMAIL, assertLoadDatabase } from './guard';
import { loadEmail, startInProcess } from './seed';
import { type Session, signIn } from './sessions';
import { SUB_PROJECT_PARENT, type Timing } from './sub-projects';

/**
 * The Gantt load set (11a.4, D145, spec §11): one Active project at the size the spec names, 500 tasks with 1,000
 * "starts after" links, added to a database the load-test seed made (`--seed-gantt`, a separate step, so `--seed` stays
 * as it was for the other measures). `measureSchedule` (`--schedule`) then times `GET /projects/:id/schedule` on it, cold
 * and warm, and the parent's schedule page when the sub-projects set (`--seed-sub-projects`) is in the same database.
 *
 * The project is created and started through the real routes of an in-process app (load-001 its Project Manager,
 * load-002 its Owner); its tasks and links are set-based SQL, as the load-test seed writes its tasks.
 *
 * Tasks (n = 0 … 499), due in order of n over about 5 months from 40 days ago, each with a planned start 0 to 4 days
 * before its due date: 0–79 Completed, 80–99 Cancelled (n % 5 = 0) or Completed, 100–159 In progress (every 10th
 * Blocked), the rest Not started; 30 subtasks (n ≥ 200, n % 10 = 5, under task n − 1). Links always point to an earlier
 * task, so there is no loop: n starts after n − 1 (unless n % 20 = 0), after n − 20 (n ≥ 20) and after n − 7 (7 ≤ n ≤ 51):
 * 475 + 480 + 45 = 1,000, at most 3 per task (the limit is 20, C120).
 */

export const GANTT_PROJECT = 'Load Gantt Project';
export const GANTT_TASKS = 500;
export const GANTT_LINKS = 1000;
const PM_EMAIL = ADMIN_EMAIL;
const OWNER_EMAIL = loadEmail(2);
const MEMBER_EMAIL = loadEmail(51);

const today = (): string => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

/** The links of the set, as [task n, starts after task m] pairs (pure, so it is tested without a database). */
export function ganttLinks(tasks = GANTT_TASKS): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let n = 1; n < tasks; n++) if (n % 20 !== 0) out.push([n, n - 1]);
  for (let n = 20; n < tasks; n++) out.push([n, n - 20]);
  for (let n = 7; n <= 51 && n < tasks; n++) out.push([n, n - 7]);
  return out;
}

export interface GanttSeedSummary {
  projectId: string;
  tasks: number;
  links: number;
  seconds: number;
}

export async function seedGantt(pool: Pool, databaseUrl: string, opts: { log?: (m: string) => void } = {}): Promise<GanttSeedSummary> {
  const log = opts.log ?? (() => undefined);
  const started = Date.now();
  await assertLoadDatabase(pool);
  if ((await pool.query(`SELECT 1 FROM projects WHERE name = $1`, [GANTT_PROJECT])).rows[0]) {
    throw new Error(`This database already has "${GANTT_PROJECT}": the Gantt seed runs once per database.`);
  }
  const dept = (await pool.query(`SELECT id FROM departments ORDER BY name LIMIT 1`)).rows[0].id as string;
  const id = async (email: string) => (await pool.query(`SELECT id FROM users WHERE email = $1`, [email])).rows[0].id as string;
  const [pmId, ownerId, memberId] = [await id(PM_EMAIL), await id(OWNER_EMAIL), await id(MEMBER_EMAIL)];

  const app = await startInProcess(databaseUrl);
  let projectId: string;
  try {
    const pm = await app.signIn(PM_EMAIL);
    const must = (r: { status: number; body: any }, what: string) => {
      if (r.status >= 300) throw new Error(`Seeding ${what} answered ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`);
      return r.body;
    };
    projectId = must(
      await pm('POST', '/projects', { name: GANTT_PROJECT, purpose: 'A long programme of linked work for Example Organisation, to time the Gantt chart.', owningDepartmentId: dept }),
      'the project',
    ).project.id as string;
    await pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'owner', $5), ($4, $2, $6, 'member', $5)`, [
      uuidv7(),
      projectId,
      ownerId,
      uuidv7(),
      today(),
      memberId,
    ]);
    for (const to of ['planned', 'active']) must(await pm('POST', `/projects/${projectId}/transition`, { to }), `the project to ${to}`);
  } finally {
    await app.app.close();
  }
  log(`"${GANTT_PROJECT}" created and Active`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE projects SET planned_end = ($2::date + 150) WHERE id = $1`, [projectId, today()]);
    await client.query(
      `CREATE TEMP TABLE gantt_tasks ON COMMIT DROP AS
       SELECT n, md5('load-gantt-task-' || n)::uuid AS id,
              $1::date - 40 + (n * 3) / 10 AS due_on,
              CASE WHEN n < 80 THEN 'completed'
                   WHEN n < 100 THEN CASE WHEN n % 5 = 0 THEN 'cancelled' ELSE 'completed' END
                   WHEN n < 160 THEN CASE WHEN n % 10 = 3 THEN 'blocked' ELSE 'in_progress' END
                   ELSE 'not_started' END AS status,
              CASE WHEN n >= 200 AND n % 10 = 5 THEN md5('load-gantt-task-' || (n - 1))::uuid END AS parent_id
         FROM generate_series(0, ${GANTT_TASKS - 1}) n`,
      [today()],
    );
    await client.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, planned_start, due_on, status, authorised_by, authorised_at, completed_at)
       SELECT id, $1, parent_id, CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END,
              (ARRAY['Survey', 'Design', 'Procure', 'Build', 'Inspect', 'Train', 'Hand over'])[n % 7 + 1] || ' step ' || lpad((n + 1)::text, 3, '0'),
              CASE WHEN n % 3 = 0 THEN $2::uuid ELSE $3::uuid END,
              due_on - (n % 5), due_on, status, $2, now() - interval '50 days',
              CASE WHEN status = 'completed' THEN (due_on - (n % 3))::timestamp + interval '10 hours' END
         FROM gantt_tasks ORDER BY n`,
      [projectId, pmId, memberId],
    );
    await client.query(
      `INSERT INTO task_events (id, task_id, kind, from_status, to_status, actor_id, at)
       SELECT md5('load-gantt-tev-' || id)::uuid, id, 'authorised', NULL, 'not_started', $1, now() - interval '50 days' FROM gantt_tasks`,
      [pmId],
    );
    const pairs = ganttLinks();
    await client.query(
      `INSERT INTO task_start_links (task_id, after_task_id, project_id, added_by, added_at)
       SELECT md5('load-gantt-task-' || l.n)::uuid, md5('load-gantt-task-' || l.m)::uuid, $1, $2, now() - interval '50 days'
         FROM unnest($3::int[], $4::int[]) AS l(n, m)`,
      [projectId, pmId, pairs.map((p) => p[0]), pairs.map((p) => p[1])],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  for (const table of ['tasks', 'task_events', 'task_start_links']) await pool.query(`ANALYZE ${table}`);
  const tasks = (await pool.query(`SELECT count(*)::int AS n FROM tasks WHERE project_id = $1`, [projectId])).rows[0].n as number;
  const links = (await pool.query(`SELECT count(*)::int AS n FROM task_start_links WHERE project_id = $1`, [projectId])).rows[0].n as number;
  return { projectId, tasks, links, seconds: Math.round((Date.now() - started) / 1000) };
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export interface ScheduleMeasures {
  timings: Timing[];
  /** How "cold" was made: what the report says. */
  coldBy: string;
}

/**
 * Times `/schedule` on the running installation (`base`), as load-001 (the Gantt project's and the parent's Project
 * Manager). Cold: the project's schedule version is raised just before each try, which is what any change to a task, a
 * link or the calendar does, so the forecast is worked out afresh (the cache is keyed by version). On a parent, every
 * sub-project's version is raised too. Warm: the same reply again, from the cache.
 */
export async function measureSchedule(pool: Pool, base: string, readApiLog: () => string, opts: { tries?: number; log?: (m: string) => void } = {}): Promise<ScheduleMeasures> {
  const tries = opts.tries ?? 5;
  const log = opts.log ?? (() => undefined);
  await assertLoadDatabase(pool);
  const gantt = (await pool.query(`SELECT id FROM projects WHERE name = $1`, [GANTT_PROJECT])).rows[0] as { id: string } | undefined;
  const parent = (await pool.query(`SELECT id FROM projects WHERE name = $1 AND is_parent`, [SUB_PROJECT_PARENT])).rows[0] as { id: string } | undefined;
  if (!gantt && !parent) throw new Error('Seed the Gantt project (--seed-gantt) or the sub-projects (--seed-sub-projects) first.');
  const pm: Session = await signIn(base, PM_EMAIL, readApiLog);
  const timings: Timing[] = [];
  const raise = async (projectId: string, withSubProjects: boolean) => {
    await pool.query(`UPDATE projects SET schedule_version = schedule_version + 1 WHERE id = $1${withSubProjects ? ' OR parent_id = $1' : ''}`, [projectId]);
  };
  const time = async (what: string, path: string, aimMs: number | undefined, cold: (() => Promise<void>) | null) => {
    const ms: number[] = [];
    let status = 0;
    let note: string | undefined;
    if (!cold) await pm.request('GET', path); // warm: fill the cache once
    for (let i = 0; i < tries; i++) {
      if (cold) await cold();
      const r = await pm.request('GET', path);
      status = r.status;
      ms.push(Math.round(r.ms));
      if (r.status === 200 && !note) note = describe(r.body);
    }
    timings.push({ what, aimMs, ms, status, note });
    log(`${what}: median ${median(ms)} ms, slowest ${Math.max(...ms)} ms (status ${status})${note ? `; ${note}` : ''}`);
  };
  if (gantt) {
    const g = gantt.id;
    await time('Gantt project /schedule, 500 tasks and 1,000 links, cold', `/projects/${g}/schedule`, 500, () => raise(g, false));
    await time('Gantt project /schedule, 500 tasks and 1,000 links, warm', `/projects/${g}/schedule`, 500, null);
  }
  if (parent) {
    const p = parent.id;
    await time('Parent /schedule page 1, 300 sub-projects, cold', `/projects/${p}/schedule`, 2000, () => raise(p, true));
    await time('Parent /schedule page 1, 300 sub-projects, warm', `/projects/${p}/schedule`, 2000, null);
    await time('Parent /schedule page 30 by name, warm', `/projects/${p}/schedule?page=30&sort=name&dir=asc`, 2000, null);
    const sub = (await pool.query(`SELECT id FROM projects WHERE parent_id = $1 ORDER BY name LIMIT 1`, [p])).rows[0]?.id as string | undefined;
    if (sub) await time('Parent row expanded (500 shared items of one sub-project), warm', `/projects/${p}/schedule/sub-projects/${sub}`, 2000, null);
  }
  return { timings, coldBy: 'the project’s schedule version raised before each try (on the parent, every sub-project’s too), as any change to a task, a link or the calendar does' };
}

/** A few words on what a reply held, so the report shows the reply was the full one. */
function describe(body: any): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  if (Array.isArray(body.rows) && typeof body.pages === 'number') return `${body.rows.length} rows on page ${body.page} of ${body.pages} (${body.total} sub-projects), forecast finish ${body.forecastFinish ?? 'none'}`;
  if (Array.isArray(body.rows)) {
    const critical = body.rows.filter((r: any) => r.critical).length;
    const links = body.rows.reduce((n: number, r: any) => n + (Array.isArray(r.startsAfter) ? r.startsAfter.length : 0), 0);
    return `${body.rows.length} rows, ${links} links, ${critical} critical, forecast finish ${body.forecastFinish ?? 'none'}`;
  }
  if (Array.isArray(body.sharedItems)) return `${body.sharedItems.length} shared items, ${body.localCount} local items counted`;
  return undefined;
}

/** The figures as Markdown, for the report and D145. */
export function scheduleReport(m: ScheduleMeasures, browser?: { ms: number[]; aimMs: number }): string {
  const rows = m.timings.map((t) => {
    const med = median(t.ms);
    const max = Math.max(...t.ms);
    const verdict = t.aimMs === undefined ? '' : max <= t.aimMs ? 'met' : med <= t.aimMs ? 'median met, slowest missed' : 'MISSED';
    return `| ${t.what} | ${med} | ${max} | ${t.status} | ${t.aimMs === undefined ? '' : `${t.aimMs} ms: ${verdict}`} | ${t.note ?? ''} |`;
  });
  const lines = ['| What | Median ms | Slowest ms | Status | Aim | Reply |', '|---|---|---|---|---|---|', ...rows, '', `Cold means ${m.coldBy}.`];
  if (browser) lines.push(`The Gantt drawn in the browser (navigation to the bars visible): median ${median(browser.ms)} ms, slowest ${Math.max(...browser.ms)} ms (aim ${browser.aimMs} ms).`);
  return lines.join('\n');
}
