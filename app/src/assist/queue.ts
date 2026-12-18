import { Inject, Injectable } from '@nestjs/common';
import type { PgBoss } from 'pg-boss';
import { JOB_OPTIONS, priorityOf } from '../extraction/queue';
import { ApiBoss } from '../worker/api-boss';
import { QUEUES } from '../worker/queues';

export interface AssistJob {
  assistRequestId: string;
  /** Sent again after waiting for a free AI place (spec 6.5): the attempt number already counted. */
  resume?: number;
}

export const ASSIST_QUEUE = Symbol('ASSIST_QUEUE');

/** How the API hands an AI assist request to the worker. Tests replace it. */
export interface AssistQueue {
  enqueue(assistRequestId: string): Promise<void>;
}

/**
 * Assist requests share the `ai` queue with extraction and analysis, so the installation-wide limit of two concurrent AI
 * requests covers all of them (A05). Every assist request is asked for by a person, so it always goes at the explicit
 * priority, ahead of automatic work.
 */
export async function enqueueAssist(boss: Pick<PgBoss, 'send'>, assistRequestId: string): Promise<void> {
  const id = await boss.send(QUEUES.ai, { assistRequestId } satisfies AssistJob, {
    ...JOB_OPTIONS,
    singletonKey: assistRequestId,
    priority: priorityOf({ explicit: true }),
  });
  if (!id) throw new Error('The job queue did not accept the job');
}

/** Sends through the API's shared queue client (ApiBoss). */
@Injectable()
export class PgBossAssistQueue implements AssistQueue {
  constructor(@Inject(ApiBoss) private readonly boss: ApiBoss) {}


  async enqueue(assistRequestId: string): Promise<void> {
    await enqueueAssist(await this.boss.get(), assistRequestId);
  }
}
