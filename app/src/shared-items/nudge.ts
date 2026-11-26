import { Global, Inject, Injectable, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common';
import type { Pool } from 'pg';
import type { PgBoss } from 'pg-boss';
import { APP_CONFIG, type AppConfig } from '../config';
import { PG_POOL } from '../db/database.module';
import { startQueues } from '../worker/queues';
import { type FanOutNudge, sendFanOutOutbox, useFanOutNudge } from './fan-out';

export const FAN_OUT_NUDGE = Symbol('FAN_OUT_NUDGE');

/**
 * Sends the shared-item fan-out queued by a transaction right after it commits (D144): the outbox's pending rows become
 * jobs at once, instead of at the next one-minute tick, which stays the fallback. As the email nudge, the queue client
 * starts on first use, so the API starts even when the database is briefly unreachable. Never throws.
 */
@Injectable()
export class PgBossFanOutNudge implements FanOutNudge, OnApplicationShutdown {
  private boss: PgBoss | undefined;
  private starting: Promise<PgBoss> | undefined;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  private start(): Promise<PgBoss> {
    this.starting ??= startQueues(this.config.databaseUrl, undefined, { supervise: false, schedule: false }).then(
      (boss) => (this.boss = boss),
      (err: unknown) => {
        this.starting = undefined;
        throw err;
      },
    );
    return this.starting;
  }

  async nudge(): Promise<void> {
    try {
      await sendFanOutOutbox(this.pool, await this.start());
    } catch (err) {
      console.error('Could not nudge the shared-item queue:', err instanceof Error ? err.message : 'unknown error');
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.boss?.stop({ graceful: true, timeout: 5000 });
  }
}

/** Makes the nudge the one transactions use after they commit (`flushFanOutNudge`). */
@Injectable()
class FanOutNudgeInstaller {
  constructor(@Inject(FAN_OUT_NUDGE) nudge: FanOutNudge) {
    useFanOutNudge(nudge);
  }
}

@Global()
@Module({})
export class FanOutModule {
  /** Pass a nudge only in tests; otherwise the real one sends the outbox to the pg-boss queue. */
  static register(nudge?: FanOutNudge): DynamicModule {
    return {
      module: FanOutModule,
      providers: [
        ...(nudge ? [{ provide: FAN_OUT_NUDGE, useValue: nudge }] : [PgBossFanOutNudge, { provide: FAN_OUT_NUDGE, useExisting: PgBossFanOutNudge }]),
        FanOutNudgeInstaller,
      ],
      exports: [FAN_OUT_NUDGE],
    };
  }
}
