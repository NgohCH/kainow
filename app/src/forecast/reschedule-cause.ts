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

/** The shown titles of those of `ids` that every reader may see now (not Deleted, not held and uncleaned). */
async function liveTitles(db: Pool | PoolClient, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; title: string }>(
    `SELECT x.id, ${shown('x', 'task', 'title')} AS title FROM tasks x WHERE x.id = ANY($1::uuid[]) AND ${liveRecordSql('x')}`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, r.title]));
}

/**
 * Causes as a reader may see them now: the predecessor's id kept only while it is visible (else null), and the wording.
 * Null in, null out (a request or entry that has no cause).
 */
export async function shownCauses(db: Pool | PoolClient, causes: Array<RescheduleCause | null>): Promise<Array<{ cause: RescheduleCause; reason: string } | null>> {
  const ids = [...new Set(causes.flatMap((c) => (c?.kind === 'pushed' && c.afterTaskId !== null ? [c.afterTaskId] : [])))];
  const titles = await liveTitles(db, ids);
  return causes.map((c) => {
    if (c === null) return null;
    if (c.kind === 'overdue') return { cause: c, reason: wordCause(c, undefined) };
    const title = c.afterTaskId === null ? undefined : titles.get(c.afterTaskId);
    return { cause: { ...c, afterTaskId: title === undefined ? null : c.afterTaskId }, reason: wordCause(c, title) };
  });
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

/** "a copy in <sub-project> is forecast n working days late", or "overdue". */
export function wordParentCause(cause: ParentRescheduleCause, subProjectName: string): string {
  if (cause.kind === 'overdue') return 'overdue';
  return `a copy in ${cut(subProjectName)} is forecast ${lateText(cause.lateDays)}`;
}
