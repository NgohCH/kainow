/**
 * Archiving (V1.0 Q04): only Closed projects; archived by hand, or automatically the set number of calendar months
 * after closing (twelve unless the Administrator changed it) unless unarchived since. Worked out on read. Events and the closing are exact instants
 * (ISO strings); the months count from the closing's UTC+8 day.
 */
import type { Pool, PoolClient } from 'pg';
import type { ProjectStatus } from './matrix';
import { loadAccessSettings } from '../organisation/access-settings';
import { todayUtc8 } from './membership';

/** The same day `months` later, clamped to the last day of a shorter month. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

export function archiveState(input: {
  status: ProjectStatus;
  closedAt: string | null;
  events: Array<{ kind: 'archived' | 'unarchived'; at: string }>;
  today: string;
  /** The archive delay in force (access settings). */
  afterMonths: number;
}): { archived: boolean; automatic: boolean } {
  if (input.status !== 'closed' || input.closedAt === null) return { archived: false, automatic: false };
  const closedAt = Date.parse(input.closedAt);
  const since = input.events
    .map((e) => ({ kind: e.kind, at: Date.parse(e.at) }))
    .filter((e) => e.at >= closedAt)
    .sort((a, b) => a.at - b.at);
  const latest = since[since.length - 1];
  if (latest?.kind === 'archived') return { archived: true, automatic: false };
  const due = addMonths(todayUtc8(new Date(closedAt)), input.afterMonths);
  const unarchivedAfterDue = latest?.kind === 'unarchived' && todayUtc8(new Date(latest.at)) >= due;
  if (input.today >= due && !unarchivedAfterDue) return { archived: true, automatic: true };
  return { archived: false, automatic: false };
}

/** What the archive rule reads of one project: its status, place in a family (D144), latest closing and archive history. */
export interface ArchiveFacts {
  id: string;
  status: ProjectStatus;
  parentId: string | null;
  isParent: boolean;
  /** The latest closing (ISO), or null. */
  closedAt: string | null;
  events: Array<{ kind: 'archived' | 'unarchived'; at: string }>;
}

/**
 * The archive state of each project in `facts`, which holds every project of each family asked about (D144):
 * - a parent is archived (by hand or automatically) only while every sub-project is Closed, and its automatic archive
 *   counts from the latest closing among them, so it never comes before its last sub-project's;
 * - a Closed sub-project is archived with its parent, as well as by its own history;
 * - any other project follows `archiveState` alone.
 */
export function familyArchiveStates(facts: ArchiveFacts[], today: string, afterMonths: number): Map<string, { archived: boolean; automatic: boolean }> {
  const subs = new Map<string, ArchiveFacts[]>();
  for (const f of facts) if (f.parentId !== null) subs.set(f.parentId, [...(subs.get(f.parentId) ?? []), f]);
  const own = (f: ArchiveFacts, closedAt = f.closedAt) => archiveState({ status: f.status, closedAt, events: f.events, today, afterMonths });
  const parentState = (f: ArchiveFacts) => {
    const children = subs.get(f.id) ?? [];
    if (children.some((c) => c.status !== 'closed') || f.closedAt === null) return { archived: false, automatic: false };
    const latest = [f.closedAt, ...children.map((c) => c.closedAt).filter((x): x is string => x !== null)].sort().pop() as string;
    return own(f, latest);
  };
  const byId = new Map(facts.map((f) => [f.id, f]));
  const out = new Map<string, { archived: boolean; automatic: boolean }>();
  for (const f of facts) {
    if (f.isParent) {
      out.set(f.id, parentState(f));
      continue;
    }
    const mine = own(f);
    const parent = f.parentId === null ? undefined : byId.get(f.parentId);
    if (!mine.archived && parent && f.status === 'closed') {
      const p = parentState(parent);
      if (p.archived) {
        out.set(f.id, p);
        continue;
      }
    }
    out.set(f.id, mine);
  }
  return out;
}

/**
 * Archived state of each of these projects, worked out from the latest closings and the archive histories (V1.0 Q04)
 * with the family rule (D144). A fixed number of queries however many projects. `afterMonths` defaults to the setting in force.
 */
export async function loadArchiveStates(
  db: Pool | PoolClient,
  ids: string[],
  today: string,
  afterMonths?: number,
): Promise<Map<string, { archived: boolean; archivedAutomatically: boolean }>> {
  const out = new Map<string, { archived: boolean; archivedAutomatically: boolean }>();
  if (ids.length === 0) return out;
  // The projects asked about, with their parents and every sub-project of those parents.
  const projects = (
    await db.query(
      `WITH asked AS (SELECT id, parent_id, is_parent FROM projects WHERE id = ANY($1::uuid[])),
            heads AS (SELECT parent_id AS id FROM asked WHERE parent_id IS NOT NULL UNION SELECT id FROM asked WHERE is_parent)
       SELECT p.id, p.status, p.parent_id AS "parentId", p.is_parent AS "isParent",
              (SELECT t.at FROM project_transitions t WHERE t.project_id = p.id AND t.to_status = 'closed' ORDER BY t.at DESC, t.id DESC LIMIT 1) AS "closedAt"
         FROM projects p
        WHERE p.id = ANY($1::uuid[]) OR p.id IN (SELECT id FROM heads) OR p.parent_id IN (SELECT id FROM heads)`,
      [ids],
    )
  ).rows as Array<Omit<ArchiveFacts, 'closedAt' | 'events'> & { closedAt: Date | null }>;
  const events = new Map<string, ArchiveFacts['events']>();
  for (const e of (
    await db.query(`SELECT project_id AS "projectId", kind, at FROM project_archive_events WHERE project_id = ANY($1::uuid[]) ORDER BY at, id`, [projects.map((p) => p.id)])
  ).rows) {
    events.set(e.projectId, [...(events.get(e.projectId) ?? []), { kind: e.kind, at: new Date(e.at).toISOString() }]);
  }
  const months = afterMonths ?? (await loadAccessSettings(db)).archiveAfterMonths;
  const facts = projects.map((p) => ({ ...p, closedAt: p.closedAt ? new Date(p.closedAt).toISOString() : null, events: events.get(p.id) ?? [] }));
  const states = familyArchiveStates(facts, today, months);
  for (const id of ids) {
    const s = states.get(id);
    if (s) out.set(id, { archived: s.archived, archivedAutomatically: s.automatic });
  }
  return out;
}

/** Archived state of one project (see loadArchiveStates). */
export async function loadArchiveState(db: Pool | PoolClient, projectId: string, today: string) {
  return (await loadArchiveStates(db, [projectId], today)).get(projectId) ?? { archived: false, archivedAutomatically: false };
}
