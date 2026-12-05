// What the Overview says about a project's milestones and, later, its effort (D159, D160). Read-only.
import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import type { AuthUser } from '../auth/tokens';
import { shown } from '../dashboards/shown';
import { PG_POOL } from '../db/database.module';
import { unheldRecordSql } from '../history/deleted-sql';
import { workingDaysBetween } from '../notifications/calendar';
import { loadEffective } from '../notifications/settings';
import { ProjectAccess } from '../projects/access.service';

export interface TaskSummary {
  hoursPerDay: number;
  milestones: { next: { id: string; title: string; dueOn: string; workingDaysAway: number } | null; missed: number };
  effort: { openHours: number; doneHours: number; withoutEstimate: number; byPerson: Array<{ userId: string; openHours: number }> };
}

/** The working day length until the organisation's setting is stored (D160). */
const DEFAULT_HOURS_PER_DAY = 8;

@Injectable()
export class TaskSummaryService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly access: ProjectAccess,
  ) {}

  /** `GET /projects/:id/task-summary`: the same readers as the project's view; only tasks in view are counted. */
  async summary(user: AuthUser, projectId: string): Promise<TaskSummary> {
    const ctx = await this.access.context(user, projectId);
    this.access.allow(ctx, 'project.view');
    const today = ctx.today;
    const open = (
      await this.pool.query<{ id: string; title: string; dueOn: string }>(
        `SELECT t.id, ${shown('t', 'task', 'title')} AS title, to_char(t.due_on, 'YYYY-MM-DD') AS "dueOn"
           FROM tasks t
          WHERE t.project_id = $1 AND t.is_milestone AND t.status NOT IN ('completed', 'cancelled') AND ${unheldRecordSql('t')}
          ORDER BY t.due_on, t.authorised_at, t.id`,
        [projectId],
      )
    ).rows;
    const missed = open.filter((m) => m.dueOn < today).length;
    const next = open.find((m) => m.dueOn >= today);
    const cal = next ? (await loadEffective(this.pool, projectId)).cal : null;
    return {
      hoursPerDay: DEFAULT_HOURS_PER_DAY,
      milestones: {
        next: next && cal ? { id: next.id, title: next.title, dueOn: next.dueOn, workingDaysAway: Math.max(0, workingDaysBetween(cal, today, next.dueOn)) } : null,
        missed,
      },
      effort: { openHours: 0, doneHours: 0, withoutEstimate: 0, byPerson: [] },
    };
  }
}
