import type { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { ADMIN_EMAIL, assertLoadDatabase } from './guard';
import { loadEmail, startInProcess } from './seed';
import { type Session, signIn } from './sessions';

/**
 * The sub-projects load set (11a.3, D144, spec §13): one parent at the limits, 300 sub-projects (C118) and 500 shared
 * items (C119), added to a database the load-test seed made. `measureSubProjects` then times, against the running test
 * installation (API and worker), the grid's pages, the sub-projects table, the overview, the leader's Home and Projects
 * list, search, and one new shared item authorised until its copies reach every sub-project.
 *
 * Everything is written through the real routes of an in-process app, as the leadership would: the parent is created and
 * started, its shared items proposed by its Project Manager and authorised by its Owner, and each sub-project created by
 * the Project Manager and moved to Planned and Active (which gives it a copy of every shared item, in one transaction).
 * Only the sub-projects' Members are added straight to the database, as the load-test seed adds every membership. Then a
 * share of the copies is given an assignee and a status, so the grid has a mix to show.
 */

export const SUB_PROJECT_PARENT = 'Load Parent Programme';
export const SUB_PROJECTS = 300;
export const SHARED_ITEMS = 500;
/** The parent's Project Manager (load-001, also the Enterprise Administrator) and its Owner, who authorises. */
const PM_EMAIL = ADMIN_EMAIL;
const OWNER_EMAIL = loadEmail(2);
const STAGES_EVERY = 100;

const today = (): string => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const inDays = (n: number): string => new Date(Date.now() + 8 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);

export interface SubProjectSeedSummary {
  parentId: string;
  subProjects: number;
  sharedItems: number;
  /** Copies queued for the worker to make (one per shared item and sub-project). */
  copies: number;
  seconds: number;
  /** Seconds each sub-project took to be created and started (with its 500 copies): median and slowest. */
  subProjectSeconds: { median: number; max: number };
}

export async function seedSubProjects(
  pool: Pool,
  databaseUrl: string,
  opts: { subProjects?: number; sharedItems?: number; log?: (m: string) => void } = {},
): Promise<SubProjectSeedSummary> {
  const subCount = opts.subProjects ?? SUB_PROJECTS;
  const itemCount = opts.sharedItems ?? SHARED_ITEMS;
  const log = opts.log ?? (() => undefined);
  const started = Date.now();
  await assertLoadDatabase(pool);
  if ((await pool.query(`SELECT 1 FROM projects WHERE name = $1`, [SUB_PROJECT_PARENT])).rows[0]) {
    throw new Error(`This database already has "${SUB_PROJECT_PARENT}": the sub-projects seed runs once per database.`);
  }
  const dept = (await pool.query(`SELECT id FROM departments ORDER BY name LIMIT 1`)).rows[0].id as string;
  const ownerId = (await pool.query(`SELECT id FROM users WHERE email = $1`, [OWNER_EMAIL])).rows[0].id as string;
  // Members of the sub-projects: the people who are no virtual person and no Sponsor in the load-test seed.
  const members = (await pool.query(`SELECT id FROM users WHERE email ~ '^load-(0[5-9][0-9]|1[0-9][0-9]|200)@' ORDER BY email`)).rows.map((r) => r.id as string);

  const app = await startInProcess(databaseUrl);
  try {
    const pm = await app.signIn(PM_EMAIL);
    const owner = await app.signIn(OWNER_EMAIL);
    const must = (r: { status: number; body: any }, what: string) => {
      if (r.status >= 300) throw new Error(`Seeding ${what} answered ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`);
      return r.body;
    };
    const parentId = must(
      await pm('POST', '/projects', { name: SUB_PROJECT_PARENT, purpose: 'The same checklist delivered by every branch of Example Organisation.', owningDepartmentId: dept, isParent: true }),
      'the parent',
    ).project.id as string;
    await pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'owner', $4)`, [uuidv7(), parentId, ownerId, today()]);
    for (const to of ['planned', 'active']) must(await pm('POST', `/projects/${parentId}/transition`, { to }), `the parent to ${to}`);
    const stages = (await pool.query(`SELECT id FROM project_stages WHERE project_id = $1 AND status = 'active' ORDER BY position`, [parentId])).rows as Array<{ id: string }>;
    log(`parent "${SUB_PROJECT_PARENT}" created and Active`);

    for (let i = 0; i < itemCount; i++) {
      const p = must(await pm('POST', `/projects/${parentId}/proposals`, { kind: 'action', text: `Checklist item ${String(i + 1).padStart(3, '0')}: prepare the evidence` }), 'a shared item proposal');
      const stageId = stages.length ? stages[Math.floor(i / STAGES_EVERY) % stages.length].id : undefined;
      const a = must(
        await owner('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: inDays(-20 + (i % 120)), description: `What branch teams prepare for checklist item ${i + 1}.`, ...(stageId ? { stageId } : {}) }),
        'a shared item authorisation',
      );
      if (a.record?.kind !== 'shared_item') throw new Error(`An authorised parent proposal became ${a.record?.kind}, not a shared item.`);
      if ((i + 1) % 100 === 0) log(`${i + 1} shared items authorised`);
    }

    const took: number[] = [];
    for (let s = 0; s < subCount; s++) {
      const t0 = Date.now();
      const sub = must(await pm('POST', `/projects/${parentId}/sub-projects`, { name: `Branch ${String(s + 1).padStart(3, '0')}` }), 'a sub-project').id as string;
      await pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', $4)`, [uuidv7(), sub, members[s % members.length], today()]);
      for (const to of ['planned', 'active']) must(await pm('POST', `/projects/${sub}/transition`, { to }), `a sub-project to ${to}`);
      took.push((Date.now() - t0) / 1000);
      if ((s + 1) % 25 === 0) log(`${s + 1} sub-projects created and started`);
    }

    for (const table of ['projects', 'memberships', 'tasks', 'task_events', 'shared_items', 'shared_item_fanouts']) await pool.query(`ANALYZE ${table}`);
    // The copies themselves are made by the worker, through the queue (Draft to Planned queues every live item).
    const copies = (await pool.query(`SELECT count(*)::int AS n FROM shared_item_fanouts f JOIN projects p ON p.id = f.sub_project_id WHERE p.parent_id = $1`, [parentId])).rows[0].n as number;
    const sorted = [...took].sort((x, y) => x - y);
    return {
      parentId,
      subProjects: subCount,
      sharedItems: itemCount,
      copies,
      seconds: Math.round((Date.now() - started) / 1000),
      subProjectSeconds: { median: sorted[Math.floor(sorted.length / 2)] ?? 0, max: sorted[sorted.length - 1] ?? 0 },
    };
  } finally {
    await app.app.close();
  }
}

export interface Timing {
  what: string;
  aimMs?: number;
  /** Each try's reply time, in milliseconds. */
  ms: number[];
  status: number;
  note?: string;
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface SubProjectMeasures {
  timings: Timing[];
  fanOut: { seconds: number | null; aimSeconds: number; progressSeen: string[]; applied: number; total: number };
  /** Seconds from approving one item's removal until every open copy of it was cancelled. */
  removalSeconds: number | null;
}

/** Times the parent's views and one fan-out on the running installation (`base`), signed in as the parent's leadership. */
export async function measureSubProjects(pool: Pool, base: string, readApiLog: () => string, opts: { tries?: number; log?: (m: string) => void } = {}): Promise<SubProjectMeasures> {
  const tries = opts.tries ?? 5;
  const log = opts.log ?? (() => undefined);
  await assertLoadDatabase(pool);
  const parent = (await pool.query(`SELECT id FROM projects WHERE name = $1 AND is_parent`, [SUB_PROJECT_PARENT])).rows[0] as { id: string } | undefined;
  if (!parent) throw new Error('Seed the sub-projects first (--seed-sub-projects).');
  const waiting = (await pool.query(`SELECT count(*)::int AS n FROM shared_item_fanouts f JOIN projects p ON p.id = f.sub_project_id WHERE p.parent_id = $1 AND f.state = 'pending'`, [parent.id])).rows[0].n as number;
  if (waiting > 0) throw new Error(`${waiting} copies are still on their way: let the worker finish making them first.`);
  // A mix for the grid, once: about a third of the copies get an assignee and a status other than Not started.
  const mixed = (await pool.query(`SELECT 1 FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.parent_id = $1 AND t.shared_item_id IS NOT NULL AND t.status <> 'not_started' LIMIT 1`, [parent.id])).rows[0];
  if (!mixed) {
    const parentId = parent.id;
      // A mix for the grid: about a third of the copies have an assignee and a status other than Not started.
      await pool.query(
        `UPDATE tasks t SET assignee_id = m.user_id,
                status = (ARRAY['in_progress', 'completed', 'completed', 'blocked'])[1 + (abs(hashtext(t.id::text)) % 4)],
                completed_at = CASE WHEN (abs(hashtext(t.id::text)) % 4) IN (1, 2) THEN now() END
           FROM memberships m, projects p
          WHERE p.parent_id = $1 AND t.project_id = p.id AND t.shared_item_id IS NOT NULL AND m.project_id = p.id AND m.role = 'member'
            AND abs(hashtext(t.id::text || 'mix')) % 3 = 0`,
        [parentId],
      );
      for (const table of ['tasks', 'task_events']) await pool.query(`ANALYZE ${table}`);
  }
  const pm: Session = await signIn(base, PM_EMAIL, readApiLog);
  const owner: Session = await signIn(base, OWNER_EMAIL, readApiLog);
  const timings: Timing[] = [];
  const time = async (what: string, path: string, aimMs?: number, who: Session = pm) => {
    const ms: number[] = [];
    let status = 0;
    await who.request('GET', path); // warm: the first reply after a restart also fills caches
    for (let i = 0; i < tries; i++) {
      const r = await who.request('GET', path);
      status = r.status;
      ms.push(Math.round(r.ms));
    }
    timings.push({ what, aimMs, ms, status });
    log(`${what}: median ${median(ms)} ms, slowest ${Math.max(...ms)} ms (status ${status})`);
  };
  const p = parent.id;
  await time('Grid, page 1, most overdue first (the default)', `/projects/${p}/grid`, 2000);
  await time('Grid, page 15, by name', `/projects/${p}/grid?page=15&sort=name&dir=asc`, 2000);
  await time('Grid, page 30 (the last), by progress', `/projects/${p}/grid?page=30&sort=progress&dir=desc`, 2000);
  await time('Grid, page 1, by last activity', `/projects/${p}/grid?page=1&sort=activity&dir=desc`, 2000);
  await time('Sub-projects table, page 1', `/projects/${p}/sub-projects`, 2000);
  await time('Parent overview', `/projects/${p}/overview`, 2000);
  await time('Shared items list (500, with progress)', `/projects/${p}/shared-items`, 2000);
  // Home and My tasks are page reads: the load test's 1 s aim (10b spec 13.2).
  await time("The leader's Home (/dashboard/me)", '/dashboard/me?includeArchived=0&showCompleted=0', 1000);
  await time("The leader's My tasks (/dashboard/me with completed tasks)", '/dashboard/me?includeArchived=0&showCompleted=1', 1000);
  await time("The leader's Projects list (GET /projects)", '/projects', 2000);
  await time("The parent's page (GET /projects/:id)", `/projects/${p}`, 2000);
  await time('Search for a branch, as the leader', '/search?q=Branch%20150', 2000);

  // The parent is at the 500-item limit (C119): one item is removed first (approved once, as the Owner), which cancels its
  // copy in every sub-project through the queue; that is timed too.
  const removedItem = (await pool.query(`SELECT id FROM shared_items WHERE parent_id = $1 AND removed_at IS NULL ORDER BY title DESC LIMIT 1`, [p])).rows[0].id as string;
  const r0 = performance.now();
  const removal = await owner.request('POST', `/projects/${p}/changes`, { kind: 'remove_shared_item', targetKind: 'shared_item', targetId: removedItem, terms: { reason: 'Load check: make room for one more item' }, approve: true });
  if (removal.status !== 201) throw new Error(`The load check removal answered ${removal.status}: ${JSON.stringify(removal.body).slice(0, 300)}`);
  timings.push({ what: 'Removing one shared item (the reply, before the copies are cancelled)', ms: [Math.round(removal.ms)], status: removal.status });
  let removalSeconds: number | null = null;
  for (const until = Date.now() + 180_000; Date.now() < until; await sleep(500)) {
    const left = (await pool.query(`SELECT count(*)::int AS n FROM tasks WHERE shared_item_id = $1 AND status NOT IN ('cancelled', 'completed')`, [removedItem])).rows[0].n as number;
    if (left === 0) {
      removalSeconds = Math.round((performance.now() - r0) / 100) / 10;
      break;
    }
  }
  log(`Removal: ${removalSeconds === null ? 'not complete within 180 s' : `${removalSeconds} s`} until every open copy was cancelled`);

  // One more shared item, authorised by the Owner: how long until all 300 copies exist, and what the parent shows meanwhile.
  const proposed = await pm.request('POST', `/projects/${p}/proposals`, { kind: 'action', text: 'Load check: confirm the branch has read the new guidance' });
  if (proposed.status !== 201) throw new Error(`The load check proposal answered ${proposed.status}`);
  const t0 = performance.now();
  const authorised = await owner.request('POST', `/proposals/${proposed.body.proposal.id}/authorise`, { dueOn: inDays(30) });
  if (authorised.status !== 201) throw new Error(`The load check authorisation answered ${authorised.status}: ${JSON.stringify(authorised.body).slice(0, 300)}`);
  const itemId = authorised.body.record.id as string;
  timings.push({ what: 'Authorising one shared item (the reply, before the copies are made)', ms: [Math.round(authorised.ms)], status: authorised.status });
  const progressSeen: string[] = [];
  let seconds: number | null = null;
  let applied = 0;
  let total = 0;
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    const r = await pm.request('GET', `/projects/${p}/shared-items`);
    const item = (r.body?.sharedItems as Array<{ id: string; progress: { applied: number; total: number; pending: number } }> | undefined)?.find((i) => i.id === itemId);
    if (item) {
      applied = item.progress.applied;
      total = item.progress.total;
      const words = `Applied to ${applied} of ${total}`;
      if (progressSeen[progressSeen.length - 1] !== words) progressSeen.push(words);
      if (total > 0 && applied === total && total >= SUB_PROJECTS) {
        seconds = Math.round((performance.now() - t0) / 100) / 10;
        break;
      }
    }
    await sleep(500);
  }
  const copies = (await pool.query(`SELECT count(*)::int AS n FROM tasks WHERE shared_item_id = $1`, [itemId])).rows[0].n as number;
  log(`Fan-out: ${seconds === null ? 'not complete within 180 s' : `${seconds} s`}; ${copies} copies; progress seen: ${progressSeen.join(' → ')}`);
  return { timings, fanOut: { seconds, aimSeconds: 30, progressSeen, applied, total }, removalSeconds };
}

/** The figures as Markdown, for the report and D144. */
export function subProjectReport(m: SubProjectMeasures): string {
  const rows = m.timings.map((t) => {
    const med = median(t.ms);
    const max = Math.max(...t.ms);
    const verdict = t.aimMs === undefined ? '' : max <= t.aimMs ? 'met' : med <= t.aimMs ? 'median met, slowest missed' : 'MISSED';
    return `| ${t.what} | ${med} | ${max} | ${t.status} | ${t.aimMs === undefined ? '' : `${t.aimMs} ms: ${verdict}`} |`;
  });
  const f = m.fanOut;
  return [
    '| What | Median ms | Slowest ms | Status | Aim |',
    '|---|---|---|---|---|',
    ...rows,
    '',
    `Fan-out of one new shared item to ${f.total} sub-projects: ${f.seconds === null ? 'not complete within 180 s' : `${f.seconds} s`} (aim ${f.aimSeconds} s: ${f.seconds !== null && f.seconds <= f.aimSeconds ? 'met' : 'MISSED'}); applied ${f.applied} of ${f.total}.`,
    `Progress the parent showed meanwhile: ${f.progressSeen.join(' → ')}.`,
    `Removing one shared item, until every open copy was cancelled: ${m.removalSeconds === null ? 'not complete within 180 s' : `${m.removalSeconds} s`}.`,
  ].join('\n');
}
