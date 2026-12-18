import { Global, Inject, Injectable, Module, type DynamicModule } from '@nestjs/common';
import { ApiBoss } from '../worker/api-boss';
import { QUEUES } from '../worker/queues';

export const EMAIL_NUDGE = Symbol('EMAIL_NUDGE');

/** Tells the worker there is outbox work now. Callers nudge after their transaction commits. Never throws. */
export interface EmailNudge {
  nudge(): Promise<void>;
}

@Injectable()
export class PgBossEmailNudge implements EmailNudge {
  /** The API's shared queue client, started on first use (ApiBoss), so the API starts even when the database is briefly unreachable. */
  constructor(@Inject(ApiBoss) private readonly boss: ApiBoss) {}


  async nudge(): Promise<void> {
    try {
      const boss = await this.boss.get();
      // The outbox row is the source of truth; the once-a-minute tick still finds it if this job is lost.
      await boss.send(QUEUES.email, { nudge: true }, { singletonSeconds: 5 });
    } catch (err) {
      console.error('Could not nudge the email worker:', err instanceof Error ? err.message : 'unknown error');
    }
  }
}

@Global()
@Module({})
export class EmailModule {
  /** Pass a nudge only in tests; otherwise the real one sends a pg-boss job to the email queue. */
  static register(nudge?: EmailNudge): DynamicModule {
    return {
      module: EmailModule,
      providers: nudge ? [{ provide: EMAIL_NUDGE, useValue: nudge }] : [PgBossEmailNudge, { provide: EMAIL_NUDGE, useExisting: PgBossEmailNudge }],
      exports: [EMAIL_NUDGE],
    };
  }
}
