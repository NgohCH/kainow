// Action-item digests (spec §8): the content built per recipient, the schedule rule, and the scheduled send.
import { unheldRecordSql } from '../history/deleted-sql';
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import type { EmailRelevance } from '../email/relevance';
import { writeOutbox } from '../email/outbox';
import { type Calendar, isWorkingDay, stepBackWorking } from '../notifications/calendar';
import { type Holder, holdersOf, loadHolders } from '../notifications/recipients';
import type { MembershipRow } from '../projects/membership';
import { type DigestSchedule, type Effective, loadEffectiveMany } from '../notifications/settings';
import { dueSoonEnd } from '../dashboards/due-soon';
import { todayUtc8 } from '../projects/membership';
import { taskLink } from '../records/task-link';
import { NOT_ASSIGNED_NAME } from '../records/tasks';

type Db = Pool | PoolClient;

export const NOTHING_TO_SEND = 'Nothing to send: no open tasks';
export const SEND_REFUSAL = 'Only the Project Manager, Owner or a Sponsor can send action-item emails, and only while the project is Active.';

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STATUS_LABEL: Record<string, string> = { not_started: 'Not started', in_progress: 'In progress', blocked: 'Blocked' };

const dateMs = (d: string): number => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) throw new Error(`Invalid date: ${d}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};
const msDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** "Fri 20 Nov 2026" for a YYYY-MM-DD date. */
export function longDate(d: string): string {
  const dt = new Date(dateMs(d));
  return `${WEEKDAYS[dt.getUTCDay()]} ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`;
}

/** "As at Mon 17 Nov 2026, 09:00 (UTC+8)". */
export function asAtLine(asAt: Date): string {
  const shifted = new Date(asAt.getTime() + 8 * 3_600_000);
  return `As at ${longDate(msDate(shifted.getTime()))}, ${shifted.toISOString().slice(11, 16)} (UTC+8)`;
}

interface OpenTask {
  id: string;
  projectId: string;
  title: string;
  /** Null for a shared copy no one has been given yet: listed under "Not assigned". */
  assigneeId: string | null;
  assignee: string;
  dueOn: string;
  status: string;
  review: boolean;
}

async function openTasks(db: Db, projectIds: string[]): Promise<OpenTask[]> {
  if (projectIds.length === 0) return [];
  const r = await db.query(
    `SELECT t.id, t.project_id AS "projectId", t.title, t.assignee_id AS "assigneeId", u.display_name AS name, u.email,
            to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn", t.status, t.deadline_review_required AS review
       FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
      WHERE t.project_id = ANY($1::uuid[]) AND t.status IN ('not_started', 'in_progress', 'blocked') AND ${unheldRecordSql('t')}`,
    [projectIds],
  );
  return r.rows.map(openTaskOf);
}

/** A task row (with its assignee's display name and email) as a digest lists it. */
const openTaskOf = (x: Record<string, any>): OpenTask => ({
  id: x.id, projectId: x.projectId, title: x.title, assigneeId: x.assigneeId, assignee: x.assigneeId === null ? NOT_ASSIGNED_NAME : ((x.name as string | null) ?? '').trim() || x.email,
  dueOn: x.dueOn, status: x.status, review: x.review,
});

/**
 * The projects a digest covers: the project itself, and for a parent its Active sub-projects (D144, spec §11: the
 * leadership gets one digest per parent covering all its sub-projects), by name. A parent has no tasks of its own.
 */
async function coveredProjects(db: Db, projectId: string): Promise<{ name: string; isParent: boolean; subs: Array<{ id: string; name: string }> }> {
  const p = (await db.query(`SELECT name, is_parent AS "isParent" FROM projects WHERE id = $1`, [projectId])).rows[0] as { name: string; isParent: boolean };
  const subs = p.isParent
    ? ((await db.query(`SELECT id, name FROM projects WHERE parent_id = $1 AND status = 'active' ORDER BY lower(name), name, id`, [projectId])).rows as Array<{ id: string; name: string }>)
    : [];
  return { ...p, subs };
}

/** The number of open tasks in the project, or in a parent's Active sub-projects (not per recipient). */
export async function countOpen(db: Db, projectId: string): Promise<number> {
  const r = await db.query(
    `SELECT count(*)::int AS n FROM tasks t
      WHERE (t.project_id = $1 OR t.project_id IN (SELECT s.id FROM projects s WHERE s.parent_id = $1 AND s.status = 'active'))
        AND t.status IN ('not_started', 'in_progress', 'blocked') AND ${unheldRecordSql('t')}`,
    [projectId],
  );
  return r.rows[0].n;
}

const byDue = (a: OpenTask, b: OpenTask): number =>
  a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

/** One recipient's digest. `forEveryone`: a parent's, the same for every recipient of the run (built once). */
export interface Digest {
  subject: string;
  body: string;
  openCount: number;
  taskIds: string[];
  forEveryone?: true;
}

export async function buildDigest(
  db: Db,
  projectId: string,
  recipientId: string,
  asAt: Date,
  appUrl = '',
): Promise<Digest> {
  const covered = await coveredProjects(db, projectId);
  const today = todayUtc8(asAt);
  const base = appUrl.replace(/\/+$/, '');
  if (!covered.isParent) {
    const tasks = await openTasks(db, [projectId]);
    const parts = [covered.name, asAtLine(asAt), '', ...projectSection(tasks, recipientId, today, base, 'Other open tasks in this project')];
    return { subject: `Action items: ${covered.name}`, body: parts.join('\n'), openCount: tasks.length, taskIds: tasks.map((x) => x.id) };
  }
  return parentDigest(db, projectId, covered, today, asAt, base);
}

/** At most this many tasks are listed for each sub-project in a parent's digest, the most urgent first. */
export const PARENT_DIGEST_TASKS = 5;

/**
 * A parent's digest for its shared leadership (D144, spec §11). A parent may have 300 sub-projects of 500 shared items
 * and their local tasks each (C118, C119), so the digest is bounded. For each Active sub-project with something overdue,
 * due soon (by its own calendar) or blocked, in name order: the three counts, at most PARENT_DIGEST_TASKS of those tasks
 * (overdue first, then due soon, then blocked; earliest due first), and "And n more" with a link to the parent's grid.
 * Sub-projects with nothing urgent are left out. The same for every recipient, and counted in the database: a fixed
 * number of queries, and at most PARENT_DIGEST_TASKS tasks a sub-project read, whatever the number of tasks.
 */
async function parentDigest(
  db: Db,
  parentId: string,
  covered: { name: string; subs: Array<{ id: string; name: string }> },
  today: string,
  asAt: Date,
  base: string,
): Promise<Digest> {
  const ids = covered.subs.map((s) => s.id);
  const calendars = await loadEffectiveMany(db, ids);
  const soonEnds = ids.map((id) => dueSoonEnd(today, (calendars.get(id) as Effective).cal));
  const open = `t.status IN ('not_started', 'in_progress', 'blocked') AND ${unheldRecordSql('t')}`;
  const counts = new Map(
    (
      await db.query<{ id: string; open: number; overdue: number; dueSoon: number; blocked: number; urgent: number }>(
        `SELECT t.project_id AS id, count(*)::int AS open,
                count(*) FILTER (WHERE t.due_on < $2::date)::int AS overdue,
                count(*) FILTER (WHERE t.due_on >= $2::date AND t.due_on <= x.soon)::int AS "dueSoon",
                count(*) FILTER (WHERE t.status = 'blocked')::int AS blocked,
                count(*) FILTER (WHERE t.due_on <= x.soon OR t.status = 'blocked')::int AS urgent
           FROM unnest($1::uuid[], $3::date[]) AS x(id, soon) JOIN tasks t ON t.project_id = x.id
          WHERE ${open}
          GROUP BY t.project_id`,
        [ids, today, soonEnds],
      )
    ).rows.map((r) => [r.id, r]),
  );
  const listed = (
    await db.query(
      `SELECT * FROM (
         SELECT t.id, t.project_id AS "projectId", t.title, t.assignee_id AS "assigneeId", u.display_name AS name, u.email,
                to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn", t.status, t.deadline_review_required AS review,
                row_number() OVER (PARTITION BY t.project_id
                                   ORDER BY CASE WHEN t.due_on < $2::date THEN 0 WHEN t.due_on <= x.soon THEN 1 ELSE 2 END, t.due_on, t.title, t.id) AS n
           FROM unnest($1::uuid[], $3::date[]) AS x(id, soon) JOIN tasks t ON t.project_id = x.id LEFT JOIN users u ON u.id = t.assignee_id
          WHERE ${open} AND (t.due_on <= x.soon OR t.status = 'blocked')
       ) r WHERE r.n <= $4 ORDER BY r."projectId", r.n`,
      [ids, today, soonEnds, PARENT_DIGEST_TASKS],
    )
  ).rows.map(openTaskOf);
  const grid = `${base}/#/projects/${parentId}/grid`;
  const parts = [covered.name, asAtLine(asAt)];
  let openCount = 0;
  for (const sub of covered.subs) {
    const c = counts.get(sub.id);
    openCount += c?.open ?? 0;
    if (!c || c.urgent === 0) continue;
    const mine = listed.filter((t) => t.projectId === sub.id);
    parts.push('', sub.name, `Overdue: ${c.overdue}; Due soon: ${c.dueSoon}; Blocked: ${c.blocked}`, ...mine.map((t) => taskLine(t, today, base)));
    if (c.urgent > mine.length) parts.push(`And ${c.urgent - mine.length} more. See them all on the grid: ${grid}`);
  }
  if (parts.length === 2) parts.push('', openCount === 0 ? 'No open tasks in its sub-projects' : 'Nothing overdue, due soon or blocked in its sub-projects');
  return { subject: `Action items: ${covered.name}`, body: parts.join('\n'), openCount, taskIds: listed.map((x) => x.id), forEveryone: true };
}

/** One task of a digest: its title, assignee, due date, status and marks, and its link. */
function taskLine(t: OpenTask, today: string, base: string): string {
  const marks = [t.dueOn < today ? 'Overdue' : '', t.review ? 'Deadline review required' : ''].filter(Boolean);
  return [
    `- ${t.title}`,
    `  Assignee: ${t.assignee}; Due: ${longDate(t.dueOn)}; Status: ${STATUS_LABEL[t.status] ?? t.status}${marks.length ? `; ${marks.join('; ')}` : ''}`,
    `  ${base}/${taskLink(t.projectId, t.id)}`,
  ].join('\n');
}

/** One project's part of a digest: the recipient's open tasks (overdue first), then everyone else's by assignee. */
function projectSection(tasks: OpenTask[], recipientId: string, today: string, base: string, othersHeading: string): string[] {
  const line = (t: OpenTask): string => taskLine(t, today, base);
  const own = tasks
    .filter((t) => t.assigneeId === recipientId)
    .sort((a, b) => Number(b.dueOn < today) - Number(a.dueOn < today) || byDue(a, b));
  const groups = new Map<string, { assignee: string; list: OpenTask[] }>();
  for (const t of tasks.filter((x) => x.assigneeId !== recipientId)) {
    // Shared copies no one has been given yet are one group, "Not assigned".
    const key = t.assigneeId ?? '';
    const g = groups.get(key) ?? { assignee: t.assignee, list: [] };
    g.list.push(t);
    groups.set(key, g);
  }
  const others = [...groups.values()].sort((a, b) => a.assignee.localeCompare(b.assignee));

  const parts = ['Your open tasks', own.length ? own.map(line).join('\n') : 'None', '', othersHeading];
  if (others.length === 0) parts.push('None');
  for (const g of others) parts.push(g.assignee, ...g.list.sort(byDue).map(line));
  return parts;
}

export interface DigestRecipient { userId: string; email: string }

/**
 * The holders a project's digest goes to. In a sub-project whose parent is Active, the shared leadership gets the
 * parent's digest instead (D144, spec §11), so only the sub-project's own roles count here: a leader who is also, say, an
 * ordinary Member of it still gets this digest.
 */
async function digestHolders(db: Db, projectId: string, today: string): Promise<Holder[]> {
  const parent = (await db.query(`SELECT p.status FROM projects s JOIN projects p ON p.id = s.parent_id WHERE s.id = $1`, [projectId])).rows[0] as { status: string } | undefined;
  if (parent?.status !== 'active') return loadHolders(db, projectId, today);
  const m = await db.query(
    `SELECT m.user_id AS "userId", m.role, to_char(m.starts_on, 'YYYY-MM-DD') AS "startsOn",
            to_char(m.expires_on, 'YYYY-MM-DD') AS "expiresOn", m.revoked_at AS "revokedAt",
            m.held_at AS "heldAt", m.restored_at AS "restoredAt"
       FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.project_id = $1 AND m.from_parent IS NULL AND u.status = 'active'
      ORDER BY m.user_id, m.id`,
    [projectId],
  );
  return holdersOf(m.rows as MembershipRow[], today);
}

/** Holders of an Active project role today with an Active account, minus people away today. An 'off' notice choice still receives digests. */
export async function digestRecipients(db: Db, projectId: string, today: string): Promise<DigestRecipient[]> {
  const holders = await digestHolders(db, projectId, today);
  if (holders.length === 0) return [];
  const r = await db.query(
    `SELECT u.id AS "userId", u.email FROM users u
      WHERE u.id = ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM away_periods a WHERE a.user_id = u.id AND a.removed_at IS NULL
                          AND a.starts_on <= $2::date AND a.ends_on >= $2::date)
      ORDER BY u.id`,
    [holders.map((h) => h.userId), today],
  );
  return r.rows;
}

export const digestRelevance = (projectId: string, taskIds: string[] = [], appUrl = ''): EmailRelevance => ({
  kind: 'project_active',
  projectId,
  ...(taskIds.length > 0 ? { taskIds } : {}),
  ...(appUrl ? { appUrl } : {}),
  scope: 'project',
});

/**
 * A digest cancelled because a task it lists was held or Deleted, or because it held reported text, is queued again
 * rebuilt as at `now` without what is no longer shown (PO, 18 Nov 2026: the held item drops out, the digest still goes).
 * Nothing is queued when the project is no longer Active or no open task is left. Returns whether one was queued.
 */
export async function requeueDigest(db: Db, outboxId: string, now: Date): Promise<boolean> {
  const r = (
    await db.query(
      `SELECT o.to_user_id, o.to_address, o.project_id, o.initiated_by_user, o.digest_run_id, o.relevance, p.status AS project_status
         FROM email_outbox o JOIN projects p ON p.id = o.project_id
        WHERE o.id = $1 AND o.kind = 'digest' AND o.status = 'cancelled' AND o.to_user_id IS NOT NULL`,
      [outboxId],
    )
  ).rows[0];
  if (!r || r.project_status !== 'active') return false;
  const appUrl: string = r.relevance?.appUrl ?? '';
  const d = await buildDigest(db, r.project_id, r.to_user_id, now, appUrl);
  if (d.openCount === 0) return false;
  await writeOutbox(db, {
    toUserId: r.to_user_id, toAddress: r.to_address, subject: d.subject, body: d.body, kind: 'digest', projectId: r.project_id,
    initiatedBy: 'digest', ...(r.initiated_by_user ? { initiatedByUser: r.initiated_by_user } : {}), digestRunId: r.digest_run_id ?? undefined,
    relevance: digestRelevance(r.project_id, d.taskIds, appUrl), replaces: outboxId, now,
  });
  return true;
}

/** Queues one digest email per recipient in the caller's transaction and records the run. Returns the run id. */
export async function queueDigestRun(
  c: PoolClient,
  o: { projectId: string; recipients: DigestRecipient[]; asAt: Date; scheduled: boolean; initiatedBy: string | null; appUrl: string },
): Promise<string> {
  const runId = uuidv7();
  await c.query(
    `INSERT INTO digest_runs (id, project_id, initiated_by_user, scheduled, as_at, recipient_count) VALUES ($1, $2, $3, $4, $5, $6)`,
    [runId, o.projectId, o.initiatedBy, o.scheduled, o.asAt, o.recipients.length],
  );
  let shared: Digest | null = null;
  for (const r of o.recipients) {
    const d: Digest = shared ?? (await buildDigest(c, o.projectId, r.userId, o.asAt, o.appUrl));
    if (d.forEveryone) shared = d;
    await writeOutbox(c, {
      toUserId: r.userId, toAddress: r.email, subject: d.subject, body: d.body, kind: 'digest', projectId: o.projectId,
      initiatedBy: 'digest', ...(o.initiatedBy ? { initiatedByUser: o.initiatedBy } : {}), digestRunId: runId,
      relevance: digestRelevance(o.projectId, d.taskIds, o.appUrl), now: o.asAt,
    });
  }
  return runId;
}

/**
 * The date (YYYY-MM-DD, UTC+8) a scheduled digest is due for at `now`, or null. Daily: today when it is a working day
 * (every day in Calendar mode). Weekly: the chosen weekday, or the working day before when that is not a working day.
 * Due from the chosen time on that date, once; earlier dates are never caught up.
 */
export function scheduledDigestDue(cal: Calendar, schedule: DigestSchedule, now: Date, lastSentDate: string | null): string | null {
  const today = todayUtc8(now);
  if (lastSentDate === today) return null;
  const [h, m] = schedule.time.split(':').map(Number);
  if (now.getTime() < dateMs(today) + (h - 8) * 3_600_000 + m * 60_000) return null;
  if (schedule.frequency === 'daily') return isWorkingDay(cal, today) ? today : null;
  if (schedule.weekday === null) return null;
  const iso = new Date(dateMs(today)).getUTCDay() || 7;
  const monday = dateMs(today) - (iso - 1) * DAY_MS;
  // This week's target and next week's: a holiday target steps back, possibly into this week.
  for (const week of [0, 7]) {
    const target = msDate(monday + (week + schedule.weekday - 1) * DAY_MS);
    const due = isWorkingDay(cal, target) ? target : stepBackWorking(cal, target, 1);
    if (due === today) return today;
  }
  return null;
}

/**
 * Sends the project's scheduled digest if one is due. The trigger row (key `project:<id>:digest:<date>`) is inserted
 * once; whoever inserts it queues the emails in the same transaction. Returns the number of emails queued.
 */
export async function runScheduledDigest(
  pool: Pool,
  project: { id: string },
  cal: Calendar,
  schedule: DigestSchedule | null,
  now: Date,
  appUrl: string,
  noticesFrom: Date | null = null,
): Promise<number> {
  if (!schedule) return 0;
  // By project and kind (index notification_triggers_project_idx); a LIKE on the key cannot use the unique index under a non-C collation.
  const lastRow = (
    await pool.query(`SELECT max(substring(key from '[^:]+$')) AS d FROM notification_triggers WHERE project_id = $1 AND kind = 'digest'`, [project.id])
  ).rows[0];
  const date = scheduledDigestDue(cal, schedule, now, (lastRow?.d as string | null) ?? null);
  if (!date) return 0;
  // A digest whose scheduled time fell before the go-live time is neither sent nor recorded.
  if (noticesFrom) {
    const [h, m] = schedule.time.split(':').map(Number);
    if (dateMs(date) + (h - 8) * 3_600_000 + m * 60_000 < noticesFrom.getTime()) return 0;
  }
  const open = await countOpen(pool, project.id);
  const recipients = open === 0 ? [] : await digestRecipients(pool, project.id, todayUtc8(now));
  const outcome = open === 0 ? 'skipped_obsolete' : recipients.length === 0 ? 'no_recipient' : 'sent';
  const detail = open === 0 ? { reason: 'no open tasks' } : {};
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const ins = await c.query(
      `INSERT INTO notification_triggers (id, key, kind, project_id, record_kind, record_id, fire_at, decided_at, outcome, recipients, detail)
       VALUES ($1, $2, 'digest', $3, 'project', $3, $4, $5, $6, $7::uuid[], $8::jsonb) ON CONFLICT (key) DO NOTHING RETURNING id`,
      [uuidv7(), `project:${project.id}:digest:${date}`, project.id, now, now, outcome, outcome === 'sent' ? recipients.map((r) => r.userId) : [], JSON.stringify(detail)],
    );
    if (!ins.rows[0] || outcome !== 'sent') {
      await c.query('COMMIT');
      return 0;
    }
    await queueDigestRun(c, { projectId: project.id, recipients, asAt: now, scheduled: true, initiatedBy: null, appUrl });
    await c.query('COMMIT');
    return recipients.length;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}
