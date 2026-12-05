import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { AuthUser } from '../auth/tokens';
import { UUID } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { personSql, rowMark } from '../people/person-sql';
import { type ProjectContext, ProjectAccess } from '../projects/access.service';
import { RecordsService } from '../records/records.service';
import { type SeriesRow, makeCopies } from './series-handlers';

/** Repeating tasks (D163): the series of a project and its history. The daily job and amending come with Task 12. */
@Injectable()
export class SeriesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly access: ProjectAccess,
    private readonly records: RecordsService,
  ) {}

  /** Makes the copies of `series` that are due now, through the one task writer; the ids made, in due-date order. */
  makeCopies(c: PoolClient, series: SeriesRow, ctx: ProjectContext, at: Date, opts: { invitationId?: string | null } = {}): Promise<string[]> {
    return makeCopies(this.records, c, series, ctx, at, opts);
  }

  private columns(): string {
    return `s.id, s.title, s.description, s.effort_hours::float8 AS "effortHours", s.rule, to_char(s.first_due, 'YYYY-MM-DD') AS "firstDue",
            to_char(s.until_on, 'YYYY-MM-DD') AS "untilOn", s.max_count AS "maxCount", s.lead_days AS "leadDays", to_char(s.last_due, 'YYYY-MM-DD') AS "lastDue",
            s.status, s.authorised_at AS "authorisedAt", s.stop_reason AS "stopReason", s.stopped_at AS "stoppedAt",
            s.assignee_id AS "assigneeId", a.display_name AS "assigneeName", ${personSql('a', 'assignee')},
            (SELECT count(*)::int FROM tasks t WHERE t.series_id = s.id) AS copies`;
  }

  private view(r: Record<string, any>) {
    const { untilOn, maxCount, assigneeId, assigneeName, ...rest } = r;
    return {
      ...rest,
      end: untilOn ? { until: untilOn as string } : { count: maxCount as number },
      assignee: { id: assigneeId as string, displayName: assigneeName as string, ...rowMark(r, 'assignee') },
    };
  }

  /** The project's repeating tasks, newest first. */
  async list(user: AuthUser, projectId: string) {
    await this.access.authorize(user, 'project.view', projectId);
    const { rows } = await this.pool.query(
      `SELECT ${this.columns()} FROM task_series s JOIN users a ON a.id = s.assignee_id WHERE s.project_id = $1 ORDER BY s.authorised_at DESC, s.id DESC`,
      [projectId],
    );
    return { series: rows.map((r) => this.view(r)) };
  }

  /** One series with its history. */
  async get(user: AuthUser, id: string) {
    if (!UUID.test(id)) throw new NotFoundException();
    const row = (await this.pool.query(`SELECT s.project_id AS "projectId", ${this.columns()} FROM task_series s JOIN users a ON a.id = s.assignee_id WHERE s.id = $1`, [id])).rows[0];
    if (!row) throw new NotFoundException();
    await this.access.authorize(user, 'project.view', row.projectId);
    const events = (
      await this.pool.query(`SELECT id, kind, note, at FROM series_events WHERE series_id = $1 ORDER BY at, id`, [id])
    ).rows;
    const { projectId, ...rest } = row;
    return { ...this.view(rest), projectId, events };
  }
}
