import { Inject, Injectable } from '@nestjs/common';
import type { PgBoss } from 'pg-boss';
import { type EnqueueOptions, JOB_OPTIONS, priorityOf } from '../extraction/queue';
import { ApiBoss } from '../worker/api-boss';
import { QUEUES } from '../worker/queues';

export interface AnalysisJob {
  analysisRunId: string;
  /** Sent again after waiting for a free AI place (spec 6.5): the attempt number already counted. */
  resume?: number;
}

export const ANALYSIS_QUEUE = Symbol('ANALYSIS_QUEUE');

/** How the API and the tick hand an analysis run to the worker. Tests replace it. */
export interface AnalysisQueue {
  enqueue(analysisRunId: string, opts?: EnqueueOptions): Promise<void>;
}

/**
 * Analysis runs share the `ai` queue with extraction, so the installation-wide limit of two concurrent AI requests
 * covers all of them. Sent through the API's shared queue client (ApiBoss).
 */
@Injectable()
export class PgBossAnalysisQueue implements AnalysisQueue {
  constructor(@Inject(ApiBoss) private readonly boss: ApiBoss) {}


  async enqueue(analysisRunId: string, opts?: EnqueueOptions): Promise<void> {
    const boss = await this.boss.get();
    const id = await boss.send(QUEUES.ai, { analysisRunId } satisfies AnalysisJob, { ...JOB_OPTIONS, singletonKey: analysisRunId, priority: priorityOf(opts) });
    if (!id) throw new Error('The job queue did not accept the job');
  }
}

/** For the worker, which builds plain classes: the tick enqueues through its own long-lived boss. */
export function bossAnalysisQueue(boss: Pick<PgBoss, 'send'>): AnalysisQueue {
  return {
    async enqueue(analysisRunId: string, opts?: EnqueueOptions) {
      const id = await boss.send(QUEUES.ai, { analysisRunId } satisfies AnalysisJob, { ...JOB_OPTIONS, singletonKey: analysisRunId, priority: priorityOf(opts) });
      if (!id) throw new Error('The job queue did not accept the job');
    },
  };
}
