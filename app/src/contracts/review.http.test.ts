import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser } from '../testing/projects';
import { runContractsDaily } from './daily';

const ADMIN = '/admin/contracts';
const ON_CONTRACT = 'Change the Review date on the contract instead.';
const AFTER_TODAY = 'The next review date must be after today.';
const ONLY_REVIEW = "Only a contract's review has a next review date.";

// The test clock starts on 9 Nov 2026 (UTC+8).
describe("the Review made by Kainow for an open-ended contract's Review date (D186)", { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let handler: Client;
  let owner: Client;
  let obPic: Client;
  const ids: Record<string, string> = {};

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['handler', 'owner', 'pic', 'obpic']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    const admin = await t.signIn('admin@example.org');
    handler = await t.signIn('handler@example.org');
    owner = await t.signIn('owner@example.org');
    obPic = await t.signIn('obpic@example.org');
    const ok = async (method: string, path: string, body: unknown) => {
      const r = await admin.request(method, path, body);
      assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await ok('PUT', `${ADMIN}/settings`, { settings: { enabled: true }, reason: 'Start' });
    ids.software = (await ok('POST', `${ADMIN}/categories`, { name: 'Software', financial: false, reason: 'Set up' })).id;
    const desk = (await ok('POST', `${ADMIN}/groups`, { name: 'Desk', reason: 'Set up' })).id;
    await ok('POST', `${ADMIN}/groups/${desk}/members`, { userId: ids.handler, reason: 'Set up' });
    await ok('POST', `${ADMIN}/groups/${desk}/rights`, { scope: 'category', categoryId: ids.software, level: 'handle', reason: 'Set up' });
  });
  afterEach(async () => {
    await t?.close();
  });

  const send = async (who: Client, method: string, path: string, body: unknown, status: number, message?: string) => {
    const r = await who.request(method, path, body);
    assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
    if (message !== undefined) assert.equal(r.body.message, message);
    return r.body;
  };
  const create = async (over: Record<string, unknown> = {}): Promise<string> =>
    (await send(handler, 'POST', '/contracts', {
      title: 'Support agreement', categoryId: ids.software, counterparty: 'Vendor A', ownerId: ids.owner, picId: ids.pic, termKind: 'open',
      startOn: '2026-04-01', reviewOn: '2027-04-01', ...over,
    }, 201)).id;
  const sign = (id: string) => send(handler, 'POST', `/contracts/${id}/sign`, { signedOn: '2026-03-20' }, 200);
  const signed = async (over: Record<string, unknown> = {}) => {
    const id = await create(over);
    await sign(id);
    return id;
  };
  const edit = (id: string, body: Record<string, unknown>) => send(handler, 'PATCH', `/contracts/${id}`, { ...body, reason: 'Agreed with the vendor' }, 200);
  const add = async (id: string, body: Record<string, unknown> = {}): Promise<string> =>
    (await send(handler, 'POST', `/contracts/${id}/obligations`, { type: 'review', title: 'Our own review', dueOn: '2027-04-01', ...body }, 201)).id;
  const act = (id: string, oid: string, what: 'done' | 'waive' | 'cancel', body: Record<string, unknown> = {}, who: Client = handler) =>
    send(who, 'POST', `/contracts/${id}/obligations/${oid}/${what}`, { ...(what === 'done' ? { doneOn: '2026-11-09' } : { reason: 'Agreed' }), ...body }, 200);
  const all = async (id: string) =>
    (await t.pool.query(
      `SELECT id, type, title, due_on::text AS "dueOn", status, auto, pic_id AS "picId", term_no AS "termNo", reason FROM contract_obligations WHERE contract_id = $1 ORDER BY due_on, created_at, id`,
      [id],
    )).rows;
  const open = async (id: string) => (await all(id)).filter((o) => o.status === 'open');
  /** The open obligations by due date, as [title, due date, made by Kainow]. */
  const openBrief = async (id: string) => (await open(id)).map((o) => [o.title, o.dueOn, o.auto]);
  const reviewOn = async (id: string) => (await t.pool.query(`SELECT review_on::text AS d FROM contracts WHERE id = $1`, [id])).rows[0].d;
  const events = async (id: string, kind: string) =>
    (await t.pool.query(`SELECT obligation_id AS "obligationId", actor_id AS "actorId", reason, detail FROM contract_events WHERE contract_id = $1 AND kind = $2 ORDER BY seq`, [id, kind])).rows;
  const edits = async (id: string) => (await events(id, 'edited')).map((e) => e.detail);

  test('signing an open-ended contract with a review date makes one Review', async () => {
    const id = await signed();
    const obs = await all(id);
    assert.deepEqual(obs, [{ id: obs[0]?.id, type: 'review', title: 'Review', dueOn: '2027-04-01', status: 'open', auto: true, picId: ids.pic, termNo: 1, reason: null }]);
    const added = await events(id, 'obligation_added');
    assert.deepEqual(added.map((e) => [e.obligationId, e.detail]), [[obs[0].id, { type: 'review', dueOn: '2027-04-01', auto: true, termNo: 1 }]]);
    const row = (await handler.request('GET', '/contracts')).body.rows.find((r: { id: string }) => r.id === id);
    assert.deepEqual(row.nextAction, { title: 'Review', dueOn: '2027-04-01', overdueDays: 0 });
  });

  test('a conditional contract has its Review while pending, and the same one once Active', async () => {
    const id = await create({ conditional: true });
    const condition = await add(id, { type: 'condition', title: 'Board approval', dueOn: '2026-11-30' });
    assert.equal((await sign(id)).status, 'pending_conditions');
    assert.deepEqual(await openBrief(id), [['Board approval', '2026-11-30', false], ['Review', '2027-04-01', true]]);
    await act(id, condition, 'done');
    assert.deepEqual(await openBrief(id), [['Review', '2027-04-01', true]]);
  });

  test('a review date already past is due today', async () => {
    const id = await signed({ startOn: '2025-04-01', reviewOn: '2026-01-01' });
    assert.deepEqual(await openBrief(id), [['Review', '2026-11-09', true]]);
    assert.equal(await reviewOn(id), '2026-01-01', 'the contract keeps the date it was given');
    // It is still the contract's review, though it isn't due on the Review date.
    await act(id, (await open(id))[0].id, 'done', { nextReviewOn: '2027-01-01' });
    assert.deepEqual(await openBrief(id), [['Review', '2027-01-01', true]]);
  });

  test('a draft, a fixed period and a contract without a review date get none', async () => {
    const draft = await create();
    await edit(draft, { reviewOn: '2027-05-01' });
    assert.deepEqual(await all(draft), []);
    assert.deepEqual(await all(await signed({ termKind: 'fixed', endOn: '2027-03-31', renewal: 'none' })), []);
    assert.deepEqual(await all(await signed({ termKind: 'one_off' })), []);
    assert.deepEqual(await all(await signed({ reviewOn: null })), []);
  });

  test('a new review date moves it; clearing it or changing the term cancels it', async () => {
    const id = await signed();
    const oid = (await open(id))[0]?.id;
    await edit(id, { title: 'Support agreement 2' });
    assert.deepEqual(await events(id, 'obligation_edited'), [], 'another edit leaves it alone');
    await edit(id, { reviewOn: '2027-06-01' });
    assert.deepEqual((await open(id)).map((o) => [o.id, o.dueOn]), [[oid, '2027-06-01']], 'the same one, moved');
    assert.deepEqual((await events(id, 'obligation_edited')).map((e) => [e.obligationId, e.actorId, e.detail]), [
      [oid, ids.handler, { previous: { dueOn: '2027-04-01' }, next: { dueOn: '2027-06-01' }, auto: true }],
    ]);
    await edit(id, { reviewOn: '2026-10-01' });
    assert.deepEqual(await openBrief(id), [['Review', '2026-11-09', true]], 'a new date already past is due today');

    await edit(id, { reviewOn: null });
    assert.deepEqual((await all(id)).map((o) => [o.id, o.status, o.reason]), [[oid, 'cancelled', 'No longer needed after the contract was edited']]);
    assert.deepEqual((await events(id, 'obligation_cancelled')).map((e) => [e.obligationId, e.actorId]), [[oid, ids.handler]]);

    await edit(id, { reviewOn: '2027-07-01' });
    assert.deepEqual(await openBrief(id), [['Review', '2027-07-01', true]], 'a date given again makes a new one');
    await edit(id, { termKind: 'fixed', endOn: '2027-12-31', renewal: 'none' });
    assert.deepEqual(await openBrief(id), []);
    await edit(id, { termKind: 'open', reviewOn: '2027-08-01' });
    assert.deepEqual(await openBrief(id), [['Review', '2027-08-01', true]], 'open-ended again');
  });

  test("a new PIC takes over the contract's Review, and its reminders", async () => {
    const id = await signed();
    const oid = (await open(id))[0].id;
    await edit(id, { picId: ids.obpic });
    assert.deepEqual((await open(id)).map((o) => [o.id, o.picId, o.dueOn]), [[oid, ids.obpic, '2027-04-01']], 'the same one');
    assert.deepEqual((await events(id, 'obligation_edited')).map((e) => [e.obligationId, e.actorId, e.detail]), [
      [oid, ids.handler, { previous: { picId: ids.pic }, next: { picId: ids.obpic }, auto: true }],
    ]);
    // 30 days before, at 09:00 UTC+8.
    await runContractsDaily({ pool: t.pool, appUrl: 'https://kainow.example.org' }, new Date('2027-03-02T01:00:00Z'));
    const told = (await t.pool.query(`SELECT user_id AS id FROM notifications WHERE kind = 'contract_reminder'`)).rows.map((r) => r.id);
    assert.deepEqual(told.sort(), [ids.obpic, ids.owner].sort());
  });

  test('a new PIC and a new Review date together give one Review with both', async () => {
    const id = await signed();
    const oid = (await open(id))[0].id;
    await edit(id, { picId: ids.obpic, reviewOn: '2027-06-01' });
    assert.deepEqual((await open(id)).map((o) => [o.id, o.picId, o.dueOn]), [[oid, ids.obpic, '2027-06-01']]);
    assert.deepEqual((await events(id, 'obligation_edited')).map((e) => e.detail), [
      { previous: { dueOn: '2027-04-01', picId: ids.pic }, next: { dueOn: '2027-06-01', picId: ids.obpic }, auto: true },
    ]);
    await edit(id, { picId: ids.pic, reviewOn: null });
    assert.deepEqual(await open(id), [], 'with the date cleared it is cancelled');
  });

  test('a Review given to someone else stays with them when the PIC changes', async () => {
    const id = await signed();
    const oid = (await open(id))[0].id;
    await send(handler, 'PATCH', `/contracts/${id}/obligations/${oid}`, { picId: ids.owner }, 200);
    await edit(id, { picId: ids.obpic });
    assert.deepEqual((await open(id)).map((o) => [o.id, o.picId, o.dueOn]), [[oid, ids.owner, '2027-04-01']]);
    assert.equal((await events(id, 'obligation_edited')).length, 1, 'only the edit that gave it away');
    await edit(id, { picId: ids.pic, reviewOn: '2027-06-01' });
    assert.deepEqual((await open(id)).map((o) => [o.id, o.picId, o.dueOn]), [[oid, ids.owner, '2027-06-01']], 'it still follows the date');
  });

  test('an overdue Review keeps its due date when the PIC changes', async () => {
    const id = await signed({ startOn: '2025-04-01', reviewOn: '2026-01-01' });
    t.clock.advanceSeconds(3 * 86_400);
    handler = await t.signIn('handler@example.org');
    await edit(id, { picId: ids.obpic });
    assert.deepEqual((await open(id)).map((o) => [o.picId, o.dueOn]), [[ids.obpic, '2026-11-09']], 'not moved to today');
  });

  test("a new PIC leaves people's own obligations alone", async () => {
    const fixed = await signed({ termKind: 'fixed', endOn: '2027-12-31', renewal: 'decision' });
    const openEnded = await signed();
    for (const id of [fixed, openEnded]) {
      await add(id, { title: 'Security review', dueOn: '2027-02-01' });
      await add(id, { type: 'payment', title: 'Fee' });
    }
    const others = async (id: string) => (await all(id)).filter((o) => !o.auto);
    const before = [await others(fixed), await others(openEnded)];
    assert.deepEqual(before.map((list) => list.map((o) => o.type).sort()), [['payment', 'review'], ['payment', 'review']]);
    for (const id of [fixed, openEnded]) await edit(id, { picId: ids.obpic });
    assert.deepEqual([await others(fixed), await others(openEnded)], before);
  });

  describe("the contract's Renewal decision", () => {
    const fixedTerm = { termKind: 'fixed', endOn: '2027-12-31', renewal: 'decision', noticeDays: 90, reviewOn: null };
    const decision = async (id: string) => (await open(id)).filter((o) => o.type === 'renewal_decision');

    test('a new PIC takes it over, with the reason, and keeps its due date', async () => {
      const id = await signed(fixedTerm);
      const [o] = await decision(id);
      await edit(id, { picId: ids.obpic });
      assert.deepEqual((await decision(id)).map((d) => [d.id, d.picId, d.dueOn]), [[o.id, ids.obpic, o.dueOn]], 'the same one');
      assert.deepEqual((await events(id, 'obligation_edited')).map((e) => [e.obligationId, e.actorId, e.reason, e.detail]), [
        [o.id, ids.handler, 'Agreed with the vendor', { previous: { picId: ids.pic }, next: { picId: ids.obpic }, auto: true }],
      ]);
    });

    test('a new PIC and a new end date together give one change with both', async () => {
      const id = await signed(fixedTerm);
      const [o] = await decision(id);
      await edit(id, { picId: ids.obpic, endOn: '2028-03-31' });
      assert.deepEqual((await decision(id)).map((d) => [d.id, d.picId, d.dueOn]), [[o.id, ids.obpic, '2028-01-01']]);
      assert.deepEqual((await events(id, 'obligation_edited')).map((e) => e.detail), [
        { previous: { dueOn: o.dueOn, picId: ids.pic }, next: { dueOn: '2028-01-01', picId: ids.obpic }, auto: true },
      ]);
    });

    test('one given to someone else stays with them when the PIC changes, and still follows the end date', async () => {
      const id = await signed(fixedTerm);
      const [o] = await decision(id);
      await send(handler, 'PATCH', `/contracts/${id}/obligations/${o.id}`, { picId: ids.owner }, 200);
      await edit(id, { picId: ids.obpic });
      assert.deepEqual((await decision(id)).map((d) => [d.id, d.picId, d.dueOn]), [[o.id, ids.owner, o.dueOn]]);
      assert.equal((await events(id, 'obligation_edited')).length, 1, 'only the edit that gave it away');
      await edit(id, { picId: ids.pic, endOn: '2028-03-31' });
      assert.deepEqual((await decision(id)).map((d) => [d.picId, d.dueOn]), [[ids.owner, '2028-01-01']]);
    });

    test('an overdue one keeps its due date when the PIC changes', async () => {
      const id = await signed({ ...fixedTerm, startOn: '2025-12-01', endOn: '2027-01-31' });
      assert.deepEqual((await decision(id)).map((d) => d.dueOn), ['2026-11-09'], 'due today, its notice already past');
      t.clock.advanceSeconds(3 * 86_400);
      handler = await t.signIn('handler@example.org');
      await edit(id, { picId: ids.obpic });
      assert.deepEqual((await decision(id)).map((d) => [d.picId, d.dueOn]), [[ids.obpic, '2026-11-09']], 'not moved to today');
    });

    test('a done one is not handed over, and a new PIC makes none', async () => {
      const id = await signed(fixedTerm);
      const [o] = await decision(id);
      await act(id, o.id, 'done');
      await edit(id, { picId: ids.obpic });
      const made = (await all(id)).filter((d) => d.type === 'renewal_decision');
      assert.deepEqual(made.map((d) => [d.id, d.status, d.picId]), [[o.id, 'done', ids.pic]]);
    });

    test('a new PIC with a term that no longer needs one: it is cancelled, not handed over', async () => {
      const id = await signed(fixedTerm);
      const [o] = await decision(id);
      await edit(id, { picId: ids.obpic, renewal: 'none', noticeDays: null });
      const made = (await all(id)).filter((d) => d.type === 'renewal_decision');
      assert.deepEqual(made.map((d) => [d.id, d.status, d.picId]), [[o.id, 'cancelled', ids.pic]]);
      assert.deepEqual(await events(id, 'obligation_edited'), []);
    });

    test("a person's own Renewal decision stays with its PIC", async () => {
      const id = await signed(fixedTerm);
      const own = await add(id, { type: 'renewal_decision', title: 'Our own decision', dueOn: '2027-09-01', picId: ids.pic });
      await edit(id, { picId: ids.obpic });
      assert.deepEqual((await all(id)).filter((d) => d.type === 'renewal_decision').map((d) => [d.id === own, d.auto, d.picId]).sort(), [
        [false, true, ids.obpic],
        [true, false, ids.pic],
      ]);
    });
  });

  test('a Review and a Renewal decision are not taken for each other when the term changes', async () => {
    const id = await signed();
    await act(id, (await open(id))[0].id, 'done', { nextReviewOn: '2028-04-01' });
    // A Review was done in this term: the fixed period still gets its Renewal decision.
    await edit(id, { termKind: 'fixed', endOn: '2027-12-31', renewal: 'decision' });
    assert.deepEqual(await openBrief(id), [['Renewal decision', '2027-12-01', true]]);
    await edit(id, { termKind: 'open', reviewOn: '2028-04-01' });
    assert.deepEqual(await openBrief(id), [['Review', '2028-04-01', true]]);
  });

  test('done with a next review date', async () => {
    const id = await signed();
    const oid = (await open(id))[0].id;
    await act(id, oid, 'done', { nextReviewOn: '2028-04-01' });
    assert.equal(await reviewOn(id), '2028-04-01');
    const now = await open(id);
    assert.deepEqual(now.map((o) => [o.title, o.dueOn, o.auto, o.picId]), [['Review', '2028-04-01', true, ids.pic]]);
    assert.notEqual(now[0].id, oid, 'a new one');
    const changes = await events(id, 'edited');
    assert.deepEqual(changes.map((e) => [e.actorId, e.detail]), [[ids.handler, { previous: { reviewOn: '2027-04-01' }, next: { reviewOn: '2028-04-01' } }]]);
    // The same date again: a new Review, and no change of the contract to record.
    await act(id, now[0].id, 'waive', { nextReviewOn: '2028-04-01' });
    assert.deepEqual(await openBrief(id), [['Review', '2028-04-01', true]]);
    assert.equal((await edits(id)).length, 1);
  });

  test('done or waived without one', async () => {
    for (const what of ['done', 'waive'] as const) {
      const id = await signed();
      await act(id, (await open(id))[0].id, what);
      assert.equal(await reviewOn(id), null, what);
      assert.deepEqual(await openBrief(id), [], what);
      assert.deepEqual(await edits(id), [{ previous: { reviewOn: '2027-04-01' }, next: { reviewOn: null } }], what);
    }
  });

  test("the next review date must be after today, and only the contract's review has one", async () => {
    const id = await signed();
    const oid = (await open(id))[0].id;
    const payment = await add(id, { type: 'payment', title: 'Fee' });
    const otherReview = await add(id, { title: 'Security review', dueOn: '2027-02-01' });
    for (const [what, body] of [['done', { doneOn: '2026-11-09' }], ['waive', { reason: 'Agreed' }]] as const) {
      const path = (o: string) => `/contracts/${id}/obligations/${o}/${what}`;
      for (const nextReviewOn of ['2026-11-09', '2026-01-01', 'soon', 20280401]) await send(handler, 'POST', path(oid), { ...body, nextReviewOn }, 400, AFTER_TODAY);
      for (const o of [payment, otherReview]) await send(handler, 'POST', path(o), { ...body, nextReviewOn: '2028-04-01' }, 400, ONLY_REVIEW);
    }
    assert.equal((await open(id)).length, 3, 'nothing was closed');
    // A review on another date is an ordinary obligation: the Review date stays.
    await act(id, otherReview, 'done');
    assert.equal(await reviewOn(id), '2027-04-01');
    assert.deepEqual(await edits(id), []);
  });

  test('cancelling it clears the review date', async () => {
    const id = await signed();
    await act(id, (await open(id))[0].id, 'cancel');
    assert.equal(await reviewOn(id), null);
    assert.deepEqual(await openBrief(id), []);
    assert.deepEqual(await edits(id), [{ previous: { reviewOn: '2027-04-01' }, next: { reviewOn: null } }]);
  });

  test("cancelling a person's own review keeps the review date and its reminders", async () => {
    const id = await signed();
    const own = await add(id);
    assert.deepEqual(await openBrief(id), [['Our own review', '2027-04-01', false]]);
    await act(id, own, 'cancel');
    assert.equal(await reviewOn(id), '2027-04-01');
    assert.deepEqual(await openBrief(id), [['Review', '2027-04-01', true]], "Kainow's again");
    assert.deepEqual(await edits(id), []);
  });

  test("cancelling one of a person's two reviews on that date leaves the other as the contract's", async () => {
    const id = await signed();
    const first = await add(id);
    const second = await add(id, { title: 'Entered twice' });
    await act(id, second, 'cancel');
    assert.equal(await reviewOn(id), '2027-04-01');
    assert.deepEqual((await open(id)).map((o) => [o.id, o.auto]), [[first, false]], "the other one, and none of Kainow's");
    assert.deepEqual(await edits(id), []);
  });

  test("cancelling a person's own review on a date already past makes Kainow's due today", async () => {
    const id = await create({ startOn: '2025-04-01', reviewOn: '2026-10-01' });
    const own = await add(id, { dueOn: '2026-10-01' });
    await sign(id);
    await act(id, own, 'cancel');
    assert.equal(await reviewOn(id), '2026-10-01');
    assert.deepEqual(await openBrief(id), [['Review', '2026-11-09', true]]);
  });

  test("its due date, repeat and type can't be edited; its PIC and title can", async () => {
    const id = await signed();
    const oid = (await open(id))[0].id;
    const path = `/contracts/${id}/obligations/${oid}`;
    await send(handler, 'PATCH', path, { dueOn: '2027-05-01' }, 400, ON_CONTRACT);
    await send(handler, 'PATCH', path, { repeat: { rule: { every: 'year' } } }, 400, ON_CONTRACT);
    await send(handler, 'PATCH', path, { type: 'other' }, 400, "The type of a review made by Kainow can't be changed.");
    await send(handler, 'PATCH', path, { title: 'Yearly review', picId: ids.obpic, dueOn: '2027-04-01', repeat: null }, 200);
    assert.deepEqual((await open(id)).map((o) => [o.id, o.title, o.picId, o.dueOn]), [[oid, 'Yearly review', ids.obpic, '2027-04-01']]);
  });

  test("a person's own Review on that date counts", async () => {
    const id = await create();
    const own = await add(id);
    await sign(id);
    assert.deepEqual(await openBrief(id), [['Our own review', '2027-04-01', false]], 'no second one');
    await act(id, own, 'done', { nextReviewOn: '2028-04-01' });
    assert.equal(await reviewOn(id), '2028-04-01');
    assert.deepEqual(await openBrief(id), [['Review', '2028-04-01', true]]);

    // Added beside Kainow's: the person's counts, and Kainow's goes.
    const second = await add(id, { dueOn: '2028-04-01' });
    assert.deepEqual(await openBrief(id), [['Our own review', '2028-04-01', false]]);
    // Moved to another date, it no longer counts: Kainow makes the contract's again.
    await send(handler, 'PATCH', `/contracts/${id}/obligations/${second}`, { dueOn: '2028-01-01' }, 200);
    assert.deepEqual(await openBrief(id), [['Our own review', '2028-01-01', false], ['Review', '2028-04-01', true]]);
    await send(handler, 'PATCH', `/contracts/${id}/obligations/${second}`, { dueOn: '2028-04-01' }, 200);
    assert.deepEqual(await openBrief(id), [['Our own review', '2028-04-01', false]]);
    await act(id, second, 'waive');
    assert.equal(await reviewOn(id), null);
    assert.deepEqual(await openBrief(id), []);
    assert.deepEqual(await edits(id), [
      { previous: { reviewOn: '2027-04-01' }, next: { reviewOn: '2028-04-01' } },
      { previous: { reviewOn: '2028-04-01' }, next: { reviewOn: null } },
    ]);
  });

  test("a person's own repeating Review moves the Review date to its next occurrence", async () => {
    const id = await create();
    const own = await add(id, { repeat: { rule: { every: 'year' }, end: { count: 2 } } });
    await sign(id);
    const { nextId } = await act(id, own, 'done');
    assert.equal(await reviewOn(id), '2028-04-01');
    assert.deepEqual((await open(id)).map((o) => [o.id, o.dueOn, o.auto]), [[nextId, '2028-04-01', false]], 'no second obligation');
    assert.deepEqual(await edits(id), [{ previous: { reviewOn: '2027-04-01' }, next: { reviewOn: '2028-04-01' } }]);
    await act(id, nextId, 'done');
    assert.equal(await reviewOn(id), null, 'the repeat has ended');
    assert.deepEqual(await openBrief(id), []);

    // With a next date given, the Review date is that one; the person's repeat goes on as they set it.
    const given = await create();
    const yearly = await add(given, { repeat: { rule: { every: 'year' } } });
    await sign(given);
    await act(given, yearly, 'done', { nextReviewOn: '2028-06-01' });
    assert.equal(await reviewOn(given), '2028-06-01');
    assert.deepEqual(await openBrief(given), [['Our own review', '2028-04-01', false], ['Review', '2028-06-01', true]]);
  });

  test("terminating cancels it, and leaves a person's own", async () => {
    const id = await signed();
    await send(handler, 'POST', `/contracts/${id}/terminate`, { reason: 'Vendor stopped trading' }, 200);
    assert.deepEqual((await all(id)).map((o) => [o.status, o.reason]), [['cancelled', 'The contract was terminated']]);
    assert.deepEqual((await events(id, 'obligation_cancelled')).map((e) => e.actorId), [ids.handler]);

    const other = await create();
    const own = await add(other);
    await sign(other);
    await send(handler, 'POST', `/contracts/${other}/terminate`, { reason: 'Vendor stopped trading' }, 200);
    assert.deepEqual(await openBrief(other), [['Our own review', '2027-04-01', false]], 'still owed');
    await send(handler, 'POST', `/contracts/${other}/obligations/${own}/done`, { doneOn: '2026-11-09', nextReviewOn: '2028-04-01' }, 400, ONLY_REVIEW);
    await act(other, own, 'done');
    assert.deepEqual(await openBrief(other), []);
  });

  test('its PIC, who is no handler, sets the next review date when marking it done, and gains nothing else', async () => {
    const id = await signed();
    const oid = (await open(id))[0].id;
    await send(handler, 'PATCH', `/contracts/${id}/obligations/${oid}`, { picId: ids.obpic }, 200);
    const fee = await add(id, { type: 'payment', title: 'Fee', dueOn: '2027-05-01', picId: ids.obpic });

    const page = (await obPic.request('GET', `/contracts/${id}`)).body;
    assert.equal(page.access, 'summary');
    assert.deepEqual(page.obligations.map((o: { id: string; contractReview: boolean }) => [o.id, o.contractReview]), [[oid, true], [fee, false]], 'the page says which one offers it');

    await send(obPic, 'PATCH', `/contracts/${id}`, { reviewOn: '2028-04-01', reason: 'Later' }, 404);
    await send(obPic, 'PATCH', `/contracts/${id}/obligations/${oid}`, { title: 'Mine' }, 403);
    await send(obPic, 'POST', `/contracts/${id}/obligations/${oid}/waive`, { reason: 'x', nextReviewOn: '2028-04-01' }, 403);
    await send(obPic, 'POST', `/contracts/${id}/obligations/${oid}/cancel`, { reason: 'x' }, 403);
    await send(obPic, 'POST', `/contracts/${id}/obligations/${fee}/done`, { doneOn: '2026-11-09', nextReviewOn: '2028-04-01' }, 400, ONLY_REVIEW);

    const others = async () => (await t.pool.query(`SELECT to_jsonb(c) - 'review_on' - 'updated_at' AS row FROM contracts c WHERE id = $1`, [id])).rows[0].row;
    const before = await others();
    await act(id, oid, 'done', { nextReviewOn: '2028-04-01', reviewOn: '2030-01-01', title: 'Mine', termKind: 'fixed', picId: ids.obpic }, obPic);
    assert.equal(await reviewOn(id), '2028-04-01');
    assert.deepEqual(await others(), before, 'only the Review date changed');
    assert.deepEqual((await events(id, 'edited')).map((e) => [e.actorId, e.detail]), [[ids.obpic, { previous: { reviewOn: '2027-04-01' }, next: { reviewOn: '2028-04-01' } }]]);

    // The next Review is the contract PIC's: this person can neither see it nor act on it.
    const next = (await open(id)).find((o) => o.type === 'review');
    assert.equal(next.picId, ids.pic);
    assert.ok(!JSON.stringify((await obPic.request('GET', `/contracts/${id}`)).body).includes(next.id));
    await send(obPic, 'POST', `/contracts/${id}/obligations/${next.id}/done`, { doneOn: '2026-11-09', nextReviewOn: '2029-04-01' }, 404);
    assert.equal(await reviewOn(id), '2028-04-01');

    // The owner may too, as for any obligation, without being able to edit the contract.
    await act(id, next.id, 'done', { nextReviewOn: '2029-04-01' }, owner);
    assert.equal(await reviewOn(id), '2029-04-01');
    await send(owner, 'PATCH', `/contracts/${id}`, { reviewOn: '2030-04-01', reason: 'Later' }, 403);
  });

  test('marked done by two people at the same moment, it makes one next Review', async () => {
    const id = await signed();
    const oid = (await open(id))[0].id;
    const body = { doneOn: '2026-11-09', nextReviewOn: '2028-04-01' };
    const both = await Promise.all([handler, owner].map((who) => who.request('POST', `/contracts/${id}/obligations/${oid}/done`, body)));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual(await openBrief(id), [['Review', '2028-04-01', true]]);
  });
});
