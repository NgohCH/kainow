import { createHmac } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { PgBoss } from 'pg-boss';
import { UUID, uuidv7 } from '../common/uuid7';
import { liveRecordSql } from '../history/deleted-sql';
import { type MembershipRow, requiredRolesCheck, todayUtc8 } from '../projects/membership';
import { MARKER } from '../quarantine/clean-text';
import { possibleCopySql } from '../quarantine/labels';
import type { TaskStatus } from '../records/tasks';
import { QUEUES } from '../worker/queues';

/**
 * Shared items (D144, spec §6): the parent's item reaches each sub-project as a task copy, through the job queue, one
 * sub-project per transaction. The fan-out rows (`shared_item_fanouts`, one per item and sub-project) record the latest
 * change to send, made, refused or waiting there, and their unsent pending rows are the queue's outbox (as storage_outbox).
 *
 * Every attempt recomputes the copy from the item as it is now (`planCopy`), so a job may run twice, late or out of
 * order without harm, and the unique (project, shared item) index means there is never a second copy.
 *
 * Flagged text is never copied: while the item's text is held for a suspected credential (its proposal held and not yet
 * cleaned, or masked as a possible copy) only its dates go out, and a copy cleaned in its own sub-project keeps its
 * cleaning. When the item is cleaned or released, the result goes out like an amendment (`afterQuarantineCase`).
 *
 * Whether a copy was cleaned in its own sub-project is told by a keyed digest of the text the fan-out last wrote to it
 * (`sentDigest`): text that still matches is the parent's, and follows it; text that does not was cleaned there.
 */

/** At most this many live shared items per parent (C119). */
export const MAX_SHARED_ITEMS = 500;
export const TOO_MANY_SHARED_ITEMS = `A parent project can have at most ${MAX_SHARED_ITEMS} shared items. Remove one before adding another.`;

export type SharedChange = 'create' | 'amend' | 'remove';
export type FanOutRefusal = 'missing_accountability' | 'draft' | 'deferred' | 'closed';
/** Why a row waits for something to end before its change can be made. */
export type FanOutWait = 'copy_held' | 'copy_deleted' | 'item_held';
/** Why a copy did not take a change and will not take it: it keeps a cleaning made in its own sub-project. */
export type FanOutNotApplied = 'copy_cleaned';

/** Why a sub-project did not take a change yet, as the parent's leadership reads it. */
export const REFUSAL_WORDS: Readonly<Record<FanOutRefusal, string>> = {
  missing_accountability: 'The sub-project is missing a required role. It receives the change once the role is filled.',
  draft: 'The sub-project is a Draft. It receives shared items when it becomes Planned.',
  deferred: 'The sub-project is Deferred. It receives the change when it resumes.',
  closed: 'The sub-project is Closed.',
};

/** What a waiting row waits for, as the parent's leadership reads it. */
export const WAITING_WORDS: Readonly<Record<FanOutWait, string>> = {
  copy_held: 'Waiting: the task is held for review.',
  copy_deleted: 'Waiting: the task is deleted.',
  item_held: 'Waiting: the shared item is held for review.',
};

/** Why a copy did not take a change, as the parent's leadership reads it. */
export const NOT_APPLIED_WORDS: Readonly<Record<FanOutNotApplied, string>> = {
  copy_cleaned: 'Not applied: the wording was cleaned in this sub-project.',
};

/**
 * The keyed digest (HMAC-SHA-256 with the server secret) of the text the fan-out wrote to one field of one copy. Never a
 * plain hash: the text may hold a credential, and a plain hash would let anyone with the database test guesses offline.
 */
export function sentDigest(secret: string, copyId: string, field: 'title' | 'description', text: string | null): string {
  return createHmac('sha256', secret)
    .update(`shared-copy-text\0${copyId}\0${field}\0${text === null ? 'none' : `text:${text}`}`)
    .digest('hex');
}

/** What stands for a shared item's text while it is held for a suspected credential (never the text itself). */
export const HELD_TEXT = 'Held for review: a suspected credential';

/**
 * Whether shared item `alias`'s text is held: the proposal it came from (a people's one, or an AI one from the parent's
 * announcements space) is held in a case not yet cleaned, or masked as a possible copy. Its text is then copied nowhere
 * and read by nobody until that ends.
 */
export const textHeldSql = (alias: string): string => `(${textUncleanedSql(alias)} OR ${textMaskedSql(alias)})`;

/** Held and not yet cleaned: the proposal it came from is held in a case still waiting for the protected key. */
const textUncleanedSql = (alias: string): string =>
  `(EXISTS (SELECT 1 FROM human_proposals hp JOIN quarantine_cases qc ON qc.id = hp.held_case_id
             WHERE hp.id = ${alias}.origin_proposal_id AND qc.state = 'held')
    OR EXISTS (SELECT 1 FROM extraction_items hx JOIN quarantine_cases qx ON qx.id = hx.held_case_id
                WHERE hx.id = ${alias}.origin_item_id AND qx.state = 'held'))`;

/** Masked as a possible copy of a case's text and not yet decided: its text is cleaned, and under review. */
const textMaskedSql = (alias: string): string =>
  `(${possibleCopySql('human_proposal', `${alias}.origin_proposal_id`)} OR ${possibleCopySql('proposal', `${alias}.origin_item_id`)})`;

/** How a copy's history names the fields the parent changed. */
const FIELD_WORDS: Readonly<Record<CopyField, string>> = { title: 'title', description: 'description', plannedStart: 'planned start', dueOn: 'due date' };

/**
 * The line a copy's history shows for a change from the parent: which fields changed, never their wording. The wording
 * history lives only on the parent's shared item, where a quarantine case reaches it.
 */
export const changedByParent = (fields: readonly CopyField[]): string =>
  `Changed by the parent project: ${fields.map((f) => FIELD_WORDS[f]).join(', ')}`;

/**
 * The detail of a copy's `shared_changed` event: the fields changed, and the planned start's and due date's from and to
 * (dates, never typed text). Never the title or description, nor the parent's reason.
 */
export function sharedChangedDetail(fields: CopyFields): {
  fields: CopyField[];
  plannedStart?: { from: string | null; to: string | null };
  dueOn?: { from: string | null; to: string | null };
} {
  const names = (['title', 'description', 'plannedStart', 'dueOn'] as const).filter((k) => fields[k] !== undefined);
  return { fields: names, ...(fields.plannedStart ? { plannedStart: fields.plannedStart } : {}), ...(fields.dueOn ? { dueOn: fields.dueOn } : {}) };
}

/** The note on a copy's first history entry. */
export const SHARED_FROM_PARENT = 'Shared from the parent project';

/** The common part of a shared item, as the copies follow it. */
export interface CommonPart {
  title: string;
  description: string | null;
  /** Optional, never after the due date (11a.4). */
  plannedStart: string | null;
  dueOn: string;
  removed: boolean;
  /** Its text is held for a suspected credential and not yet cleaned: only its dates may go out. */
  textHeld: boolean;
  /**
   * Held only as a masked possible copy (a case in a sub-project found its text, D144): the text is cleaned, so a
   * cleaning still goes out to every copy at once, while any other change of wording waits for the decision.
   */
  textMasked?: boolean;
}

/** A sub-project's copy, as it is now. */
export interface CopyState {
  status: TaskStatus;
  title: string;
  description: string | null;
  plannedStart: string | null;
  dueOn: string;
  /** The copy keeps its own planned start and due date (plan call 3): neither is copied. */
  ownDates: boolean;
  /** Out of view: Deleted, or held in a case not yet cleaned. Null when the copy is in view. */
  unavailable: 'deleted' | 'held' | null;
  /**
   * Per field, whether the copy still holds the text the fan-out last wrote to it (its digest matches). False means the
   * text was cleaned in the copy's own sub-project.
   */
  sent: { title: boolean; description: boolean };
}

export type CopyField = 'title' | 'description' | 'plannedStart' | 'dueOn';
export type CopyFields = Partial<Record<CopyField, { from: string | null; to: string | null }>>;
/**
 * `keptCleaning`: an open copy kept wording cleaned in its own sub-project instead of the item's new wording, so the
 * change did not fully apply there.
 */
export type CopyPlan =
  | { action: 'create' }
  | { action: 'update'; fields: CopyFields; keptCleaning?: true }
  /** The copy is cancelled; `fields` is cleaned text it takes first (a removal never leaves a credential behind). */
  | { action: 'cancel'; fields: CopyFields }
  | { action: 'wait'; reason: FanOutWait }
  | { action: 'none'; keptCleaning?: true };

const finished = (s: TaskStatus) => s === 'completed' || s === 'cancelled';
/** How many credential markers a text holds: cleaning only ever adds them. */
const markers = (v: string | null): number => (v === null ? 0 : v.split(MARKER).length - 1);

/**
 * What a sub-project's copy needs to match the item (spec §6).
 * - A removed item cancels a copy that is not finished; a live one is created where there is none and otherwise
 *   updated. A Completed or Cancelled copy keeps what it had, except that cleaning reaches it too: cleaning is not an
 *   amendment. Text counts as more cleaned when it holds more markers, so a further cleaning ("mark more") reaches a
 *   copy that took the first one.
 * - A copy with own dates keeps its due date and its planned start, a start of none included (plan call 3).
 * - Flagged text never goes out: while the item's text is held only the due date does, and no copy is made. Text held
 *   only as a masked possible copy (`textMasked`) is cleaned already: a cleaning in it still reaches every copy.
 * - A copy that still holds the text the parent last sent (`sent`) takes the item's text whatever its markers. A copy
 *   whose text was cleaned in its own sub-project keeps it unless the item's text holds more markers (a further
 *   cleaning): the item may still hold what was cleaned in the copy. An open copy that keeps its cleaning against a
 *   change is marked `keptCleaning`, so it is not counted as applied.
 * - A copy out of view (Deleted, or held in a case not yet cleaned) is never written: the change waits for it.
 */
export function planCopy(item: CommonPart, copy: CopyState | null): CopyPlan {
  if (copy === null) {
    if (item.removed) return { action: 'none' };
    return item.textHeld ? { action: 'wait', reason: 'item_held' } : { action: 'create' };
  }
  const fields: CopyFields = {};
  let kept = false;
  const text = (onlyCleaning: boolean) => {
    for (const k of ['title', 'description'] as const) {
      const from = copy[k] ?? null;
      const to = item[k] ?? null;
      if (from === to) continue;
      const cleaning = markers(to) > markers(from);
      if (item.textHeld && !(cleaning && item.textMasked)) continue;
      if (cleaning) fields[k] = { from: null, to };
      else if (onlyCleaning) continue;
      else if (copy.sent[k]) fields[k] = { from, to };
      else kept = true;
    }
  };
  let plan: CopyPlan;
  if (finished(copy.status)) {
    text(true);
    plan = Object.keys(fields).length === 0 ? { action: 'none' } : { action: 'update', fields };
  } else if (item.removed) {
    text(true);
    plan = { action: 'cancel', fields };
  } else {
    text(false);
    if (!copy.ownDates) {
      if ((copy.plannedStart ?? null) !== (item.plannedStart ?? null)) fields.plannedStart = { from: copy.plannedStart ?? null, to: item.plannedStart ?? null };
      if (copy.dueOn !== item.dueOn) fields.dueOn = { from: copy.dueOn, to: item.dueOn };
    }
    const keptCleaning = kept ? ({ keptCleaning: true } as const) : {};
    plan = Object.keys(fields).length === 0 ? { action: 'none', ...keptCleaning } : { action: 'update', fields, ...keptCleaning };
  }
  if ((plan.action !== 'none' || plan.keptCleaning) && copy.unavailable !== null) return { action: 'wait', reason: copy.unavailable === 'deleted' ? 'copy_deleted' : 'copy_held' };
  return plan;
}

/** Why a sub-project cannot take a change now, or null: only a Planned or Active one with its required roles does. */
export function refusalOf(sub: { status: string; missingRoles: boolean }): FanOutRefusal | null {
  if (sub.status === 'draft') return 'draft';
  if (sub.status === 'deferred') return 'deferred';
  if (sub.status === 'closed') return 'closed';
  if (sub.status === 'active' && sub.missingRoles) return 'missing_accountability';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The nudge: work queued in a transaction is sent to the queue right after it commits (as the email nudge), and the
// one-minute tick stays the fallback.
// ---------------------------------------------------------------------------------------------------------------

/** Tells the worker there is fan-out work now (after the commit, the connection released). Should not throw. */
export interface FanOutNudge {
  nudge(): Promise<void>;
}

let nudger: FanOutNudge | null = null;
/** The API's nudge (FanOutModule sets it at start). Without one (the worker, scripts) the tick sends the work. */
export function useFanOutNudge(n: FanOutNudge | null): void {
  nudger = n;
}

const due = new WeakSet<PoolClient>();
const markDue = (c: PoolClient) => due.add(c);

/**
 * Releases a transaction helper's connection, then, when the committed transaction queued fan-out work, nudges the
 * queue without waiting for it. The nudge takes a connection of its own, so it starts only once this one is back in the
 * pool: a helper holding its connection while it waited for another could exhaust the pool. Never throws; a nudge that
 * fails is logged and the one-minute tick sends the work.
 */
export function releaseWithNudge(c: PoolClient): void {
  const wanted = due.delete(c);
  c.release();
  if (!wanted || !nudger) return;
  const n = nudger;
  void Promise.resolve()
    .then(() => n.nudge())
    .catch(() => console.error('Could not nudge the shared-item queue; the next tick sends the work.'));
}

/** Called after a ROLLBACK: nothing was queued. */
export function forgetFanOutNudge(c: PoolClient): void {
  due.delete(c);
}

// ---------------------------------------------------------------------------------------------------------------
// Queueing, inside the caller's transaction.
// ---------------------------------------------------------------------------------------------------------------

/** Sets a pending row for each sub-project: a new one, or the existing one starting over for this change. */
async function upsertPending(c: PoolClient, itemId: string, subIds: string[], change: SharedChange, at: Date): Promise<void> {
  if (subIds.length === 0) return;
  await c.query(
    `INSERT INTO shared_item_fanouts (id, shared_item_id, sub_project_id, change_kind, state, updated_at)
     SELECT x.id, $1, x.sub, $3, 'pending', $4 FROM unnest($2::uuid[], $5::uuid[]) AS x(sub, id)
     ON CONFLICT ON CONSTRAINT shared_item_fanouts_once
     DO UPDATE SET change_kind = EXCLUDED.change_kind, state = 'pending', reason = NULL, attempts = 0, sent_at = NULL, updated_at = EXCLUDED.updated_at`,
    [itemId, subIds, change, at, subIds.map(() => uuidv7(at.getTime()))],
  );
  markDue(c);
}

/**
 * Queues a change of a shared item to its sub-projects (the caller holds the parent's row lock). A new item goes to
 * every Planned or Active sub-project; a change or removal also to every sub-project it reached before, whatever its
 * state now, so a Deferred one is refused, named, and takes it when it resumes.
 */
export async function queueFanOut(c: PoolClient, item: { id: string; parentId: string }, change: SharedChange, at: Date): Promise<void> {
  const subs = (
    await c.query<{ id: string }>(
      `SELECT p.id FROM projects p
        WHERE p.parent_id = $1
          AND (p.status IN ('planned', 'active')
               OR ($3 <> 'create' AND EXISTS (SELECT 1 FROM shared_item_fanouts f WHERE f.shared_item_id = $2 AND f.sub_project_id = p.id)))
        ORDER BY p.id`,
      [item.parentId, item.id, change],
    )
  ).rows.map((r) => r.id);
  await upsertPending(c, item.id, subs, change, at);
}

/**
 * Retries the changes a sub-project refused (called when its state or its memberships change, in that transaction):
 * each refused row is pending again and is sent right after the commit. A row that still cannot apply is refused again.
 */
export async function requeueRefused(c: PoolClient, subProjectIds: string | string[], at: Date): Promise<void> {
  const ids = Array.isArray(subProjectIds) ? subProjectIds : [subProjectIds];
  if (ids.length === 0) return;
  const r = await c.query(
    `UPDATE shared_item_fanouts SET state = 'pending', reason = NULL, sent_at = NULL, updated_at = $2
      WHERE sub_project_id = ANY($1::uuid[]) AND state = 'refused'`,
    [ids, at],
  );
  if (r.rowCount) markDue(c);
}

/**
 * Retries, by date, the changes refused for a missing required role (the one-minute tick, before it sends the outbox):
 * a role appointed ahead becomes Active when its start date comes, with no event to retry on. A refused row is pending
 * again once a membership of its sub-project has started since the row was refused (the day in UTC+8), so each start
 * date retries it once; a row still missing its role is refused again, with a new date, and waits for the next start.
 * Returns how many rows are pending again; the caller's outbox send then sends them.
 */
export async function retryRefusedByDate(db: Pool | PoolClient, at: Date): Promise<number> {
  const r = await db.query(
    `UPDATE shared_item_fanouts f SET state = 'pending', reason = NULL, sent_at = NULL, updated_at = $2
      WHERE f.state = 'refused' AND f.reason = 'missing_accountability'
        AND EXISTS (SELECT 1 FROM memberships m
                     WHERE m.project_id = f.sub_project_id AND m.revoked_at IS NULL
                       AND m.starts_on <= $1::date AND m.starts_on > ((f.updated_at AT TIME ZONE 'UTC') + interval '8 hours')::date)`,
    [todayUtc8(at), at],
  );
  return r.rowCount ?? 0;
}

/**
 * Retries the changes waiting for these copies (a copy restored, or released or cleaned in a case): their rows are
 * pending again, so the latest common part, or the removal, reaches them.
 */
export async function requeueWaitingCopies(c: PoolClient, taskIds: string[], at: Date): Promise<void> {
  if (taskIds.length === 0) return;
  const r = await c.query(
    `UPDATE shared_item_fanouts f SET state = 'pending', reason = NULL, sent_at = NULL, updated_at = $2
       FROM tasks t
      WHERE t.id = ANY($1::uuid[]) AND f.shared_item_id = t.shared_item_id AND f.sub_project_id = t.project_id AND f.state = 'waiting'`,
    [taskIds, at],
  );
  if (r.rowCount) markDue(c);
}

/**
 * A sub-project that becomes Planned or Active (from Draft, or resuming): every live shared item of its parent that has
 * not reached it is queued for it, at the item's current common part, and what it refused before is retried.
 */
export async function receiveLiveItems(c: PoolClient, subProjectId: string, at: Date): Promise<void> {
  const missing = (
    await c.query<{ id: string }>(
      `SELECT s.id FROM shared_items s JOIN projects p ON p.parent_id = s.parent_id
        WHERE p.id = $1 AND s.removed_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM shared_item_fanouts f WHERE f.shared_item_id = s.id AND f.sub_project_id = p.id)
        ORDER BY s.id`,
      [subProjectId],
    )
  ).rows.map((r) => r.id);
  if (missing.length > 0) {
    await c.query(
      `INSERT INTO shared_item_fanouts (id, shared_item_id, sub_project_id, change_kind, state, updated_at)
       SELECT x.id, x.item, $1, 'create', 'pending', $2 FROM unnest($3::uuid[], $4::uuid[]) AS x(item, id)
       ON CONFLICT ON CONSTRAINT shared_item_fanouts_once DO NOTHING`,
      [subProjectId, at, missing, missing.map(() => uuidv7(at.getTime()))],
    );
    markDue(c);
  }
  await requeueRefused(c, subProjectId, at);
}

/**
 * A quarantine case was cleaned, released, released unchanged, or decided a possible copy (called in that transaction).
 * - The shared items it touched (through the proposal they came from, or a cleaned row of shared_items) go out again
 *   like an amendment, so their cleaned (or released) text reaches every copy, and items waiting on it go out.
 * - The copies it touched retry what was waiting for them.
 */
export async function afterQuarantineCase(c: PoolClient, caseId: string, at: Date): Promise<void> {
  const items = (
    await c.query<{ id: string; parentId: string; removed: boolean }>(
      `SELECT s.id, s.parent_id AS "parentId", s.removed_at IS NOT NULL AS removed FROM shared_items s
        WHERE s.origin_proposal_id IN (SELECT item_id FROM quarantine_items WHERE case_id = $1 AND item_kind = 'human_proposal'
                                       UNION SELECT item_id FROM quarantine_possible_copies WHERE case_id = $1 AND item_kind = 'human_proposal')
           OR s.origin_item_id IN (SELECT item_id FROM quarantine_items WHERE case_id = $1 AND item_kind = 'proposal'
                                   UNION SELECT item_id FROM quarantine_possible_copies WHERE case_id = $1 AND item_kind = 'proposal')
           OR s.id::text IN (SELECT row_key ->> 'id' FROM quarantine_originals WHERE case_id = $1 AND table_name = 'shared_items')
        ORDER BY s.id`,
      [caseId],
    )
  ).rows;
  for (const i of items) await queueFanOut(c, { id: i.id, parentId: i.parentId }, i.removed ? 'remove' : 'amend', at);
  const copies = (
    await c.query<{ id: string }>(
      `SELECT t.id FROM tasks t
        WHERE t.shared_item_id IS NOT NULL
          AND t.id IN (SELECT item_id FROM quarantine_items WHERE case_id = $1 AND item_kind = 'task'
                       UNION SELECT item_id FROM quarantine_possible_copies WHERE case_id = $1 AND item_kind = 'task')`,
      [caseId],
    )
  ).rows.map((r) => r.id);
  await requeueWaitingCopies(c, copies, at);
}

// ---------------------------------------------------------------------------------------------------------------
// A new shared item (authorising a parent's 'action' proposal).
// ---------------------------------------------------------------------------------------------------------------

export const CHOOSE_PARENT_STAGE = "Choose one of the parent project's stages, or none.";

/** The stage a shared item is filed under: one of the parent's active stages, or none. */
export async function parentStageOf(db: Pool | PoolClient, parentId: string, value: unknown): Promise<string | null> {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !UUID.test(value)) throw new BadRequestException(CHOOSE_PARENT_STAGE);
  const found = await db.query(`SELECT 1 FROM project_stages WHERE id = $1 AND project_id = $2 AND status = 'active'`, [value, parentId]);
  if (!found.rowCount) throw new BadRequestException(CHOOSE_PARENT_STAGE);
  return value;
}

/**
 * Writes a shared item from an authorised proposal on the parent and queues it for every Planned or Active sub-project,
 * in the caller's transaction (which holds the parent's row lock, so the count of live items holds until it commits).
 * At most MAX_SHARED_ITEMS live items: the next is refused with 409.
 */
export async function insertSharedItem(
  c: PoolClient,
  input: {
    parentId: string; origin: { proposalId: string } | { itemId: string }; title: string; description: string | null; plannedStart: string | null; dueOn: string;
    stageId: string | null;
  },
  userId: string,
  at: Date,
): Promise<string> {
  const live = (await c.query(`SELECT count(*)::int AS n FROM shared_items WHERE parent_id = $1 AND removed_at IS NULL`, [input.parentId])).rows[0].n as number;
  if (live >= MAX_SHARED_ITEMS) throw new ConflictException(TOO_MANY_SHARED_ITEMS);
  const id = uuidv7(at.getTime());
  await c.query(
    `INSERT INTO shared_items (id, parent_id, title, description, due_on, stage_id, origin_proposal_id, origin_item_id, authorised_by, authorised_at, planned_start)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      id, input.parentId, input.title, input.description, input.dueOn, input.stageId,
      'proposalId' in input.origin ? input.origin.proposalId : null, 'itemId' in input.origin ? input.origin.itemId : null, userId, at, input.plannedStart,
    ],
  );
  await queueFanOut(c, { id, parentId: input.parentId }, 'create', at);
  return id;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading the common part (a sub-project's Member reads it on the parent, spec §5).
// ---------------------------------------------------------------------------------------------------------------

export interface CommonPartView {
  id: string;
  title: string;
  description: string | null;
  plannedStart: string | null;
  dueOn: string;
  stage: { id: string; name: string } | null;
}

/** The SQL ordering of shared items: by stage (in the parent's stage order, none last), then due date. */
export const SHARED_ITEM_ORDER = `st.position NULLS LAST, s.due_on, s.id`;

/** The common part of every live shared item of a parent, in the grid's order. */
export async function liveCommonParts(db: Pool | PoolClient, parentId: string): Promise<CommonPartView[]> {
  const { rows } = await db.query(
    `SELECT s.id, CASE WHEN ${textHeldSql('s')} THEN '${HELD_TEXT}' ELSE s.title END AS title,
            CASE WHEN ${textHeldSql('s')} THEN NULL ELSE s.description END AS description,
            to_char(s.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(s.due_on, 'YYYY-MM-DD') AS "dueOn",
            CASE WHEN st.id IS NULL THEN NULL ELSE json_build_object('id', st.id, 'name', st.name) END AS stage
       FROM shared_items s LEFT JOIN project_stages st ON st.id = s.stage_id
      WHERE s.parent_id = $1 AND s.removed_at IS NULL
      ORDER BY ${SHARED_ITEM_ORDER}`,
    [parentId],
  );
  return rows as CommonPartView[];
}

// ---------------------------------------------------------------------------------------------------------------
// Applying, in the worker: one sub-project per transaction.
// ---------------------------------------------------------------------------------------------------------------

export interface FanOutDeps {
  pool: Pool;
  clock: () => Date;
  /** The server secret (AUTH_SECRET) that keys the digests of what was written to each copy (`sentDigest`). */
  secret: string;
  /** Fixed messages only, never names, text or error details. */
  log?: (message: string) => void;
}

export type FanOutOutcome = 'applied' | 'refused' | 'waiting' | 'not_applied' | 'skipped';

/** The parent's approval behind the item's latest change (amendment or removal): its approver and reason. */
async function latestApproval(c: PoolClient, itemId: string): Promise<{ requestId: string; by: string; reason: string | null } | null> {
  const r = (
    await c.query(
      `SELECT r.id, r.decided_by AS by, v.terms ->> 'reason' AS reason
         FROM change_requests r JOIN change_request_versions v ON v.request_id = r.id AND v.version = r.version
        WHERE r.target_kind = 'shared_item' AND r.target_id = $1 AND r.status = 'authorised'
        ORDER BY r.decided_at DESC, r.id DESC LIMIT 1`,
      [itemId],
    )
  ).rows[0];
  return r ? { requestId: r.id, by: r.by, reason: r.reason } : null;
}

/**
 * Applies one fan-out row in its own transaction: the sub-project takes the item's current common part, all or
 * nothing, refuses with its reason, or waits (its copy out of view, or the item's text held). Locks the parent (FOR
 * SHARE) before the sub-project, the order of every parent rule, so the item cannot change while it is copied. A row no
 * longer pending (applied by another run) is skipped.
 */
export async function applyFanOut(deps: FanOutDeps, fanoutId: string): Promise<FanOutOutcome> {
  const at = deps.clock();
  const c = await deps.pool.connect();
  try {
    await c.query('BEGIN');
    const peek = (
      await c.query(
        `SELECT f.sub_project_id AS "subId", s.parent_id AS "parentId" FROM shared_item_fanouts f JOIN shared_items s ON s.id = f.shared_item_id
          WHERE f.id = $1 AND f.state = 'pending'`,
        [fanoutId],
      )
    ).rows[0] as { subId: string; parentId: string } | undefined;
    if (!peek) {
      await c.query('COMMIT');
      return 'skipped';
    }
    await c.query(`SELECT id FROM projects WHERE id = $1 FOR SHARE`, [peek.parentId]);
    const sub = (await c.query(`SELECT status FROM projects WHERE id = $1 FOR UPDATE`, [peek.subId])).rows[0] as { status: string };
    const row = (
      await c.query(`SELECT id, shared_item_id AS "itemId", change_kind AS change, state FROM shared_item_fanouts WHERE id = $1 FOR UPDATE`, [fanoutId])
    ).rows[0] as { id: string; itemId: string; change: SharedChange; state: string };
    if (row.state !== 'pending') {
      await c.query('COMMIT');
      return 'skipped';
    }
    const today = todayUtc8(at);
    const people = (
      await c.query(
        `SELECT user_id AS "userId", role, to_char(starts_on, 'YYYY-MM-DD') AS "startsOn", to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn",
                revoked_at AS "revokedAt", held_at AS "heldAt", restored_at AS "restoredAt"
           FROM memberships WHERE project_id = $1`,
        [peek.subId],
      )
    ).rows as MembershipRow[];
    const refusal = refusalOf({ status: sub.status, missingRoles: !requiredRolesCheck(people, today, 'active').ok });
    if (refusal) {
      await c.query(`UPDATE shared_item_fanouts SET state = 'refused', reason = $2, attempts = attempts + 1, updated_at = $3 WHERE id = $1`, [fanoutId, refusal, at]);
      await c.query('COMMIT');
      return 'refused';
    }
    // The item's text is held while the proposal it came from is held in a case not yet cleaned, or masked as a
    // possible copy: its text is not to be copied anywhere until that ends.
    const item = (
      await c.query(
        `SELECT s.id, s.title, s.description, to_char(s.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(s.due_on, 'YYYY-MM-DD') AS "dueOn",
                s.removed_at AS "removedAt", s.removed_reason AS "removedReason",
                s.authorised_by AS "authorisedBy", ${textHeldSql('s')} AS "textHeld", NOT ${textUncleanedSql('s')} AS "textMasked"
           FROM shared_items s WHERE s.id = $1`,
        [row.itemId],
      )
    ).rows[0] as { id: string; title: string; description: string | null; plannedStart: string | null; dueOn: string; removedAt: Date | null; removedReason: string | null; authorisedBy: string; textHeld: boolean; textMasked: boolean };
    const found = (
      await c.query(
        `SELECT t.id, t.status, t.title, t.description, to_char(t.planned_start, 'YYYY-MM-DD') AS "plannedStart", to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn",
                t.own_dates AS "ownDates",
                CASE WHEN t.deleted_at IS NOT NULL THEN 'deleted' WHEN NOT ${liveRecordSql('t')} THEN 'held' END AS unavailable,
                t.shared_title_digest AS "titleDigest", t.shared_description_digest AS "descriptionDigest"
           FROM tasks t WHERE t.project_id = $1 AND t.shared_item_id = $2 FOR UPDATE`,
        [peek.subId, item.id],
      )
    ).rows[0] as (Omit<CopyState, 'sent'> & { id: string; titleDigest: string | null; descriptionDigest: string | null }) | undefined;
    const digest = (copyId: string, field: 'title' | 'description', text: string | null) => sentDigest(deps.secret, copyId, field, text);
    // Whether each field still holds what the fan-out last wrote: if not, it was cleaned in the sub-project.
    const copy: (CopyState & { id: string }) | undefined = found && {
      ...found,
      sent: {
        title: found.titleDigest === digest(found.id, 'title', found.title),
        description: found.descriptionDigest === digest(found.id, 'description', found.description),
      },
    };
    const plan = planCopy(
      { title: item.title, description: item.description, plannedStart: item.plannedStart, dueOn: item.dueOn, removed: item.removedAt !== null, textHeld: item.textHeld, textMasked: item.textHeld && item.textMasked },
      copy ?? null,
    );
    if (plan.action === 'wait') {
      await c.query(`UPDATE shared_item_fanouts SET state = 'waiting', reason = $2, attempts = attempts + 1, updated_at = $3 WHERE id = $1`, [fanoutId, plan.reason, at]);
      await c.query('COMMIT');
      return 'waiting';
    }
    const event = (taskId: string, kind: string, from: string, to: string, note: string | null, actor: string, detail: Record<string, unknown>) =>
      c.query(
        `INSERT INTO task_events (id, task_id, kind, from_status, to_status, note, actor_id, at, detail) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [uuidv7(at.getTime()), taskId, kind, from, to, note, actor, at, JSON.stringify(detail)],
      );
    const write = async (target: CopyState & { id: string }, fields: CopyFields) => {
      if (Object.keys(fields).length === 0) return;
      const approval = await latestApproval(c, item.id);
      const next = { title: target.title, description: target.description, plannedStart: target.plannedStart, dueOn: target.dueOn };
      for (const [k, v] of Object.entries(fields)) (next as Record<string, unknown>)[k] = v?.to ?? null;
      // The digests follow every text written here, so the copy is known to hold the parent's text. The planned start
      // and due date are set in the one statement, so the CHECK (start not after due) holds whichever moves first.
      await c.query(
        `UPDATE tasks SET title = $2, description = $3, due_on = $4, planned_start = $9,
                          shared_title_digest = CASE WHEN $5 THEN $6 ELSE shared_title_digest END,
                          shared_description_digest = CASE WHEN $7 THEN $8 ELSE shared_description_digest END
          WHERE id = $1`,
        [
          target.id, next.title, next.description, next.dueOn,
          fields.title !== undefined, digest(target.id, 'title', next.title),
          fields.description !== undefined, digest(target.id, 'description', next.description),
          next.plannedStart,
        ],
      );
      // The copy's history names the fields, never their wording or the parent's reason (both stay on the parent).
      const detail = sharedChangedDetail(fields);
      await event(target.id, 'shared_changed', target.status, target.status, changedByParent(detail.fields), approval?.by ?? item.authorisedBy, {
        ...detail,
        changedOnParent: true,
        sharedItemId: item.id,
        ...(approval ? { requestId: approval.requestId } : {}),
      });
    };
    if (plan.action === 'create') {
      const id = uuidv7(at.getTime());
      // The index (project, shared item) is the last word: a copy made meanwhile wins and nothing is added.
      const made = await c.query(
        `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, authorised_by, authorised_at, description, shared_item_id,
                            shared_title_digest, shared_description_digest, planned_start)
         VALUES ($1, $2, NULL, 0, $3, NULL, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (project_id, shared_item_id) WHERE shared_item_id IS NOT NULL DO NOTHING`,
        [
          id, peek.subId, item.title, item.dueOn, item.authorisedBy, at, item.description, item.id,
          digest(id, 'title', item.title), digest(id, 'description', item.description), item.plannedStart,
        ],
      );
      if (made.rowCount) {
        await c.query(
          `INSERT INTO task_events (id, task_id, kind, to_status, note, actor_id, at, detail) VALUES ($1, $2, 'authorised', 'not_started', $3, $4, $5, $6)`,
          [uuidv7(at.getTime()), id, SHARED_FROM_PARENT, item.authorisedBy, at, JSON.stringify({ sharedItemId: item.id })],
        );
      }
    } else if (plan.action === 'update' && copy) {
      await write(copy, plan.fields);
    } else if (plan.action === 'cancel' && copy) {
      await write(copy, plan.fields);
      const approval = await latestApproval(c, item.id);
      await c.query(`UPDATE tasks SET status = 'cancelled' WHERE id = $1`, [copy.id]);
      await event(copy.id, 'cancelled', copy.status, 'cancelled', item.removedReason, approval?.by ?? item.authorisedBy, {
        sharedItemId: item.id,
        removedOnParent: true,
        ...(approval ? { requestId: approval.requestId } : {}),
      });
    }
    if (copy && !item.textHeld) {
      // A field the copy left as it was but that equals the item's text again (a cleaning there matched by the parent's)
      // holds the parent's text: it follows the parent's later changes once more.
      for (const k of ['title', 'description'] as const) {
        if (copy.sent[k] || ('fields' in plan && plan.fields[k] !== undefined) || copy[k] !== item[k]) continue;
        await c.query(`UPDATE tasks SET shared_${k}_digest = $2 WHERE id = $1`, [copy.id, digest(copy.id, k, copy[k])]);
      }
    }
    // A copy that kept its own cleaning against the change did not take it: it is shown so, never counted as applied.
    if ((plan.action === 'update' || plan.action === 'none') && plan.keptCleaning) {
      await c.query(`UPDATE shared_item_fanouts SET state = 'not_applied', reason = 'copy_cleaned', attempts = attempts + 1, updated_at = $2 WHERE id = $1`, [fanoutId, at]);
      await c.query('COMMIT');
      return 'not_applied';
    }
    await c.query(`UPDATE shared_item_fanouts SET state = 'applied', reason = NULL, attempts = attempts + 1, updated_at = $2 WHERE id = $1`, [fanoutId, at]);
    await c.query('COMMIT');
    return 'applied';
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/**
 * Applies every pending row (of one item, or of all), each sub-project on its own: one that fails is logged and left
 * pending and unsent for the next tick, and the others go on. Returns how each ended.
 */
export async function runFanOuts(deps: FanOutDeps, sharedItemId?: string): Promise<Record<FanOutOutcome | 'failed', number>> {
  const ids = (
    await deps.pool.query<{ id: string }>(
      `SELECT id FROM shared_item_fanouts WHERE state = 'pending' AND ($1::uuid IS NULL OR shared_item_id = $1) ORDER BY sub_project_id, id`,
      [sharedItemId ?? null],
    )
  ).rows.map((r) => r.id);
  const out = { applied: 0, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 };
  for (const id of ids) {
    try {
      out[await applyFanOut(deps, id)] += 1;
    } catch {
      out.failed += 1;
      deps.log?.('A shared item could not be applied in one sub-project; it is tried again on the next run.');
      // Unsent again, so the next outbox tick sends it once more.
      await deps.pool
        .query(`UPDATE shared_item_fanouts SET sent_at = NULL, attempts = attempts + 1 WHERE id = $1 AND state = 'pending'`, [id])
        .catch(() => deps.log?.('A failed shared item could not be marked for another try; the tick sends it again once it is overdue.'));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The outbox: unsent pending rows become one job per shared item.
// ---------------------------------------------------------------------------------------------------------------

/** What a fan-out job carries: the item only (never names or text). */
export interface FanOutJobData {
  sharedItemId: string;
}

/** As the storage jobs: pg-boss retries cover the worker dying; a failed sub-project stays pending for the next send. */
export const FAN_OUT_JOB_OPTIONS = { retryLimit: 4, retryDelay: 60, heartbeatSeconds: 60, expireInSeconds: 3600 } as const;

/**
 * A pending row sent this long ago is sent again: its job died before it ended (the worker killed, the database gone
 * when the job started, pg-boss out of retries). A job still queued or running meanwhile is harmless: rows are applied
 * once, and the queue keeps one queued job per item.
 */
export const RESEND_AFTER_MINUTES = 10;

const BATCH = 500;

/**
 * Sends one job per shared item with pending rows not yet sent (or sent more than RESEND_AFTER_MINUTES ago with no
 * outcome), and marks those rows sent. Rows are claimed with SKIP LOCKED, so two ticks at once send each once. The queue
 * keeps one queued job per item (singleton key); a send refused because one is already queued is fine, since that job
 * applies every pending row of the item when it runs.
 */
export async function sendFanOutOutbox(pool: Pool, boss: Pick<PgBoss, 'send'>): Promise<number> {
  let total = 0;
  for (;;) {
    const c = await pool.connect();
    let claimed = 0;
    try {
      await c.query('BEGIN');
      const { rows } = await c.query<{ id: string; item: string }>(
        `SELECT id, shared_item_id AS item FROM shared_item_fanouts
          WHERE state = 'pending' AND (sent_at IS NULL OR sent_at < now() - make_interval(mins => $2))
          ORDER BY updated_at, id LIMIT $1 FOR UPDATE SKIP LOCKED`,
        [BATCH, RESEND_AFTER_MINUTES],
      );
      for (const item of new Set(rows.map((r) => r.item))) {
        await boss.send(QUEUES.sharedItems, { sharedItemId: item } satisfies FanOutJobData, { ...FAN_OUT_JOB_OPTIONS, singletonKey: item });
      }
      if (rows.length > 0) await c.query(`UPDATE shared_item_fanouts SET sent_at = now() WHERE id = ANY($1::uuid[])`, [rows.map((r) => r.id)]);
      await c.query('COMMIT');
      claimed = rows.length;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
    total += claimed;
    if (claimed < BATCH) return total;
  }
}
