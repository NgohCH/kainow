import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedUser } from '../testing/projects';

const ADMIN = '/admin/contracts';
const REASON = 'Give a reason for the change (up to 1,000 characters).';
const HANDLER_ONLY = 'Only a handler of this category can do this.';

// The test clock starts on 9 Nov 2026 (UTC+8).
describe('contracts, terms and obligations (D167)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let handler: Client;
  let reader: Client;
  let otherReader: Client;
  let stranger: Client;
  let partner: Client;
  let obPic: Client;
  let owner: Client;
  const ids: Record<string, string> = {};

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['handler', 'reader', 'other', 'stranger', 'owner', 'pic', 'obpic', 'gone']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.partner = await seedUser(t.pool, 'partner@partnerco.example');
    partner = await t.signIn('partner@partnerco.example'); // signed in first: an outside account gets no emailed code
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.partner]);
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [ids.gone]);
    ids.dept = await seedDepartment(t.pool, 'Legal');
    admin = await t.signIn('admin@example.org');
    handler = await t.signIn('handler@example.org');
    reader = await t.signIn('reader@example.org');
    otherReader = await t.signIn('other@example.org');
    stranger = await t.signIn('stranger@example.org');
    obPic = await t.signIn('obpic@example.org');
    owner = await t.signIn('owner@example.org');

    const ok = async (method: string, path: string, body: unknown) => {
      const r = await admin.request(method, path, body);
      assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await ok('PUT', `${ADMIN}/settings`, { settings: { enabled: true }, reason: 'Start' });
    ids.software = (await ok('POST', `${ADMIN}/categories`, { name: 'Software', financial: true, reason: 'Set up' })).id;
    ids.moa = (await ok('POST', `${ADMIN}/categories`, { name: 'MOA', financial: false, reason: 'Set up' })).id;
    ids.corporate = (await ok('POST', `${ADMIN}/categories`, { name: 'Corporate', financial: false, reason: 'Set up' })).id;
    const grp = async (name: string, member: string, scope: string, categoryId: string | null, level: string) => {
      const g = (await ok('POST', `${ADMIN}/groups`, { name, reason: 'Set up' })).id;
      await ok('POST', `${ADMIN}/groups/${g}/members`, { userId: member, reason: 'Set up' });
      await ok('POST', `${ADMIN}/groups/${g}/rights`, { scope, categoryId, level, reason: 'Set up' });
      return g;
    };
    ids.desk = await grp('Desk', ids.handler, 'category', ids.software, 'handle');
    await ok('POST', `${ADMIN}/groups/${ids.desk}/rights`, { scope: 'category', categoryId: ids.corporate, level: 'handle', reason: 'Set up' });
    await grp('Readers', ids.reader, 'category', ids.software, 'read');
    await grp('MOA readers', ids.other, 'category', ids.moa, 'read');
  });
  afterEach(async () => {
    await t?.close();
  });

  const draft = (over: Record<string, unknown> = {}) => ({
    title: 'Cloud ERP licence',
    categoryId: ids.software,
    counterparty: 'Vendor A',
    ownerId: ids.owner,
    picId: ids.pic,
    termKind: 'fixed',
    startOn: '2026-04-01',
    endOn: '2027-03-31',
    renewal: 'decision',
    noticeDays: 57,
    valueAmount: '120000.00',
    valueCurrency: 'MYR',
    ...over,
  });
  const create = async (over: Record<string, unknown> = {}) => {
    const r = await handler.request('POST', '/contracts', draft(over));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body as { id: string; number: string };
  };
  const contract = async (id: string) =>
    (await t.pool.query(`SELECT status, owner_id, term_no, end_on::text AS end_on, value_amount, signed_on::text AS signed_on, status_reason, closing_note FROM contracts WHERE id = $1`, [id])).rows[0];
  const events = async (id: string) => (await t.pool.query(`SELECT kind, reason, detail, actor_id FROM contract_events WHERE contract_id = $1 ORDER BY seq`, [id])).rows;
  const obligations = async (id: string) =>
    (await t.pool.query(
      `SELECT id, type, title, due_on::text AS due_on, status, auto, term_no, series_id, occurrence_no, pic_id, reason FROM contract_obligations WHERE contract_id = $1 ORDER BY created_at, occurrence_no, id`,
      [id],
    )).rows;
  const addObligation = async (cid: string, body: Record<string, unknown>, who: Client = handler) => {
    const r = await who.request('POST', `/contracts/${cid}/obligations`, body);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id as string;
  };

  test('create: a draft with number, no term yet and a created event; people, currency, category and reference rules', async () => {
    const c = await create();
    assert.equal(c.number, 'C-0001');
    const row = await contract(c.id);
    assert.equal(row.status, 'draft');
    assert.equal(row.term_no, 1);
    const terms = (await t.pool.query(`SELECT term_no, kind, start_on::text AS s, end_on::text AS e, value_amount FROM contract_terms WHERE contract_id = $1`, [c.id])).rows;
    assert.deepEqual(terms, [], 'a draft has no term rows');
    assert.deepEqual((await events(c.id)).map((e) => e.kind), ['created']);
    assert.equal((await create({ reference: 'LV-1' })).number, 'C-0002');

    const bad = async (over: Record<string, unknown>, status: number, message?: string) => {
      const r = await handler.request('POST', '/contracts', draft(over));
      assert.equal(r.status, status, `${JSON.stringify(over)} ${JSON.stringify(r.body)}`);
      if (message) assert.equal(r.body.message, message);
    };
    await bad({ ownerId: ids.partner }, 400, 'The owner must be an active user from the organisation.');
    await bad({ ownerId: ids.gone }, 400, 'The owner must be an active user from the organisation.');
    await bad({ picId: ids.partner }, 400, 'The PIC must be an active user from the organisation.');
    await bad({ valueCurrency: 'EUR' }, 400);
    await t.pool.query(`UPDATE resource_settings SET enabled_currencies = '{MYR}', default_currency = 'MYR'`);
    await bad({ valueCurrency: 'USD' }, 400);
    await bad({ reference: ' lv-1 ' }, 409, 'Another contract already has this reference.');
    await bad({ title: '' }, 400);
    await bad({ endOn: '2026-01-01' }, 400);
    await bad({ renewal: undefined }, 400);
    await bad({ departmentId: ids.dept }, 201);
    await bad({ categoryId: ids.moa }, 403, HANDLER_ONLY);

    assert.equal((await reader.request('POST', '/contracts', draft())).status, 403);
    assert.equal((await stranger.request('POST', '/contracts', draft())).status, 403);
    assert.equal((await partner.request('POST', '/contracts', draft())).status, 404);
    await admin.request('PATCH', `${ADMIN}/categories/${ids.corporate}`, { status: 'retired', reason: 'Old' });
    await bad({ categoryId: ids.corporate }, 400);
    // Handle is checked before the category (403 before 400): a retired category the handler can't handle is a 403.
    await admin.request('PATCH', `${ADMIN}/categories/${ids.moa}`, { status: 'retired', reason: 'Old' });
    await bad({ categoryId: ids.moa }, 403, HANDLER_ONLY);
    await bad({ categoryId: 'not-a-uuid' }, 403, HANDLER_ONLY);
    await bad({ categoryId: undefined }, 400, 'Choose an active category.');
  });

  test("text with a character that can't be saved is refused, naming the field", async () => {
    for (const bad of ['a\u0000b', 'a\uD800b']) {
      for (const [field, name] of [['title', 'Title'], ['notes', 'Notes']]) {
        const r = await handler.request('POST', '/contracts', draft({ [field]: bad }));
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal(r.body.message, `${name} holds a character that can't be saved. Type the text again.`);
      }
    }
  });

  test('a withdrawn draft no longer reserves its reference', async () => {
    const first = await create({ reference: 'LV-1' });
    assert.equal((await handler.request('POST', `/contracts/${first.id}/withdraw`, { reason: 'Entered twice' })).status, 200);
    const second = await handler.request('POST', '/contracts', draft({ reference: 'lv-1' }));
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.equal((await handler.request('GET', `/contracts/${first.id}`)).body.reference, 'LV-1', 'the withdrawn one still shows it');
    const third = await handler.request('POST', '/contracts', draft({ reference: 'LV-1' }));
    assert.deepEqual([third.status, third.body.message], [409, 'Another contract already has this reference.']);
  });

  test('mark signed with the date not known', async () => {
    const c = await create();
    const sign = (body: Record<string, unknown>) => handler.request('POST', `/contracts/${c.id}/sign`, body);
    const neither = await sign({});
    assert.deepEqual([neither.status, neither.body.message], [400, 'Give the date it was signed.']);
    const both = await sign({ signedOn: '2026-11-01', dateNotKnown: true });
    assert.deepEqual([both.status, both.body.message], [400, "Give the signing date, or say it isn't known, not both."]);
    const r = await sign({ dateNotKnown: true });
    assert.deepEqual([r.status, r.body.status], [200, 'active'], JSON.stringify(r.body));
    const row = await contract(c.id);
    assert.deepEqual([row.status, row.signed_on, row.term_no], ['active', null, 1]);
    const page = (await handler.request('GET', `/contracts/${c.id}`)).body;
    assert.equal(page.signedOn, null);
    assert.deepEqual(page.terms.map((x: { termNo: number; kind: string }) => [x.termNo, x.kind]), [[1, 'initial']], 'its term says it is signed');
    assert.deepEqual((await events(c.id)).find((e) => e.kind === 'signed')?.detail, { signedOn: null, previous: 'draft', next: 'active' });
  });

  test('a signing date not recorded can be added later, with a reason and never in the future', async () => {
    const c = await create();
    assert.equal((await handler.request('POST', `/contracts/${c.id}/sign`, { dateNotKnown: true })).status, 200);
    const edit = (body: Record<string, unknown>) => handler.request('PATCH', `/contracts/${c.id}`, body);
    const noReason = await edit({ signedOn: '2026-03-20' });
    assert.deepEqual([noReason.status, noReason.body.message], [400, REASON]);
    const future = await edit({ signedOn: '2026-11-10', reason: 'Found the signed copy' });
    assert.deepEqual([future.status, future.body.message], [400, "The signed date can't be in the future."]);
    assert.equal((await edit({ signedOn: '2026-03-20', reason: 'Found the signed copy' })).status, 200);
    assert.equal((await contract(c.id)).signed_on, '2026-03-20');
  });

  test('an upload is undone with who, when and why together, or not at all', async () => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO contract_uploads (id, file_name, contract_count, obligation_count, uploaded_by, uploaded_at) VALUES ($1, 'contracts.xlsx', 2, 3, $2, now())`,
      [id, ids.handler],
    );
    const undo = (by: string | null, reason: string | null) => t.pool.query(`UPDATE contract_uploads SET undone_at = now(), undone_by = $2, undo_reason = $3 WHERE id = $1`, [id, by, reason]);
    await assert.rejects(undo(ids.handler, null), /contract_uploads_undone_whole/);
    await assert.rejects(undo(null, 'Wrong file'), /contract_uploads_undone_whole/);
    assert.equal((await undo(ids.handler, 'Wrong file')).rowCount, 1);
  });

  test('edit: a draft changes freely; after signing, owner, PIC, dates and value need a reason and are recorded', async () => {
    const c = await create();
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { ownerId: ids.handler })).status, 200);
    assert.deepEqual((await events(c.id)).map((e) => e.kind), ['created'], 'draft edits are not recorded');
    const early = await handler.request('PATCH', `/contracts/${c.id}`, { signedOn: '2026-03-20' });
    assert.equal(early.status, 400);
    assert.equal(early.body.message, 'Use Mark signed to record the signing date.');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' })).status, 200);

    const noReason = await handler.request('PATCH', `/contracts/${c.id}`, { ownerId: ids.owner });
    assert.equal(noReason.status, 400);
    assert.equal(noReason.body.message, REASON);
    for (const change of [{ picId: ids.handler }, { endOn: '2027-06-30' }, { valueAmount: '1.00', valueCurrency: 'MYR' }]) {
      assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, change)).status, 400, JSON.stringify(change));
    }
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { title: 'Cloud ERP licence (2026)' })).status, 200, 'a title needs no reason');
    const r = await handler.request('PATCH', `/contracts/${c.id}`, { ownerId: ids.owner, reason: 'Owner back from leave' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await contract(c.id)).owner_id, ids.owner);
    const edits = (await events(c.id)).filter((e) => e.kind === 'edited');
    assert.equal(edits.length, 2);
    assert.deepEqual(edits[0].detail, { previous: { title: 'Cloud ERP licence' }, next: { title: 'Cloud ERP licence (2026)' } });
    assert.deepEqual(edits[1].detail, { previous: { ownerId: ids.handler }, next: { ownerId: ids.owner } });
    assert.equal(edits[1].reason, 'Owner back from leave');
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { title: 'Cloud ERP licence (2026)' })).status, 400, 'nothing to change');

    // Moving to another category needs Handle on both.
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { categoryId: ids.moa })).status, 403);
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { categoryId: ids.corporate })).status, 200);
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { categoryId: ids.software })).status, 200);
    // 403 before 400: a retired category the handler can't handle is refused as not theirs; one they handle as retired.
    await admin.request('PATCH', `${ADMIN}/categories/${ids.moa}`, { status: 'retired', reason: 'Old' });
    const moved = await handler.request('PATCH', `/contracts/${c.id}`, { categoryId: ids.moa });
    assert.deepEqual([moved.status, moved.body.message], [403, HANDLER_ONLY]);
    await admin.request('PATCH', `${ADMIN}/categories/${ids.corporate}`, { status: 'retired', reason: 'Old' });
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { categoryId: ids.corporate })).status, 400);
  });

  test('edit: the open Renewal decision follows a new end date or notice period, and goes when no longer needed', async () => {
    const c = await create();
    assert.equal((await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' })).status, 200);
    const decisions = async () => (await obligations(c.id)).filter((o) => o.type === 'renewal_decision').map((o) => ({ due_on: o.due_on, status: o.status }));
    assert.deepEqual(await decisions(), [{ due_on: '2027-02-02', status: 'open' }]);

    const later = await handler.request('PATCH', `/contracts/${c.id}`, { endOn: '2027-06-30', reason: 'Extended by letter' });
    assert.equal(later.status, 200, JSON.stringify(later.body));
    assert.deepEqual(await decisions(), [{ due_on: '2027-05-04', status: 'open' }], 'the notice deadline of the new end date');
    const moved = (await events(c.id)).filter((e) => e.kind === 'obligation_edited');
    assert.equal(moved.length, 1);
    assert.deepEqual(moved[0].detail, { previous: { dueOn: '2027-02-02' }, next: { dueOn: '2027-05-04' }, auto: true });
    assert.equal(moved[0].reason, 'Extended by letter');
    assert.equal(moved[0].actor_id, ids.handler);

    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { noticeDays: null })).status, 200);
    assert.deepEqual(await decisions(), [{ due_on: '2027-05-31', status: 'open' }], '30 days before the end without a notice period');

    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { renewal: 'none' })).status, 200);
    assert.deepEqual(await decisions(), [{ due_on: '2027-05-31', status: 'cancelled' }], 'no renewal to decide any more');
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { renewal: 'decision' })).status, 200);
    assert.deepEqual(await decisions(), [{ due_on: '2027-05-31', status: 'cancelled' }, { due_on: '2027-05-31', status: 'open' }], 'needed again: a new one');
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { title: 'Cloud ERP licence (renamed)' })).status, 200);
    assert.equal((await decisions()).filter((d) => d.status === 'open').length, 1, 'other edits leave it alone');
  });

  test('sign: active with the Kainow renewal decision; conditional waits; a past one-off makes none', async () => {
    const c = await create();
    assert.equal((await handler.request('POST', `/contracts/${c.id}/sign`, {})).status, 400, 'the signed date is required');
    await handler.request('PATCH', `/contracts/${c.id}`, { valueAmount: '125000.00', valueCurrency: 'MYR' });
    const r = await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const terms = (await t.pool.query(`SELECT term_no, kind, start_on::text AS s, end_on::text AS e, value_amount FROM contract_terms WHERE contract_id = $1`, [c.id])).rows;
    assert.deepEqual(terms, [{ term_no: 1, kind: 'initial', s: '2026-04-01', e: '2027-03-31', value_amount: '125000.00' }], 'term 1 from the values at signing');
    assert.equal((await contract(c.id)).status, 'active');
    assert.equal((await contract(c.id)).signed_on, '2026-03-20');
    const obs = await obligations(c.id);
    assert.equal(obs.length, 1);
    assert.equal(obs[0].type, 'renewal_decision');
    assert.equal(obs[0].auto, true);
    assert.equal(obs[0].term_no, 1);
    assert.equal(obs[0].due_on, '2027-02-02');
    assert.equal(obs[0].pic_id, ids.pic);
    assert.ok((await events(c.id)).some((e) => e.kind === 'signed'));
    assert.equal((await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' })).status, 409, 'only a draft is signed');

    const cond = await create({ conditional: true, renewal: 'none', noticeDays: null });
    const none = await handler.request('POST', `/contracts/${cond.id}/sign`, { signedOn: '2026-03-20' });
    assert.equal(none.status, 400, 'a conditional contract needs its conditions first');
    assert.equal(none.body.message, 'Add the conditions before marking it signed.');
    await addObligation(cond.id, { type: 'condition', title: 'Board approval', dueOn: '2026-12-01' });
    assert.equal((await handler.request('POST', `/contracts/${cond.id}/sign`, { signedOn: '2026-03-20' })).body.status, 'pending_conditions');
    assert.equal((await contract(cond.id)).status, 'pending_conditions');
    assert.equal((await obligations(cond.id)).filter((o) => o.type === 'renewal_decision').length, 0, 'no renewal decision without "by decision" or a notice period');

    // Late signing: a renewal decision already past is due today.
    const late = await create({ startOn: '2025-12-02', endOn: '2026-12-01' });
    await handler.request('POST', `/contracts/${late.id}/sign`, { signedOn: '2026-03-20' });
    assert.equal((await obligations(late.id))[0].due_on, '2026-11-09');

    const auto = await create({ renewal: 'auto', noticeDays: null });
    await handler.request('POST', `/contracts/${auto.id}/sign`, { signedOn: '2026-03-20' });
    assert.equal((await obligations(auto.id)).length, 0);
    const decision = await create({ noticeDays: null });
    await handler.request('POST', `/contracts/${decision.id}/sign`, { signedOn: '2026-03-20' });
    assert.equal((await obligations(decision.id))[0].due_on, '2027-03-01', '30 days before the end');
  });

  test('conditions all met before signing: signing makes it Active at once and tells the owner', async () => {
    const c = await create({ conditional: true, renewal: 'none', noticeDays: null });
    const a = await addObligation(c.id, { type: 'condition', title: 'Board approval', dueOn: '2026-11-30' });
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations/${a}/done`, { doneOn: '2026-11-08' })).status, 200);
    assert.equal((await contract(c.id)).status, 'draft');
    const r = await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-11-09' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.status, 'active');
    assert.equal((await contract(c.id)).status, 'active');
    assert.deepEqual((await events(c.id)).map((e) => e.kind).filter((k) => k === 'signed' || k === 'conditions_met'), ['signed', 'conditions_met']);
    const notes = (await t.pool.query(`SELECT user_id, summary FROM notifications WHERE kind = 'contract_reminder'`)).rows;
    assert.deepEqual(notes, [{ user_id: ids.owner, summary: 'C-0001 Cloud ERP licence: conditions met, now Active' }]);
  });

  test('terminating a pending contract cancels its open conditions and renewal decision', async () => {
    const c = await create({ conditional: true });
    const a = await addObligation(c.id, { type: 'condition', title: 'Board approval', dueOn: '2026-11-30' });
    const p = await addObligation(c.id, { type: 'payment', title: 'Deposit', dueOn: '2026-11-30' });
    await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-11-01' });
    assert.equal((await handler.request('POST', `/contracts/${c.id}/terminate`, { reason: 'Board said no' })).status, 200);
    const obs = await obligations(c.id);
    assert.equal(obs.find((o) => o.id === a).status, 'cancelled');
    assert.equal(obs.find((o) => o.id === a).reason, 'The contract was terminated');
    assert.equal(obs.find((o) => o.type === 'renewal_decision').status, 'cancelled');
    assert.equal(obs.find((o) => o.id === p).status, 'open', 'other obligations stay owed');
    assert.equal((await contract(c.id)).status, 'terminated');
  });

  test('editing a repeating obligation lists only what changed; an edit that changes nothing is refused', async () => {
    const c = await create();
    await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' });
    const ob = await addObligation(c.id, { type: 'payment', title: 'Licence fee', dueOn: '2026-11-30', repeat: { rule: { every: 'month', day: 15 }, end: { count: 12 } } });
    const r = await handler.request('PATCH', `/contracts/${c.id}/obligations/${ob}`, { title: 'Monthly licence fee' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const edited = (await events(c.id)).filter((e) => e.kind === 'obligation_edited');
    assert.deepEqual(edited.map((e) => e.detail), [{ previous: { title: 'Licence fee' }, next: { title: 'Monthly licence fee' } }]);
    const same = await handler.request('PATCH', `/contracts/${c.id}/obligations/${ob}`, { title: 'Monthly licence fee', repeat: { end: { count: 12 }, rule: { day: 15, every: 'month' } } });
    assert.equal(same.status, 400);
    assert.equal(same.body.message, 'Nothing to change.');

    const auto = (await obligations(c.id)).find((o) => o.auto);
    const typed = await handler.request('PATCH', `/contracts/${c.id}/obligations/${auto.id}`, { type: 'review' });
    assert.equal(typed.status, 400);
    assert.equal(typed.body.message, "The type of a renewal decision made by Kainow can't be changed.");
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}/obligations/${auto.id}`, { dueOn: '2027-01-15' })).status, 200, 'its date can change');
  });

  test('conditions: the last condition done makes the contract Active and tells the owner', async () => {
    const c = await create({ conditional: true });
    const a = await addObligation(c.id, { type: 'condition', title: 'Board approval', dueOn: '2026-11-30' });
    const b = await addObligation(c.id, { type: 'condition', title: 'Stamp the agreement', dueOn: '2026-12-15' });
    await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-11-01' });
    assert.equal((await contract(c.id)).status, 'pending_conditions');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations/${a}/done`, { doneOn: '2026-11-08' })).status, 200);
    assert.equal((await contract(c.id)).status, 'pending_conditions');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations/${b}/waive`, { reason: 'Not needed after all' })).status, 200);
    assert.equal((await contract(c.id)).status, 'active');
    assert.ok((await events(c.id)).some((e) => e.kind === 'conditions_met'));
    const notes = (await t.pool.query(`SELECT user_id, kind, urgent, summary, link, project_id, email_off FROM notifications WHERE kind = 'contract_reminder'`)).rows;
    assert.deepEqual(notes, [
      { user_id: ids.owner, kind: 'contract_reminder', urgent: false, summary: 'C-0001 Cloud ERP licence: conditions met, now Active', link: `#/contracts/${c.id}`, project_id: null, email_off: true },
    ]);
    const plain = await create({ conditional: false });
    const res = await handler.request('POST', `/contracts/${plain.id}/obligations`, { type: 'condition', title: 'X', dueOn: '2026-12-01' });
    assert.equal(res.status, 400, 'only a conditional contract has conditions');
  });

  test('a repeating obligation makes exactly one next open occurrence, until its end', async () => {
    const c = await create();
    await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' });
    const first = await addObligation(c.id, { type: 'payment', title: 'Licence fee', dueOn: '2026-11-30', amount: '10000.00', currency: 'MYR', repeat: { rule: { every: 'month', day: 'last' }, end: { count: 2 } } });
    const r = await handler.request('POST', `/contracts/${c.id}/obligations/${first}/done`, { doneOn: '2026-11-09', note: 'Paid', evidenceRef: 'PV-1' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let fees = (await obligations(c.id)).filter((o) => o.title === 'Licence fee');
    assert.equal(fees.length, 2);
    const open = fees.filter((o) => o.status === 'open');
    assert.equal(open.length, 1);
    assert.equal(open[0].due_on, '2026-12-31');
    assert.equal(open[0].occurrence_no, 2);
    assert.equal(open[0].series_id, first);
    assert.ok((await events(c.id)).some((e) => e.kind === 'obligation_repeated'));
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations/${first}/done`, { doneOn: '2026-11-09' })).status, 409, 'done only once');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations/${open[0].id}/waive`, { reason: 'Credit note' })).status, 200);
    fees = (await obligations(c.id)).filter((o) => o.title === 'Licence fee');
    assert.equal(fees.length, 2, 'the count end is reached');
    assert.equal(fees.filter((o) => o.status === 'open').length, 0);

    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations`, { type: 'other', title: 'X', dueOn: '2026-12-01', amount: '1.00', currency: 'MYR' })).status, 400, 'only payments and stamp duty have amounts');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations`, { type: 'payment', title: 'X', dueOn: '2026-12-01', repeat: { rule: { every: 'day' } } })).status, 400);
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations`, { type: 'payment', title: 'X', dueOn: '2026-12-01', picId: ids.partner })).status, 400);
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations/${first}/done`, { doneOn: '2026-12-01' })).status, 409);
  });

  test('obligations: edit and cancel by handlers; the obligation PIC and the owner may mark done but not edit', async () => {
    const c = await create();
    await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' });
    const ob = await addObligation(c.id, { type: 'stamp_duty', title: 'Stamp duty', dueOn: '2026-12-09', picId: ids.obpic });
    assert.equal((await obPic.request('PATCH', `/contracts/${c.id}/obligations/${ob}`, { title: 'Mine now' })).status, 403);
    assert.equal((await obPic.request('POST', `/contracts/${c.id}/obligations/${ob}/cancel`, { reason: 'x' })).status, 403);
    assert.equal((await reader.request('POST', `/contracts/${c.id}/obligations/${ob}/done`, { doneOn: '2026-11-09' })).status, 403);
    assert.equal((await obPic.request('POST', `/contracts/${c.id}/obligations/${ob}/done`, { doneOn: '2026-12-01' })).status, 400, 'not in the future');
    assert.equal((await obPic.request('POST', `/contracts/${c.id}/obligations/${ob}/done`, { doneOn: '2026-11-09' })).status, 200);

    const other = await addObligation(c.id, { type: 'deliverable', title: 'Go-live report', dueOn: '2026-12-20' });
    assert.equal((await obPic.request('POST', `/contracts/${c.id}/obligations/${other}/done`, { doneOn: '2026-11-09' })).status, 404, "another person's obligation is not theirs to see");
    assert.equal((await owner.request('PATCH', `/contracts/${c.id}/obligations/${other}`, { title: 'X' })).status, 403);
    const e = await handler.request('PATCH', `/contracts/${c.id}/obligations/${other}`, { dueOn: '2026-12-22', picId: ids.obpic });
    assert.equal(e.status, 200, JSON.stringify(e.body));
    const edited = (await events(c.id)).find((x) => x.kind === 'obligation_edited');
    assert.deepEqual(edited.detail, { previous: { dueOn: '2026-12-20', picId: ids.pic }, next: { dueOn: '2026-12-22', picId: ids.obpic } });
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations/${other}/cancel`, {})).status, 400, 'cancelling needs a reason');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/obligations/${other}/cancel`, { reason: 'Dropped' })).status, 200);
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}/obligations/${other}`, { title: 'X' })).status, 409, 'only an open obligation');

    const third = await addObligation(c.id, { type: 'other', title: 'Audit', dueOn: '2026-12-30' });
    assert.equal((await owner.request('POST', `/contracts/${c.id}/obligations/${third}/done`, { doneOn: '2026-11-09' })).status, 200, 'the owner may mark done');
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}/obligations/${uuidv7()}`, { title: 'X' })).status, 404);
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}/obligations/nope`, { title: 'X' })).status, 404);
  });

  test('renew keeps the number, adds a term and replaces the renewal decision', async () => {
    const c = await create();
    await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' });
    const [old] = await obligations(c.id);
    assert.equal((await handler.request('POST', `/contracts/${c.id}/renew`, { endOn: '2028-03-31' })).status, 400, 'a reason is required');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/renew`, { endOn: '2027-03-31', reason: 'Renewed' })).status, 400, 'the new end is after the current end');
    const r = await handler.request('POST', `/contracts/${c.id}/renew`, { endOn: '2028-03-31', valueAmount: '130000.00', valueCurrency: 'MYR', documentRef: 'LV-2027-002', reason: 'Renewed for a year' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const row = await contract(c.id);
    assert.equal(row.term_no, 2);
    assert.equal(row.status, 'active');
    assert.equal(row.end_on, '2028-03-31');
    assert.equal(row.value_amount, '130000.00');
    assert.equal((await t.pool.query(`SELECT number FROM contracts WHERE id = $1`, [c.id])).rows[0].number, 1);
    const terms = (await t.pool.query(`SELECT term_no, kind, start_on::text AS s, end_on::text AS e, reason FROM contract_terms WHERE contract_id = $1 ORDER BY term_no`, [c.id])).rows;
    assert.deepEqual(terms[1], { term_no: 2, kind: 'renewal', s: '2027-04-01', e: '2028-03-31', reason: 'Renewed for a year' });
    const obs = await obligations(c.id);
    assert.equal(obs.find((o) => o.id === old.id).status, 'cancelled');
    assert.equal(obs.find((o) => o.id === old.id).reason, 'Replaced by the renewal');
    const fresh = obs.filter((o) => o.status === 'open');
    assert.equal(fresh.length, 1);
    assert.equal(fresh[0].term_no, 2);
    assert.equal(fresh[0].due_on, '2028-02-03');
    assert.ok((await events(c.id)).some((e) => e.kind === 'renewed' && e.reason === 'Renewed for a year'));

    const open = await create({ termKind: 'open', endOn: null, renewal: null, noticeDays: null });
    await handler.request('POST', `/contracts/${open.id}/sign`, { signedOn: '2026-03-20' });
    assert.equal((await handler.request('POST', `/contracts/${open.id}/renew`, { endOn: '2028-03-31', reason: 'x' })).status, 409, 'only a fixed period renews');
  });

  test('terminate, close and withdraw: each from its own statuses, with a reason', async () => {
    const c = await create();
    await handler.request('POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' });
    assert.equal((await handler.request('POST', `/contracts/${c.id}/close`, { reason: 'Done' })).status, 409, 'an active contract is not closed');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/withdraw`, { reason: 'x' })).status, 409, 'only a draft is withdrawn');
    assert.equal((await handler.request('POST', `/contracts/${c.id}/terminate`, {})).status, 400);
    assert.equal((await handler.request('POST', `/contracts/${c.id}/terminate`, { reason: 'Vendor stopped trading' })).status, 200);
    assert.equal((await contract(c.id)).status, 'terminated');
    const close = await handler.request('POST', `/contracts/${c.id}/close`, { reason: 'Settled', closingNote: 'All invoices paid.' });
    assert.equal(close.status, 200, JSON.stringify(close.body));
    const row = await contract(c.id);
    assert.equal(row.status, 'closed');
    assert.equal(row.closing_note, 'All invoices paid.');
    assert.equal((await handler.request('PATCH', `/contracts/${c.id}`, { title: 'X' })).status, 409, 'a closed contract is not edited');
    const kinds = (await events(c.id)).map((e) => e.kind);
    assert.deepEqual(kinds.slice(-2), ['terminated', 'closed']);

    const d = await create();
    assert.equal((await handler.request('POST', `/contracts/${d.id}/withdraw`, { reason: 'Did not go ahead' })).status, 200);
    assert.equal((await contract(d.id)).status, 'withdrawn');

    const past = await create({ termKind: 'one_off', startOn: '2026-11-01', endOn: null, renewal: null, noticeDays: null });
    await handler.request('POST', `/contracts/${past.id}/sign`, { signedOn: '2026-11-01' });
    assert.equal((await handler.request('POST', `/contracts/${past.id}/close`, { reason: 'Delivered' })).status, 200, 'a past one-off is closed');
    const future = await create({ termKind: 'one_off', startOn: '2026-12-01', endOn: null, renewal: null, noticeDays: null });
    await handler.request('POST', `/contracts/${future.id}/sign`, { signedOn: '2026-11-01' });
    assert.equal((await handler.request('POST', `/contracts/${future.id}/close`, { reason: 'Delivered' })).status, 409);
  });

  test('refusals: Read holders get 403, readers of another category and strangers 404, partners 404, malformed ids 404', async () => {
    const c = await create();
    const ob = await addObligation(c.id, { type: 'other', title: 'Audit', dueOn: '2026-12-30' });
    const writes: Array<[string, string, unknown]> = [
      ['PATCH', `/contracts/${c.id}`, { title: 'X' }],
      ['POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' }],
      ['POST', `/contracts/${c.id}/renew`, { endOn: '2028-03-31', reason: 'x' }],
      ['POST', `/contracts/${c.id}/terminate`, { reason: 'x' }],
      ['POST', `/contracts/${c.id}/close`, { reason: 'x' }],
      ['POST', `/contracts/${c.id}/withdraw`, { reason: 'x' }],
      ['POST', `/contracts/${c.id}/obligations`, { type: 'other', title: 'X', dueOn: '2026-12-30' }],
      ['PATCH', `/contracts/${c.id}/obligations/${ob}`, { title: 'X' }],
      ['POST', `/contracts/${c.id}/obligations/${ob}/cancel`, { reason: 'x' }],
      ['POST', `/contracts/${c.id}/obligations/${ob}/done`, { doneOn: '2026-11-09' }],
      ['POST', `/contracts/${c.id}/obligations/${ob}/waive`, { reason: 'x' }],
    ];
    for (const [m, p, b] of writes) {
      const r = await reader.request(m, p, b);
      assert.equal(r.status, 403, `reader ${m} ${p}`);
      if (!p.endsWith('/done')) assert.equal(r.body.message, HANDLER_ONLY);
      for (const who of [otherReader, stranger, partner]) {
        const x = await who.request(m, p, b);
        assert.equal(x.status, 404, `${m} ${p}`);
        assert.equal(x.body.message, 'Not found.');
      }
    }
    // Refusals come before the body is looked at.
    assert.equal((await reader.request('PATCH', `/contracts/${c.id}`, { title: '' })).status, 403);
    assert.equal((await stranger.request('PATCH', `/contracts/${c.id}`, { title: '' })).status, 404);
    const missing = await handler.request('PATCH', `/contracts/${uuidv7()}`, { title: 'X' });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.message, 'Not found.');
    for (const p of ['/contracts/nope', '/contracts/me', '/contracts/12345']) assert.equal((await handler.request('PATCH', p, { title: 'X' })).status, 404, p);
    assert.equal((await handler.request('POST', `/contracts/nope/sign`, { signedOn: '2026-03-20' })).status, 404);
    // The owner sees the contract in full but does not handle it.
    assert.equal((await owner.request('PATCH', `/contracts/${c.id}`, { title: 'X' })).status, 403);
    assert.equal((await t.pool.query(`SELECT title FROM contracts WHERE id = $1`, [c.id])).rows[0].title, 'Cloud ERP licence');
  });

  test('register Off: every route answers 404', async () => {
    const c = await create();
    const ob = await addObligation(c.id, { type: 'other', title: 'Audit', dueOn: '2026-12-30' });
    assert.equal((await admin.request('PUT', `${ADMIN}/settings`, { settings: { enabled: false }, reason: 'Pause' })).status, 200);
    const routes: Array<[string, string, unknown]> = [
      ['POST', '/contracts', draft()],
      ['PATCH', `/contracts/${c.id}`, { title: 'X' }],
      ['POST', `/contracts/${c.id}/sign`, { signedOn: '2026-03-20' }],
      ['POST', `/contracts/${c.id}/renew`, { endOn: '2028-03-31', reason: 'x' }],
      ['POST', `/contracts/${c.id}/terminate`, { reason: 'x' }],
      ['POST', `/contracts/${c.id}/close`, { reason: 'x' }],
      ['POST', `/contracts/${c.id}/withdraw`, { reason: 'x' }],
      ['POST', `/contracts/${c.id}/obligations`, { type: 'other', title: 'X', dueOn: '2026-12-30' }],
      ['PATCH', `/contracts/${c.id}/obligations/${ob}`, { title: 'X' }],
      ['POST', `/contracts/${c.id}/obligations/${ob}/cancel`, { reason: 'x' }],
      ['POST', `/contracts/${c.id}/obligations/${ob}/done`, { doneOn: '2026-11-09' }],
      ['POST', `/contracts/${c.id}/obligations/${ob}/waive`, { reason: 'x' }],
    ];
    for (const [m, p, b] of routes) assert.equal((await handler.request(m, p, b)).status, 404, `${m} ${p}`);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM contracts`)).rows[0].n, 1);
  });
});
