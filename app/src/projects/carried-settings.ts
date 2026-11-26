/**
 * The settings a new project carries from another one (a duplicate's original, D140, or a sub-project's parent, D144):
 * required approvals, holidays, notification and output settings. One rule for both: a setting is carried only where a
 * project could set it now, and never the output destination (it names a connection and a folder).
 */
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { uuidv7 } from '../common/uuid7';
import { EMPTY_PROJECT, GROUP_OF, type ProjectRow, insertHoliday, loadOrgRow, loadProjectRow, sameValue, saveProjectRow } from '../notifications/settings';
import { DEFAULT_EXPORT_ROLES, type ProjectOutputSettingsRow, readOutputSettings, saveOutputSettings } from '../outputs/output-settings.service';
import { loadStorageSettings } from '../storage/settings';

type Db = Pool | PoolClient;

/** What the carried output settings may hold: no destination. */
export type OutputChoices = Omit<ProjectOutputSettingsRow, 'destinationId'>;
export const DEFAULT_OUTPUTS: OutputChoices = { inputFormats: null, outputFormats: null, exportRoles: [...DEFAULT_EXPORT_ROLES] };

/** What the Administrator lets projects set now. */
export interface Delegations {
  calendar: boolean;
  timings: boolean;
  digest: boolean;
  formats: boolean;
  exportRoles: boolean;
  approvals: boolean;
}

/** A group of settings the source project has but a project may not set now, so it is not carried. */
export type CarriedSetting = 'requiredApprovals' | 'holidays' | 'calendar' | 'timings' | 'digest' | 'formats' | 'exportRoles';

export interface CarriedSettings {
  requiredApprovals: number | null;
  holidays: Array<{ id: string; date: string; name: string }>;
  notifications: ProjectRow;
  outputs: OutputChoices;
  notCarried: CarriedSetting[];
  mayChange: Delegations;
}

/** What the Administrator lets projects set now. */
export async function loadDelegations(db: Db): Promise<Delegations> {
  const org = await loadOrgRow(db);
  const storage = await loadStorageSettings(db);
  return {
    calendar: org.projectsMayChangeCalendar,
    timings: org.projectsMayChangeTimings,
    digest: org.projectsMayChangeDigest,
    formats: storage.projectsMayChangeFormats,
    exportRoles: storage.projectsMaySetExportRoles,
    approvals: (await db.query(`SELECT projects_may_override AS may FROM approval_policy WHERE id = 1`)).rows[0].may as boolean,
  };
}

/** The source project's settings as a new project may carry them now; elsewhere the new project starts as any other does. */
export async function loadCarriedSettings(db: Db, projectId: string): Promise<CarriedSettings> {
  const may = await loadDelegations(db);
  let requiredApprovals = (await db.query(`SELECT required_approvals AS n FROM projects WHERE id = $1`, [projectId])).rows[0].n as number | null;
  const holidays = (
    await db.query(`SELECT id, to_char(on_date, 'YYYY-MM-DD') AS date, name FROM holidays WHERE project_id = $1 AND removed_at IS NULL ORDER BY on_date, id`, [projectId])
  ).rows;
  const own = await readOutputSettings(db, projectId);
  const notifications = await loadProjectRow(db, projectId);
  const outputs: OutputChoices = own ? { inputFormats: own.inputFormats, outputFormats: own.outputFormats, exportRoles: own.exportRoles } : { ...DEFAULT_OUTPUTS };
  const dropped = new Set<CarriedSetting>();
  if (!may.approvals && requiredApprovals !== null) {
    dropped.add('requiredApprovals');
    requiredApprovals = null;
  }
  if (!may.calendar && holidays.length > 0) {
    dropped.add('holidays');
    holidays.length = 0;
  }
  for (const k of Object.keys(EMPTY_PROJECT) as (keyof ProjectRow)[]) {
    if (may[GROUP_OF[k]] || sameValue(notifications[k], EMPTY_PROJECT[k])) continue;
    dropped.add(GROUP_OF[k]);
    (notifications as unknown as Record<string, unknown>)[k] = EMPTY_PROJECT[k];
  }
  for (const k of ['inputFormats', 'outputFormats', 'exportRoles'] as const) {
    const group = k === 'exportRoles' ? 'exportRoles' : 'formats';
    if (may[group] || sameValue(outputs[k], DEFAULT_OUTPUTS[k])) continue;
    dropped.add(group);
    (outputs as unknown as Record<string, unknown>)[k] = DEFAULT_OUTPUTS[k];
  }
  return { requiredApprovals, holidays, notifications, outputs, notCarried: [...dropped], mayChange: may };
}

/** Writes carried settings into the new project, each with its history entry giving `reason`. */
export async function writeCarriedSettings(
  c: PoolClient,
  projectId: string,
  s: { requiredApprovals: number | null; holidays: Array<{ date: string; name: string }>; notifications: ProjectRow; outputs: OutputChoices },
  reason: string,
  actorId: string,
  at: Date,
): Promise<void> {
  if (s.requiredApprovals !== null) {
    await c.query(`UPDATE projects SET required_approvals = $2 WHERE id = $1`, [projectId, s.requiredApprovals]);
    await c.query(
      `INSERT INTO approval_policy_changes (id, project_id, field, old_value, new_value, reason, pending_choice, actor_id, at) VALUES ($1, $2, 'required', NULL, $3, $4, 'keep', $5, $6)`,
      [uuidv7(at.getTime()), projectId, String(s.requiredApprovals), reason, actorId, at],
    );
    await writeAudit(c, {
      at, action: 'approval_policy.project_changed', actorUserId: actorId, subjectType: 'project', subjectId: projectId,
      detail: { from: null, to: s.requiredApprovals, pending: 'keep' },
    });
  }
  for (const h of s.holidays) await insertHoliday(c, projectId, h.date, h.name, reason, actorId, at);
  await saveProjectRow(c, projectId, EMPTY_PROJECT, s.notifications, reason, actorId, at);
  if (!sameValue(s.outputs, DEFAULT_OUTPUTS)) {
    await saveOutputSettings(c, projectId, { ...DEFAULT_OUTPUTS, destinationId: null }, { ...s.outputs, destinationId: null }, reason, actorId, at);
  }
}
