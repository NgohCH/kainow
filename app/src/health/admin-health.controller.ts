import { Controller, Get, Inject } from '@nestjs/common';
import type { Pool } from 'pg';
import { RequireAction } from '../auth/access';
import { CLOCK, type Clock } from '../auth/tokens';
import { runningVersion } from '../common/version';
import { PG_POOL } from '../db/database.module';
import { codeMigrationLevel, currentMigrationLevel } from '../ops/common';
import { type MonitorView, monitorView } from '../ops/monitor';

export interface AdminHealth extends Omit<MonitorView, 'at'> {
  /** `attention` while any monitoring sign is on. */
  status: 'ok' | 'attention';
  at: Date;
  version: string;
  database: 'up';
  migrations: { applied: string; code: string; current: boolean };
  protective: { on: boolean; reason: string | null };
}

/**
 * The detailed health (review M8): Enterprise Administrators only. The public `/health` stays minimal (database up or
 * down, nothing else) for the container health check; everything about the worker, email, storage and the job queue is
 * here, behind sign-in. Counts, times and fixed codes only: never an address, a subject, a host path or error text.
 */
@Controller('admin/health')
export class AdminHealthController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  @Get()
  @RequireAction('operations.view')
  async detail(): Promise<AdminHealth> {
    const now = this.now();
    const [monitor, applied, state] = await Promise.all([
      monitorView(this.pool, now),
      currentMigrationLevel(this.pool),
      this.pool.query(`SELECT protective, reason FROM operations_state WHERE id`).then((r) => r.rows[0] as { protective: boolean; reason: string | null } | undefined),
    ]);
    const code = codeMigrationLevel();
    return {
      status: monitor.problems.length > 0 ? 'attention' : 'ok',
      at: now,
      version: runningVersion(),
      database: 'up',
      migrations: { applied, code, current: applied === code },
      protective: { on: state?.protective === true, reason: state?.reason ?? null },
      worker: monitor.worker,
      email: monitor.email,
      storage: monitor.storage,
      jobs: monitor.jobs,
      problems: monitor.problems,
    };
  }
}
