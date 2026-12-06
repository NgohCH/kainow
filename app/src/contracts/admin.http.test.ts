import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser } from '../testing/projects';

const BASE = '/admin/contracts';

describe('contract register Administrator (C133-C137, D168)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let plain: Client;
  const ids: Record<string, string> = {};

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['ann', 'bob', 'plain', 'gone', 'partner']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.partner]);
    admin = await t.signIn('admin@example.org');
    plain = await t.signIn('plain@example.org');
  });
  afterEach(async () => {
    await t?.close();
  });

  const on = async () => assert.equal((await admin.request('PUT', `${BASE}/settings`, { settings: { enabled: true }, reason: 'Start' })).status, 200);
  const events = async () => (await t.pool.query(`SELECT kind, reason, previous, next FROM contract_admin_events ORDER BY seq`)).rows;
  const audits = async (like = 'contract%') => (await t.pool.query(`SELECT action, detail FROM audit_events WHERE action LIKE $1 ORDER BY id`, [like])).rows;
  const category = async (name = 'Software', financial = false) => (await admin.request('POST', `${BASE}/categories`, { name, financial, reason: 'Set up' })).body.id as string;
  const group = async (name = 'Legal') => (await admin.request('POST', `${BASE}/groups`, { name, reason: 'Set up' })).body.id as string;

  test('non-admin is refused everywhere; anonymous is 401', async () => {
    assert.equal((await plain.request('GET', `${BASE}/settings`)).status, 403);
    assert.equal((await plain.request('PUT', `${BASE}/settings`, { settings: { enabled: true }, reason: 'x' })).status, 403);
    assert.equal((await plain.request('GET', BASE)).status, 403);
    assert.equal((await plain.request('POST', `${BASE}/groups`, { name: 'G', reason: 'x' })).status, 403);
    assert.equal((await t.anonymous('GET', BASE)).status, 401);
  });

  test('settings work while Off; the rest answers 404', async () => {
    const r = await admin.request('GET', `${BASE}/settings`);
    assert.equal(r.status, 200);
    assert.equal(r.body.settings.enabled, false);
    assert.deepEqual(r.body.defaults.obligationDays, [30, 7, 1]);
    assert.deepEqual(r.body.openCounts, { contracts: 0, obligations: 0 });
    assert.equal((await admin.request('GET', BASE)).status, 404);
    assert.equal((await admin.request('POST', `${BASE}/categories`, { name: 'A', financial: false, reason: 'x' })).status, 404);
    assert.equal((await admin.request('POST', `${BASE}/groups`, { name: 'A', reason: 'x' })).status, 404);
  });

  test('turning On and Off needs a reason and is recorded with previous and next', async () => {
    for (const reason of [undefined, '', '   ', 'x'.repeat(1001)]) {
      assert.equal((await admin.request('PUT', `${BASE}/settings`, { settings: { enabled: true }, reason })).status, 400);
    }
    const r = await admin.request('PUT', `${BASE}/settings`, { settings: { enabled: true, expiringDays: 60 }, reason: '  Go  ' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.settings.enabled, true);
    assert.equal(r.body.settings.expiringDays, 60);
    const ev = await events();
    assert.equal(ev.length, 1);
    assert.equal(ev[0].kind, 'settings_changed');
    assert.equal(ev[0].reason, 'Go');
    assert.equal(ev[0].previous.enabled, false);
    assert.equal(ev[0].next.expiringDays, 60);
    const a = await audits('contract_settings.changed');
    assert.equal(a.length, 1);
    assert.deepEqual(a[0].detail.fields, ['enabled', 'expiringDays']);
    assert.ok(!JSON.stringify(a[0].detail).includes('Go'));
    assert.equal((await admin.request('GET', BASE)).status, 200);
    assert.equal((await admin.request('PUT', `${BASE}/settings`, { settings: { enabled: false }, reason: 'Pause' })).status, 200);
    assert.equal((await admin.request('GET', BASE)).status, 404);
    assert.equal((await events()).length, 2);
  });

  test('equal settings and bad values are 400 and write nothing', async () => {
    const same = await admin.request('PUT', `${BASE}/settings`, { settings: { enabled: false }, reason: 'Same' });
    assert.equal(same.status, 400);
    assert.equal(same.body.message, 'Nothing to change.');
    for (const settings of [{ obligationDays: [] }, { obligationDays: [1, 1] }, { noticeDays: [400] }, { expiringDays: 3 }, { overdueHandlerDays: 61 }, { enabled: 'yes' }]) {
      assert.equal((await admin.request('PUT', `${BASE}/settings`, { settings, reason: 'Bad' })).status, 400, JSON.stringify(settings));
    }
    assert.equal((await events()).length, 0);
    assert.equal((await audits()).length, 0);
  });

  test('openCounts counts open contracts and their open obligations only', async () => {
    await on();
    const cat = await category();
    const mk = async (status: string) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO contracts (id, number, title, category_id, counterparty, owner_id, pic_id, term_kind, start_on, status, created_by, created_at, updated_at)
         VALUES ($1, nextval('contract_number_seq'), 'T', $2, 'Vendor A', $3, $3, 'open', '2026-01-01', $4, $3, now(), now())`,
        [id, cat, ids.ann, status],
      );
      for (const st of ['open', 'done']) {
        await t.pool.query(
          `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, series_id, status, created_at) VALUES ($1, $2, 'other', 'O', '2027-01-01', $3, $4, $5, now())`,
          [uuidv7(), id, ids.ann, uuidv7(), st],
        );
      }
    };
    for (const s of ['draft', 'pending_conditions', 'active', 'expired', 'terminated', 'closed', 'withdrawn']) await mk(s);
    const r = await admin.request('GET', `${BASE}/settings`);
    assert.deepEqual(r.body.openCounts, { contracts: 4, obligations: 4 });
  });

  test('categories: create, duplicate, financial flip, retire, restore, each with reason, event and audit', async () => {
    await on();
    const before = (await events()).length;
    const id = await category('Software', false);
    assert.equal((await admin.request('POST', `${BASE}/categories`, { name: ' software ', financial: true, reason: 'Dup' })).status, 409);
    assert.equal((await admin.request('POST', `${BASE}/categories`, { name: 'X', financial: true })).status, 400);
    assert.equal((await admin.request('POST', `${BASE}/categories`, { name: '', financial: true, reason: 'x' })).status, 400);
    assert.equal((await admin.request('PATCH', `${BASE}/categories/${id}`, { financial: true, reason: 'Treat as money' })).status, 200);
    assert.equal((await admin.request('PATCH', `${BASE}/categories/${id}`, { financial: true, reason: 'Again' })).status, 400);
    assert.equal((await admin.request('PATCH', `${BASE}/categories/${id}`, { status: 'retired', reason: 'No longer used' })).status, 200);
    const again = await admin.request('POST', `${BASE}/categories`, { name: 'Software', financial: false, reason: 'New one' });
    assert.equal(again.status, 201, 'a retired name can be used again');
    assert.equal((await admin.request('PATCH', `${BASE}/categories/${id}`, { status: 'active', reason: 'Restore' })).status, 409);
    assert.equal((await admin.request('PATCH', `${BASE}/categories/${again.body.id}`, { name: 'Software (new)', reason: 'Rename' })).status, 200);
    const restored = await admin.request('PATCH', `${BASE}/categories/${id}`, { status: 'active', reason: 'Restore' });
    assert.equal(restored.status, 200, JSON.stringify(restored.body));
    assert.equal((await admin.request('PATCH', `${BASE}/categories/${uuidv7()}`, { name: 'Z', reason: 'x' })).status, 404);
    assert.equal((await admin.request('PATCH', `${BASE}/categories/nope`, { name: 'Z', reason: 'x' })).status, 404);

    const ev = (await events()).slice(before);
    assert.deepEqual(ev.map((e) => e.kind), ['category_created', 'category_changed', 'category_changed', 'category_created', 'category_changed', 'category_changed']);
    assert.equal(ev[1].reason, 'Treat as money');
    assert.equal(ev[1].previous.financial, false);
    assert.equal(ev[1].next.financial, true);
    assert.equal(ev[2].next.status, 'retired');
    assert.equal((await audits('contract_category.%')).length, 6);

    const o = await admin.request('GET', BASE);
    assert.equal(o.body.categories.length, 2);
    assert.equal(o.body.categories.find((c: { id: string }) => c.id === id).status, 'active');
  });

  test('groups: create, duplicate, rename; members: outside, not active, duplicate, remove; disabled listed', async () => {
    await on();
    const g = await group('Legal');
    assert.equal((await admin.request('POST', `${BASE}/groups`, { name: 'legal', reason: 'Dup' })).status, 409);
    assert.equal((await admin.request('PATCH', `${BASE}/groups/${g}`, { name: 'Legal team', reason: 'Rename' })).status, 200);
    assert.equal((await admin.request('PATCH', `${BASE}/groups/${g}`, { name: 'Legal team', reason: 'Same' })).status, 400);

    const add = (userId: string, reason: unknown = 'Needs access') => admin.request('POST', `${BASE}/groups/${g}/members`, { userId, reason });
    const outside = await add(ids.partner);
    assert.equal(outside.status, 400);
    assert.equal(outside.body.message, "External partners can't hold contract access.");
    await t.pool.query(`UPDATE users SET status = 'invited' WHERE id = $1`, [ids.bob]);
    const inactive = await add(ids.bob);
    assert.equal(inactive.status, 400);
    assert.equal(inactive.body.message, 'Only active users from the organisation can hold contract access.');
    assert.equal((await add(uuidv7())).status, 400);
    assert.equal((await add(ids.ann, '')).status, 400);
    assert.equal((await add(ids.ann)).status, 201);
    assert.equal((await add(ids.ann)).status, 409);
    assert.equal((await add(ids.gone)).status, 201);
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [ids.gone]);

    const o = await admin.request('GET', BASE);
    const members = o.body.groups[0].members;
    assert.equal(members.length, 2);
    assert.equal(members.find((m: { userId: string }) => m.userId === ids.gone).accountDisabled, true);
    assert.equal(members.find((m: { userId: string }) => m.userId === ids.ann).accountDisabled, false);

    const rm = await admin.request('POST', `${BASE}/groups/${g}/members/${ids.ann}/remove`, { reason: 'Moved' });
    assert.equal(rm.status, 200);
    assert.equal((await admin.request('POST', `${BASE}/groups/${g}/members/${ids.ann}/remove`, { reason: 'Again' })).status, 404);
    assert.equal((await admin.request('POST', `${BASE}/groups/${g}/members/${ids.ann}/remove`, {})).status, 400);
    assert.equal((await add(ids.ann)).status, 201, 'a removed member can be added again');
    const row = (await t.pool.query(`SELECT count(*)::int AS n, count(removed_at)::int AS gone FROM contract_group_members WHERE user_id = $1`, [ids.ann])).rows[0];
    assert.deepEqual(row, { n: 2, gone: 1 });
    assert.equal((await audits('contract_group.member_%')).length, 4);
  });

  test('rights: validation, replace on the same scope, remove', async () => {
    await on();
    const g = await group();
    const cat = await category('Leases', false);
    const add = (b: Record<string, unknown>) => admin.request('POST', `${BASE}/groups/${g}/rights`, { reason: 'Grant', ...b });
    assert.equal((await add({ scope: 'bogus', level: 'read' })).status, 400);
    assert.equal((await add({ scope: 'all', level: 'owner' })).status, 400);
    assert.equal((await add({ scope: 'category', level: 'read' })).status, 400);
    assert.equal((await add({ scope: 'category', categoryId: uuidv7(), level: 'read' })).status, 400);
    assert.equal((await add({ scope: 'all', categoryId: cat, level: 'read' })).status, 400);
    assert.equal((await add({ scope: 'all', level: 'read', reason: '' })).status, 400);
    assert.equal((await events()).length, 3, 'only on + category + group');
    const first = await add({ scope: 'category', categoryId: cat, level: 'read' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal((await add({ scope: 'category', categoryId: cat, level: 'read' })).status, 409);
    const before = (await events()).length;
    const second = await add({ scope: 'category', categoryId: cat, level: 'handle' });
    assert.equal(second.status, 201);
    const ev = (await events()).slice(before);
    assert.equal(ev.length, 1, 'a replace is one event');
    assert.equal(ev[0].previous.level, 'read');
    assert.equal(ev[0].next.level, 'handle');
    const live = (await t.pool.query(`SELECT id, level FROM contract_group_rights WHERE removed_at IS NULL`)).rows;
    assert.deepEqual(live, [{ id: second.body.id, level: 'handle' }]);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM contract_group_rights`)).rows[0].n, 2);
    assert.equal((await add({ scope: 'financial', level: 'read' })).status, 201);
    assert.equal((await add({ scope: 'all', level: 'read' })).status, 201);

    const o = await admin.request('GET', BASE);
    assert.equal(o.body.groups[0].rights.length, 3);
    const rm = await admin.request('POST', `${BASE}/groups/${g}/rights/${second.body.id}/remove`, { reason: 'No longer' });
    assert.equal(rm.status, 200);
    assert.equal((await admin.request('POST', `${BASE}/groups/${g}/rights/${second.body.id}/remove`, { reason: 'Again' })).status, 404);
    assert.equal((await admin.request('POST', `${BASE}/groups/${g}/rights/${uuidv7()}/remove`, { reason: 'x' })).status, 404);
    assert.equal((await admin.request('POST', `${BASE}/groups/${g}/rights/${second.body.id}/remove`, {})).status, 400);
    const o2 = await admin.request('GET', BASE);
    assert.equal(o2.body.groups[0].rights.length, 2);
  });

  test('every change makes exactly one admin event and one audit row, and the history lists them with the actor', async () => {
    await on();
    const cat = await category('Software', true);
    await admin.request('PATCH', `${BASE}/categories/${cat}`, { name: 'Software and SaaS', reason: 'Rename' });
    const g = await group();
    await admin.request('PATCH', `${BASE}/groups/${g}`, { name: 'Legal team', reason: 'Rename' });
    await admin.request('POST', `${BASE}/groups/${g}/members`, { userId: ids.ann, reason: 'Add' });
    const right = await admin.request('POST', `${BASE}/groups/${g}/rights`, { scope: 'financial', level: 'read', reason: 'Grant' });
    await admin.request('POST', `${BASE}/groups/${g}/rights/${right.body.id}/remove`, { reason: 'Revoke' });
    await admin.request('POST', `${BASE}/groups/${g}/members/${ids.ann}/remove`, { reason: 'Remove' });

    const kinds = (await events()).map((e) => e.kind);
    assert.deepEqual(kinds, [
      'settings_changed', 'category_created', 'category_changed', 'group_created', 'group_changed', 'member_added', 'right_added', 'right_removed', 'member_removed',
    ]);
    const actions = (await audits()).map((a) => a.action).sort();
    assert.deepEqual(actions, [
      'contract_category.changed', 'contract_category.created', 'contract_group.changed', 'contract_group.created', 'contract_group.member_added',
      'contract_group.member_removed', 'contract_group.right_added', 'contract_group.right_removed', 'contract_settings.changed',
    ]);
    for (const a of await audits()) assert.ok(!/Revoke|Grant|Rename/.test(JSON.stringify(a.detail)), 'no reasons in the audit detail');

    const h = (await admin.request('GET', BASE)).body.history;
    assert.equal(h.length, 9);
    assert.equal(h[0].kind, 'member_removed', 'newest first');
    assert.equal(h[0].actor, 'admin');
    assert.equal(h[0].reason, 'Remove');
  });

  test('a failed change leaves no event and no audit row', async () => {
    await on();
    const n = (await events()).length;
    const a = (await audits()).length;
    await admin.request('POST', `${BASE}/categories`, { name: 'Dup', financial: false, reason: 'ok' });
    await admin.request('POST', `${BASE}/categories`, { name: 'Dup', financial: false, reason: 'dup' });
    assert.equal((await events()).length, n + 1);
    assert.equal((await audits()).length, a + 1);
  });
  test('malformed ids never 500: path ids 404, body ids 400', async () => {
    await on();
    const g = await group();
    const bad = 'x'.repeat(36);
    const dashes = '-'.repeat(36);
    for (const id of [bad, dashes, 'not-a-uuid']) {
      assert.equal((await admin.request('PATCH', `${BASE}/categories/${id}`, { name: 'Z', reason: 'x' })).status, 404);
      assert.equal((await admin.request('PATCH', `${BASE}/groups/${id}`, { name: 'Z', reason: 'x' })).status, 404);
      assert.equal((await admin.request('POST', `${BASE}/groups/${id}/members`, { userId: ids.ann, reason: 'x' })).status, 404);
      assert.equal((await admin.request('POST', `${BASE}/groups/${g}/members/${id}/remove`, { reason: 'x' })).status, 404);
      assert.equal((await admin.request('POST', `${BASE}/groups/${g}/rights/${id}/remove`, { reason: 'x' })).status, 404);
      assert.equal((await admin.request('POST', `${BASE}/groups/${g}/members`, { userId: id, reason: 'x' })).status, 400);
      assert.equal((await admin.request('POST', `${BASE}/groups/${g}/rights`, { scope: 'category', categoryId: id, level: 'read', reason: 'x' })).status, 400);
    }
  });

  test('while Off, every route but settings is 404 before the body is looked at', async () => {
    const g = uuidv7();
    const nobody = { reason: '' };
    for (const [m, u] of [
      ['POST', `${BASE}/categories`], ['PATCH', `${BASE}/categories/${g}`], ['POST', `${BASE}/groups`], ['PATCH', `${BASE}/groups/${g}`],
      ['POST', `${BASE}/groups/${g}/members`], ['POST', `${BASE}/groups/${g}/members/${g}/remove`],
      ['POST', `${BASE}/groups/${g}/rights`], ['POST', `${BASE}/groups/${g}/rights/${g}/remove`],
    ] as const) assert.equal((await admin.request(m, u, nobody)).status, 404, `${m} ${u}`);
  });

  test('a retired category cannot take a new right until restored', async () => {
    await on();
    const g = await group();
    const cat = await category('Leases');
    await admin.request('PATCH', `${BASE}/categories/${cat}`, { status: 'retired', reason: 'Old' });
    const r = await admin.request('POST', `${BASE}/groups/${g}/rights`, { scope: 'category', categoryId: cat, level: 'read', reason: 'Grant' });
    assert.equal(r.status, 400);
    assert.equal(r.body.message, 'That category is retired. Restore it first.');
    await admin.request('PATCH', `${BASE}/categories/${cat}`, { status: 'active', reason: 'Back' });
    assert.equal((await admin.request('POST', `${BASE}/groups/${g}/rights`, { scope: 'category', categoryId: cat, level: 'read', reason: 'Grant' })).status, 201);
  });
});
