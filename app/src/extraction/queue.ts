import { Inject, Injectable } from '@nestjs/common';
import { ApiBoss } from '../worker/api-boss';
import { QUEUES } from '../worker/queues';
import { POLICY_BOUNDS } from '../spend/spend.settings';

export const EXTRACTION_QUEUE = Symbol('EXTRACTION_QUEUE');

/** How the API hands a run to the worker. Tests replace it; the real one is a durable pg-boss job. */
export interface ExtractionQueue {
  /** `explicit`: a person asked for it just now; it goes ahead of automatic work (R32). */
  enqueue(runId: string, opts?: EnqueueOptions): Promise<void>;
}

export interface EnqueueOptions {
  explicit?: boolean;
}

/** pg-boss runs a higher priority first: what a person is waiting for goes before automatic runs. */
export const EXPLICIT_PRIORITY = 10;
export const priorityOf = (opts?: EnqueueOptions): number => (opts?.explicit ? EXPLICIT_PRIORITY : 0);

export interface ExtractionJob {
  runId: string;
  /** Sent again after waiting for a free AI place: the attempt number already counted, so the claim does not count it again (spec 6.5). */
  resume?: number;
}

/**
 * Retry timing for a failed attempt. pg-boss may retry up to the highest attempts setting (spec 6.6); the runner, not
 * pg-boss, ends the request when the project's effective attempts are used, counting them on the request row.
 */
export const JOB_OPTIONS = {
  retryLimit: POLICY_BOUNDS.maxAttempts[1] - 1,
  retryDelay: 30,
  retryBackoff: true,
  // Longer than the AI request timeout, so a slow but live request is not taken over by a second worker.
  expireInSeconds: 600,
} as const;

@Injectable()
export class PgBossExtractionQueue implements ExtractionQueue {
  /** The API's shared queue client, started on first use (ApiBoss). */
  constructor(@Inject(ApiBoss) private readonly boss: ApiBoss) {}

  async enqueue(runId: string, opts?: EnqueueOptions): Promise<void> {
    const boss = await this.boss.get();
    const id = await boss.send(QUEUES.ai, { runId } satisfies ExtractionJob, { ...JOB_OPTIONS, singletonKey: runId, priority: priorityOf(opts) });
    if (!id) throw new Error('The job queue did not accept the job');
  }
}
