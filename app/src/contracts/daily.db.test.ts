import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { uuidv7 } from '../common/uuid7';
import { runMigrations } from '../db/migrate';
import { stillRelevant, type Relevance } from '../email/relevance';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { seedUser } from '../testing/projects';
import { runContractsDaily } from './daily';
import { ensureReview } from './events';
import { signContract, type SignSource } from './steps';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;
const APP = 'https://kainow.example.org';
/** 09:00 UTC+8 on that day: after the 08:45 run time. */
const on = (day: string) => new Date(`${day}T01:00:00Z`);

// Text that must never reach a notice or an email (design §10).
const COUNTERPARTY = 'Vendor A';
const NOTES = 'Confidential pricing note';
const DOC_REF = 'Legal vault, LV-2026-031';
const VALUE = '123456.78';
const AMOUNT = '9876.50';

describe('contract daily reminders (database)', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;
  let admin: string;
  let owner: string;
  let pic: string;
  let obPic: string;
  let handler: string;
  let reader: string;
  let category: string;
  let group: string;

  before(() => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
  });
  after(async () => {
    await pool.end();
  });

  const run = (day: string) => runContractsDaily({ pool, appUrl: APP }, on(day));

  async function addCategory(name: string): Promise<string> {
    const id = uuidv7();
    await pool.query(`INSERT INTO contract_categories (id, name, created_by, created_at) VALUES ($1, $2, $3, now())`, [id, name, admin]);
    return id;
  }

  async function addGroupRight(categoryId: string, level: 'read' | 'handle', members: string[]): Promise<string> {
    const g = uuidv7();
    await pool.query(`INSERT INTO contract_groups (id, name, created_by, created_at) VALUES ($1, $2, $3, now())`, [g, `Group ${g.slice(-6)}`, admin]);
    await pool.query(
      `INSERT INTO contract_group_rights (id, group_id, scope, category_id, level, added_by, added_at) VALUES ($1, $2, 'category', $3, $4, $5, now())`,
      [uuidv7(), g, categoryId, level, admin],
    );
    for (const m of members) {
      await pool.query(`INSERT INTO contract_group_members (id, group_id, user_id, added_by, added_at) VALUES ($1, $2, $3, $4, now())`, [uuidv7(), g, m, admin]);
    }
    return g;
  }

  interface ContractSeed {
    title?: string;
    status?: string;
    termKind?: 'fixed' | 'open' | 'one_off';
    startOn?: string;
    endOn?: string | null;
    reviewOn?: string | null;
    renewal?: 'none' | 'auto' | 'decision' | null;
    noticeDays?: number | null;
    categoryId?: string;
  }

  async function addContract(s: ContractSeed = {}): Promise<{ id: string; no: string }> {
    const id = uuidv7();
    const termKind = s.termKind ?? 'fixed';
    const n = (
      await pool.query<{ number: number }>(
        `INSERT INTO contracts (id, number, title, category_id, counterparty, owner_id, pic_id, term_kind, start_on, end_on, renewal, notice_days,
                                value_amount, value_currency, document_ref, notes, status, created_by, review_on, created_at, updated_at)
         VALUES ($1, nextval('contract_number_seq'), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'MYR', $13, $14, $15, $16, $17, now(), now())
         RETURNING number`,
        [
          id, s.title ?? 'Cloud ERP licence', s.categoryId ?? category, COUNTERPARTY, owner, pic, termKind, s.startOn ?? '2026-01-01',
          s.endOn === undefined ? (termKind === 'fixed' ? '2027-12-31' : null) : s.endOn,
          termKind === 'fixed' ? (s.renewal === undefined ? 'none' : s.renewal) : null,
          s.noticeDays ?? null, VALUE, DOC_REF, NOTES, s.status ?? 'active', admin, s.reviewOn ?? null,
        ],
      )
    ).rows[0].number;
    if ((s.status ?? 'active') !== 'draft') {
      await pool.query(
        `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, value_amount, value_currency, document_ref, kind, actor_id, at)
         SELECT $1, id, 1, start_on, end_on, value_amount, value_currency, document_ref, 'initial', $2, now() FROM contracts WHERE id = $3`,
        [uuidv7(), admin, id],
      );
    }
    return { id, no: `C-${String(n).padStart(4, '0')}` };
  }

  async function addObligation(contractId: string, dueOn: string, o: { title?: string; picId?: string; type?: string; status?: string } = {}): Promise<string> {
    const id = uuidv7();
    const type = o.type ?? 'stamp_duty';
    await pool.query(
      `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, amount, currency, series_id, status, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $1, $9, $10, now())`,
      [id, contractId, type, o.title ?? 'Stamp duty', dueOn, o.picId ?? obPic, type === 'stamp_duty' || type === 'payment' ? AMOUNT : null, type === 'stamp_duty' || type === 'payment' ? 'MYR' : null, o.status ?? 'open', admin],
    );
    return id;
  }

  const notices = async () =>
    (await pool.query<{ user_id: string; kind: string; urgent: boolean; summary: string; link: string; project_id: string | null; email_off: boolean }>(
      `SELECT user_id, kind, urgent, summary, link, project_id, email_off FROM notifications WHERE kind IN ('contract_reminder', 'contract_overdue') ORDER BY created_at, id`,
    )).rows;
  const summariesFor = async (userId: string) => (await notices()).filter((n) => n.user_id === userId).map((n) => n.summary);
  const keys = async () => Object.fromEntries((await pool.query<{ key: string; sent: boolean }>(`SELECT key, sent FROM contract_notice_keys ORDER BY key`)).rows.map((r) => [r.key, r.sent]));
  const emails = async () =>
    (await pool.query<{ to_user_id: string; subject: string; text_body: string; kind: string; relevance: Relevance & { scope?: string } }>(
      `SELECT to_user_id, subject, text_body, kind, relevance FROM email_outbox WHERE kind = 'contracts' ORDER BY created_at, id`,
    )).rows;

  beforeEach(async () => {
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
    admin = await seedUser(pool, 'admin@example.org', 'enterprise_administrator');
    owner = await seedUser(pool, 'owner@example.org');
    pic = await seedUser(pool, 'pic@example.org');
    obPic = await seedUser(pool, 'obpic@example.org');
    handler = await seedUser(pool, 'handler@example.org');
    reader = await seedUser(pool, 'reader@example.org');
    category = await addCategory('Software');
    group = await addGroupRight(category, 'handle', [handler]);
    await addGroupRight(category, 'read', [reader]);
    await pool.query(`UPDATE contract_settings SET enabled = true`);
  });

  test('obligation due: each threshold fires once on its day, to the obligation PIC and the owner; rerun the same day adds nothing', async () => {
    const c = await addContract();
    const ob = await addObligation(c.id, '2026-12-31');
    await run('2026-11-30'); // 31 days before: too early
    assert.deepEqual(await notices(), []);
    await run('2026-12-01'); // 30 days before
    await run('2026-12-01');
    assert.deepEqual(await summariesFor(obPic), [`${c.no} Cloud ERP licence: Stamp duty due in 30 days (31 Dec 2026)`]);
    assert.deepEqual(await summariesFor(owner), [`${c.no} Cloud ERP licence: Stamp duty due in 30 days (31 Dec 2026)`]);
    assert.deepEqual(await summariesFor(handler), [], 'handlers are not told of an obligation coming due');
    assert.deepEqual(await summariesFor(pic), []);
    const n = (await notices())[0];
    assert.deepEqual({ kind: n.kind, urgent: n.urgent, link: n.link, project_id: n.project_id, email_off: n.email_off }, {
      kind: 'contract_reminder', urgent: false, link: `#/contracts/${c.id}`, project_id: null, email_off: true,
    });
    await run('2026-12-24');
    await run('2026-12-24');
    await run('2026-12-30');
    await run('2026-12-31'); // the due day itself: nothing
    assert.deepEqual(await summariesFor(obPic), [
      `${c.no} Cloud ERP licence: Stamp duty due in 30 days (31 Dec 2026)`,
      `${c.no} Cloud ERP licence: Stamp duty due in 7 days (31 Dec 2026)`,
      `${c.no} Cloud ERP licence: Stamp duty due in 1 day (31 Dec 2026)`,
    ]);
    assert.deepEqual(await keys(), { [`ob:${ob}:due:2026-12-31:1`]: true, [`ob:${ob}:due:2026-12-31:30`]: true, [`ob:${ob}:due:2026-12-31:7`]: true });
  });

  test('obligation overdue: the day after, then every 7 days, urgent; handlers from the C137th day, then every 7 days on their own cycle', async () => {
    const c = await addContract();
    const ob = await addObligation(c.id, '2026-12-01');
    await run('2026-12-02');
    await run('2026-12-02');
    assert.deepEqual(await summariesFor(obPic), [`${c.no} Cloud ERP licence: Stamp duty overdue by 1 day (due 1 Dec 2026)`]);
    const n = (await notices())[0];
    assert.deepEqual([n.kind, n.urgent], ['contract_overdue', true]);
    await run('2026-12-07'); // 6 days: same cycle, handlers not yet
    assert.equal((await summariesFor(handler)).length, 0);
    await run('2026-12-08'); // 7 days: handlers now (C137 = 7)
    await run('2026-12-08');
    assert.deepEqual(await summariesFor(handler), [`${c.no} Cloud ERP licence: Stamp duty overdue by 7 days (due 1 Dec 2026)`]);
    await run('2026-12-09'); // 8 days: the next 7-day cycle
    assert.deepEqual(await summariesFor(owner), [
      `${c.no} Cloud ERP licence: Stamp duty overdue by 1 day (due 1 Dec 2026)`,
      `${c.no} Cloud ERP licence: Stamp duty overdue by 8 days (due 1 Dec 2026)`,
    ]);
    assert.equal((await summariesFor(handler)).length, 1, 'handlers are not told again the next day');
    await run('2026-12-14'); // 13 days
    assert.equal((await summariesFor(handler)).length, 1);
    await run('2026-12-15'); // 14 days: 7 days after the handlers were first told
    assert.deepEqual((await summariesFor(handler))[1], `${c.no} Cloud ERP licence: Stamp duty overdue by 14 days (due 1 Dec 2026)`);
    assert.equal((await summariesFor(owner)).length, 2, 'the owner is on the 1-day cycle: told on days 1 and 8, next on day 15');
    assert.deepEqual(Object.keys(await keys()), [`ob:${ob}:overdue:2026-12-01:0`, `ob:${ob}:overdue:2026-12-01:0:h`, `ob:${ob}:overdue:2026-12-01:1`, `ob:${ob}:overdue:2026-12-01:1:h`]);
    assert.deepEqual(await summariesFor(reader), [], 'Read holders are not told');
  });

  test('notice deadline, expiry and automatic renewal coming: thresholds C135, to the people design §10 names', async () => {
    const decision = await addContract({ title: 'Office lease', endOn: '2027-03-03', noticeDays: 30, renewal: 'decision' });
    const auto = await addContract({ title: 'Support plan', endOn: '2027-03-03', renewal: 'auto' });
    // 90 days before the notice deadline (1 Feb 2027) and 90 days before the end (3 Mar 2027).
    await run('2026-11-03');
    await run('2026-12-03');
    await run('2026-12-03');
    const ownerSees = await summariesFor(owner);
    assert.deepEqual(ownerSees, [
      `${decision.no} Office lease: notice deadline in 90 days (1 Feb 2027)`,
      `${decision.no} Office lease: ends in 90 days (3 Mar 2027)`,
      `${auto.no} Support plan: renews automatically in 90 days (3 Mar 2027)`,
    ]);
    assert.deepEqual(await summariesFor(pic), ownerSees);
    assert.deepEqual(await summariesFor(handler), [
      `${decision.no} Office lease: notice deadline in 90 days (1 Feb 2027)`,
      `${decision.no} Office lease: ends in 90 days (3 Mar 2027)`,
    ], 'handlers are not told of an automatic renewal coming');
    const k = await keys();
    assert.equal(k[`c:${decision.id}:notice:1:2027-02-01:90`], true);
    assert.equal(k[`c:${decision.id}:expiry:1:2027-03-03:90`], true);
    assert.equal(k[`c:${auto.id}:autorenew:1:2027-03-03:90`], true);
  });

  test('the day after the end date: a non-renewing contract becomes Expired; an automatic one gets a new term', async () => {
    const lapsing = await addContract({ title: 'Courier service', startOn: '2025-12-02', endOn: '2026-12-01', renewal: 'none', noticeDays: 30 });
    const lapsingDecision = await addObligation(lapsing.id, '2026-11-01', { title: 'Renewal decision', type: 'renewal_decision', picId: pic });
    await pool.query(`UPDATE contract_obligations SET auto = true, term_no = 1 WHERE id = $1`, [lapsingDecision]);
    const stillOwed = await addObligation(lapsing.id, '2026-12-20', { title: 'Final payment', type: 'payment' });
    const auto = await addContract({ title: 'Support plan', startOn: '2025-12-02', endOn: '2026-12-01', renewal: 'auto', noticeDays: 30 });
    const oldDecision = await addObligation(auto.id, '2026-11-01', { title: 'Renewal decision', type: 'renewal_decision', picId: pic });
    await pool.query(`UPDATE contract_obligations SET auto = true, term_no = 1 WHERE id = $1`, [oldDecision]);
    await run('2026-12-01'); // the end date itself: nothing changes
    assert.equal((await pool.query(`SELECT status FROM contracts WHERE id = $1`, [lapsing.id])).rows[0].status, 'active');
    await run('2026-12-02');
    await run('2026-12-02');
    const l = (await pool.query(`SELECT status, term_no FROM contracts WHERE id = $1`, [lapsing.id])).rows[0];
    assert.deepEqual(l, { status: 'expired', term_no: 1 });
    const lEvents = (await pool.query(`SELECT kind, actor_id, reason FROM contract_events WHERE contract_id = $1 ORDER BY seq`, [lapsing.id])).rows;
    assert.deepEqual(lEvents, [{ kind: 'expired', actor_id: null, reason: null }, { kind: 'obligation_cancelled', actor_id: null, reason: 'The contract expired' }]);
    const lObs = (await pool.query(`SELECT id, status, reason FROM contract_obligations WHERE contract_id = $1`, [lapsing.id])).rows;
    assert.deepEqual(lObs.find((o) => o.id === lapsingDecision), { id: lapsingDecision, status: 'cancelled', reason: 'The contract expired' });
    assert.equal(lObs.find((o) => o.id === stillOwed)?.status, 'open', 'other obligations stay owed');
    for (const u of [owner, pic, handler]) {
      assert.ok((await summariesFor(u)).includes(`${lapsing.no} Courier service: ended on 1 Dec 2026, now Expired`), u);
    }
    assert.equal((await keys())[`c:${lapsing.id}:expired:1:2026-12-01`], true);

    const a = (await pool.query(`SELECT status, term_no, end_on::text AS end_on FROM contracts WHERE id = $1`, [auto.id])).rows[0];
    assert.deepEqual(a, { status: 'active', term_no: 2, end_on: '2027-12-01' });
    const term = (await pool.query(`SELECT start_on::text AS start_on, end_on::text AS end_on, kind, actor_id, value_amount::text AS value FROM contract_terms WHERE contract_id = $1 AND term_no = 2`, [auto.id])).rows[0];
    assert.deepEqual(term, { start_on: '2026-12-02', end_on: '2027-12-01', kind: 'automatic', actor_id: null, value: VALUE });
    const aEvents = (await pool.query(`SELECT kind FROM contract_events WHERE contract_id = $1 ORDER BY seq`, [auto.id])).rows.map((r) => r.kind);
    assert.deepEqual(aEvents, ['obligation_cancelled', 'renewed_automatically', 'obligation_added']);
    const decisions = (await pool.query(`SELECT status, due_on::text AS due_on, term_no FROM contract_obligations WHERE contract_id = $1 AND type = 'renewal_decision' ORDER BY term_no`, [auto.id])).rows;
    assert.deepEqual(decisions, [
      { status: 'cancelled', due_on: '2026-11-01', term_no: 1 },
      { status: 'open', due_on: '2027-11-01', term_no: 2 },
    ]);
    assert.equal((await summariesFor(owner)).filter((s) => s.startsWith(auto.no) && s.includes('Expired')).length, 0);
  });

  test('signed with the current term started later: two terms, and the automatic renewal runs as long as the current one', async () => {
    const sign = async (id: string, start: string) => {
      const row: SignSource = {
        id, termKind: 'fixed', renewal: 'auto', noticeDays: 30, startOn: '2015-04-01', endOn: '2027-03-31', reviewOn: null, picId: pic,
        valueAmount: VALUE, valueCurrency: 'MYR', documentRef: DOC_REF, conditional: false,
      };
      const c = await pool.connect();
      try {
        assert.equal(await signContract(c, on('2026-12-02'), handler, row, null, { currentTermStart: start }), 'active');
      } finally {
        c.release();
      }
    };
    const terms = async (id: string) =>
      (await pool.query(
        `SELECT term_no, kind, start_on::text AS s, end_on::text AS e, value_amount::text AS value, value_currency AS currency, document_ref AS doc FROM contract_terms WHERE contract_id = $1 ORDER BY term_no`,
        [id],
      )).rows;
    const state = async (id: string) => (await pool.query(`SELECT status, signed_on, term_no, start_on::text AS s, end_on::text AS e FROM contracts WHERE id = $1`, [id])).rows[0];
    const decisions = async (id: string) =>
      (await pool.query(`SELECT status, term_no, due_on::text AS due FROM contract_obligations WHERE contract_id = $1 AND auto ORDER BY term_no`, [id])).rows;
    const seed = { status: 'draft', startOn: '2015-04-01', endOn: '2027-03-31', renewal: 'auto' as const, noticeDays: 30 };

    const k = await addContract(seed);
    await sign(k.id, '2026-04-01');
    const earlier = { term_no: 1, kind: 'before', s: '2015-04-01', e: '2026-03-31', value: null, currency: null, doc: null };
    const current = { term_no: 2, kind: 'initial', s: '2026-04-01', e: '2027-03-31', value: VALUE, currency: 'MYR', doc: DOC_REF };
    assert.deepEqual(await terms(k.id), [earlier, current]);
    assert.deepEqual(await state(k.id), { status: 'active', signed_on: null, term_no: 2, s: '2015-04-01', e: '2027-03-31' });
    assert.deepEqual(await decisions(k.id), [{ status: 'open', term_no: 2, due: '2027-03-01' }]);

    // Not later than the effective date: one term, as without it.
    const same = await addContract(seed);
    await sign(same.id, '2015-04-01');
    assert.deepEqual(await terms(same.id), [{ ...current, term_no: 1, s: '2015-04-01' }]);
    assert.equal((await state(same.id)).term_no, 1);

    await run('2027-04-01');
    assert.deepEqual(await terms(k.id), [earlier, current, { ...current, term_no: 3, kind: 'automatic', s: '2027-04-01', e: '2028-03-31' }], 'one year, not twelve');
    assert.deepEqual(await state(k.id), { status: 'active', signed_on: null, term_no: 3, s: '2015-04-01', e: '2028-03-31' });
    assert.deepEqual(await decisions(k.id), [{ status: 'cancelled', term_no: 2, due: '2027-03-01' }, { status: 'open', term_no: 3, due: '2028-03-01' }]);
  });

  /** The reviews of a contract, oldest first. */
  const reviews = async (id: string) =>
    (await pool.query(
      `SELECT id, title, due_on::text AS due, status, auto, pic_id AS pic, created_by AS by FROM contract_obligations WHERE contract_id = $1 AND type = 'review' ORDER BY created_at, id`,
      [id],
    )).rows;

  test('an existing contract with a review date gets its Review on the next run', async () => {
    const c = await addContract({ termKind: 'open', reviewOn: '2027-12-01' });
    const own = await addContract({ termKind: 'open', reviewOn: '2027-12-01' });
    const ownReview = await addObligation(own.id, '2027-12-01', { title: 'Our own review', type: 'review' });
    const ended = await addContract({ termKind: 'open', reviewOn: '2027-12-01', status: 'terminated' });
    const draft = await addContract({ termKind: 'open', reviewOn: '2027-12-01', status: 'draft' });
    await run('2026-12-02');
    const made = await reviews(c.id);
    assert.deepEqual(made, [{ id: made[0]?.id, title: 'Review', due: '2027-12-01', status: 'open', auto: true, pic, by: null }]);
    const history = async () => (await pool.query(`SELECT kind, actor_id AS actor, detail FROM contract_events WHERE contract_id = $1 ORDER BY seq`, [c.id])).rows;
    const added = [{ kind: 'obligation_added', actor: null, detail: { type: 'review', dueOn: '2027-12-01', auto: true, termNo: 1 } }];
    assert.deepEqual(await history(), added);
    await run('2026-12-02');
    await run('2026-12-03');
    assert.deepEqual(await reviews(c.id), made, 'later runs add nothing');
    assert.deepEqual(await history(), added);
    assert.deepEqual((await reviews(own.id)).map((r) => r.id), [ownReview], "a person's own Review on that date counts");
    assert.deepEqual([await reviews(ended.id), await reviews(draft.id)], [[], []]);
    assert.deepEqual(await notices(), []);
  });

  test('review dates long past: one Review due today, nothing sent that day, one overdue notice the next day', async () => {
    const c = await addContract({ termKind: 'open', startOn: '2020-01-01', reviewOn: '2022-01-01' });
    await run('2026-12-02');
    assert.deepEqual((await reviews(c.id)).map((r) => [r.due, r.status]), [['2026-12-02', 'open']]);
    assert.deepEqual(await notices(), []);
    await run('2026-12-03');
    assert.deepEqual((await reviews(c.id)).map((r) => [r.due, r.status]), [['2026-12-02', 'open']], 'the run never moves it');
    const overdue = [`${c.no} Cloud ERP licence: Review overdue by 1 day (due 2 Dec 2026)`];
    assert.deepEqual([await summariesFor(pic), await summariesFor(owner), await summariesFor(handler)], [overdue, overdue, []]);
  });

  test("a Review's reminders go 30, 7 and 1 days before to the PIC and owner", async () => {
    const c = await addContract({ termKind: 'open', reviewOn: '2026-12-31' });
    for (const day of ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-24', '2026-12-30', '2026-12-31']) await run(day);
    const expected = ['30 days', '7 days', '1 day'].map((left) => `${c.no} Cloud ERP licence: Review due in ${left} (31 Dec 2026)`);
    assert.deepEqual(await summariesFor(pic), expected);
    assert.deepEqual(await summariesFor(owner), expected);
    assert.deepEqual(await summariesFor(handler), []);
  });

  test("an automatic renewal and an expiry leave other contracts' Reviews alone", async () => {
    const c = await addContract({ termKind: 'open', reviewOn: '2027-12-01' });
    await run('2026-12-01');
    const before = await reviews(c.id);
    assert.equal(before.length, 1);
    const renewing = await addContract({ startOn: '2025-12-02', endOn: '2026-12-01', renewal: 'auto', noticeDays: 30 });
    const lapsing = await addContract({ endOn: '2026-12-01' });
    const inspection = await addObligation(lapsing.id, '2027-06-01', { title: 'Final inspection', type: 'review' });
    await run('2026-12-02');
    assert.deepEqual(await reviews(c.id), before);
    const states = (await pool.query(`SELECT status, term_no FROM contracts WHERE id = ANY($1::uuid[]) ORDER BY number`, [[renewing.id, lapsing.id]])).rows;
    assert.deepEqual(states, [{ status: 'active', term_no: 2 }, { status: 'expired', term_no: 1 }]);
    assert.deepEqual((await reviews(lapsing.id)).map((r) => [r.id, r.status]), [[inspection, 'open']], "a person's own review stays owed");
  });

  test('a Review made by someone else while the daily run waits for the contract is not made twice', async () => {
    const k = await addContract({ termKind: 'open', reviewOn: '2027-12-01' });
    let daily: Promise<unknown> | undefined;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT id FROM contracts WHERE id = $1 FOR UPDATE`, [k.id]);
      daily = run('2026-12-02');
      // Until the run is held at this contract's row (5 seconds at most).
      let held = false;
      for (let i = 0; i < 250 && !held; i++) {
        await new Promise((r) => setTimeout(r, 20));
        held = (await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)).rows.length > 0;
      }
      assert.equal(held, true);
      await ensureReview(c, on('2026-12-02'), { id: k.id, status: 'active', termKind: 'open', reviewOn: '2027-12-01', picId: pic, termNo: 1 }, handler);
      await c.query('COMMIT');
    } finally {
      await c.query('ROLLBACK'); // nothing after the commit; lets the run go on if this test failed
      c.release();
      await daily;
    }
    assert.equal((await reviews(k.id)).length, 1);
  });

  test('catch up after a 10-day outage: only overdue and expired go; advance reminders more than 7 days late are skipped', async () => {
    const lapsing = await addContract({ title: 'Courier service', endOn: '2026-12-05' });
    const lapsed = await addObligation(lapsing.id, '2026-12-08', { title: 'Final payment', type: 'payment' });
    const later = await addContract({ title: 'Cleaning', endOn: '2027-12-31' });
    const soon = await addObligation(later.id, '2026-12-25', { title: 'Inspection', type: 'review' });
    await run('2026-12-03');
    // Out of service from 4 to 16 December.
    await run('2026-12-17');
    assert.deepEqual(await summariesFor(obPic), [
      `${lapsing.no} Courier service: Final payment due in 5 days (8 Dec 2026)`,
      `${lapsing.no} Courier service: Final payment overdue by 9 days (due 8 Dec 2026)`,
    ]);
    assert.ok((await summariesFor(owner)).includes(`${lapsing.no} Courier service: ended on 5 Dec 2026, now Expired`));
    const k = await keys();
    assert.equal(k[`ob:${soon}:due:2026-12-25:30`], false, 'the 30-day reminder, 22 days late, is skipped');
    assert.equal(k[`ob:${lapsed}:overdue:2026-12-08:1`], true);
    // The 7-day reminder of the later obligation still goes on its day.
    await run('2026-12-18');
    assert.ok((await summariesFor(obPic)).includes(`${later.no} Cleaning: Inspection due in 7 days (25 Dec 2026)`));
  });

  test('a run up to 7 days late still sends the advance reminder, once, with the days left', async () => {
    const c = await addContract();
    const ob = await addObligation(c.id, '2026-12-31');
    await run('2026-12-06'); // the 30-day reminder was due on 1 December: 5 days late
    assert.deepEqual(await summariesFor(obPic), [`${c.no} Cloud ERP licence: Stamp duty due in 25 days (31 Dec 2026)`]);
    assert.equal((await keys())[`ob:${ob}:due:2026-12-31:30`], true);
  });

  test('due date moved after a reminder fired: the reminders start again at the new date', async () => {
    const c = await addContract();
    const ob = await addObligation(c.id, '2026-12-31');
    await run('2026-12-01'); // the 30-day reminder
    assert.deepEqual(await summariesFor(obPic), [`${c.no} Cloud ERP licence: Stamp duty due in 30 days (31 Dec 2026)`]);
    // A handler moves the due date five months later (as the obligation edit does).
    await pool.query(`UPDATE contract_obligations SET due_on = '2027-05-31' WHERE id = $1`, [ob]);
    await run('2026-12-24'); // was the old 7-day day: nothing now
    await run('2027-05-01'); // 30 days before the new date
    await run('2027-05-24'); // 7 days
    await run('2027-05-30'); // 1 day
    await run('2027-06-01'); // overdue by 1 day
    assert.deepEqual(await summariesFor(obPic), [
      `${c.no} Cloud ERP licence: Stamp duty due in 30 days (31 Dec 2026)`,
      `${c.no} Cloud ERP licence: Stamp duty due in 30 days (31 May 2027)`,
      `${c.no} Cloud ERP licence: Stamp duty due in 7 days (31 May 2027)`,
      `${c.no} Cloud ERP licence: Stamp duty due in 1 day (31 May 2027)`,
      `${c.no} Cloud ERP licence: Stamp duty overdue by 1 day (due 31 May 2027)`,
    ]);
  });

  test('overdue, then the due date moved later and passed again: the first overdue notice goes again', async () => {
    const c = await addContract();
    const ob = await addObligation(c.id, '2026-12-01');
    await run('2026-12-02');
    await pool.query(`UPDATE contract_obligations SET due_on = '2026-12-10' WHERE id = $1`, [ob]);
    await run('2026-12-03'); // 7 days before the new date: the 7-day reminder
    await run('2026-12-11');
    assert.deepEqual(await summariesFor(obPic), [
      `${c.no} Cloud ERP licence: Stamp duty overdue by 1 day (due 1 Dec 2026)`,
      `${c.no} Cloud ERP licence: Stamp duty due in 7 days (10 Dec 2026)`,
      `${c.no} Cloud ERP licence: Stamp duty overdue by 1 day (due 10 Dec 2026)`,
    ]);
  });

  test("an active contract's end date moved after its reminders fired: notice and expiry reminders start again", async () => {
    const c = await addContract({ title: 'Office lease', endOn: '2027-03-03', noticeDays: 30, renewal: 'decision' });
    await run('2026-11-03'); // 90 days before the notice deadline (1 Feb 2027)
    await run('2026-12-03'); // 90 days before the end (3 Mar 2027)
    // The end date moves six months later (as the contract edit does): notice deadline 1 Aug 2027, end 31 Aug 2027.
    await pool.query(`UPDATE contracts SET end_on = '2027-08-31' WHERE id = $1`, [c.id]);
    await run('2027-01-02'); // was the old 30-day notice day: nothing now
    await run('2027-05-03'); // 90 days before 1 Aug 2027
    await run('2027-06-02'); // 90 days before 31 Aug 2027
    assert.deepEqual(await summariesFor(owner), [
      `${c.no} Office lease: notice deadline in 90 days (1 Feb 2027)`,
      `${c.no} Office lease: ends in 90 days (3 Mar 2027)`,
      `${c.no} Office lease: notice deadline in 90 days (1 Aug 2027)`,
      `${c.no} Office lease: ends in 90 days (31 Aug 2027)`,
    ]);
    // A changed notice period moves the deadline too.
    await pool.query(`UPDATE contracts SET notice_days = 14 WHERE id = $1`, [c.id]);
    await run('2027-07-18'); // 30 days before 17 Aug 2027
    assert.ok((await summariesFor(owner)).includes(`${c.no} Office lease: notice deadline in 30 days (17 Aug 2027)`));
  });

  test('draft, closed and withdrawn contracts never fire', async () => {
    for (const status of ['draft', 'closed', 'withdrawn']) {
      const c = await addContract({ status, endOn: '2026-12-01' });
      await addObligation(c.id, '2026-12-03');
      await addObligation(c.id, '2026-11-20');
    }
    await run('2026-12-02');
    assert.deepEqual(await notices(), []);
    assert.deepEqual(await keys(), {});
    assert.deepEqual((await pool.query(`SELECT DISTINCT status FROM contracts ORDER BY status`)).rows.map((r) => r.status), ['closed', 'draft', 'withdrawn']);
  });

  test('register Off: nothing runs; turned On again, at most one current notice per open item and no backlog', async () => {
    await pool.query(`UPDATE contract_settings SET enabled = false`);
    const c = await addContract({ endOn: '2026-12-01' });
    const overdue = await addObligation(c.id, '2026-11-10', { title: 'Payment', type: 'payment' });
    const coming = await addObligation(c.id, '2026-12-05', { title: 'Report', type: 'deliverable' });
    assert.deepEqual(await run('2026-12-02'), { notices: 0, emails: 0 });
    assert.deepEqual(await notices(), []);
    assert.deepEqual(await keys(), {});
    assert.equal((await pool.query(`SELECT status FROM contracts WHERE id = $1`, [c.id])).rows[0].status, 'active');
    await pool.query(`UPDATE contract_settings SET enabled = true`);
    await run('2026-12-03');
    assert.deepEqual(await summariesFor(obPic), [
      `${c.no} Cloud ERP licence: Payment overdue by 23 days (due 10 Nov 2026)`,
      `${c.no} Cloud ERP licence: Report due in 2 days (5 Dec 2026)`,
    ]);
    const k = await keys();
    assert.equal(k[`ob:${overdue}:overdue:2026-11-10:3`], true);
    assert.equal(k[`ob:${coming}:due:2026-12-05:7`], true);
    assert.equal(k[`ob:${coming}:due:2026-12-05:30`], false);
    assert.equal(k[`ob:${coming}:due:2026-12-05:1`], undefined);
  });

  test('one "Contracts" email per person per run; no notice or email carries the value, amount, counterparty, notes or document reference', async () => {
    const c = await addContract({ endOn: '2027-03-03', noticeDays: 30, renewal: 'decision' });
    const ob = await addObligation(c.id, '2026-12-10', { title: 'Payment', type: 'payment', picId: owner });
    await addObligation(c.id, '2026-12-01');
    const result = await run('2026-12-03');
    const mails = await emails();
    const byUser = new Map(mails.map((m) => [m.to_user_id, m]));
    assert.equal(mails.length, byUser.size, 'one email each');
    const mine = byUser.get(owner);
    assert.ok(mine);
    assert.equal(mine.subject, 'Contracts: 3 reminders');
    assert.ok(mine.text_body.includes(`${c.no} Cloud ERP licence: Payment due in 7 days (10 Dec 2026)`));
    assert.ok(mine.text_body.includes(`${APP}/#/contracts/${c.id}`));
    assert.equal(mine.relevance.kind, 'contracts');
    assert.equal(mine.relevance.scope, 'account');
    assert.deepEqual(result, { notices: (await notices()).length, emails: mails.length });
    const all = [...(await notices()).map((n) => n.summary), ...mails.flatMap((m) => [m.subject, m.text_body])].join('\n');
    for (const secret of [COUNTERPARTY, NOTES, DOC_REF, VALUE, '123,456', '123456', AMOUNT, '9,876', '9876']) {
      assert.ok(!all.includes(secret), `"${secret}" must not appear`);
    }
    // A stale email: once the obligation is done, the owner's email no longer has anything open to tell.
    const single = { kind: 'contracts' as const, userId: owner, items: [{ contractId: c.id, obligationId: ob }] };
    assert.equal(await stillRelevant(pool, single, on('2026-12-03')), true);
    await pool.query(`UPDATE contract_obligations SET status = 'done', done_on = '2026-12-03' WHERE id = $1`, [ob]);
    assert.equal(await stillRelevant(pool, single, on('2026-12-03')), false);
    // A contract-level item stays relevant while the contract is open; not once it is closed, the register Off, or the person disabled.
    const contractItem = { kind: 'contracts' as const, userId: owner, items: [{ contractId: c.id, obligationId: null }] };
    assert.equal(await stillRelevant(pool, contractItem, on('2026-12-03')), true);
    await pool.query(`UPDATE contract_settings SET enabled = false`);
    assert.equal(await stillRelevant(pool, contractItem, on('2026-12-03')), false);
    await pool.query(`UPDATE contract_settings SET enabled = true`);
    await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [owner]);
    assert.equal(await stillRelevant(pool, contractItem, on('2026-12-03')), false);
    await pool.query(`UPDATE users SET status = 'active' WHERE id = $1`, [owner]);
    // Someone who has lost access (a handler removed from the group) is not sent it.
    const handlerItem = { kind: 'contracts' as const, userId: handler, items: [{ contractId: c.id, obligationId: null }] };
    assert.equal(await stillRelevant(pool, handlerItem, on('2026-12-03')), true);
    await pool.query(`UPDATE contract_group_members SET removed_at = now(), removed_by = $2 WHERE group_id = $1`, [group, admin]);
    assert.equal(await stillRelevant(pool, handlerItem, on('2026-12-03')), false);
    await pool.query(`UPDATE contracts SET status = 'closed' WHERE id = $1`, [c.id]);
    assert.equal(await stillRelevant(pool, contractItem, on('2026-12-03')), false);
  });

  test('a key whose recipients are all gone is recorded as not sent', async () => {
    const auto = await addContract({ title: 'Support plan', endOn: '2027-03-01', renewal: 'auto' });
    await pool.query(`UPDATE users SET status = 'disabled' WHERE id = ANY($1::uuid[])`, [[owner, pic]]);
    await run('2026-12-01');
    assert.deepEqual(await notices(), []);
    assert.equal((await keys())[`c:${auto.id}:autorenew:1:2027-03-01:90`], false);
  });

  test('a contract that fails is skipped and the Administrators are told its number; the others still go', async () => {
    const broken = await addContract({ title: 'Broken row' });
    const brokenOb = await addObligation(broken.id, '2026-12-08');
    const fine = await addContract({ title: 'Cleaning' });
    await addObligation(fine.id, '2026-12-08');
    // A deliberately broken row: writing this obligation's reminder key fails.
    await pool.query(`CREATE FUNCTION test_break_key() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
                        IF NEW.key LIKE 'ob:${brokenOb}:%' THEN RAISE EXCEPTION 'broken'; END IF; RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER test_break_key BEFORE INSERT ON contract_notice_keys FOR EACH ROW EXECUTE FUNCTION test_break_key()`);
    const result = await run('2026-12-01');
    assert.deepEqual(await summariesFor(obPic), [`${fine.no} Cleaning: Stamp duty due in 7 days (8 Dec 2026)`]);
    assert.equal(result.notices, 2);
    const failed = (await pool.query(`SELECT user_id, summary, urgent FROM notifications WHERE kind = 'contract_daily_failed'`)).rows;
    assert.deepEqual(failed, [{ user_id: admin, summary: `Some contracts could not be checked today: ${broken.no}`, urgent: true }]);
    assert.ok(!Object.keys(await keys()).some((k) => k.includes(brokenOb)));
  });

  test('a disabled or outside owner gets nothing', async () => {
    const c = await addContract();
    await addObligation(c.id, '2026-12-08');
    await pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [owner]);
    await pool.query(`UPDATE users SET outside = true WHERE id = $1`, [obPic]);
    await run('2026-12-01');
    assert.deepEqual(await notices(), []);
    assert.deepEqual(await emails(), []);
  });

  test('a category with open contracts and no active handler: Administrators told once per episode', async () => {
    const gaps = async () => (await pool.query(`SELECT category_id, closed_at IS NULL AS open FROM contract_handler_gaps ORDER BY opened_at, id`)).rows;
    const adminNotices = async () => (await pool.query(`SELECT user_id, summary, link, urgent FROM notifications WHERE kind = 'contract_handler_gap' ORDER BY created_at, id`)).rows;
    const legal = await addCategory('Legal');
    await addContract({ categoryId: legal });
    await addContract({ categoryId: legal, status: 'draft' });
    const empty = await addCategory('Facilities');
    await addContract({ categoryId: empty, status: 'closed' });
    await run('2026-12-02');
    await run('2026-12-03');
    assert.deepEqual(await adminNotices(), [{ user_id: admin, summary: 'Contracts in Legal have no active handler.', link: '#/contract-admin', urgent: true }]);
    assert.deepEqual(await gaps(), [{ category_id: legal, open: true }]);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM email_outbox WHERE kind = 'contract_handler_gap'`)).rows[0].n, 1);
    // A handler is found: the episode ends.
    const g = await addGroupRight(legal, 'handle', [handler]);
    await run('2026-12-04');
    assert.deepEqual(await gaps(), [{ category_id: legal, open: false }]);
    // The handler leaves the group: a new episode, told again.
    await pool.query(`UPDATE contract_group_members SET removed_at = now(), removed_by = $2 WHERE group_id = $1`, [g, admin]);
    await run('2026-12-05');
    assert.equal((await adminNotices()).length, 2);
  });
});
