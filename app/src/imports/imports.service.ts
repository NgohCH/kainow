import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { loadTaskSettings } from '../organisation/task-settings';
import { outsideForNewAccount, outsideMembersAllowed } from '../people/outside';
import { type ProjectContext, ProjectAccess } from '../projects/access.service';
import { decide } from '../projects/matrix';
import { checkNewAppointment } from '../projects/memberships.service';
import { membershipState } from '../projects/membership';
import { NO_TASKS_ON_PARENT } from '../records/records.service';
import { type NewHumanProposal, type ProposedSubtask, insertHumanProposal } from '../records/human-proposal';
import { type ImportFile, readImportFile } from './parse';
import { type AssigneeCheck, type CheckedRow, checkRows } from './rows';
import { buildTemplate } from './template';
import { IMPORT_CLOSED, importWindow, noteWindowClosed } from './window';

type Db = Pool | PoolClient;
type Upload = { originalname: string; buffer: Buffer };

const EMAIL = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/;
export const DISABLED_ACCOUNT = 'That account is disabled; an Administrator must enable it first.';
export const MEMBER_APPOINTMENT = 'This person already has a Member appointment here; extend or restore it on the People tab, then choose them.';
export const OUTSIDE_REFUSED = "This address is outside your organisation, and external partners aren't allowed";
const MAX_FILE_NAME = 255;

export interface Preview {
  rows: CheckedRow[];
  ready: number;
  needsFixing: number;
  summary: string;
}

const isProjectPerson = (ctx: ProjectContext, userId: string): boolean =>
  ctx.rows.some((m) => m.userId === userId && ['scheduled', 'active'].includes(membershipState(m, ctx.today)));

const keyOf = (ref: string): string => ref.trim().toLowerCase();

/** Importing a task list in the first 24 hours of a project (D161). Nothing here makes a task: authorising does (Task 8). */
@Injectable()
export class ImportsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
  ) {}

  private async createdAt(db: Db, projectId: string): Promise<Date> {
    return (await db.query<{ created_at: Date }>(`SELECT created_at FROM projects WHERE id = $1`, [projectId])).rows[0].created_at;
  }

  /** `{ open, closesAt, mayImport }`; the first look after the window closed writes its line in the project's history. */
  async window(user: AuthUser, projectId: string) {
    const ctx = await this.access.context(user, projectId);
    const now = this.now();
    const w = importWindow({ createdAt: await this.createdAt(this.pool, projectId) }, now);
    if (!w.open) await noteWindowClosed(this.pool, projectId, now);
    const allowed = decide({ action: 'task.import', roles: ctx.roles, status: ctx.project.status }).allowed && ctx.roles.length > 0;
    return { open: w.open, closesAt: w.closesAt, mayImport: w.open && allowed && !ctx.project.isParent };
  }

  async template(user: AuthUser, projectId: string): Promise<Buffer> {
    await this.access.context(user, projectId);
    return buildTemplate();
  }

  /** The checks both POSTs share: the person may import (404/403), not on a parent (409), and the window is open (409). */
  private async gate(user: AuthUser, projectId: string, db: Db, lock: boolean): Promise<ProjectContext> {
    const ctx = await this.access.authorize(user, 'task.import', projectId, db, lock);
    if (ctx.project.isParent) throw new ConflictException(NO_TASKS_ON_PARENT);
    const now = this.now();
    if (!importWindow({ createdAt: await this.createdAt(db, projectId) }, now).open) {
      await noteWindowClosed(db, projectId, now);
      throw new ConflictException(IMPORT_CLOSED);
    }
    return ctx;
  }

  private async read(file: Upload, db: Db): Promise<Extract<ImportFile, { rows: unknown }>> {
    const { importMaxRows } = await loadTaskSettings(db);
    const read = await readImportFile(file, importMaxRows);
    if ('error' in read) throw new BadRequestException(read.error);
    return read;
  }

  /** Every distinct address in the rows, looked up once, so the (synchronous) row check can use a map. */
  private async resolveAll(db: Db, ctx: ProjectContext, emails: string[]): Promise<(email: string) => AssigneeCheck> {
    const out = new Map<string, AssigneeCheck>();
    const allowOutside = await outsideMembersAllowed(db);
    for (const email of new Set(emails.filter(Boolean))) {
      if (!EMAIL.test(email)) {
        out.set(email, { kind: 'refused', reason: `Not an email address: ${email}` });
        continue;
      }
      const existing = (await db.query<{ id: string; status: string; outside: boolean }>(`SELECT id, status, outside FROM users WHERE email = $1`, [email])).rows[0];
      if (existing && isProjectPerson(ctx, existing.id)) {
        out.set(email, { kind: 'member', userId: existing.id });
        continue;
      }
      if (existing?.status === 'disabled') {
        out.set(email, { kind: 'refused', reason: DISABLED_ACCOUNT });
        continue;
      }
      if (existing) {
        try {
          checkNewAppointment(ctx, { userId: existing.id, role: 'member', startsOn: ctx.today, expiresOn: null, revokedAt: null });
        } catch {
          out.set(email, { kind: 'refused', reason: MEMBER_APPOINTMENT });
          continue;
        }
      }
      const outside = existing ? existing.outside : await outsideForNewAccount(db, email);
      out.set(email, outside && !allowOutside ? { kind: 'refused', reason: OUTSIDE_REFUSED } : { kind: 'invite', email, outside });
    }
    return (email) => out.get(email) ?? { kind: 'refused', reason: `Not an email address: ${email}` };
  }

  private async check(db: Db, ctx: ProjectContext, read: Extract<ImportFile, { rows: unknown }>): Promise<CheckedRow[]> {
    const { hoursPerDay } = await loadTaskSettings(db);
    const emails = read.rows.map((r) => (r.cells['Assignee email'] ?? '').trim().toLowerCase());
    const resolveAssignee = await this.resolveAll(db, ctx, emails);
    return checkRows(read.rows, { hoursPerDay, resolveAssignee });
  }

  /** The rows as they would be imported; writes nothing. */
  async preview(user: AuthUser, projectId: string, file: Upload): Promise<Preview> {
    const ctx = await this.gate(user, projectId, this.pool, false);
    const rows = await this.check(this.pool, ctx, await this.read(file, this.pool));
    const ready = rows.filter((r) => r.status === 'ready').length;
    return { rows, ready, needsFixing: rows.length - ready, summary: `${ready} ${ready === 1 ? 'row' : 'rows'} ready, ${rows.length - ready} ${rows.length - ready === 1 ? 'needs' : 'need'} fixing.` };
  }

  /** Re-reads the file and re-checks its rows, then writes one batch: a proposal per ready top-level row, its ready subtasks inside it. */
  async create(user: AuthUser, projectId: string, file: Upload) {
    await this.gate(user, projectId, this.pool, false);
    // Read before the transaction, so no lock is held while the file is read.
    const read = await this.read(file, this.pool);
    const at = this.now();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ctx = await this.gate(user, projectId, client, true);
      const rows = await this.check(client, ctx, read);
      const ready = rows.filter((r) => r.status === 'ready');
      const skipped = rows.filter((r) => r.status !== 'ready');
      if (ready.length === 0) throw new BadRequestException('No rows are ready to import. Fix the rows listed and try again.');

      const batchId = uuidv7(at.getTime());
      const fileName = file.originalname.slice(0, MAX_FILE_NAME);
      const tops = ready.filter((r) => !r.parentRef);
      const proposalId = new Map<string, string>(); // Ref (lower case) -> proposal id, chosen before inserting
      const idOf = new Map<number, string>(); // line -> proposal id
      for (const r of tops) {
        const id = uuidv7(at.getTime());
        idOf.set(r.line, id);
        if (r.ref) proposalId.set(keyOf(r.ref), id);
      }
      // Every ready row's links name ready top-level rows (rows.ts); one that does not is a fault, never a dropped link.
      const linkTo = (ref: string, line: number): string => {
        const id = proposalId.get(keyOf(ref));
        if (!id) throw new Error(`Import row ${line} starts after a row that is not being imported`);
        return id;
      };
      const resolve = this.assigneeOf(await this.resolveAll(client, ctx, ready.map((r) => r.email)));
      await client.query(
        `INSERT INTO import_batches (id, project_id, file_name, row_count, imported_by, imported_at, skipped_rows) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [batchId, projectId, fileName, tops.length, user.id, at, JSON.stringify(skipped.map((r) => ({ line: r.line, reasons: r.reasons })))],
      );
      for (const r of tops) {
        const subtasks: ProposedSubtask[] = ready
          .filter((s) => s.parentRef && r.ref && keyOf(s.parentRef) === keyOf(r.ref))
          .map((s) => ({
            title: s.title, description: s.description || null, due: s.dueOn, dueOn: s.dueOn ?? undefined,
            ...resolve(s.email), ...(s.effortHours !== null ? { effortHours: s.effortHours } : {}),
          }));
        const p: NewHumanProposal = {
          id: idOf.get(r.line)!, projectId, kind: 'action', text: r.title, description: r.description || null, owner: null, due: r.dueOn,
          proposedSubtasks: subtasks, plannedStart: r.plannedStart, isMilestone: r.isMilestone, effortHours: r.effortHours,
          startsAfter: r.startsAfterRefs.map((x) => linkTo(x, r.line)),
          importBatchId: batchId, importLine: r.line, importRef: r.ref, dueOn: r.dueOn, ...resolve(r.email),
        };
        await insertHumanProposal(client, p, user.id, at);
      }
      // Counts, ids and the file name only: never a row's wording or an address.
      await client.query(
        `INSERT INTO project_events (id, project_id, kind, detail, actor_id, at) VALUES ($1, $2, 'import', $3, $4, $5)`,
        [uuidv7(at.getTime()), projectId, JSON.stringify({ batchId, rows: ready.length }), user.id, at],
      );
      await writeAudit(client, { at, action: 'import.created', actorUserId: user.id, subjectType: 'project', subjectId: projectId, detail: { batchId, proposals: tops.length, rows: ready.length, skipped: skipped.length } });
      await client.query('COMMIT');
      return { batchId, created: tops.length, skipped };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /** The assignee columns of a ready row: a project person, or an address to invite. */
  private assigneeOf(lookup: (email: string) => AssigneeCheck): (email: string) => { assigneeId?: string; inviteEmail?: string } {
    return (email) => {
      const a = lookup(email.trim().toLowerCase());
      return a.kind === 'member' ? { assigneeId: a.userId } : a.kind === 'invite' ? { inviteEmail: a.email } : {};
    };
  }
}
