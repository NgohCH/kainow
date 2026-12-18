import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Client } from 'pg';
import type { AppConfig } from '../config';
import { PgBossAnalysisQueue } from '../analysis/queue';
import { PgBossAssistQueue } from '../assist/queue';
import { PgBossEmailNudge } from '../email/nudge';
import { PgBossExtractionQueue } from '../extraction/queue';
import { SKIP_NO_DB, testDatabaseUrl } from '../testing/db';
import { API_BOSS_MAX_CONNECTIONS, ApiBoss } from './api-boss';
import { BOSS_SCHEMA, QUEUES } from './queues';

async function query<T extends object>(url: string, sql: string): Promise<T[]> {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(sql)).rows;
  } finally {
    await c.end();
  }
}

async function pgBossConnections(url: string): Promise<number> {
  const [row] = await query<{ n: string }>(
    url,
    "SELECT count(*) AS n FROM pg_stat_activity WHERE application_name LIKE 'pgboss%' AND datname = current_database()",
  );
  return Number(row.n);
}

test('the API senders share one queue client with a small pool', { skip: SKIP_NO_DB }, async () => {
  const url = testDatabaseUrl() as string;
  const before = await pgBossConnections(url);
  // Other tests expect no real queue schema in the test database: one made here is removed again.
  const hadSchema = (await query(url, `SELECT 1 FROM pg_namespace WHERE nspname = '${BOSS_SCHEMA}'`)).length > 0;
  const apiBoss = new ApiBoss({ databaseUrl: url } as AppConfig);
  try {
    const extraction = new PgBossExtractionQueue(apiBoss);
    const analysis = new PgBossAnalysisQueue(apiBoss);
    const assist = new PgBossAssistQueue(apiBoss);
    const email = new PgBossEmailNudge(apiBoss);
    const [runId, analysisRunId, assistRequestId] = [randomUUID(), randomUUID(), randomUUID()];

    // Many sends at once, as a busy API makes them: one client, one start, never more than its few connections.
    await Promise.all([
      extraction.enqueue(runId),
      analysis.enqueue(analysisRunId),
      assist.enqueue(assistRequestId),
      email.nudge(),
      ...Array.from({ length: 20 }, () => extraction.enqueue(randomUUID())),
    ]);
    assert.equal(await apiBoss.get(), await apiBoss.get(), 'every use gets the same client');
    const added = (await pgBossConnections(url)) - before;
    assert.ok(added >= 1 && added <= API_BOSS_MAX_CONNECTIONS, `the queue client holds ${added} connections`);

    // Every sender's job arrived.
    const boss = await apiBoss.get();
    const ai = await boss.fetch<Record<string, string>>(QUEUES.ai, { batchSize: 50 });
    const sent = ai.map((j) => j.data.runId ?? j.data.analysisRunId ?? j.data.assistRequestId);
    for (const id of [runId, analysisRunId, assistRequestId]) assert.ok(sent.includes(id), `job ${id} is on the ai queue`);
    for (const j of ai) await boss.complete(QUEUES.ai, j.id);
    const [nudge] = await boss.fetch(QUEUES.email);
    assert.ok(nudge, 'the email nudge is on the email queue');
    await boss.complete(QUEUES.email, nudge.id);
  } finally {
    await apiBoss.onApplicationShutdown();
  }
  assert.equal(await pgBossConnections(url), before, 'stopping the client closes its connections');
  if (!hadSchema) await query(url, `DROP SCHEMA IF EXISTS ${BOSS_SCHEMA} CASCADE`);
});

test('a queue client that could not start is started again at the next use', async () => {
  const apiBoss = new ApiBoss({ databaseUrl: 'postgres://nobody:nothing@127.0.0.1:9/none' } as AppConfig);
  await assert.rejects(apiBoss.get());
  await assert.rejects(apiBoss.get(), 'the failed start is not kept: a second use tries again');
  await apiBoss.onApplicationShutdown();
});
