import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { AuthUser } from '../auth/tokens';
import { UUID } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { personSql, rowMark } from '../people/person-sql';
import { type ProjectContext, ProjectAccess } from '../projects/access.service';
import { RecordsService } from '../records/records.service';
import { type Calendar } from '../notifications/calendar';
import { loadEffective } from '../notifications/settings';
import { runSeriesDaily } from './daily';
import { type End, type Rule, describeRule, dueDates } from './rules';
import { type SeriesRow, makeCopies } from './series-handlers';

/** Repeating tasks (D163): the series of a project and its history, and the daily job that makes their copies. */
@Injectable()
export class SeriesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly access: ProjectAccess,
    private readonly records: RecordsService,
  ) {}

  /** Makes the copies of `series` that are due now, through the one task writer; the ids made, in due-date order. */
  makeCopies(c: PoolClient, series: SeriesRow, ctx: ProjectContext, at: Date): Promise<string[]> {
    return makeCopies(this.records, c, series, ctx, at);
  }

  /** The daily job's run (D163), as the worker runs it, with this application's services. */
  runDaily(now: Date): Promise<{ made: number; skipped: number }> {
    return runSeriesDaily({ pool: this.pool, access: this.access, writer: this.records }, now);
  }

  private columns(): string {
    return `s.id, s.title, s.description, s.effort_hours::float8 AS "effortHours", s.rule, to_char(s.first_due, 'YYYY-MM-DD') AS "firstDue",
            to_char(s.until_on, 'YYYY-MM-DD') AS "untilOn", s.max_count AS "maxCount", s.lead_days AS "leadDays", to_char(s.last_due, 'YYYY-MM-DD') AS "lastDue",
            s.status, s.authorised_at AS "authorisedAt", s.stop_reason AS "stopReason", s.stopped_at AS "stoppedAt",
            s.assignee_id AS "assigneeId", a.display_name AS "assigneeName", ${personSql('a', 'assignee')},
            (SELECT count(*)::int FROM tasks t WHERE t.series_id = s.id) AS copies,
            EXISTS (SELECT 1 FROM change_requests r WHERE r.target_kind = 'task_series' AND r.target_id = s.id AND r.status = 'pending') AS "changeWaiting"`;
  }

  /** One series as the Work tab shows it: its terms, the rule in words, the next due date, its history and what the viewer may do. */
  private view(r: Record<string, any>, ctx: ProjectContext, cal: Calendar, events: Array<{ id: string; kind: string; note: string | null; at: Date }>) {
    const { untilOn, maxCount, assigneeId, assigneeName, ...rest } = r;
    const end: End = untilOn ? { until: untilOn as string } : { count: maxCount as number };
    const rule = r.rule as Rule;
    const nextDue =
      r.status === 'active' ? (dueDates(rule, r.firstDue as string, end, cal, undefined, false).find((d) => r.lastDue === null || d > (r.lastDue as string)) ?? null) : null;
    const manager = ctx.roles.some((x) => x === 'pm' || x === 'deputy_pm' || x === 'owner' || x === 'sponsor');
    return {
      ...rest,
      end,
      assignee: { id: assigneeId as string, displayName: assigneeName as string, ...rowMark(r, 'assignee') },
      describe: describeRule(rule, end),
      nextDue,
      history: events,
      // Changing or stopping is an approved change, Active projects only, while none is already waiting.
      mayChange: manager && ctx.project.status === 'active' && r.status === 'active' && !r.changeWaiting,
    };
  }

  private async eventsOf(ids: string[]) {
    const rows = ids.length === 0 ? [] : (await this.pool.query(`SELECT id, series_id AS "seriesId", kind, note, at FROM series_events WHERE series_id = ANY($1::uuid[]) ORDER BY at, id`, [ids])).rows;
    const by = new Map<string, Array<{ id: string; kind: string; note: string | null; at: Date }>>();
    for (const { seriesId, ...e } of rows) by.set(seriesId, [...(by.get(seriesId) ?? []), e]);
    return (id: string) => by.get(id) ?? [];
  }

  /** The project's repeating tasks, newest first. */
  async list(user: AuthUser, projectId: string) {
    const ctx = await this.access.authorize(user, 'project.view', projectId);
    const { rows } = await this.pool.query(
      `SELECT ${this.columns()} FROM task_series s JOIN users a ON a.id = s.assignee_id WHERE s.project_id = $1 ORDER BY s.authorised_at DESC, s.id DESC`,
      [projectId],
    );
    const { cal } = await loadEffective(this.pool, projectId);
    const events = await this.eventsOf(rows.map((r) => r.id as string));
    return { series: rows.map((r) => this.view(r, ctx, cal, events(r.id))) };
  }

  /** One series with its history. */
  async get(user: AuthUser, id: string) {
    if (!UUID.test(id)) throw new NotFoundException();
    const row = (await this.pool.query(`SELECT s.project_id AS "projectId", ${this.columns()} FROM task_series s JOIN users a ON a.id = s.assignee_id WHERE s.id = $1`, [id])).rows[0];
    if (!row) throw new NotFoundException();
    const ctx = await this.access.authorize(user, 'project.view', row.projectId);
    const { cal } = await loadEffective(this.pool, row.projectId);
    const history = (await this.eventsOf([id]))(id);
    const { projectId, ...rest } = row;
    return { ...this.view(rest, ctx, cal, history), projectId, events: history };
  }
}
