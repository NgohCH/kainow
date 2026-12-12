import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { loadDatabaseConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { SpendService } from '../spend/spend.service';
import { SpendSettingsService } from '../spend/spend.settings';
import { MVP_SPEND_SETTINGS } from '../spend/mvp-settings';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedSpendTarget } from '../testing/ai-connections';
import { aiDeps, aiReady, byAttempt } from '../testing/ai-runners';
import { FakeClock } from '../testing/fakes';
import { UsersService } from '../users/users.service';
import { seedProject } from '../testing/projects';
import { ModelBadResponse, ModelCallError, type ModelClient, type ModelRequest, type ModelResult, type RawItem } from './model';
import { ExtractionRunner } from './runner';
import { reportOwned } from '../quarantine/kainow-report';
import { projectHolding, standaloneCases } from '../testing/quarantine';

const NOTES = 'Weekly sync.\nWe agreed to ship on Friday.\nAli will email Sam by Monday.\nok. ok.\nRisk: the vendor may be late.';
const USAGE = { inputTokens: 10_000, cachedInputTokens: 0, outputTokens: 2_000 };

class FakeModel implements ModelClient {
  calls: ModelRequest[] = [];
  constructor(public next: () => ModelResult | Promise<ModelResult>) {}
  async extract(req: ModelRequest): Promise<ModelResult> {
    this.calls.push(req);
    return this.next();
  }
}

type FakeItem = Omit<RawItem, 'due_event' | 'alternatives'> & Partial<Pick<RawItem, 'due_event' | 'alternatives'>>;
const answer = (items: FakeItem[], meetingDate: string | null = null): ModelResult => ({
  meetingDate,
  items: items.map((i) => ({ due_event: null, alternatives: [], ...i })),
  usage: USAGE,
});

describe('extraction runner', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let clock: FakeClock;
  let spend: SpendService;
  let userId: string;
  let versionId: string;
  let projectId: string;
  const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

  before(() => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
  });
  after(async () => {
    await pool.end();
  });

  async function addVersion(text: string): Promise<string> {
    const sourceId = uuidv7();
    await pool.query('INSERT INTO sources (id, title, created_by, created_at, project_id) VALUES ($1, $2, $3, $4, $5)', [sourceId, 'T', userId, clock.now(), projectId]);
    const id = uuidv7();
    await pool.query(
      `INSERT INTO source_versions (id, source_id, version_no, origin, text_content, text_sha256, char_count, created_by, created_at)
       VALUES ($1, $2, 1, 'paste', $3, 'x', $4, $5, $6)`,
      [id, sourceId, text, text.length, userId, clock.now()],
    );
    return id;
  }

  async function newRun(vId: string = versionId): Promise<string> {
    const id = uuidv7();
    await pool.query(
      `INSERT INTO extraction_runs (id, source_version_id, requested_by, status, created_at) VALUES ($1, $2, $3, 'queued', $4)`,
      [id, vId, userId, clock.now()],
    );
    return id;
  }

  const runner = (model: ModelClient | null) => byAttempt(pool, 'extraction_runs', new ExtractionRunner({ pool, spend, ...aiDeps(model), clock: clock.now }));
  const run = async (id: string) => (await pool.query('SELECT * FROM extraction_runs WHERE id = $1', [id])).rows[0];
  const entries = async (id: string) => (await pool.query('SELECT * FROM ai_spend_entries WHERE request_id = $1 ORDER BY attempt_no', [id])).rows;

  beforeEach(async () => {
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
    clock = new FakeClock(Date.UTC(2026, 10, 9, 2, 0, 0));
    spend = new SpendService(pool, clock.now);
    userId = (await new UsersService(pool, clock.now).create({ email: 'admin@example.org', displayName: 'Admin' })).id;
    await new SpendSettingsService(pool, clock.now).apply(MVP_SPEND_SETTINGS, userId);
    projectId = await seedProject(pool, { members: [{ userId, role: 'pm' }] });
    await aiReady(pool, projectId);
    versionId = await addVersion(NOTES);
  });

  test('a good answer saves proposals with offsets and settles the real cost', async () => {
    const model = new FakeModel(() =>
      answer([
        { kind: 'decision', text: 'Ship Friday', owner: null, due: 'Friday', source_quote: 'We agreed to ship on Friday.' },
        { kind: 'action', text: 'Ali emails Sam', owner: 'Ali', due: 'Monday', source_quote: 'Ali will email Sam by Monday.' },
        { kind: 'question', text: 'Repeated', owner: null, due: null, source_quote: 'ok.' },
        { kind: 'risk', text: 'Invented', owner: null, due: null, source_quote: 'Nothing like this was said.' },
      ]),
    );
    const id = await newRun();
    assert.equal(await runner(model).process(id, 1, false), 'succeeded');

    const r = await run(id);
    assert.equal(r.status, 'succeeded');
    assert.equal(r.item_count, 4);
    assert.equal(r.unlocated_count, 1);
    assert.equal(r.model_id, 'gpt-6.1-sol');

    const items = (await pool.query('SELECT * FROM extraction_items WHERE run_id = $1 ORDER BY position', [id])).rows;
    const first = items[0];
    assert.equal(NOTES.slice(first.quote_start, first.quote_end), 'We agreed to ship on Friday.');
    assert.equal(first.quote_matches, 1);
    assert.equal(items[2].quote_matches, 2, 'a repeated quote is flagged as ambiguous');
    assert.equal(items[3].quote_matches, 0);
    assert.equal(items[3].quote_start, null, 'an unfound quote has no offsets');
    assert.ok(items.every((i) => i.review_status === 'pending'));

    const [entry] = await entries(id);
    assert.equal(entry.status, 'confirmed');
    assert.equal(BigInt(entry.amount_micro_myr), 164_000n, 'the example extraction costs MYR 0.164');
    assert.equal(model.calls.length, 1);
    assert.equal(model.calls[0].modelId, 'gpt-6.1-sol');
  });

  test('a late save after the run was stalled inserts no items and does not revive it', async () => {
    const id = await newRun();
    const model = new FakeModel(async () => {
      // While the AI call is out, the stalled sweep fails the run.
      await pool.query(`UPDATE extraction_runs SET status = 'failed', failure_code = 'stalled', failure_detail = 'x', finished_at = now() WHERE id = $1`, [id]);
      return answer([{ kind: 'decision', text: 'Ship Friday', owner: null, due: 'Friday', source_quote: 'We agreed to ship on Friday.' }]);
    });
    assert.equal(await runner(model).process(id, 1, false), 'skipped');
    const r = await run(id);
    assert.deepEqual([r.status, r.failure_code, r.item_count], ['failed', 'stalled', null]);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM extraction_items WHERE run_id = $1', [id])).rows[0].n, 0);
    const [entry] = await entries(id);
    assert.equal(entry.status, 'confirmed', 'the AI call was made, so its spend stays settled');
    assert.equal(await runner(model).process(id, 2, false), 'skipped', 'a late retry does not start it again');
    assert.equal((await run(id)).status, 'failed');
  });

  test('saves the meeting date on the run and due_event and alternatives on each item', async () => {
    const model = new FakeModel(() =>
      answer(
        [
          { kind: 'question', text: 'Ship Friday or wait?', owner: null, due: null, source_quote: 'We agreed to ship on Friday.', alternatives: ['Ship Friday', 'Wait'] },
          { kind: 'action', text: 'Ali emails Sam', owner: 'Ali', due: null, due_event: 'after the vendor replies', source_quote: 'Ali will email Sam by Monday.' },
        ],
        '2026-11-04',
      ),
    );
    const id = await newRun();
    assert.equal(await runner(model).process(id, 1, false), 'succeeded');
    const r = (await pool.query(`SELECT to_char(meeting_date, 'YYYY-MM-DD') AS meeting_date FROM extraction_runs WHERE id = $1`, [id])).rows[0];
    assert.equal(r.meeting_date, '2026-11-04');
    const items = (await pool.query('SELECT due_event, alternatives FROM extraction_items WHERE run_id = $1 ORDER BY position', [id])).rows;
    assert.deepEqual(items[0].alternatives, ['Ship Friday', 'Wait']);
    assert.equal(items[0].due_event, null);
    assert.equal(items[1].due_event, 'after the vendor replies');
    assert.deepEqual(items[1].alternatives, []);
  });

  const keyed = (model: ModelClient | null) =>
    byAttempt(pool, 'extraction_runs', new ExtractionRunner({ pool, spend, ...aiDeps(model), clock: clock.now, quarantine: standaloneCases(pool, clock.now) }));
  const cases = async () => (await pool.query('SELECT * FROM quarantine_cases ORDER BY reported_at, id')).rows;

  test('extraction finding a stored key opens a case on the notes and blocks without charge', async () => {
    const key = 'AKIAABCDEFGHIJKLMNOP';
    const vId = await addVersion(`Deploy notes. The vendor portal uses ${key} until March.`);
    const source = (await pool.query('SELECT source_id FROM source_versions WHERE id = $1', [vId])).rows[0].source_id;
    const model = new FakeModel(() => answer([]));
    const id = await newRun(vId);
    assert.equal(await keyed(model).process(id, 1, false), 'blocked');

    const r = await run(id);
    assert.equal(r.failure_code, 'credential_detected');
    assert.equal(model.calls.length, 0);
    assert.deepEqual(await entries(id), []);
    const [c, ...more] = await cases();
    assert.equal(more.length, 0);
    assert.deepEqual([c.item_kind, c.item_id, c.reporter_id, c.project_id], ['source', source, null, projectId]);
    assert.equal((await pool.query('SELECT held_case_id FROM sources WHERE id = $1', [source])).rows[0].held_case_id, c.id);
    const stored = (await pool.query('SELECT text_content FROM source_versions WHERE id = $1', [vId])).rows[0].text_content;
    assert.ok(!stored.includes(key), 'the stored notes were cleaned');
  });

  test('a run on an older notes version holding a key opens a case on the source and cleans that version', async () => {
    const key = 'AKIAABCDEFGHIJKLMNOP';
    const older = await addVersion(`Deploy notes. The vendor portal uses ${key} until March.`);
    const source = (await pool.query('SELECT source_id FROM source_versions WHERE id = $1', [older])).rows[0].source_id;
    const newer = uuidv7();
    await pool.query(
      `INSERT INTO source_versions (id, source_id, version_no, origin, text_content, text_sha256, char_count, created_by, created_at)
       VALUES ($1, $2, 2, 'paste', 'Deploy notes. The vendor portal login was rotated.', 'y', 50, $3, $4)`,
      [newer, source, userId, clock.now()],
    );
    const model = new FakeModel(() => answer([]));
    assert.equal(await keyed(model).process(await newRun(older), 1, false), 'blocked');
    const [c, ...more] = await cases();
    assert.equal(more.length, 0);
    assert.deepEqual([c.item_kind, c.item_id, c.reporter_id], ['source', source, null]);
    assert.ok(!(await pool.query('SELECT text_content FROM source_versions WHERE id = $1', [older])).rows[0].text_content.includes(key), 'the older version was cleaned');
    assert.equal(model.calls.length, 0);
  });

  test('a mark outside the limits is dropped and logged, not sent, and the other marks are reported', async () => {
    const sent: string[][] = [];
    const logs: string[] = [];
    const reporter = { report: async (_u: 'kainow', i: { marked: string[] }) => void sent.push(i.marked) };
    const huge = `password=!${'x'.repeat(10_050)}`;
    const key = 'AKIAABCDEFGHIJKLMNOP';
    await reportOwned(reporter, projectId, [{ kind: 'source', id: uuidv7(), text: `${huge} and ${key}` }], (m) => logs.push(m));
    assert.deepEqual(sent, [[key]]);
    assert.equal(logs.length, 1);
    assert.ok(!logs[0].includes(key) && !logs[0].includes('xxxx'));
  });

  test('a second run on the same item does not open a second case', async () => {
    const vId = await addVersion('Deploy notes. The vendor portal uses AKIAABCDEFGHIJKLMNOP until March.');
    const source = (await pool.query('SELECT source_id FROM source_versions WHERE id = $1', [vId])).rows[0].source_id;
    const model = new FakeModel(() => answer([]));
    assert.equal(await keyed(model).process(await newRun(vId), 1, false), 'blocked');
    assert.equal(await keyed(model).process(await newRun(vId), 1, false), 'blocked');
    assert.equal((await cases()).length, 1);
    // Reporting the held item again (a race that got past the held check) is "already reported": no second case, no error.
    const reporter = standaloneCases(pool, clock.now);
    assert.equal(await reportOwned(reporter, projectId, [{ kind: 'source', id: source, text: 'AKIAABCDEFGHIJKLMNOP' }]), 0);
    assert.equal((await cases()).length, 1);
    assert.equal(model.calls.length, 0);
  });

  // C1: a report filed while the AI call is out. The model stub files it, then answers with the marked text.
  const RACE_SECRET = 'Zq7vault-Hinge88';
  async function raceRun(isLast: boolean): Promise<{ id: string; outcome: string; source: string }> {
    const vId = await addVersion(`Weekly sync.\nThe vault code is ${RACE_SECRET} for now.\nWe agreed to ship on Friday.`);
    const source = (await pool.query('SELECT source_id FROM source_versions WHERE id = $1', [vId])).rows[0].source_id;
    const reporter = standaloneCases(pool, clock.now);
    const id = await newRun(vId);
    const model = new FakeModel(async () => {
      await reporter.report('kainow', { projectId, kind: 'source', id: source, marked: [RACE_SECRET], reason: null });
      return answer([{ kind: 'action', text: `Rotate ${RACE_SECRET}`, owner: null, due: null, source_quote: `The vault code is ${RACE_SECRET} for now.` }]);
    });
    return { id, source, outcome: await runner(model).process(id, 1, isLast) };
  }

  test('a report filed while the AI call runs: nothing is saved, no registered column holds the text, the retry blocks (C1)', async () => {
    const { id, outcome } = await raceRun(false);
    assert.equal(outcome, 'retry');
    assert.deepEqual(await projectHolding(pool, projectId, RACE_SECRET), []);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM extraction_items WHERE run_id = $1', [id])).rows[0].n, 0);
    assert.equal((await run(id)).status, 'queued');
    const model = new FakeModel(() => answer([]));
    assert.equal(await runner(model).process(id, 2, false), 'blocked');
    assert.equal((await run(id)).failure_code, 'held');
    assert.equal(model.calls.length, 0, 'the retry finds the source held and sends nothing');
  });

  test('a report filed during the last attempt ends the run blocked with code held and saves nothing (C1)', async () => {
    const { id, outcome } = await raceRun(true);
    assert.equal(outcome, 'blocked');
    const r = await run(id);
    assert.deepEqual([r.status, r.failure_code], ['blocked', 'held']);
    assert.deepEqual(await projectHolding(pool, projectId, RACE_SECRET), []);
  });

  test('a note with a credential is never sent and costs nothing', async () => {
    const vId = await addVersion('Deploy notes. password: Hunter2!xyz and key AKIAABCDEFGHIJKLMNOP');
    const model = new FakeModel(() => answer([]));
    const id = await newRun(vId);
    assert.equal(await runner(model).process(id, 1, false), 'blocked');
    const r = await run(id);
    assert.equal(r.failure_code, 'credential_detected');
    assert.ok(!r.failure_detail.includes('Hunter2') && !r.failure_detail.includes('AKIA'), 'the secret is not repeated');
    assert.match(r.failure_detail, /AWS access key/);
    assert.equal(model.calls.length, 0);
    assert.deepEqual(await entries(id), []);
  });

  test('with no approved spend settings or a blank limit nothing is sent', async () => {
    const model = new FakeModel(() => answer([]));
    await new SpendSettingsService(pool, clock.now).apply({ ...MVP_SPEND_SETTINGS, monthlyLimitMicroMyr: null }, userId);
    const id = await newRun();
    assert.equal(await runner(model).process(id, 1, false), 'blocked');
    assert.equal((await run(id)).failure_code, 'spend_no_allowance');
    assert.equal(model.calls.length, 0);

    await pool.query('DELETE FROM ai_spend_settings');
    const id2 = await addVersion('other notes').then(newRun);
    assert.equal(await runner(model).process(id2, 1, false), 'blocked');
    assert.equal((await run(id2)).failure_code, 'spend_not_configured');
    assert.equal(model.calls.length, 0);
  });

  test('a request that could pass the monthly cap is refused before it is sent', async () => {
    await new SpendSettingsService(pool, clock.now).apply({ ...MVP_SPEND_SETTINGS, monthlyLimitMicroMyr: 100_000n }, userId); // MYR 0.10
    const model = new FakeModel(() => answer([]));
    const id = await newRun();
    assert.equal(await runner(model).process(id, 1, false), 'blocked');
    assert.equal((await run(id)).failure_code, 'spend_cap_would_be_exceeded');
    assert.equal(model.calls.length, 0);
  });

  test('without the protected key the run is blocked and nothing is reserved', async () => {
    const id = await newRun();
    const model = new FakeModel(() => answer([]));
    assert.equal(await new ExtractionRunner({ pool, spend, ...aiDeps(model), key: null, clock: clock.now }).process(id, {}), 'blocked');
    assert.equal((await run(id)).failure_code, 'protected_key_missing');
    assert.deepEqual(await entries(id), []);
    assert.equal(model.calls.length, 0);
  });

  test('a disabled requester cannot run an extraction', async () => {
    const other = (await new UsersService(pool, clock.now).create({ email: 'b@example.org', displayName: 'B' })).id;
    await pool.query('UPDATE extraction_runs SET requested_by = requested_by'); // no-op, keeps the table touched
    const id = await newRun();
    await pool.query('UPDATE extraction_runs SET requested_by = $2 WHERE id = $1', [id, other]);
    await pool.query("UPDATE users SET status = 'disabled' WHERE id = $1", [other]);
    const model = new FakeModel(() => answer([]));
    assert.equal(await runner(model).process(id, 1, false), 'blocked');
    assert.equal((await run(id)).failure_code, 'requester_not_allowed');
    assert.equal(model.calls.length, 0);
  });

  test('a requester who no longer holds a role that may run extractions in the project is blocked', async () => {
    const id = await newRun();
    await pool.query('UPDATE memberships SET revoked_at = now() WHERE project_id = $1', [projectId]);
    const model = new FakeModel(() => answer([]));
    assert.equal(await runner(model).process(id, 1, false), 'blocked');
    assert.equal((await run(id)).failure_code, 'requester_not_allowed');
    assert.equal(model.calls.length, 0);
  });

  test('a requester whose memberships are On Hold is blocked, and nothing is sent or charged', async () => {
    const id = await newRun();
    await pool.query('UPDATE memberships SET held_at = now(), hold_reason = $2 WHERE project_id = $1', [projectId, 'Account review']);
    const model = new FakeModel(() => answer([]));
    assert.equal(await runner(model).process(id, 1, false), 'blocked');
    assert.equal((await run(id)).failure_code, 'requester_not_allowed');
    assert.equal(model.calls.length, 0);
  });

  test('a run on a Deferred project is blocked', async () => {
    const id = await newRun();
    await pool.query("UPDATE projects SET status = 'deferred' WHERE id = $1", [projectId]);
    const model = new FakeModel(() => answer([]));
    assert.equal(await runner(model).process(id, 1, false), 'blocked');
    assert.equal(model.calls.length, 0);
  });

  async function newAutomaticRun(trigger: 'minutes_published' | 'discussion'): Promise<string> {
    const id = uuidv7();
    await pool.query(
      `INSERT INTO extraction_runs (id, source_version_id, requested_by, trigger, status, created_at) VALUES ($1, $2, NULL, $3, 'queued', $4)`,
      [id, versionId, trigger, clock.now()],
    );
    return id;
  }

  test('runner runs a run with no requester while the project is open', async () => {
    const id = await newAutomaticRun('minutes_published');
    const model = new FakeModel(() => answer([{ kind: 'decision', text: 'd', owner: null, due: null, source_quote: 'We agreed to ship on Friday.' }]));
    assert.equal(await runner(model).process(id, 1, false), 'succeeded');
    assert.equal(model.calls.length, 1);
    const [e] = await entries(id);
    assert.equal(e.status, 'confirmed');
    assert.equal(e.actor_user_id, null);
  });

  test('runner blocks a run with no requester when the project is Deferred', async () => {
    const id = await newAutomaticRun('discussion');
    await pool.query("UPDATE projects SET status = 'deferred' WHERE id = $1", [projectId]);
    const model = new FakeModel(() => answer([]));
    assert.equal(await runner(model).process(id, 1, false), 'blocked');
    const r = await run(id);
    assert.equal(r.failure_code, 'project_not_open');
    assert.ok(!/person|who asked/i.test(r.failure_detail), 'an automatic run names no person');
    assert.equal(model.calls.length, 0);
    assert.deepEqual(await entries(id), []);
  });

  test('a timeout keeps the full estimate counted, and the retry is a second counted attempt', async () => {
    let n = 0;
    const model = new FakeModel(() => {
      if (++n === 1) throw new ModelCallError('The AI request timed out', 'unknown', true);
      return answer([{ kind: 'decision', text: 'd', owner: null, due: null, source_quote: 'We agreed to ship on Friday.' }]);
    });
    const id = await newRun();
    assert.equal(await runner(model).process(id, 1, false), 'retry');
    assert.equal((await run(id)).status, 'queued');
    let e = await entries(id);
    assert.equal(e[0].status, 'uncertain');
    assert.equal(BigInt(e[0].amount_micro_myr), BigInt(e[0].estimate_micro_myr), 'the whole estimate still counts');

    assert.equal(await runner(model).process(id, 2, false), 'succeeded');
    e = await entries(id);
    assert.deepEqual(e.map((x) => x.status), ['uncertain', 'confirmed']);
    assert.equal(e[1].attempt_no, 2);
  });

  test('a 429 is retried and, since the provider did no work, is not charged', async () => {
    const model = new FakeModel(() => {
      throw new ModelCallError('The AI service asked us to slow down (429)', 'rejected', true, 429);
    });
    const id = await newRun();
    assert.equal(await runner(model).process(id, 1, false), 'retry');
    const [e] = await entries(id);
    assert.equal(e.status, 'released');
    assert.equal(BigInt(e.amount_micro_myr), 0n);
  });

  test('a refusal such as a bad key fails at once without retrying', async () => {
    const model = new FakeModel(() => {
      throw new ModelCallError('The AI service refused the request (401)', 'rejected', false, 401);
    });
    const id = await newRun();
    assert.equal(await runner(model).process(id, 1, false), 'failed');
    assert.equal((await run(id)).failure_code, 'model_rejected');
  });

  test('an unusable answer is still charged, and the third failure ends the run', async () => {
    const model = new FakeModel(() => {
      throw new ModelBadResponse('The answer was not valid JSON', USAGE);
    });
    const id = await newRun();
    assert.equal(await runner(model).process(id, 1, false), 'retry');
    assert.equal(await runner(model).process(id, 2, false), 'retry');
    assert.equal(await runner(model).process(id, 3, true), 'failed');
    const r = await run(id);
    assert.equal(r.failure_code, 'bad_response');
    const e = await entries(id);
    assert.equal(e.length, 3);
    assert.ok(e.every((x) => x.status === 'confirmed' && BigInt(x.amount_micro_myr) === 164_000n), 'every attempt is paid for');
  });

  test('a reservation left open by a crashed worker is kept counted, not forgotten', async () => {
    const id = await newRun();
    const held = await spend.reserve({ ...(await seedSpendTarget(pool, userId)), requestId: id, attemptNo: 1, estimateMicroMyr: 500_000n, purpose: 'extraction', actorUserId: userId });
    assert.equal(held.status, 'reserved');
    const model = new FakeModel(() => answer([{ kind: 'decision', text: 'd', owner: null, due: null, source_quote: 'We agreed to ship on Friday.' }]));
    assert.equal(await runner(model).process(id, 2, false), 'succeeded');
    const e = await entries(id);
    assert.equal(e[0].status, 'uncertain');
    assert.equal(BigInt(e[0].amount_micro_myr), 500_000n);
  });

  test('running a finished run again does nothing and costs nothing more', async () => {
    const model = new FakeModel(() => answer([{ kind: 'decision', text: 'd', owner: null, due: null, source_quote: 'We agreed to ship on Friday.' }]));
    const id = await newRun();
    await runner(model).process(id, 1, false);
    assert.equal(await runner(model).process(id, 1, false), 'skipped');
    assert.equal(model.calls.length, 1);
    assert.equal((await entries(id)).length, 1);
  });

  test('the audit trail records the outcome without any note text', async () => {
    const id = await newRun();
    await runner(new FakeModel(() => answer([{ kind: 'decision', text: 'd', owner: null, due: null, source_quote: 'We agreed to ship on Friday.' }]))).process(id, 1, false);
    const { rows } = await pool.query("SELECT detail FROM audit_events WHERE action = 'extraction.finished'");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].detail.status, 'succeeded');
    assert.ok(!JSON.stringify(rows).includes('ship on Friday'));
  });
});
