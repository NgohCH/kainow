import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QUEUES, startQueues } from './queues';
import { SKIP_NO_DB, testDatabaseUrl } from '../testing/db';

test('queue names are separate for AI, email and document work', () => {
  assert.deepEqual(Object.values(QUEUES).sort(), ['ai', 'analysis', 'contracts.daily', 'document', 'email', 'quarantine.clean-waiting', 'release_check', 'series.daily', 'shared_items', 'shared_items.outbox', 'storage', 'storage.daily', 'storage.outbox', 'sweep']);
});

test('creates every queue and a job survives a restart of the queue client', { skip: SKIP_NO_DB }, async () => {
  const url = testDatabaseUrl() as string;
  const schema = 'pgboss_test';

  const first = await startQueues(url, schema);
  for (const name of Object.values(QUEUES)) {
    assert.ok(await first.getQueue(name), `queue ${name} should exist`);
  }
  const payload = { note: `restart-${Date.now()}` };
  const jobId = await first.send(QUEUES.ai, payload);
  assert.ok(jobId, 'send() should return a job id');
  await first.stop({ graceful: true, timeout: 5000 });

  // A new client (like a restarted worker) must still find the same job, unprocessed.
  const second = await startQueues(url, schema);
  try {
    const [job] = await second.fetch<typeof payload>(QUEUES.ai);
    assert.ok(job, 'the job should still be there after restart');
    assert.equal(job.id, jobId);
    assert.deepEqual(job.data, payload);
    await second.complete(QUEUES.ai, job.id);
  } finally {
    await second.stop({ graceful: true, timeout: 5000 });
  }
});

test('every queue notifies, also one made before notify was turned on', { skip: SKIP_NO_DB }, async () => {
  const url = testDatabaseUrl() as string;
  const schema = `pgboss_notify_${Date.now()}`;
  // A queue as an installation made before this change has it: no notify.
  const old = await startQueues(url, schema);
  await old.updateQueue(QUEUES.email, { notify: false });
  assert.equal((await old.getQueue(QUEUES.email))?.notify, false);
  await old.stop({ graceful: true, timeout: 5000 });

  const boss = await startQueues(url, schema);
  try {
    for (const name of Object.values(QUEUES)) assert.equal((await boss.getQueue(name))?.notify, true, `queue ${name} should notify`);
  } finally {
    await boss.stop({ graceful: true, timeout: 5000 });
  }
});

test('a listening worker is woken by a job another client sends, without waiting for its poll', { skip: SKIP_NO_DB }, async () => {
  const url = testDatabaseUrl() as string;
  const schema = `pgboss_listen_${Date.now()}`;
  const worker = await startQueues(url, schema, { supervise: false, listen: true });
  const sender = await startQueues(url, schema, { supervise: false, schedule: false });
  try {
    let woke: (at: number) => void = () => undefined;
    const handled = new Promise<number>((resolve) => (woke = resolve));
    // Polls every 30 s at the earliest: only the NOTIFY can bring the job in a few seconds.
    await worker.work(QUEUES.document, { pollingIntervalSeconds: 30, notifyPollingIntervalSeconds: 30 }, async () => woke(Date.now()));
    // Let the first (empty) fetch pass, so the next one waits out the poll unless something wakes it.
    await new Promise((r) => setTimeout(r, 1500));
    const sentAt = Date.now();
    assert.ok(await sender.send(QUEUES.document, { n: 1 }));
    const timeout = new Promise<number>((resolve) => setTimeout(() => resolve(Number.POSITIVE_INFINITY), 10_000));
    const at = await Promise.race([handled, timeout]);
    assert.ok(at - sentAt < 5000, `the job should start within 5 s of being sent (took ${at - sentAt} ms)`);
  } finally {
    await sender.stop({ graceful: true, timeout: 5000 });
    await worker.stop({ graceful: true, timeout: 5000 });
  }
});
