import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { EMPTY_PROJECT, GROUP_OF, type ProjectRow, insertHoliday, loadProjectRow, sameValue, saveProjectRow } from '../notifications/settings';
import { readOutputSettings, saveOutputSettings } from '../outputs/output-settings.service';
import { ProjectAccess } from './access.service';
import { DEFAULT_OUTPUTS, type OutputChoices, loadDelegations } from './duplicate.service';
import { PROJECT_MATRIX } from './matrix';
import { type Details, NAME_TAKEN, ProjectsService, SUB_PROJECT_NAME_INDEX } from './projects.service';

/** At most this many sub-projects under one parent (C118). */
export const MAX_SUB_PROJECTS = 300;
export const TOO_MANY_SUB_PROJECTS = `A parent project can have at most ${MAX_SUB_PROJECTS} sub-projects.`;
/** One level only (D144): a sub-project has no sub-projects and is never a parent. */
export const ONE_LEVEL = 'A sub-project cannot have sub-projects of its own, and cannot be a parent project.';
export const NOT_A_PARENT = 'Only a project created as a parent of sub-projects can have sub-projects.';
/** The reason in the histories a copied setting starts with. */
export const FROM_PARENT_REASON = 'Copied from the parent project when this sub-project was created';

type Obj = Record<string, unknown>;

/** Sub-projects under a parent project (D144): each is a real project linked to its parent. */
@Injectable()
export class SubProjectsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * `{ name, purpose? }`: a new Draft sub-project under the parent, made by the parent's Project Manager while the parent
   * is Planned or Active. It starts with the parent's stages (in the first), holidays, required approvals, notification
   * and output settings, as a duplicate does. Purpose defaults to the parent's.
   */
  async create(user: AuthUser, parentId: string, input: Obj): Promise<{ id: string }> {
    if (input.isParent === true) throw new BadRequestException(ONE_LEVEL);
    const at = this.now();
    const c = await this.pool.connect();
    let id: string;
    try {
      await c.query('BEGIN');
      await this.projects.beginCreation(c, user);
      // The parent's row lock keeps the count, the names and the parent's state as they are until this commits.
      const ctx = await this.access.context(user, parentId, c, true);
      const parent = (
        await c.query(
          `SELECT p.is_parent AS "isParent", p.parent_id AS "parentId", p.name, p.purpose, p.owning_department_id AS "owningDepartmentId",
                  to_char(p.planned_end, 'YYYY-MM-DD') AS "plannedEnd", p.stage_template_id AS "stageTemplateId", p.required_approvals AS "requiredApprovals",
                  ARRAY(SELECT department_id::text FROM project_departments WHERE project_id = p.id) AS "contributingDepartmentIds"
             FROM projects p WHERE p.id = $1`,
          [parentId],
        )
      ).rows[0] as Details & { isParent: boolean; parentId: string | null; stageTemplateId: string | null; requiredApprovals: number | null };
      if (parent.parentId !== null) throw new BadRequestException(ONE_LEVEL);
      if (!parent.isParent) throw new BadRequestException(NOT_A_PARENT);
      const rule = PROJECT_MATRIX['subproject.create'];
      if (!ctx.roles.includes('pm')) throw new ForbiddenException(rule.refusal);
      if (!rule.states.includes(ctx.project.status)) throw new ConflictException(rule.refusal);
      const count = (await c.query(`SELECT count(*)::int AS n FROM projects WHERE parent_id = $1`, [parentId])).rows[0].n as number;
      if (count >= MAX_SUB_PROJECTS) throw new ConflictException(TOO_MANY_SUB_PROJECTS);
      // The parent's departments and planned end; its purpose unless one is given. A department retired since stays.
      const purpose = typeof input.purpose === 'string' && input.purpose.trim() !== '' ? { purpose: input.purpose } : {};
      const details = await this.projects.cleanDetails(c, { name: input.name, ...purpose }, parent);
      if (((await c.query(`SELECT 1 FROM projects WHERE parent_id = $1 AND lower(name) = lower($2)`, [parentId, details.name])).rowCount ?? 0) > 0) {
        throw new ConflictException(NAME_TAKEN);
      }
      const stages = (
        await c.query<{ name: string; substages: string[] }>(
          `SELECT name, substages FROM project_stages WHERE project_id = $1 AND status = 'active' ORDER BY position, id`,
          [parentId],
        )
      ).rows;
      id = await this.projects.insertNew(c, user, at, { details, stages, stageTemplateId: parent.stageTemplateId, first: false, parentId });
      await this.writeFirstMemberships(c, id, user, at);
      await this.copySettings(c, parentId, id, parent.requiredApprovals, user, at);
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      // Two creations racing past the name check: the index decides.
      if ((err as { constraint?: string }).constraint === SUB_PROJECT_NAME_INDEX) throw new ConflictException(NAME_TAKEN);
      throw err;
    } finally {
      c.release();
    }
    return { id };
  }

  /** The sub-project's first memberships: its creator, the parent's Project Manager, as its Project Manager. */
  private async writeFirstMemberships(c: PoolClient, subProjectId: string, user: AuthUser, at: Date): Promise<void> {
    await this.projects.appointCreator(c, subProjectId, user, 'Created the sub-project', at);
  }

  /**
   * The parent's required approvals, holidays, notification and output settings, each with its history entry, as a
   * duplicate copies them (D140): only what a project may set now, and never the output destination.
   */
  private async copySettings(c: PoolClient, parentId: string, id: string, requiredApprovals: number | null, user: AuthUser, at: Date): Promise<void> {
    const may = await loadDelegations(c);
    if (may.approvals && requiredApprovals !== null) {
      await c.query(`UPDATE projects SET required_approvals = $2 WHERE id = $1`, [id, requiredApprovals]);
      await c.query(
        `INSERT INTO approval_policy_changes (id, project_id, field, old_value, new_value, reason, pending_choice, actor_id, at) VALUES ($1, $2, 'required', NULL, $3, $4, 'keep', $5, $6)`,
        [uuidv7(at.getTime()), id, String(requiredApprovals), FROM_PARENT_REASON, user.id, at],
      );
      await writeAudit(c, {
        at, action: 'approval_policy.project_changed', actorUserId: user.id, subjectType: 'project', subjectId: id,
        detail: { from: null, to: requiredApprovals, pending: 'keep' },
      });
    }
    if (may.calendar) {
      const holidays = (
        await c.query<{ date: string; name: string }>(
          `SELECT to_char(on_date, 'YYYY-MM-DD') AS date, name FROM holidays WHERE project_id = $1 AND removed_at IS NULL ORDER BY on_date, id`,
          [parentId],
        )
      ).rows;
      for (const h of holidays) await insertHoliday(c, id, h.date, h.name, FROM_PARENT_REASON, user.id, at);
    }
    const notifications: ProjectRow = await loadProjectRow(c, parentId);
    for (const k of Object.keys(EMPTY_PROJECT) as (keyof ProjectRow)[]) {
      if (!may[GROUP_OF[k]]) (notifications as unknown as Obj)[k] = EMPTY_PROJECT[k];
    }
    await saveProjectRow(c, id, EMPTY_PROJECT, notifications, FROM_PARENT_REASON, user.id, at);
    const own = await readOutputSettings(c, parentId);
    const outputs: OutputChoices = own ? { inputFormats: own.inputFormats, outputFormats: own.outputFormats, exportRoles: own.exportRoles } : { ...DEFAULT_OUTPUTS };
    if (!may.formats) Object.assign(outputs, { inputFormats: DEFAULT_OUTPUTS.inputFormats, outputFormats: DEFAULT_OUTPUTS.outputFormats });
    if (!may.exportRoles) outputs.exportRoles = DEFAULT_OUTPUTS.exportRoles;
    if (!sameValue(outputs, DEFAULT_OUTPUTS)) {
      await saveOutputSettings(c, id, { ...DEFAULT_OUTPUTS, destinationId: null }, { ...outputs, destinationId: null }, FROM_PARENT_REASON, user.id, at);
    }
  }
}
