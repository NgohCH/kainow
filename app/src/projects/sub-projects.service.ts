import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { UUID } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { shareSweeps } from '../quarantine/sweep-lock';
import { NOT_FOUND, ProjectAccess } from './access.service';
import { loadCarriedSettings, writeCarriedSettings } from './carried-settings';
import { OPEN_CASE_SQL } from './duplicate.service';
import { PROJECT_MATRIX } from './matrix';
import { membershipState } from './membership';
import { LEAD_BY_PARENT_PM, LEAD_NOT_LOCAL_DEPUTY, SHARED_AT_CREATION, syncLeadership } from './shared-leadership';
import { type Details, NAME_TAKEN, ProjectsService, SUB_PROJECT_NAME_INDEX } from './projects.service';
import { forgetFanOutNudge, releaseWithNudge } from '../shared-items/fan-out';
import { assertNotOutside } from '../people/outside';
import { initProjectContract } from '../contracts/project-contract';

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
      // Its first memberships: the parent's leadership, shared as in every other sub-project (D144).
      await syncLeadership(c, parentId, user.id, SHARED_AT_CREATION, at);
      await writeCarriedSettings(c, id, await loadCarriedSettings(c, parentId), FROM_PARENT_REASON, user.id, at);
      // "Contract management": as given, else the parent's (contract register §22.6); nothing while the register is Off.
      await initProjectContract(c, id, parentId, input.contract, user.id, at);
      await c.query('COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      forgetFanOutNudge(c);
      // Two creations racing past the name check: the index decides.
      if ((err as { constraint?: string }).constraint === SUB_PROJECT_NAME_INDEX) throw new ConflictException(NAME_TAKEN);
      throw err;
    } finally {
      // The leadership sync may have retried what a sub-project refused: nudged once the connection is back (D144).
      releaseWithNudge(c);
    }
    return { id };
  }

  /**
   * `{ membershipId | null }`: marks the sub-project's lead, or clears the mark (spec §5). The parent's Project Manager
   * only; the lead is an Active Deputy Project Manager of that sub-project invited to it, never one of the parent's.
   * Without a lead the parent's Project Manager leads it (`effectiveLead`).
   */
  async markLead(user: AuthUser, parentId: string, subId: string, input: Obj) {
    const membershipId = input.membershipId ?? null;
    if (membershipId !== null && typeof membershipId !== 'string') throw new BadRequestException('Choose the Deputy Project Manager to mark as lead, or none.');
    if (!UUID.test(subId)) throw new NotFoundException(NOT_FOUND);
    const at = this.now();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      // The parent's row first, then the sub-project's: the lock order of every parent rule.
      const parent = await this.access.context(user, parentId, c, true);
      if (!parent.roles.includes('pm')) throw new ForbiddenException(LEAD_BY_PARENT_PM);
      const sub = await c.query(`SELECT id FROM projects WHERE id = $1 AND parent_id = $2 FOR UPDATE`, [subId, parentId]);
      if (!sub.rowCount) throw new NotFoundException(NOT_FOUND);
      let lead: { membershipId: string; userId: string } | null = null;
      if (membershipId !== null) {
        const row = UUID.test(membershipId)
          ? (
              await c.query(
                `SELECT id, user_id AS "userId", role, from_parent AS "fromParent", to_char(starts_on, 'YYYY-MM-DD') AS "startsOn",
                        to_char(expires_on, 'YYYY-MM-DD') AS "expiresOn", revoked_at AS "revokedAt", held_at AS "heldAt", restored_at AS "restoredAt"
                   FROM memberships WHERE id = $1 AND project_id = $2`,
                [membershipId, subId],
              )
            ).rows[0]
          : undefined;
        if (!row || row.role !== 'deputy_pm' || row.fromParent !== null || membershipState(row, parent.today) !== 'active') {
          throw new ConflictException(LEAD_NOT_LOCAL_DEPUTY);
        }
        // A Deputy who is outside (from before the rule) cannot lead; an external partner holds only Member (spec 4.2).
        await assertNotOutside(c, row.userId);
        lead = { membershipId: row.id, userId: row.userId };
      }
      // The old mark goes first: one lead per sub-project, checked row by row.
      await c.query(`UPDATE memberships SET is_lead = false WHERE project_id = $1 AND is_lead`, [subId]);
      if (lead) await c.query(`UPDATE memberships SET is_lead = true WHERE id = $1`, [lead.membershipId]);
      await writeAudit(c, {
        at,
        action: 'subproject.lead_marked',
        actorUserId: user.id,
        subjectType: 'project',
        subjectId: subId,
        detail: { parentId, membershipId: lead?.membershipId ?? null },
      });
      await c.query('COMMIT');
      return { lead };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }
}
