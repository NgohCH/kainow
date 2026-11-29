// Why a reschedule line differs (11a.4, spec §7), stored as data and worded only when read. Another task's title is
// never stored with the request or in the history: cleaning a held task reaches only its own rows, so a copied title
// would stay readable after the task was held. The task it starts after is named as each reader may see it then.
import { BadRequestException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { UUID } from '../common/uuid7';
import { shown } from '../dashboards/shown';
import { liveRecordSql } from '../history/deleted-sql';

export type RescheduleCause = { kind: 'pushed'; afterTaskId: string | null; lateDays: number } | { kind: 'overdue' };

/** The stored reason of every reschedule request and the note of its history entry: fixed, naming no other record. */
export const RESCHEDULED_NOTE = 'Rescheduled from the forecast.';
export const UNSEEN_PREDECESSOR = 'a task you cannot see';
/** A reschedule's dates and cause are worked out by the server; to change them, it is withdrawn and sent again. */
export const RESCHEDULE_NO_REVISE = 'A reschedule cannot be revised. Withdraw it and send a new Reschedule instead.';
/** A predecessor's title is cut to this many characters in the wording. */
const TITLE_IN_REASON = 200;
const BAD_CAUSE = 'Choose why the task is rescheduled.';

const lateText = (n: number): string => (n === 1 ? '1 working day late' : `${n} working days late`);
const cut = (title: string): string => (title.length > TITLE_IN_REASON ? `${title.slice(0, TITLE_IN_REASON - 1)}…` : title);

/** A cause as stored terms give it; refused (400) when malformed. */
export function readCause(v: unknown): RescheduleCause {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  if (o.kind === 'overdue') return { kind: 'overdue' };
  if (o.kind !== 'pushed') throw new BadRequestException(BAD_CAUSE);
  const after = o.afterTaskId ?? null;
  if (after !== null && (typeof after !== 'string' || !UUID.test(after))) throw new BadRequestException(BAD_CAUSE);
  if (typeof o.lateDays !== 'number' || !Number.isInteger(o.lateDays) || o.lateDays < 0) throw new BadRequestException(BAD_CAUSE);
  return { kind: 'pushed', afterTaskId: after as string | null, lateDays: o.lateDays };
}

/** "starts after <title>, forecast n working days late", or "overdue". `title` undefined: a task the reader cannot see. */
export function wordCause(cause: RescheduleCause, title: string | undefined): string {
  if (cause.kind === 'overdue') return 'overdue';
  const name = title === undefined ? UNSEEN_PREDECESSOR : cut(title);
  return cause.lateDays > 0 ? `starts after ${name}, forecast ${lateText(cause.lateDays)}` : `starts after ${name}`;
}

/**
 * The shown titles of those of `ids` that every reader may see now (not Deleted, not held and uncleaned), each only when
 * it is a task of the project given with it: a cause is never worded with another project's task, whoever reads it.
 */
async function liveTitles(db: Pool | PoolClient, pairs: Array<{ id: string; projectId: string }>): Promise<Map<string, string>> {
  if (pairs.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; projectId: string; title: string }>(
    `SELECT x.id, x.project_id AS "projectId", ${shown('x', 'task', 'title')} AS title
       FROM tasks x JOIN unnest($1::uuid[], $2::uuid[]) AS w(id, project_id) ON w.id = x.id AND w.project_id = x.project_id
      WHERE ${liveRecordSql('x')}`,
    [pairs.map((p) => p.id), pairs.map((p) => p.projectId)],
  );
  return new Map(rows.map((r) => [`${r.id}:${r.projectId}`, r.title]));
}

/**
 * Causes as a reader may see them now, each with the project of its request (or history entry): the predecessor's id
 * kept only while it is a visible task of that project (else null), and the wording. Null in, null out (a request or
 * entry that has no cause).
 */
export async function shownCauses(
  db: Pool | PoolClient,
  items: Array<{ cause: RescheduleCause | null; projectId: string }>,
): Promise<Array<{ cause: RescheduleCause; reason: string } | null>> {
  const key = (id: string, projectId: string) => `${id.toLowerCase()}:${projectId.toLowerCase()}`;
  const pairs = new Map<string, { id: string; projectId: string }>();
  for (const { cause: c, projectId } of items) {
    if (c?.kind === 'pushed' && c.afterTaskId !== null) pairs.set(key(c.afterTaskId, projectId), { id: c.afterTaskId, projectId });
  }
  const titles = await liveTitles(db, [...pairs.values()]);
  return items.map(({ cause: c, projectId }) => {
    if (c === null) return null;
    if (c.kind === 'overdue') return { cause: c, reason: wordCause(c, undefined) };
    const title = c.afterTaskId === null ? undefined : titles.get(key(c.afterTaskId, projectId));
    return { cause: { ...c, afterTaskId: title === undefined ? null : c.afterTaskId }, reason: wordCause(c, title) };
  });
}

/** Refuses (400) a cause whose predecessor is not a task of the project (any status, Deleted or held included). */
export async function checkCauseInProject(db: Pool | PoolClient, cause: RescheduleCause, projectId: string): Promise<void> {
  if (cause.kind !== 'pushed' || cause.afterTaskId === null) return;
  const found = await db.query(`SELECT 1 FROM tasks WHERE id = $1 AND project_id = $2`, [cause.afterTaskId, projectId]);
  if (!found.rowCount) throw new BadRequestException(BAD_CAUSE);
}

/** A stored cause, or null when the value is not one (read sides never throw on old or other data). */
export function causeOrNull(v: unknown): RescheduleCause | null {
  try {
    return v === undefined || v === null ? null : readCause(v);
  } catch {
    return null;
  }
}

/**
 * Why a shared item is rescheduled on its parent (plan call 10): the sub-project whose copy finishes latest was pushed by
 * a task it starts after, n working days past the item's due date; or that copy is overdue. Ids and numbers only.
 */
export type ParentRescheduleCause = { kind: 'pushed'; subProjectId: string; lateDays: number } | { kind: 'overdue' };

/** A parent cause as stored terms give it; refused (400) when malformed. */
export function readParentCause(v: unknown): ParentRescheduleCause {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  if (o.kind === 'overdue') return { kind: 'overdue' };
  if (o.kind !== 'pushed' || typeof o.subProjectId !== 'string' || !UUID.test(o.subProjectId)) throw new BadRequestException(BAD_CAUSE);
  if (typeof o.lateDays !== 'number' || !Number.isInteger(o.lateDays) || o.lateDays < 0) throw new BadRequestException(BAD_CAUSE);
  return { kind: 'pushed', subProjectId: o.subProjectId.toLowerCase(), lateDays: o.lateDays };
}

/** A parent cause as a reader may see it: a sub-project that is not one of this parent's is passed on as null. */
export type ShownParentCause = { kind: 'pushed'; subProjectId: string | null; lateDays: number } | { kind: 'overdue' };

/** Stored parent causes (null when none or malformed), each checked against the parent's sub-projects. */
export async function shownParentCauses(db: Pool | PoolClient, parentId: string, causes: unknown[]): Promise<Array<ShownParentCause | null>> {
  const read = causes.map((v): ParentRescheduleCause | null => {
    try {
      return v === undefined || v === null ? null : readParentCause(v);
    } catch {
      return null;
    }
  });
  const ids = [...new Set(read.flatMap((c) => (c?.kind === 'pushed' ? [c.subProjectId] : [])))];
  const subs = new Set(
    ids.length === 0
      ? []
      : (await db.query<{ id: string }>(`SELECT id FROM projects WHERE id = ANY($1::uuid[]) AND parent_id = $2`, [ids, parentId])).rows.map((r) => r.id),
  );
  return read.map((c) => (c?.kind === 'pushed' && !subs.has(c.subProjectId) ? { ...c, subProjectId: null } : c));
}

/** "a copy in <sub-project> is forecast n working days late", or "overdue". */
export function wordParentCause(cause: ParentRescheduleCause, subProjectName: string): string {
  if (cause.kind === 'overdue') return 'overdue';
  return `a copy in ${cut(subProjectName)} is forecast ${lateText(cause.lateDays)}`;
}
