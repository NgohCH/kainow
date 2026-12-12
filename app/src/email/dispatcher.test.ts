import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { FakeClock } from '../testing/fakes';
import { seedOrganisation, seedProject, seedUser } from '../testing/projects';
import { EmailDispatcher, NotResendable, OutboxRowNotFound, RETRY_MINUTES, UNCERTAIN_AFTER_MINUTES, resend } from './dispatcher';
import { writeOutbox, type OutboxInput } from './outbox';
import { stillRelevant, type EmailRelevance } from './relevance';
import { M365_MESSAGES_PER_MINUTE, SendError, type MailTransport, type OutgoingEmail } from './transport';

const START = Date.UTC(2026, 10, 10, 1, 0, 0); // Tue 10 Nov 2026, 09:00 UTC+8
let pool: Pool;
let clock: FakeClock;
let userId: string;
let adminId: string;
let projectId: string;

class ScriptedTransport implements MailTransport {
  readonly sent: OutgoingEmail[] = [];
  calls = 0;
  constructor(private readonly steps: Array<'ok' | SendError> = []) {}
  async send(m: OutgoingEmail): Promise<{ messageId: string | null }> {
    this.calls += 1;
    const step = this.steps.shift() ?? 'ok';
    if (step !== 'ok') throw step;
    this.sent.push(m);
    return { messageId: 'id' };
  }
}
const temp = () => new SendError('temporary', 451, 'The mail service could not take the message just now');
const perm = () => new SendError('permanent', 550, 'The mail service refused the message or the address');
const log = { warn: () => undefined };

const dispatcher = (t: MailTransport) => new EmailDispatcher({ pool, transport: t, from: 'Kainow <noreply@example.org>', clock: clock.now, log });

async function queue(over: Partial<OutboxInput> = {}): Promise<string> {
  return writeOutbox(pool, {
    toUserId: userId,
    toAddress: 'person@example.org',
    subject: 'Subject',
    body: 'Body',
    kind: 'notice',
    projectId,
    initiatedBy: 'trigger',
    now: clock.now(),
    relevance: { kind: 'none', scope: 'account' },
    ...over,
  });
}
const row = async (id: string) => (await pool.query(`SELECT * FROM email_outbox WHERE id = $1`, [id])).rows[0];
const attempts = async (id: string) => (await pool.query(`SELECT * FROM email_attempts WHERE outbox_id = $1 ORDER BY attempt_no, started_at`, [id])).rows;
const minutes = (d: Date | null, from: number = START) => (d ? (d.getTime() - from) / 60_000 : null);
const makeTask = async (title = 'Task', status = 'in_progress') => {
  const taskId = uuidv7();
  await pool.query(
    `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) VALUES ($1, $2, 0, $4, $3, '2026-11-20', $5, $3, now())`,
    [taskId, projectId, userId, title, status],
  );
  return taskId;
};

before(async () => {
  if (SKIP_NO_DB) return;
  pool = new Pool({ connectionString: testDatabaseUrl() });
  await resetPublicSchema(pool);
  await runMigrations(pool, loadDatabaseConfig({ DATABASE_URL: testDatabaseUrl() }).migrationsDir);
  await seedOrganisation(pool);
  adminId = await seedUser(pool, 'admin@kainow.test', 'enterprise_administrator');
});
beforeEach(async () => {
  if (SKIP_NO_DB) return;
  clock = new FakeClock(START);
  // rows left over from an earlier test must not be picked up by this one
  await pool.query(`UPDATE email_outbox SET status = 'cancelled', next_attempt_at = NULL WHERE status NOT IN ('sent', 'failed', 'cancelled')`);
  userId = await seedUser(pool, `p-${uuidv7().slice(-10)}@example.org`);
  projectId = await seedProject(pool, { status: 'active', members: [{ userId, role: 'member' }, { userId: adminId, role: 'pm' }] });
});
after(async () => {
  await pool?.end();
});

test('the retry constants', () => {
  assert.deepEqual(RETRY_MINUTES, [5, 30, 120]);
  assert.equal(UNCERTAIN_AFTER_MINUTES, 10);
});

test('sends once and records sent_at', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  const t = new ScriptedTransport();
  const r = await dispatcher(t).dispatchDue();
  assert.deepEqual(r, { sent: 1, failed: 0, cancelled: 0 });
  const o = await row(id);
  assert.equal(o.status, 'sent');
  assert.equal(o.sent_at.getTime(), START);
  assert.equal(o.attempts, 1);
  assert.equal(t.sent[0].to, 'person@example.org');
  assert.equal(t.sent[0].from, 'Kainow <noreply@example.org>');
  assert.equal(t.sent[0].subject, 'Subject');
  const a = await attempts(id);
  assert.equal(a.length, 1);
  assert.equal(a[0].outcome, 'sent');
  assert.equal(a[0].started_at.getTime(), START);
  assert.equal(a[0].finished_at.getTime(), START);
  await dispatcher(t).dispatchDue();
  assert.equal(t.calls, 1, 'a sent row is never sent again');
});

test('temporary failures retry at +5, +30, +120 from the first failure, then failed', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  const t = new ScriptedTransport([temp(), temp(), temp(), temp()]);
  const d = dispatcher(t);
  await d.dispatchDue();
  let o = await row(id);
  assert.equal(o.status, 'retry_wait');
  assert.equal(o.first_failure_at.getTime(), START);
  assert.equal(minutes(o.next_attempt_at), 5);
  assert.equal(o.last_reason, 'The mail service could not take the message just now');

  clock.advanceMinutes(4);
  await d.dispatchDue();
  assert.equal(t.calls, 1, 'nothing before the time');

  clock.advanceMinutes(1); // +5
  await d.dispatchDue();
  o = await row(id);
  assert.equal(o.status, 'retry_wait');
  assert.equal(o.attempts, 2);
  assert.equal(minutes(o.next_attempt_at), 30);

  clock.advanceMinutes(25); // +30
  await d.dispatchDue();
  o = await row(id);
  assert.equal(o.attempts, 3);
  assert.equal(minutes(o.next_attempt_at), 120);

  clock.advanceMinutes(90); // +120
  const r = await d.dispatchDue();
  o = await row(id);
  assert.equal(o.status, 'failed');
  assert.equal(o.attempts, 4);
  assert.equal(r.failed, 1);
  assert.deepEqual((await attempts(id)).map((a) => a.outcome), ['temporary', 'temporary', 'temporary', 'temporary']);
  clock.advanceMinutes(600);
  await d.dispatchDue();
  assert.equal(t.calls, 4, 'failed is final');
});

test('permanent failure is failed at once with the reason', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  const r = await dispatcher(new ScriptedTransport([perm()])).dispatchDue();
  assert.equal(r.failed, 1);
  const o = await row(id);
  assert.equal(o.status, 'failed');
  assert.equal(o.last_reason, 'The mail service refused the message or the address');
  const a = await attempts(id);
  assert.equal(a[0].outcome, 'permanent');
  assert.equal(a[0].smtp_code, '550');
});

test('an unexpected error is recorded with a fixed reason, never its text', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  const t: MailTransport = {
    async send() {
      throw new Error('password=secret-value-xyz');
    },
  };
  await dispatcher(t).dispatchDue();
  const o = await row(id);
  assert.equal(o.status, 'retry_wait');
  assert.ok(!JSON.stringify(o).includes('secret-value-xyz'));
  assert.ok(!JSON.stringify(await attempts(id)).includes('secret-value-xyz'));
});

test('attempt count survives a new dispatcher instance', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  await dispatcher(new ScriptedTransport([temp()])).dispatchDue();
  clock.advanceMinutes(5);
  await dispatcher(new ScriptedTransport([temp()])).dispatchDue();
  const o = await row(id);
  assert.equal(o.attempts, 2);
  assert.equal(minutes(o.next_attempt_at), 30);
});

test('two dispatchers at once send a row only once', { skip: SKIP_NO_DB }, async () => {
  await queue();
  const t = new ScriptedTransport();
  await Promise.all([dispatcher(t).dispatchDue(), dispatcher(t).dispatchDue()]);
  assert.equal(t.calls, 1);
});

test('a row left sending for 10 minutes becomes uncertain, is resent once at the next slot with possible_duplicate true, and a second uncertain stays uncertain', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  // the worker stopped mid-send: the row was claimed (attempt 1 at START) and nothing was recorded
  await pool.query(`UPDATE email_outbox SET status = 'sending', attempts = 1, next_attempt_at = $2 WHERE id = $1`, [id, new Date(START)]);
  const t = new ScriptedTransport();
  const d = dispatcher(t);

  clock.advanceMinutes(9);
  await d.dispatchDue();
  assert.equal((await row(id)).status, 'sending', 'not uncertain before 10 minutes');
  assert.equal(t.calls, 0);

  clock.advanceMinutes(1);
  await d.dispatchDue(); // marks uncertain; its slot (first failure + 5) has passed, so it goes out in the same pass
  let o = await row(id);
  assert.equal(o.first_failure_at.getTime(), START);
  assert.equal(o.possible_duplicate, true);
  assert.equal(o.status, 'sent');
  assert.equal(o.attempts, 2);
  assert.equal(t.calls, 1);
  const a = await attempts(id);
  assert.deepEqual(a.map((x) => x.outcome), ['uncertain', 'sent']);
  assert.equal(a[0].finished_at, null);
  assert.equal(a[0].started_at.getTime(), START);

  // second uncertain: stays uncertain and is left for an Administrator
  const id2 = await queue();
  await pool.query(
    `UPDATE email_outbox SET status = 'sending', attempts = 2, first_failure_at = $2, next_attempt_at = $2, possible_duplicate = true WHERE id = $1`,
    [id2, new Date(START)],
  );
  await pool.query(`INSERT INTO email_attempts (id, outbox_id, attempt_no, started_at, outcome) VALUES ($1, $2, 1, $3, 'uncertain')`, [uuidv7(), id2, new Date(START - 3_600_000)]);
  clock.advanceMinutes(10);
  await d.dispatchDue();
  o = await row(id2);
  assert.equal(o.status, 'uncertain');
  assert.equal(o.next_attempt_at, null);
  assert.equal(t.calls, 1);
  clock.advanceMinutes(5000);
  await d.dispatchDue();
  assert.equal(t.calls, 1, 'never picked up automatically');
  assert.equal((await attempts(id2)).filter((x) => x.outcome === 'uncertain').length, 2);
});

test('the uncertain resend waits for its retry slot', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  await pool.query(`UPDATE email_outbox SET status = 'sending', attempts = 2, first_failure_at = $2, next_attempt_at = $3 WHERE id = $1`, [id, new Date(START), new Date(START + 6 * 60_000)]);
  clock.advanceMinutes(16); // the second attempt has been sending for 10 minutes
  const t = new ScriptedTransport();
  const d = dispatcher(t);
  await d.dispatchDue();
  const o = await row(id);
  assert.equal(o.status, 'uncertain');
  assert.equal(minutes(o.next_attempt_at), 30, 'first failure + 30');
  assert.equal(t.calls, 0);
  clock.advanceMinutes(14);
  await d.dispatchDue();
  assert.equal(t.calls, 1);
  assert.equal((await row(id)).status, 'sent');
});

test('an uncertain row with no attempts left fails', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  await pool.query(`UPDATE email_outbox SET status = 'sending', attempts = 4, first_failure_at = $2, next_attempt_at = $2 WHERE id = $1`, [id, new Date(START)]);
  clock.advanceMinutes(10);
  const t = new ScriptedTransport();
  await dispatcher(t).dispatchDue();
  const o = await row(id);
  assert.equal(o.status, 'failed');
  assert.equal(o.last_reason, 'No more attempts after an uncertain send');
  assert.equal(t.calls, 0);
});

test('task amended before the attempt cancels the reminder email', { skip: SKIP_NO_DB }, async () => {
  const taskId = await makeTask();
  const relevance: EmailRelevance = { kind: 'task', taskId, dueOn: '2026-11-20', reopenCount: 0, scope: 'project' };
  const id = await queue({ relevance });
  const t = new ScriptedTransport([temp()]);
  const d = dispatcher(t);
  await d.dispatchDue();
  assert.equal((await row(id)).status, 'retry_wait');
  await pool.query(`UPDATE tasks SET due_on = '2026-11-27' WHERE id = $1`, [taskId]);
  clock.advanceMinutes(5);
  const r = await d.dispatchDue();
  assert.equal(r.cancelled, 1);
  const o = await row(id);
  assert.equal(o.status, 'cancelled');
  assert.equal(o.last_reason, 'no longer relevant');
  assert.equal(t.calls, 1);
});

test('stillRelevant rules for tasks, risks and projects', { skip: SKIP_NO_DB }, async () => {
  const taskId = await makeTask();
  const r = { kind: 'task', taskId, dueOn: '2026-11-20', reopenCount: 0 } as const;
  assert.equal(await stillRelevant(pool, r), true);
  await pool.query(`UPDATE tasks SET deadline_review_required = true WHERE id = $1`, [taskId]);
  assert.equal(await stillRelevant(pool, r), false);
  await pool.query(`UPDATE tasks SET deadline_review_required = false WHERE id = $1`, [taskId]);
  await pool.query(`INSERT INTO task_events (id, task_id, kind, actor_id, at) VALUES ($1, $2, 'reopened', $3, now())`, [uuidv7(), taskId, userId]);
  assert.equal(await stillRelevant(pool, r), false, 'a reopened task is a new episode');
  assert.equal(await stillRelevant(pool, { ...r, reopenCount: 1 }), true);
  await pool.query(`UPDATE tasks SET status = 'completed' WHERE id = $1`, [taskId]);
  assert.equal(await stillRelevant(pool, { ...r, reopenCount: 1 }), false);
  assert.equal(await stillRelevant(pool, { ...r, taskId: uuidv7() }), false);

  const riskId = uuidv7();
  const proposal = uuidv7();
  await pool.query(`INSERT INTO human_proposals (id, project_id, kind, text, proposed_by, proposed_at) VALUES ($1, $2, 'risk', 'R', $3, now())`, [proposal, projectId, userId]);
  await pool.query(
    `INSERT INTO risks (id, project_id, description, severity, review_on, origin_proposal_id, authorised_by, authorised_at) VALUES ($1, $2, 'R', 'low', '2026-11-20', $3, $4, now())`,
    [riskId, projectId, proposal, userId],
  );
  assert.equal(await stillRelevant(pool, { kind: 'risk', riskId, reviewOn: '2026-11-20' }), true);
  assert.equal(await stillRelevant(pool, { kind: 'risk', riskId, reviewOn: '2026-11-21' }), false);
  await pool.query(`UPDATE risks SET status = 'resolved' WHERE id = $1`, [riskId]);
  assert.equal(await stillRelevant(pool, { kind: 'risk', riskId, reviewOn: '2026-11-20' }), false);

  assert.equal(await stillRelevant(pool, { kind: 'project_active', projectId }), true);
  await pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [projectId]);
  assert.equal(await stillRelevant(pool, { kind: 'project_active', projectId }), false);
  assert.equal(await stillRelevant(pool, { kind: 'none' }), true);
});

test('recipient disabled cancels with recipient no longer eligible', { skip: SKIP_NO_DB }, async () => {
  const id = await queue({ relevance: { kind: 'none', scope: 'project' } });
  await pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2 WHERE user_id = $1`, [userId, adminId]);
  const t = new ScriptedTransport();
  const r = await dispatcher(t).dispatchDue();
  assert.equal(r.cancelled, 1);
  assert.equal(t.calls, 0);
  const o = await row(id);
  assert.equal(o.status, 'cancelled');
  assert.equal(o.last_reason, 'recipient no longer eligible');
  assert.equal(o.attempts, 0);
});

test('an account that is no longer Active is not sent to (account scope is the default)', { skip: SKIP_NO_DB }, async () => {
  const id = await queue({ relevance: undefined });
  await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [userId]);
  const t = new ScriptedTransport();
  await dispatcher(t).dispatchDue();
  assert.equal((await row(id)).last_reason, 'recipient no longer eligible');
  assert.equal(t.calls, 0);
});

test('admin scope needs an active Administrator', { skip: SKIP_NO_DB }, async () => {
  const ok = await queue({ toUserId: adminId, projectId: null, relevance: { kind: 'none', scope: 'admin' } });
  const bad = await queue({ toUserId: userId, projectId: null, relevance: { kind: 'none', scope: 'admin' } });
  await dispatcher(new ScriptedTransport()).dispatchDue();
  assert.equal((await row(ok)).status, 'sent');
  assert.equal((await row(bad)).status, 'cancelled');
});

test('a row with no recipient user and no relevance is sent without checks', { skip: SKIP_NO_DB }, async () => {
  const id = await queue({ toUserId: null, projectId: null, relevance: undefined });
  await dispatcher(new ScriptedTransport()).dispatchDue();
  assert.equal((await row(id)).status, 'sent');
});

async function twoItems() {
  const a = await makeTask('A');
  const b = await makeTask('B');
  const relevance: EmailRelevance = {
    scope: 'project',
    projectName: 'Example Project',
    items: [
      { triggerId: uuidv7(), projectId, check: { kind: 'task', taskId: a, dueOn: '2026-11-20', reopenCount: 0 }, line: 'Task A is due on 20 Nov' },
      { triggerId: uuidv7(), projectId, check: { kind: 'task', taskId: b, dueOn: '2026-11-20', reopenCount: 0 }, line: 'Task B is due on 20 Nov' },
    ],
  };
  return { a, b, relevance };
}

test('one of two items obsolete cancels with content changed and writes a replacement holding only the other item', { skip: SKIP_NO_DB }, async () => {
  const { a, relevance } = await twoItems();
  const id = await queue({ relevance, subject: 'Kainow: 2 items need your attention in Example Project', body: 'Task A is due on 20 Nov\nTask B is due on 20 Nov' });
  await pool.query(`UPDATE tasks SET status = 'completed' WHERE id = $1`, [a]);
  const t = new ScriptedTransport();
  const r = await dispatcher(t).dispatchDue();
  assert.equal(r.cancelled, 1);
  const o = await row(id);
  assert.equal(o.status, 'cancelled');
  assert.equal(o.last_reason, 'content changed');
  const rep = (await pool.query(`SELECT * FROM email_outbox WHERE replaces = $1`, [id])).rows;
  assert.equal(rep.length, 1);
  assert.equal(rep[0].status, 'sent', 'the replacement goes out in the same run');
  assert.equal(rep[0].subject, 'Kainow: 1 item needs your attention in Example Project');
  assert.match(rep[0].text_body, /Task B is due on 20 Nov/);
  assert.ok(!/Task A/.test(rep[0].text_body));
  assert.equal(rep[0].to_user_id, userId);
  assert.equal(rep[0].project_id, projectId);
  assert.equal(rep[0].kind, 'notice');
  assert.equal(rep[0].relevance.items.length, 1);
  assert.equal(rep[0].relevance.items[0].line, 'Task B is due on 20 Nov');
  assert.deepEqual(rep[0].trigger_ids, [relevance && 'items' in relevance ? relevance.items[1].triggerId : '']);
  assert.equal(t.calls, 1);
  assert.equal(t.sent[0].subject, 'Kainow: 1 item needs your attention in Example Project');
});

test('all items obsolete cancels with content changed and no replacement', { skip: SKIP_NO_DB }, async () => {
  const { a, b, relevance } = await twoItems();
  const id = await queue({ relevance });
  await pool.query(`UPDATE tasks SET status = 'cancelled' WHERE id IN ($1, $2)`, [a, b]);
  await dispatcher(new ScriptedTransport()).dispatchDue();
  assert.equal((await row(id)).last_reason, 'content changed');
  assert.equal((await pool.query(`SELECT 1 FROM email_outbox WHERE replaces = $1`, [id])).rows.length, 0);
});

test('all items relevant sends the email as composed', { skip: SKIP_NO_DB }, async () => {
  const { relevance } = await twoItems();
  const id = await queue({ relevance });
  await dispatcher(new ScriptedTransport()).dispatchDue();
  assert.equal((await row(id)).status, 'sent');
});

test('resend creates a linked row with fresh attempts', { skip: SKIP_NO_DB }, async () => {
  const relevance: EmailRelevance = { kind: 'none', scope: 'account' };
  const id = await queue({ relevance });
  await dispatcher(new ScriptedTransport([perm()])).dispatchDue();
  const original = await row(id);
  const newId = await resend(pool, id, adminId, clock.now());
  const n = await row(newId);
  assert.equal(n.resend_of, id);
  assert.equal(n.status, 'queued');
  assert.equal(n.attempts, 0);
  assert.equal(n.initiated_by, 'person');
  assert.equal(n.initiated_by_user, adminId);
  assert.equal(n.subject, original.subject);
  assert.equal(n.text_body, original.text_body);
  assert.equal(n.html_body, original.html_body);
  assert.deepEqual(n.attachments, original.attachments);
  assert.deepEqual(n.relevance, relevance);
  assert.equal(n.to_user_id, userId);
  assert.equal(n.to_address, 'person@example.org');
  assert.equal(n.project_id, projectId);
  assert.equal(n.kind, 'notice');
  assert.equal(n.first_failure_at, null);
  assert.equal(n.possible_duplicate, false);
  await dispatcher(new ScriptedTransport()).dispatchDue();
  assert.equal((await row(newId)).status, 'sent');
});

test('an email already resent cannot be resent again, so a second click does not send it twice', { skip: SKIP_NO_DB }, async () => {
  const id = await queue({ relevance: { kind: 'none', scope: 'account' } });
  await dispatcher(new ScriptedTransport([perm()])).dispatchDue();
  await resend(pool, id, adminId, clock.now());
  await assert.rejects(resend(pool, id, adminId, clock.now()), NotResendable);
  assert.equal((await pool.query(`SELECT 1 FROM email_outbox WHERE resend_of = $1`, [id])).rows.length, 1);
});

test('only failed or uncertain rows can be resent', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  await assert.rejects(resend(pool, id, adminId, clock.now()), NotResendable);
  await dispatcher(new ScriptedTransport()).dispatchDue();
  await assert.rejects(resend(pool, id, adminId, clock.now()), NotResendable);
  await assert.rejects(resend(pool, uuidv7(), adminId, clock.now()), OutboxRowNotFound);
});

test('resend of a first-uncertain row takes the original out of the schedule', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  await pool.query(`UPDATE email_outbox SET status = 'uncertain', attempts = 1, possible_duplicate = true, first_failure_at = $2, next_attempt_at = $2 WHERE id = $1`, [id, new Date(START)]);
  const newId = await resend(pool, id, adminId, clock.now());
  assert.equal((await row(id)).next_attempt_at, null);
  assert.equal((await row(id)).status, 'uncertain');
  const t = new ScriptedTransport();
  await dispatcher(t).dispatchDue();
  assert.equal(t.calls, 1);
  assert.equal((await row(newId)).status, 'sent');
});

test('scope project with no project is not eligible; a sent row loses its old reason', { skip: SKIP_NO_DB }, async () => {
  const id = await queue({ projectId: null, relevance: { kind: 'none', scope: 'project' } });
  await dispatcher(new ScriptedTransport()).dispatchDue();
  assert.equal((await row(id)).last_reason, 'recipient no longer eligible');
  const id2 = await queue();
  await dispatcher(new ScriptedTransport([temp()])).dispatchDue();
  assert.ok((await row(id2)).last_reason);
  clock.advanceMinutes(5);
  await dispatcher(new ScriptedTransport()).dispatchDue();
  const o = await row(id2);
  assert.equal(o.status, 'sent');
  assert.equal(o.last_reason, null);
});

test('a row claimed and then marked uncertain by a second dispatcher is not sent by the first', { skip: SKIP_NO_DB }, async () => {
  // distinct creation times fix the claim order (A, then B); with equal times it falls to a random id and either row may go first
  await queue({ subject: 'Row A', now: new Date(START) });
  await queue({ subject: 'Row B', now: new Date(START + 1000) });
  const t2 = new ScriptedTransport();
  const d2 = dispatcher(t2);
  const first: string[] = [];
  const t1: MailTransport = {
    async send(m) {
      first.push(m.subject);
      // while the first dispatcher is busy, ten minutes pass and a second dispatcher takes over the stale claims
      clock.advanceMinutes(10);
      await d2.dispatchDue();
      return { messageId: 'id' };
    },
  };
  await dispatcher(t1).dispatchDue();
  assert.deepEqual(first, ['Row A'], 'the first dispatcher stops at the row it lost');
  const sentB = [...first, ...t2.sent.map((m) => m.subject)].filter((x) => x === 'Row B');
  assert.equal(sentB.length, 1);
});

test('a paced transport sends at most its limit per rolling minute; the rest stay queued with no attempt', { skip: SKIP_NO_DB }, async () => {
  const ids: string[] = [];
  for (let i = 0; i < 35; i += 1) ids.push(await queue({ subject: `Paced ${i}` }));
  const t = Object.assign(new ScriptedTransport(), { perMinute: M365_MESSAGES_PER_MINUTE });
  const d = dispatcher(t);
  const r = await d.dispatchDue();
  assert.deepEqual(r, { sent: 30, failed: 0, cancelled: 0 });
  const rows = (await pool.query(`SELECT status, attempts FROM email_outbox WHERE id = ANY($1::uuid[])`, [ids])).rows;
  assert.equal(rows.filter((x) => x.status === 'sent').length, 30);
  const waiting = rows.filter((x) => x.status !== 'sent');
  assert.deepEqual(waiting.map((x) => [x.status, x.attempts]), Array(5).fill(['queued', 0]));
  assert.equal(Number((await pool.query(`SELECT count(*) AS n FROM email_attempts WHERE outbox_id = ANY($1::uuid[])`, [ids])).rows[0].n), 30);
  // Within the same minute nothing more goes; once the minute has rolled on, the rest go.
  clock.advanceSeconds(30);
  assert.deepEqual(await d.dispatchDue(), { sent: 0, failed: 0, cancelled: 0 });
  clock.advanceSeconds(31);
  assert.deepEqual(await d.dispatchDue(), { sent: 5, failed: 0, cancelled: 0 });
  assert.equal(t.calls, 35);
});

test('an unpaced transport sends every due row in one pass', { skip: SKIP_NO_DB }, async () => {
  for (let i = 0; i < 35; i += 1) await queue({ subject: `Unpaced ${i}` });
  assert.deepEqual(await dispatcher(new ScriptedTransport()).dispatchDue(), { sent: 35, failed: 0, cancelled: 0 });
});

test('a Microsoft 365 quota reply (554 5.2.0 SubmissionQuotaExceeded) waits for a retry', { skip: SKIP_NO_DB }, async () => {
  const id = await queue();
  const quota = Object.assign(new Error('554 5.2.0 STOREDRV.Submission.Exception:SubmissionQuotaExceededException'), {
    responseCode: 554,
    response: '554 5.2.0 STOREDRV.Submission.Exception:SubmissionQuotaExceededException',
  });
  const t: MailTransport = { send: async () => { throw quota; } };
  await dispatcher(t).dispatchDue();
  const o = await row(id);
  assert.equal(o.status, 'retry_wait');
  assert.equal(minutes(o.next_attempt_at), 5);
  assert.ok(!String(o.last_reason).includes('SubmissionQuota'));
  const [a] = await attempts(id);
  assert.deepEqual([a.outcome, a.smtp_code], ['temporary', '554']);
});

test('resend keeps the trigger ids and the digest run of the original', { skip: SKIP_NO_DB }, async () => {
  const runId = uuidv7();
  await pool.query(
    `INSERT INTO digest_runs (id, project_id, initiated_by_user, scheduled, as_at, recipient_count) VALUES ($1, $2, $3, false, $4, 1)`,
    [runId, projectId, adminId, clock.now()],
  );
  const triggerIds = [uuidv7(), uuidv7()];
  const id = await queue({ kind: 'digest', initiatedBy: 'digest', digestRunId: runId, triggerIds });
  await dispatcher(new ScriptedTransport([perm()])).dispatchDue();
  const n = await row(await resend(pool, id, adminId, clock.now()));
  assert.equal(n.digest_run_id, runId);
  assert.deepEqual(n.trigger_ids, triggerIds);
});

test('an invitation email is sent only while its invitation is still open and unexpired', { skip: SKIP_NO_DB }, async () => {
  const invitation = async (expiresAt: number) => {
    const id = uuidv7();
    await pool.query(
      `INSERT INTO invitations (id, project_id, email, role, starts_on, invited_by, token_hash, issued_at, expires_at)
       VALUES ($1, $2, 'invitee@example.net', 'member', '2026-11-10', $3, $4, $5, $6)`,
      [id, projectId, adminId, `hash-${id}`, new Date(START), new Date(expiresAt)],
    );
    return id;
  };
  const open = await invitation(START + 86_400_000);
  const rel = (invitationId: string) => ({ kind: 'invitation', invitationId }) as const;
  assert.equal(await stillRelevant(pool, rel(open), clock.now()), true);
  assert.equal(await stillRelevant(pool, rel(open), new Date(START + 86_400_000)), false, 'expired');
  assert.equal(await stillRelevant(pool, rel(uuidv7()), clock.now()), false);

  const keep = await queue({ toUserId: null, kind: 'invitation', relevance: rel(open) });
  const revoked = await invitation(START + 86_400_000);
  const dropped = await queue({ toUserId: null, kind: 'invitation', relevance: rel(revoked) });
  await pool.query(`UPDATE invitations SET status = 'revoked' WHERE id = $1`, [revoked]);
  const r = await dispatcher(new ScriptedTransport()).dispatchDue();
  assert.deepEqual(r, { sent: 1, failed: 0, cancelled: 1 });
  assert.equal((await row(keep)).status, 'sent');
  assert.deepEqual([(await row(dropped)).status, (await row(dropped)).last_reason], ['cancelled', 'no longer relevant']);
});

/** A quarantine case on a task or risk, held (waiting for the protected key) or cleaned, and the record held in it. */
async function holdIn(table: 'tasks' | 'risks', id: string, state: 'held' | 'cleaned'): Promise<string> {
  const caseId = uuidv7();
  await pool.query(
    `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at, cleaned_at)
     VALUES ($1, $2, $3, $4, 'test', 8, $5, $6, now(), CASE WHEN $5 = 'cleaned' THEN now() END)`,
    [caseId, projectId, table === 'tasks' ? 'task' : 'risk', id, state, state === 'held'],
  );
  await pool.query(`UPDATE ${table} SET held_case_id = $2 WHERE id = $1`, [id, caseId]);
  return caseId;
}

test('reminders and escalations about a cleaned record under review are still sent; one waiting for the key is not (I4)', { skip: SKIP_NO_DB }, async () => {
  const cleaned = await makeTask('Cleaned');
  await holdIn('tasks', cleaned, 'cleaned');
  assert.equal(await stillRelevant(pool, { kind: 'task', taskId: cleaned, dueOn: '2026-11-20', reopenCount: 0 }), true);
  const waiting = await makeTask('Waiting');
  await holdIn('tasks', waiting, 'held');
  assert.equal(await stillRelevant(pool, { kind: 'task', taskId: waiting, dueOn: '2026-11-20', reopenCount: 0 }), false);

  const proposal = uuidv7();
  await pool.query(`INSERT INTO human_proposals (id, project_id, kind, text, proposed_by, proposed_at) VALUES ($1, $2, 'risk', 'R', $3, now())`, [proposal, projectId, userId]);
  const riskId = uuidv7();
  await pool.query(
    `INSERT INTO risks (id, project_id, description, severity, review_on, origin_proposal_id, authorised_by, authorised_at) VALUES ($1, $2, 'R', 'low', '2026-11-20', $3, $4, now())`,
    [riskId, projectId, proposal, userId],
  );
  await holdIn('risks', riskId, 'cleaned');
  assert.equal(await stillRelevant(pool, { kind: 'risk', riskId, reviewOn: '2026-11-20' }), true);
});

test('a digest listing a task held in a cleaned case is not sent (I4: strict for digests)', { skip: SKIP_NO_DB }, async () => {
  await pool.query(`UPDATE projects SET status = 'active' WHERE id = $1`, [projectId]);
  const listed = await makeTask('Listed');
  assert.equal(await stillRelevant(pool, { kind: 'project_active', projectId, taskIds: [listed] }), true);
  await holdIn('tasks', listed, 'cleaned');
  assert.equal(await stillRelevant(pool, { kind: 'project_active', projectId, taskIds: [listed] }), false);
});

test('a digest listing a task held since goes again without that task (PO, 18 Nov 2026)', { skip: SKIP_NO_DB }, async () => {
  await pool.query(`UPDATE projects SET status = 'active' WHERE id = $1`, [projectId]);
  const listed = await makeTask('Listed vault task');
  const other = await makeTask('Other open task');
  const id = await queue({
    kind: 'digest', initiatedBy: 'digest', subject: 'Action items', body: 'Listed vault task\nOther open task',
    relevance: { kind: 'project_active', projectId, taskIds: [listed, other], appUrl: 'https://kainow.example.org', scope: 'account' },
  });
  await holdIn('tasks', listed, 'cleaned');
  await dispatcher(new ScriptedTransport([])).dispatchDue();
  assert.equal((await row(id)).status, 'cancelled');
  const next = (await pool.query(`SELECT * FROM email_outbox WHERE replaces = $1`, [id])).rows;
  assert.equal(next.length, 1);
  assert.notEqual(next[0].status, 'cancelled'); // queued, or already sent by the same pass
  assert.ok(next[0].text_body.includes('Other open task'), next[0].text_body);
  assert.ok(!next[0].text_body.includes('Listed vault task'), next[0].text_body);
  assert.ok(next[0].text_body.includes(`https://kainow.example.org/#/projects/${projectId}/tasks/${other}`));
  assert.deepEqual(next[0].relevance, { kind: 'project_active', projectId, taskIds: [other], appUrl: 'https://kainow.example.org', scope: 'project' });

  // A digest whose project is no longer Active is only cancelled.
  const later = await queue({ kind: 'digest', initiatedBy: 'digest', relevance: { kind: 'project_active', projectId, taskIds: [other], scope: 'account' } });
  await pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [projectId]);
  await dispatcher(new ScriptedTransport([])).dispatchDue();
  assert.equal((await row(later)).status, 'cancelled');
  assert.equal((await pool.query(`SELECT 1 FROM email_outbox WHERE replaces = $1`, [later])).rowCount, 0);
});

// F02 (second review): eligibility and relevance are checked again just before each send, not only when the batch is
// claimed. The transport is held on the first email of the batch while something changes for the second.
async function heldBatch(change: (secondUser: string) => Promise<void>, secondRelevance?: EmailRelevance) {
  const secondUser = await seedUser(pool, `q-${uuidv7().slice(-10)}@example.org`);
  await pool.query(
    `INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-01-01')`,
    [uuidv7(), projectId, secondUser],
  );
  const first = await queue({ subject: 'First', now: new Date(START), relevance: { kind: 'none', scope: 'project' } });
  const second = await queue({
    subject: 'Second',
    toUserId: secondUser,
    toAddress: 'second@example.org',
    now: new Date(START + 1000),
    relevance: secondRelevance ?? { kind: 'none', scope: 'project' },
  });
  const sent: string[] = [];
  const transport: MailTransport = {
    async send(m) {
      if (m.subject === 'First') await change(secondUser);
      sent.push(m.subject);
      return { messageId: 'id' };
    },
  };
  const result = await dispatcher(transport).dispatchDue();
  return { first, second, sent, result };
}

test('a recipient whose project access is revoked while an earlier email is sending is not sent to', { skip: SKIP_NO_DB }, async () => {
  const { first, second, sent, result } = await heldBatch(async (u) => {
    await pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2 WHERE user_id = $1`, [u, adminId]);
  });
  assert.deepEqual(sent, ['First']);
  assert.equal((await row(first)).status, 'sent');
  const o = await row(second);
  assert.deepEqual([o.status, o.last_reason], ['cancelled', 'recipient no longer eligible']);
  assert.deepEqual(await attempts(second), [], 'no send attempt is recorded');
  assert.deepEqual([result.sent, result.cancelled], [1, 1]);
});

test('a recipient whose account is disabled while an earlier email is sending is not sent to', { skip: SKIP_NO_DB }, async () => {
  const { second, sent } = await heldBatch(async (u) => {
    await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [u]);
  });
  assert.deepEqual(sent, ['First']);
  assert.equal((await row(second)).last_reason, 'recipient no longer eligible');
});

test('an email whose task changed while an earlier email was sending is cancelled as no longer relevant', { skip: SKIP_NO_DB }, async () => {
  const taskId = await makeTask();
  const { second, sent } = await heldBatch(
    async () => {
      await pool.query(`UPDATE tasks SET status = 'completed' WHERE id = $1`, [taskId]);
    },
    { kind: 'task', taskId, dueOn: '2026-11-20', reopenCount: 0, scope: 'project' },
  );
  assert.deepEqual(sent, ['First']);
  assert.deepEqual([(await row(second)).status, (await row(second)).last_reason], ['cancelled', 'no longer relevant']);
});

test('with nothing changed, both emails of the held batch are sent', { skip: SKIP_NO_DB }, async () => {
  const { sent, result } = await heldBatch(async () => undefined);
  assert.deepEqual(sent, ['First', 'Second']);
  assert.equal(result.sent, 2);
});
