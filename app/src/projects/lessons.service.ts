import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readOptionalReason, readReason } from '../common/reason';
import { UUID, uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { liveRecordSql } from '../history/deleted-sql';
import { personSql, rowMark } from '../people/person-sql';
import { type ProjectContext, ProjectAccess } from './access.service';
import { loadArchiveState } from './archive';
import { LESSON_MAX_CHARS, LESSON_MESSAGES, PASSED_ON_SHOWN, type LessonLinkKind, isLessonKind, isLinkKind, lessonWindow } from './lessons';
import { GRANT_READ_ONLY } from './matrix';

type Db = Pool | PoolClient;
type EventKind = 'added' | 'edited' | 'deleted' | 'passed_on' | 'withdrawn' | 'closed_without_lessons';

const PASSERS = ['pm', 'owner', 'sponsor'] as const;
const DELETERS = ['pm', 'deputy_pm'] as const;
const MAX_CHOSEN = 500;
const LINK_SQL: Record<LessonLinkKind, string> = {
  task: `SELECT x.title AS title FROM tasks x WHERE x.id = $1 AND x.project_id = $2 AND ${liveRecordSql('x')}`,
  risk: `SELECT x.description AS title FROM risks x WHERE x.id = $1 AND x.project_id = $2 AND ${liveRecordSql('x')}`,
  decision: `SELECT x.statement AS title FROM decisions x WHERE x.id = $1 AND x.project_id = $2 AND ${liveRecordSql('x')}`,
};

const readText = (v: unknown) => readReason(typeof v === 'string' ? v.normalize('NFC') : v, 'the lesson', { max: LESSON_MAX_CHARS, refusal: LESSON_MESSAGES.text });

/** Writes one line of a project's lessons history. */
export async function lessonEvent(c: Db, e: { projectId: string; lessonId: string | null; kind: EventKind; actorId: string; at: Date; reason?: string | null }) {
  await c.query(`INSERT INTO lesson_events (id, project_id, lesson_id, kind, actor_id, at, reason) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [
    uuidv7(e.at.getTime()), e.projectId, e.lessonId, e.kind, e.actorId, e.at, e.reason ?? null,
  ]);
}

/**
 * Lessons learned (D165): recorded by anyone with a role while the project is Planned, Active or Deferred and for 30
 * days after it closes; passed on by the Project Manager, Owner or a Sponsor to people creating a project of the same type.
 */
@Injectable()
export class LessonsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    private readonly access: ProjectAccess,
  ) {}

  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await work(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** The project, locked, for someone with a role in it; a grant holder reads but never changes (403). */
  private async actor(c: PoolClient, user: AuthUser, projectId: string): Promise<ProjectContext> {
    if (!UUID.test(projectId)) throw new NotFoundException();
    const ctx = await this.access.load(projectId, user, c, true);
    if (!ctx) throw new NotFoundException();
    if (ctx.roles.length === 0) {
      if (ctx.grantKinds.length === 0) throw new NotFoundException();
      throw new ForbiddenException(GRANT_READ_ONLY);
    }
    return ctx;
  }

  private async window(db: Db, ctx: ProjectContext, at: Date) {
    const closedAt =
      ctx.project.status === 'closed'
        ? ((await db.query(`SELECT max(at) AS at FROM project_transitions WHERE project_id = $1 AND to_status = 'closed'`, [ctx.project.id])).rows[0].at as Date | null)
        : null;
    const { archived } = await loadArchiveState(db, ctx.project.id, ctx.today);
    return lessonWindow({ status: ctx.project.status, closedAt, archived, now: at });
  }

  private async assertOpen(c: PoolClient, ctx: ProjectContext, at: Date) {
    const w = await this.window(c, ctx, at);
    if (!w.open) throw new ConflictException(w.reason);
  }

  /** A live lesson of this project, locked. */
  private async lesson(c: PoolClient, projectId: string, lessonId: string) {
    if (!UUID.test(lessonId)) throw new NotFoundException();
    const row = (
      await c.query(
        `SELECT id, kind, text, added_by AS "addedBy", deleted_at AS "deletedAt", passed_on_at AS "passedOnAt" FROM lessons WHERE id = $1 AND project_id = $2 FOR UPDATE`,
        [lessonId, projectId],
      )
    ).rows[0] as { id: string; kind: string; text: string; addedBy: string; deletedAt: Date | null; passedOnAt: Date | null } | undefined;
    if (!row) throw new NotFoundException();
    if (row.deletedAt) throw new ConflictException(LESSON_MESSAGES.gone);
    return row;
  }

  /** The project's lessons, their history and what this person may do with them. */
  async list(user: AuthUser, projectId: string) {
    if (!UUID.test(projectId)) throw new NotFoundException();
    const ctx = await this.access.authorize(user, 'project.view', projectId);
    const at = this.now();
    const w = await this.window(this.pool, ctx, at);
    const rows = (
      await this.pool.query(
        `SELECT l.id, l.kind, l.text, l.link_kind AS "linkKind", l.link_id AS "linkId",
                CASE l.link_kind
                  WHEN 'task' THEN (SELECT x.title FROM tasks x WHERE x.id = l.link_id AND ${liveRecordSql('x')})
                  WHEN 'risk' THEN (SELECT x.description FROM risks x WHERE x.id = l.link_id AND ${liveRecordSql('x')})
                  WHEN 'decision' THEN (SELECT x.statement FROM decisions x WHERE x.id = l.link_id AND ${liveRecordSql('x')})
                END AS "linkTitle",
                l.added_by AS "addedById", a.display_name AS "addedBy", ${personSql('a')}, l.added_at AS "addedAt", l.edited_at AS "editedAt",
                p.display_name AS "passedOnBy", l.passed_on_at AS "passedOnAt"
           FROM lessons l JOIN users a ON a.id = l.added_by LEFT JOIN users p ON p.id = l.passed_on_by
          WHERE l.project_id = $1 AND l.deleted_at IS NULL
          ORDER BY l.added_at, l.id`,
        [projectId],
      )
    ).rows;
    const history = (
      await this.pool.query(
        `SELECT e.kind, e.at, e.lesson_id AS "lessonId", e.reason, u.display_name AS actor, ${personSql('u')}
           FROM lesson_events e JOIN users u ON u.id = e.actor_id WHERE e.project_id = $1 ORDER BY e.at, e.seq`,
        [projectId],
      )
    ).rows.map((r) => ({ kind: r.kind as EventKind, at: r.at as Date, lessonId: r.lessonId as string | null, reason: r.reason as string | null, actor: { displayName: r.actor as string, ...rowMark(r) } }));
    const typeName = ((await this.pool.query(`SELECT t.name FROM projects p JOIN stage_templates t ON t.id = p.stage_template_id WHERE p.id = $1`, [projectId])).rows[0]?.name ?? null) as string | null;
    const hasRole = ctx.roles.length > 0;
    return {
      lessons: rows.map((r) => ({
        id: r.id as string,
        kind: r.kind as string,
        text: r.text as string,
        link: r.linkKind && r.linkTitle !== null ? { kind: r.linkKind as LessonLinkKind, id: r.linkId as string, title: r.linkTitle as string } : null,
        addedBy: { displayName: r.addedBy as string, ...rowMark(r) },
        addedAt: r.addedAt as Date,
        editedAt: r.editedAt as Date | null,
        passedOn: r.passedOnAt ? { by: r.passedOnBy as string, at: r.passedOnAt as Date } : null,
        mine: r.addedById === user.id,
      })),
      history,
      may: {
        add: hasRole && w.open,
        passOn: !user.outside && ctx.roles.some((r) => (PASSERS as readonly string[]).includes(r)) && typeName !== null,
        deleteAny: w.open && ctx.roles.some((r) => (DELETERS as readonly string[]).includes(r)),
      },
      open: w.open,
      openUntil: w.open ? w.until : null,
      closedReason: w.open ? null : w.reason,
      typeName,
    };
  }

  /** { kind, text, linkKind?, linkId? } */
  async add(user: AuthUser, projectId: string, input: Record<string, unknown>) {
    if (!isLessonKind(input.kind)) throw new BadRequestException(LESSON_MESSAGES.kind);
    const text = readText(input.text);
    const hasLink = input.linkKind !== undefined && input.linkKind !== null && input.linkKind !== '';
    if (hasLink && (!isLinkKind(input.linkKind) || typeof input.linkId !== 'string' || !UUID.test(input.linkId))) throw new BadRequestException(LESSON_MESSAGES.link);
    const at = this.now();
    return this.tx(async (c) => {
      const ctx = await this.actor(c, user, projectId);
      await this.assertOpen(c, ctx, at);
      if (hasLink && !(await c.query(LINK_SQL[input.linkKind as LessonLinkKind], [input.linkId, projectId])).rowCount) throw new BadRequestException(LESSON_MESSAGES.link);
      const id = uuidv7(at.getTime());
      await c.query(
        `INSERT INTO lessons (id, project_id, kind, text, link_kind, link_id, added_by, added_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, projectId, input.kind, text, hasLink ? input.linkKind : null, hasLink ? input.linkId : null, user.id, at],
      );
      await lessonEvent(c, { projectId, lessonId: id, kind: 'added', actorId: user.id, at });
      return { lesson: { id, kind: input.kind, text } };
    });
  }

  /** { kind?, text? } by the lesson's author. Changing a passed-on lesson stops passing it on. */
  async edit(user: AuthUser, projectId: string, lessonId: string, input: Record<string, unknown>) {
    if (input.kind !== undefined && !isLessonKind(input.kind)) throw new BadRequestException(LESSON_MESSAGES.kind);
    const text = input.text !== undefined ? readText(input.text) : undefined;
    const at = this.now();
    return this.tx(async (c) => {
      const ctx = await this.actor(c, user, projectId);
      const row = await this.lesson(c, projectId, lessonId);
      if (row.addedBy !== user.id) throw new ForbiddenException(LESSON_MESSAGES.notAuthor);
      await this.assertOpen(c, ctx, at);
      const kind = (input.kind as string | undefined) ?? row.kind;
      const next = text ?? row.text;
      if (kind === row.kind && next === row.text) return { lesson: { id: row.id, kind, text: next }, withdrawn: false };
      await c.query(`UPDATE lessons SET kind = $2, text = $3, edited_at = $4, passed_on_by = NULL, passed_on_at = NULL, stage_template_id = NULL WHERE id = $1`, [
        row.id, kind, next, at,
      ]);
      await lessonEvent(c, { projectId, lessonId: row.id, kind: 'edited', actorId: user.id, at });
      if (row.passedOnAt) await lessonEvent(c, { projectId, lessonId: row.id, kind: 'withdrawn', actorId: user.id, at, reason: 'Changed after it was passed on' });
      return { lesson: { id: row.id, kind, text: next }, withdrawn: row.passedOnAt !== null };
    });
  }

  /** { reason? }: the author deletes their own; the Project Manager or a Deputy deletes any, with a reason. */
  async remove(user: AuthUser, projectId: string, lessonId: string, input: Record<string, unknown>) {
    const at = this.now();
    await this.tx(async (c) => {
      const ctx = await this.actor(c, user, projectId);
      const row = await this.lesson(c, projectId, lessonId);
      const own = row.addedBy === user.id;
      if (!own && !ctx.roles.some((r) => (DELETERS as readonly string[]).includes(r))) throw new ForbiddenException(LESSON_MESSAGES.notDeleter);
      await this.assertOpen(c, ctx, at);
      const reason = own ? readOptionalReason(input.reason) : readReason(input.reason, 'a reason', { refusal: LESSON_MESSAGES.deleteReason });
      await c.query(`UPDATE lessons SET deleted_at = $2, deleted_by = $3, passed_on_by = NULL, passed_on_at = NULL, stage_template_id = NULL WHERE id = $1`, [row.id, at, user.id]);
      await lessonEvent(c, { projectId, lessonId: row.id, kind: 'deleted', actorId: user.id, at, reason });
    });
    return { deleted: true };
  }

  /** { lessonIds }: pass on (or stop passing on) chosen lessons. Any state: it changes who sees a lesson, not the lesson. */
  async passOn(user: AuthUser, projectId: string, input: Record<string, unknown>, on: boolean) {
    const ids = Array.isArray(input.lessonIds) ? [...new Set(input.lessonIds)] : [];
    if (ids.length === 0 || ids.length > MAX_CHOSEN || !ids.every((x) => typeof x === 'string')) throw new BadRequestException(LESSON_MESSAGES.chooseLessons);
    const at = this.now();
    return this.tx(async (c) => {
      const ctx = await this.actor(c, user, projectId);
      if (user.outside) throw new ForbiddenException(LESSON_MESSAGES.partner);
      if (!ctx.roles.some((r) => (PASSERS as readonly string[]).includes(r))) throw new ForbiddenException(LESSON_MESSAGES.passOn);
      const typeId = (await c.query(`SELECT stage_template_id AS "typeId" FROM projects WHERE id = $1`, [projectId])).rows[0]?.typeId as string | null;
      if (on && !typeId) throw new ConflictException(LESSON_MESSAGES.noType);
      let changed = 0;
      for (const id of ids as string[]) {
        const row = await this.lesson(c, projectId, id);
        if (on === (row.passedOnAt !== null)) continue;
        if (on) {
          await c.query(`UPDATE lessons SET passed_on_by = $2, passed_on_at = $3, stage_template_id = $4 WHERE id = $1`, [row.id, user.id, at, typeId]);
        } else {
          await c.query(`UPDATE lessons SET passed_on_by = NULL, passed_on_at = NULL, stage_template_id = NULL WHERE id = $1`, [row.id]);
        }
        await lessonEvent(c, { projectId, lessonId: row.id, kind: on ? 'passed_on' : 'withdrawn', actorId: user.id, at });
        changed += 1;
      }
      return { changed };
    });
  }

  /**
   * The New project box: lessons passed on with this type, newest first, with their project's name and the month it
   * closed. Nothing else of the source project: no links and no people.
   */
  async passedOn(user: AuthUser, typeId: unknown, all: boolean) {
    if (user.outside) throw new ForbiddenException('External partners cannot create projects.');
    if (typeof typeId !== 'string' || !UUID.test(typeId)) throw new BadRequestException('Choose a type of project.');
    const from = `FROM lessons l JOIN projects p ON p.id = l.project_id
                  WHERE l.stage_template_id = $1 AND l.passed_on_at IS NOT NULL AND l.deleted_at IS NULL`;
    const total = Number((await this.pool.query(`SELECT count(*) AS n ${from}`, [typeId])).rows[0].n);
    const rows = (
      await this.pool.query(
        `SELECT l.id, l.kind, l.text, p.name AS "projectName",
                CASE WHEN p.status = 'closed' THEN
                  (SELECT to_char(max(t.at) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM') FROM project_transitions t WHERE t.project_id = p.id AND t.to_status = 'closed')
                END AS "closedOn"
           ${from}
          ORDER BY l.passed_on_at DESC, l.id DESC
          ${all ? '' : `LIMIT ${PASSED_ON_SHOWN}`}`,
        [typeId],
      )
    ).rows as Array<{ id: string; kind: string; text: string; projectName: string; closedOn: string | null }>;
    return { total, lessons: rows };
  }
}
