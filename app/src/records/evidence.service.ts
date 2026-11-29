import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { UUID, uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { AudienceService } from '../discussion/audience.service';
import { liveRecordSql, liveSourceSql } from '../history/deleted-sql';
import { NotesService } from '../notes/notes.service';
import { loadOutputAccessRow, readsOutput } from '../outputs/readers';
import { type ProjectContext, ProjectAccess } from '../projects/access.service';
import { EVIDENCE } from '../projects/matrix';

type Db = Pool | PoolClient;

/** What an evidence line whose source or output the reader may not open shows instead of its name (spec §7). */
export const EVIDENCE_UNREADABLE = 'Evidence you cannot open';
export const EVIDENCE_TARGET = 'Give one source version (sourceVersionId) or one output (outputId).';
export const EVIDENCE_KINDS_ONLY = 'Only a published note, minutes or evidence of this project can be evidence, never a shareable summary or a discussion transcript.';
export const EVIDENCE_OUTPUT_APPROVED = 'Only an approved output of this project can be evidence.';
export const EVIDENCE_ALREADY = 'This is already evidence on this task.';
export const EVIDENCE_CANCELLED = 'A cancelled task takes no evidence.';

/** One line of a task's Evidence list as one reader sees it: its name and link only when they may open what it points at. */
export interface EvidenceLine {
  id: string;
  /** The source's title and version, or the output's title; null when the reader may not open it ("Evidence you cannot open"). */
  label: string | null;
  readable: boolean;
  /** Where the line opens; null when it is not readable. */
  href: string | null;
}

/**
 * How many lines (not removed) each task's Evidence list holds, for the given task ids: counts only, never names, so a
 * view that may not open the lines (the parent's grid, D144 spec §8) can still say "2 files". Tasks with none are absent.
 */
export async function evidenceCount(db: Db, taskIds: readonly string[]): Promise<Map<string, number>> {
  const ids = taskIds.filter((id) => UUID.test(id));
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ taskId: string; n: number }>(
    `SELECT task_id AS "taskId", count(*)::int AS n FROM task_evidence WHERE task_id = ANY($1::uuid[]) AND removed_at IS NULL GROUP BY task_id`,
    [ids],
  );
  return new Map(rows.map((r) => [r.taskId, r.n]));
}

/**
 * A task's Evidence list for the reader of `ctx`, oldest first. A line pointing at a source is readable when the source
 * is live (not Deleted or held) and the reader may see it (its audience, as on the note's own page); one pointing at an
 * output when the reader may read the output. Any other line shows only EVIDENCE_UNREADABLE (label null).
 */
export async function evidenceLines(db: Db, audiences: AudienceService, ctx: ProjectContext, user: AuthUser, taskId: string): Promise<EvidenceLine[]> {
  const { rows } = await db.query<{
    id: string;
    sourceId: string | null;
    sourceTitle: string | null;
    versionNo: number | null;
    sourceLive: boolean | null;
    outputId: string | null;
    outputTitle: string | null;
  }>(
    `SELECT e.id, s.id AS "sourceId", s.title AS "sourceTitle", v.version_no AS "versionNo", ${liveSourceSql('s')} AS "sourceLive",
            o.id AS "outputId", o.title AS "outputTitle"
       FROM task_evidence e
       LEFT JOIN source_versions v ON v.id = e.source_version_id
       LEFT JOIN sources s ON s.id = v.source_id
       LEFT JOIN outputs o ON o.id = e.output_id
      WHERE e.task_id = $1 AND e.removed_at IS NULL
      ORDER BY e.added_at, e.id`,
    [taskId],
  );
  const out: EvidenceLine[] = [];
  for (const r of rows) {
    let line: EvidenceLine = { id: r.id, label: null, readable: false, href: null };
    if (r.sourceId) {
      if (r.sourceLive && audiences.canSeeSource(ctx, user, await audiences.sourceAccessRow(r.sourceId, db))) {
        line = { id: r.id, label: `${r.sourceTitle}, version ${r.versionNo}`, readable: true, href: `#/notes/${r.sourceId}/v/${r.versionNo}` };
      }
    } else if (r.outputId) {
      const access = await loadOutputAccessRow(db, r.outputId);
      if (access && (await readsOutput(db, ctx, access))) {
        line = { id: r.id, label: r.outputTitle, readable: true, href: `#/projects/${access.projectId}/outputs/${r.outputId}` };
      }
    }
    out.push(line);
  }
  return out;
}

/**
 * Evidence on a task (D144, spec §7). Anyone who may update the task adds or removes evidence: its assignee, the
 * Project Manager, a Deputy, the Owner or a Sponsor, while the project is Active. A line links a version of one of the
 * project's sources or one of its approved outputs; an upload becomes an `evidence` source through the notes import
 * path (formats, size limit, credential check, protected storage) and is linked in the same transaction. Removing a
 * line keeps the row and the source; both changes are in the task's history.
 */
@Injectable()
export class EvidenceService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
    private readonly audiences: AudienceService,
    private readonly notes: NotesService,
  ) {}

  /**
   * The task and its project for an evidence change: 404 unless the task is live and the person reads its project; 403
   * unless `evidence.add` allows them and, for a Member, they are the task's assignee. `lock` takes the project row and
   * then the task row, the order every task change takes.
   */
  private async forChange(db: Db, user: AuthUser, taskId: string, lock: boolean): Promise<{ ctx: ProjectContext; task: { id: string; projectId: string } }> {
    if (!UUID.test(taskId)) throw new NotFoundException();
    const found = (await db.query<{ projectId: string }>(`SELECT project_id AS "projectId" FROM tasks t WHERE t.id = $1 AND ${liveRecordSql('t')}`, [taskId])).rows[0];
    if (!found) throw new NotFoundException();
    // Reading the project first, so a person outside it is told nothing (404), and only then the action's rule (403).
    const ctx = this.access.allow(await this.access.authorize(user, 'project.view', found.projectId, db, lock), 'evidence.add');
    const task = (
      await db.query<{ assigneeId: string | null; status: string }>(
        `SELECT assignee_id AS "assigneeId", status FROM tasks t WHERE t.id = $1 AND ${liveRecordSql('t')} ${lock ? 'FOR UPDATE' : ''}`,
        [taskId],
      )
    ).rows[0];
    if (!task) throw new NotFoundException();
    // A Member adds evidence only to a task they are the assignee of; an unassigned copy is the leadership's to evidence.
    const manager = ctx.roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor');
    if (!manager && task.assigneeId !== user.id) throw new ForbiddenException(EVIDENCE);
    if (task.status === 'cancelled') throw new ConflictException(EVIDENCE_CANCELLED);
    return { ctx, task: { id: taskId, projectId: found.projectId } };
  }

  /** Writes the line, the task's history event and the audit record. The caller holds the locks. */
  private async insertLine(c: PoolClient, user: AuthUser, task: { id: string; projectId: string }, target: { sourceVersionId: string } | { outputId: string }, at: Date): Promise<string> {
    const id = uuidv7(at.getTime());
    const sourceVersionId = 'sourceVersionId' in target ? target.sourceVersionId : null;
    const outputId = 'outputId' in target ? target.outputId : null;
    const dup = await c.query(
      `SELECT 1 FROM task_evidence WHERE task_id = $1 AND removed_at IS NULL AND (source_version_id = $2 OR output_id = $3)`,
      [task.id, sourceVersionId, outputId],
    );
    if (dup.rowCount) throw new ConflictException(EVIDENCE_ALREADY);
    await c.query(
      `INSERT INTO task_evidence (id, task_id, source_version_id, output_id, added_by, added_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, task.id, sourceVersionId, outputId, user.id, at],
    );
    await c.query(
      `INSERT INTO task_events (id, task_id, kind, detail, actor_id, at) VALUES ($1, $2, 'evidence_added', $3, $4, $5)`,
      [uuidv7(at.getTime()), task.id, JSON.stringify({ evidenceId: id }), user.id, at],
    );
    await writeAudit(c, { at, action: 'task.evidence_added', actorUserId: user.id, subjectType: 'project', subjectId: task.projectId, detail: { taskId: task.id, evidenceId: id, sourceVersionId, outputId } });
    return id;
  }

  /** Links a version of one of the project's sources, or one of its approved outputs, that the person may open. */
  async add(user: AuthUser, taskId: string, input: Record<string, unknown>): Promise<{ evidence: { id: string } }> {
    const sourceVersionId = typeof input.sourceVersionId === 'string' ? input.sourceVersionId : null;
    const outputId = typeof input.outputId === 'string' ? input.outputId : null;
    if ((sourceVersionId === null) === (outputId === null)) throw new BadRequestException(EVIDENCE_TARGET);
    const at = this.now();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { ctx, task } = await this.forChange(client, user, taskId, true);
      let target: { sourceVersionId: string } | { outputId: string };
      if (sourceVersionId !== null) {
        if (!UUID.test(sourceVersionId)) throw new NotFoundException();
        const v = (
          await client.query<{ sourceId: string; projectId: string; kind: string; publication: string }>(
            `SELECT s.id AS "sourceId", s.project_id AS "projectId", s.kind, s.publication
               FROM source_versions v JOIN sources s ON s.id = v.source_id WHERE v.id = $1 AND ${liveSourceSql('s')}`,
            [sourceVersionId],
          )
        ).rows[0];
        // Another project's source, or one this person may not see, is not found.
        if (!v || v.projectId !== task.projectId || !this.audiences.canSeeSource(ctx, user, await this.audiences.sourceAccessRow(v.sourceId, client))) {
          throw new NotFoundException();
        }
        if (!['notes', 'minutes', 'evidence'].includes(v.kind) || v.publication !== 'published') throw new ConflictException(EVIDENCE_KINDS_ONLY);
        target = { sourceVersionId };
      } else {
        if (!UUID.test(outputId as string)) throw new NotFoundException();
        const o = await loadOutputAccessRow(client, outputId as string);
        if (!o || o.projectId !== task.projectId || !(await readsOutput(client, ctx, o))) throw new NotFoundException();
        if (o.status !== 'registered') throw new ConflictException(EVIDENCE_OUTPUT_APPROVED);
        target = { outputId: outputId as string };
      }
      const id = await this.insertLine(client, user, task, target, at);
      await client.query('COMMIT');
      return { evidence: { id } };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * An uploaded file becomes an `evidence` source of the task's project (Project-wide audience) through the notes import
   * path, and is linked to the task in the same transaction. The rule is checked before the file is read, and again
   * inside the write transaction with the project row locked.
   */
  async upload(user: AuthUser, taskId: string, file: { originalname: string; buffer: Buffer } | undefined, title: unknown) {
    const { task } = await this.forChange(this.pool, user, taskId, false);
    let lineId = '';
    const created = await this.notes.createSource({
      projectId: task.projectId,
      title,
      content: { file },
      actorUserId: user.id,
      reauthorise: async (db) => {
        await this.forChange(db, user, taskId, true);
      },
      evidence: {
        after: async (c, made, at) => {
          lineId = await this.insertLine(c, user, task, { sourceVersionId: made.versionId }, at);
        },
      },
    });
    return { evidence: { id: lineId }, source: created.source, version: created.version };
  }

  /** Removes one line: recorded in the task's history; the source or output it pointed at is kept. */
  async remove(user: AuthUser, taskId: string, evidenceId: string): Promise<{ evidence: { id: string; removed: true } }> {
    if (!UUID.test(evidenceId)) throw new NotFoundException();
    const at = this.now();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { task } = await this.forChange(client, user, taskId, true);
      const done = await client.query(
        `UPDATE task_evidence SET removed_at = $3, removed_by = $4 WHERE id = $1 AND task_id = $2 AND removed_at IS NULL`,
        [evidenceId, task.id, at, user.id],
      );
      if (done.rowCount === 0) throw new NotFoundException();
      await client.query(
        `INSERT INTO task_events (id, task_id, kind, detail, actor_id, at) VALUES ($1, $2, 'evidence_removed', $3, $4, $5)`,
        [uuidv7(at.getTime()), task.id, JSON.stringify({ evidenceId }), user.id, at],
      );
      await writeAudit(client, { at, action: 'task.evidence_removed', actorUserId: user.id, subjectType: 'project', subjectId: task.projectId, detail: { taskId: task.id, evidenceId } });
      await client.query('COMMIT');
      return { evidence: { id: evidenceId, removed: true } };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
