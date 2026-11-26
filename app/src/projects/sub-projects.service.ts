import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { UUID } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { shareSweeps } from '../quarantine/sweep-lock';
import { NOT_FOUND, ProjectAccess } from './access.service';
import { loadCarriedSettings, writeCarriedSettings } from './carried-settings';
import { OPEN_CASE_SQL } from './duplicate.service';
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
/** Text under review is never copied into a new project (as when duplicating, D140). */
export const UNDER_REVIEW = 'Something in the parent project is under review for a suspected credential. Create the sub-project when the review has ended.';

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
    if (input.isParent !== undefined && input.isParent !== false) throw new BadRequestException(ONE_LEVEL);
    if (!UUID.test(parentId)) throw new NotFoundException(NOT_FOUND);
    const at = this.now();
    const c = await this.pool.connect();
    let id: string;
    try {
      await c.query('BEGIN');
      // The sweep lock first, before any row lock, as everywhere: no sweep of the parent commits while its text is copied.
      await shareSweeps(c, parentId);
      await this.projects.beginCreation(c, user);
      // The parent's row lock keeps the count, the names and the parent's state as they are until this commits.
      const ctx = await this.access.context(user, parentId, c, true);
      const parent = (
        await c.query(
          `SELECT p.is_parent AS "isParent", p.parent_id AS "parentId", p.name, p.purpose, p.owning_department_id AS "owningDepartmentId",
                  to_char(p.planned_end, 'YYYY-MM-DD') AS "plannedEnd", p.stage_template_id AS "stageTemplateId",
                  ARRAY(SELECT department_id::text FROM project_departments WHERE project_id = p.id) AS "contributingDepartmentIds"
             FROM projects p WHERE p.id = $1`,
          [parentId],
        )
      ).rows[0] as Details & { isParent: boolean; parentId: string | null; stageTemplateId: string | null };
      if (parent.parentId !== null) throw new BadRequestException(ONE_LEVEL);
      if (!parent.isParent) throw new BadRequestException(NOT_A_PARENT);
      const rule = PROJECT_MATRIX['subproject.create'];
      if (!ctx.roles.includes('pm')) throw new ForbiddenException(rule.refusal);
      if (!rule.states.includes(ctx.project.status)) throw new ConflictException(rule.refusal);
      if ((await c.query(`SELECT ${OPEN_CASE_SQL} AS open`, [parentId])).rows[0].open) throw new ConflictException(UNDER_REVIEW);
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
      await writeCarriedSettings(c, id, await loadCarriedSettings(c, parentId), FROM_PARENT_REASON, user.id, at);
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
}
