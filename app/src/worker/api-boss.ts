import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import type { PgBoss } from 'pg-boss';
import { APP_CONFIG, type AppConfig } from '../config';
import { startQueues } from './queues';

/**
 * Connections the API's queue client may hold. It only sends jobs (each a single short statement), so a few suffice;
 * pg-boss's default is 10 (docs/performance/2026-12-review.md, finding 5).
 */
export const API_BOSS_MAX_CONNECTIONS = 3;

/**
 * The API's one pg-boss client, shared by everything in the API that sends jobs: the extraction, analysis and assist
 * queues, the email nudge and the shared-item nudge. Before, each started its own, with up to 10 connections each.
 * It does no work itself (the worker has its own client), so it neither supervises, schedules nor listens.
 *
 * Started on first use, never at boot, so the API still starts, and /health still reports 'degraded', when the
 * database is briefly unreachable. A failed start is tried again at the next use.
 */
@Injectable()
export class ApiBoss implements OnApplicationShutdown {
  private boss: PgBoss | undefined;
  private starting: Promise<PgBoss> | undefined;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get(): Promise<PgBoss> {
    this.starting ??= startQueues(this.config.databaseUrl, undefined, {
      supervise: false,
      schedule: false,
      max: API_BOSS_MAX_CONNECTIONS,
    }).then(
      (boss) => (this.boss = boss),
      (err: unknown) => {
        this.starting = undefined;
        throw err;
      },
    );
    return this.starting;
  }

  async onApplicationShutdown(): Promise<void> {
    const boss = this.boss;
    this.boss = undefined;
    this.starting = undefined;
    await boss?.stop({ graceful: true, timeout: 5000 });
  }
}

@Global()
@Module({ providers: [ApiBoss], exports: [ApiBoss] })
export class ApiBossModule {}
