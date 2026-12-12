import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { stillRelevant } from '../email/relevance';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';

const ADMIN = '/admin/contracts';
const REASON = 'Give a reason for the change (up to 1,000 characters).';
const HANDLER_ONLY = 'Only a handler of this category can do this.';
const ALREADY = 'This project already has a contract or a request.';
const SETTINGS_REFUSAL = "Only the Project Manager or a Deputy can change the project's contract management, and not while the project is Deferred or Closed.";
/** Keys that must never reach a project's Contract section, at any depth (design §2 anti-goal, §12, §22.1). */
const SECRET_KEYS = ['value', 'valueAmount', 'valueCurrency', 'amount', 'currency', 'notes', 'documentRef', 'reference', 'terms', 'noticeDays'];
const SUMMARY_KEYS = ['canOpen', 'category', 'counterparty', 'endOn', 'id', 'nextObligation', 'number', 'oneOff', 'owner', 'pic', 'relation', 'startOn', 'status', 'title'];

function keysOf(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) keysOf(x, out);
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      keysOf(x, out);
    }
  }
  return out;
}

// The test clock starts on 9 Nov 2026 (UTC+8).
describe("a project's contract: setting, section, links and requests (D169)", { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  const contract: Record<string, string> = {};

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    const people = ['handler', 'reader', 'owner', 'pic', 'pm', 'deputy', 'sponsor', 'member', 'stranger'];
    for (const p of people) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.partner = await seedUser(t.pool, 'partner@partnerco.example');
    c.partner = await t.signIn('partner@partnerco.example'); // signed in first: an outside account gets no emailed code
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.partner]);
    c.admin = await t.signIn('admin@example.org');
    for (const p of people) c[p] = await t.signIn(`${p}@example.org`);
    ids.dept = await seedDepartment(t.pool, 'Legal Affairs');
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.org', $2, now())`, [uuidv7(), ids.admin]);

    const ok = async (method: string, path: string, body: unknown) => {
      const r = await c.admin.request(method, path, body);
      assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await ok('PUT', `${ADMIN}/settings`, { settings: { enabled: true }, reason: 'Start' });
    ids.moa = (await ok('POST', `${ADMIN}/categories`, { name: 'MOA & MOU', financial: false, reason: 'Set up' })).id;
    ids.software = (await ok('POST', `${ADMIN}/categories`, { name: 'Software licences', financial: true, reason: 'Set up' })).id;
    const grp = async (name: string, member: string, scope: string, categoryId: string | null, level: string) => {
      const g = (await ok('POST', `${ADMIN}/groups`, { name, reason: 'Set up' })).id;
      await ok('POST', `${ADMIN}/groups/${g}/members`, { userId: member, reason: 'Set up' });
      await ok('POST', `${ADMIN}/groups/${g}/rights`, { scope, categoryId, level, reason: 'Set up' });
      return g as string;
    };
    await grp('MOA desk', ids.handler, 'category', ids.moa, 'handle');
    await grp('Legal', ids.reader, 'all', null, 'read');

    const at = '2026-11-01T00:00:00Z';
    const insert = async (f: { title: string; category: string; reference: string | null; status?: string }) => {
      const id = uuidv7();
      const n = (await t.pool.query(`SELECT nextval('contract_number_seq')::int AS n`)).rows[0].n;
      await t.pool.query(
        `INSERT INTO contracts (id, number, reference, title, category_id, counterparty, owner_id, pic_id, term_kind, start_on, end_on, signed_on, renewal,
                                notice_days, value_amount, value_currency, document_ref, notes, status, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'University X', $6, $7, 'fixed', '2026-01-01', '2027-09-30', '2026-01-01', 'decision', 60, 98765.00, 'MYR',
                 'Vault shelf 9', 'Secret side letter', $8, $9, $10, $10)`,
        [id, n, f.reference, f.title, f.category, ids.owner, ids.pic, f.status ?? 'active', ids.handler, at],
      );
      return id;
    };
    contract.M = await insert({ title: 'MOU University X', category: ids.moa, reference: 'MOU-2026-07' }); // C-0001
    contract.S = await insert({ title: 'Cloud ERP licence', category: ids.software, reference: 'LV-1' }); // C-0002
    await t.pool.query(
      `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, amount, currency, series_id, created_by, created_at)
       VALUES ($1, $2, 'payment', 'Annual fee', '2026-12-15', $3, 4321.00, 'MYR', $1, $4, $5)`,
      [uuidv7(), contract.M, ids.pic, ids.handler, at],
    );

    const team = [
      { userId: ids.pm, role: 'pm' as const },
      { userId: ids.deputy, role: 'deputy_pm' as const },
      { userId: ids.sponsor, role: 'owner' as const },
      { userId: ids.member, role: 'member' as const },
      { userId: ids.reader, role: 'member' as const },
      { userId: ids.partner, role: 'member' as const },
    ];
    ids.project = await seedProject(t.pool, { status: 'active', name: 'Kestrel upgrade', departmentId: ids.dept, members: team });
    ids.other = await seedProject(t.pool, { status: 'active', name: 'Harbour survey', departmentId: ids.dept, members: team });
  });
  afterEach(async () => {
    await t?.close();
  });

  const get = async (who: string, project = ids.project) => {
    const r = await c[who].request('GET', `/projects/${project}/contract`);
    assert.equal(r.status, 200, `${who}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const setRequired = (who: string, required: boolean, reason: unknown = 'Contract work starts', project = ids.project) =>
    c[who].request('PUT', `/projects/${project}/contract/settings`, { required, reason });
  const link = (who: string, key: string, project = ids.project, relation = 'delivers') =>
    c[who].request('POST', `/contracts/${contract[key]}/links`, { projectId: project, relation });
  // A minute apart, as people do: requests, notices and history are ordered by time.
  const request = (who: string, reference: string, project = ids.project, relation = 'delivers') => {
    t.clock.advanceSeconds(60);
    return c[who].request('POST', `/projects/${project}/contract/requests`, { reference, relation });
  };
  const changes = async (project = ids.project) =>
    (await t.pool.query(`SELECT actor_id AS "actorId", reason, previous, next FROM project_contract_changes WHERE project_id = $1 ORDER BY at, id`, [project])).rows;
  const notices = async (userId: string) => (await t.pool.query(`SELECT summary, link FROM notifications WHERE user_id = $1 ORDER BY created_at, id`, [userId])).rows;
  const events = async (key: string) => (await t.pool.query(`SELECT kind, actor_id AS "actorId", reason, detail FROM contract_events WHERE contract_id = $1 ORDER BY seq`, [contract[key]])).rows;

  test('the setting starts Not required; the PM or a Deputy sets it, with a reason, recorded', async () => {
    assert.deepEqual(await get('member'), { required: false, mayEdit: false, mayUnlink: false, mayLink: false, section: null, request: null });
    assert.deepEqual(await get('pm'), { required: false, mayEdit: true, mayUnlink: false, mayLink: false, section: null, request: null });
    assert.equal((await get('deputy')).mayEdit, true);

    const noReason = await setRequired('pm', true, '');
    assert.equal(noReason.status, 400);
    assert.equal(noReason.body.message, REASON);
    for (const who of ['member', 'sponsor']) {
      const r = await setRequired(who, true);
      assert.equal(r.status, 403, who);
      assert.equal(r.body.message, SETTINGS_REFUSAL);
    }
    assert.equal((await setRequired('stranger', true)).status, 404);
    assert.equal((await setRequired('pm', true)).status, 200);
    assert.equal((await get('member')).required, true);
    assert.equal((await setRequired('deputy', true)).status, 400, 'nothing to change');
    assert.equal((await setRequired('deputy', false, 'Not needed after all')).status, 200);
    assert.deepEqual(await changes(), [
      { actorId: ids.pm, reason: 'Contract work starts', previous: { required: false }, next: { required: true } },
      { actorId: ids.deputy, reason: 'Not needed after all', previous: { required: true }, next: { required: false } },
    ]);
    // Not while Deferred or Closed.
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [ids.project]);
    assert.equal((await setRequired('pm', true)).status, 403);
    assert.equal((await get('pm')).mayEdit, false);
  });

  test('a handler links from the contract page: the project becomes Required, with history; Not required hides the section and keeps the link', async () => {
    const r = await link('handler', 'M');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(await changes(), [{ actorId: ids.handler, reason: 'Linked to C-0001', previous: { required: false }, next: { required: true } }]);
    assert.deepEqual((await events('M')).map((e) => [e.kind, e.actorId, e.detail.projectId, e.detail.relation]), [['linked', ids.handler, ids.project, 'delivers']]);

    const seen = await get('member');
    assert.equal(seen.required, true);
    assert.equal(seen.section.inherited, false);
    assert.deepEqual(seen.section.contract, {
      id: contract.M, number: 'C-0001', title: 'MOU University X', category: { id: ids.moa, name: 'MOA & MOU' }, counterparty: 'University X',
      relation: 'delivers', status: 'active', startOn: '2026-01-01', oneOff: false, endOn: '2027-09-30', owner: { id: ids.owner, name: 'owner' }, pic: { id: ids.pic, name: 'pic' },
      nextObligation: { title: 'Annual fee', dueOn: '2026-12-15' }, canOpen: false,
    });
    assert.equal((await get('reader')).section.contract.canOpen, true, 'a Read holder on the project gets the link through');

    // A second link on the same project, and a link by a non-handler.
    assert.equal((await link('handler', 'M')).status, 409);
    assert.equal((await link('reader', 'M', ids.other)).status, 403);
    assert.equal((await link('reader', 'M', ids.other)).body.message, HANDLER_ONLY);
    assert.equal((await link('member', 'M', ids.other)).status, 404);
    assert.equal((await link('handler', 'S', ids.other)).status, 404, 'a contract the handler cannot see');

    assert.equal((await setRequired('pm', false, 'Handled elsewhere')).status, 200);
    assert.deepEqual(await get('member'), { required: false, mayEdit: false, mayUnlink: false, mayLink: false, section: null, request: null });
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM contract_project_links WHERE project_id = $1 AND unlinked_at IS NULL`, [ids.project])).rows[0].n, 1);
    assert.equal((await setRequired('pm', true, 'Back on')).status, 200);
    assert.equal((await get('member')).section.contract.id, contract.M, 'the kept link reappears');
  });

  test('project summary has no secret keys', async () => {
    assert.equal((await link('handler', 'M')).status, 201);
    for (const who of ['member', 'pm', 'reader']) {
      const body = await get(who);
      const keys = keysOf(body);
      for (const k of SECRET_KEYS) assert.ok(!keys.has(k), `${who}: has the key "${k}"`);
      const text = JSON.stringify(body);
      for (const secret of ['98765', '4321', 'Vault shelf', 'Secret side letter', 'MOU-2026-07', 'MYR']) assert.ok(!text.includes(secret), `${who}: shows "${secret}"`);
      assert.deepEqual(Object.keys(body.section.contract).sort(), SUMMARY_KEYS);
    }
    await t.pool.query(`UPDATE contracts SET term_kind = 'one_off', end_on = NULL, renewal = NULL, notice_days = NULL WHERE id = $1`, [contract.M]);
    assert.equal((await get('member')).section.contract.oneOff, true, 'a one-off says so, for the label of its date');
  });

  test('an external partner on the project gets 404 everywhere', async () => {
    assert.equal((await link('handler', 'M')).status, 201);
    assert.equal((await c.partner.request('GET', `/projects/${ids.project}/contract`)).status, 404);
    assert.equal((await setRequired('partner', false)).status, 404);
    assert.equal((await request('partner', 'C-0001', ids.other)).status, 404);
    assert.equal((await c.partner.request('POST', `/projects/${ids.project}/contract/unlink`, { reason: 'x' })).status, 404);
    for (const p of ['/contracts/lookups', '/contracts/link-targets', '/contracts/handled']) assert.equal((await c.partner.request('GET', p)).status, 404, p);
  });

  test('request gives nothing away: unknown and known references answer the same', async () => {
    const unknown = await request('pm', 'NOPE-404', ids.project);
    const known = await request('pm', 'C-0001', ids.other, 'prerequisite');
    assert.equal(unknown.status, 202);
    assert.equal(known.status, unknown.status);
    assert.equal(JSON.stringify(unknown.body), JSON.stringify(known.body));
    assert.deepEqual(unknown.body, { status: 'requested' });
    // Also by reference, any case, and by digits; and a contract the requester can't see.
    const third = await seedProject(t.pool, { status: 'active', name: 'Third', departmentId: ids.dept, members: [{ userId: ids.pm, role: 'pm' }] });
    const fourth = await seedProject(t.pool, { status: 'active', name: 'Fourth', departmentId: ids.dept, members: [{ userId: ids.pm, role: 'pm' }] });
    assert.deepEqual((await request('pm', 'mou-2026-07', third)).body, { status: 'requested' });
    assert.deepEqual((await request('pm', '2', fourth)).body, { status: 'requested' });
    const matched = (await t.pool.query(`SELECT project_id AS p, contract_id AS k FROM contract_link_requests ORDER BY requested_at, id`)).rows;
    assert.deepEqual(matched.map((m) => m.k), [null, contract.M, contract.M, contract.S]);

    // The handlers are told of a matched request only; nobody of an unmatched one.
    const toHandler = await notices(ids.handler);
    assert.deepEqual(toHandler, [
      { summary: 'Link requested: Harbour survey asks to link C-0001 MOU University X', link: `#/contracts/${contract.M}` },
      { summary: 'Link requested: Third asks to link C-0001 MOU University X', link: `#/contracts/${contract.M}` },
    ]);
    const mail = await t.outbox('handler@example.org');
    assert.equal(mail.length, 2);
    assert.match(mail[0].subject, /Link requested: Harbour survey asks to link C-0001 MOU University X/);
    assert.ok(mail[0].text_body.includes(`#/contracts/${contract.M}`));
    assert.deepEqual((await events('M')).map((e) => [e.kind, e.actorId]), [['link_requested', ids.pm], ['link_requested', ids.pm]]);

    // Only one at a time; only the PM or a Deputy.
    const again = await request('deputy', 'C-0002', ids.project);
    assert.equal(again.status, 409);
    assert.equal(again.body.message, ALREADY);
    assert.equal((await request('member', 'C-0002', ids.project)).status, 403);
    assert.equal((await request('pm', '', ids.project)).status, 400);

    // The project shows "Link requested".
    const shown = await get('member', ids.other);
    assert.equal(shown.request.reference, 'C-0001');
    assert.equal(shown.request.relation, 'prerequisite');
    assert.equal(shown.request.notFoundYet, false);
  });

  test('a handler confirms a request (linked) or declines it (the requester is told, without the reason)', async () => {
    await request('pm', 'C-0001', ids.project);
    await request('deputy', 'MOU-2026-07', ids.other, 'prerequisite');
    const rid = async (project: string) => (await t.pool.query(`SELECT id FROM contract_link_requests WHERE project_id = $1`, [project])).rows[0].id as string;
    const r1 = await rid(ids.project);
    const r2 = await rid(ids.other);
    assert.equal((await c.reader.request('POST', `/contracts/link-requests/${r1}/confirm`, {})).status, 403);
    assert.equal((await c.member.request('POST', `/contracts/link-requests/${r1}/confirm`, {})).status, 404);
    const ok = await c.handler.request('POST', `/contracts/link-requests/${r1}/confirm`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await get('member')).section.contract.id, contract.M);
    assert.deepEqual(await changes(), [{ actorId: ids.handler, reason: 'Linked to C-0001', previous: { required: false }, next: { required: true } }]);
    assert.equal((await c.handler.request('POST', `/contracts/link-requests/${r1}/confirm`, {})).status, 409, 'no longer open');

    assert.equal((await c.handler.request('POST', `/contracts/link-requests/${r2}/decline`, { reason: '' })).status, 400);
    const no = await c.handler.request('POST', `/contracts/link-requests/${r2}/decline`, { reason: 'Wrong contract for this project' });
    assert.equal(no.status, 200, JSON.stringify(no.body));
    assert.deepEqual(await notices(ids.deputy), [{ summary: 'Your request to link a contract to Harbour survey was declined.', link: `#/projects/${ids.other}` }]);
    const stored = (await t.pool.query(`SELECT status, reason, decided_by AS "by" FROM contract_link_requests WHERE id = $1`, [r2])).rows[0];
    assert.deepEqual(stored, { status: 'declined', reason: 'Wrong contract for this project', by: ids.handler });
    assert.deepEqual((await get('pm', ids.other)).request, null);
    assert.deepEqual((await events('M')).map((e) => e.kind), ['link_requested', 'link_requested', 'link_confirmed', 'linked', 'link_declined']);
    // A declined request never blocks a new one.
    assert.equal((await request('pm', 'C-0001', ids.other)).status, 202);
  });

  test('the PM or a Deputy withdraws a request', async () => {
    await request('pm', 'NOPE', ids.project);
    const rid = (await t.pool.query(`SELECT id FROM contract_link_requests WHERE project_id = $1`, [ids.project])).rows[0].id as string;
    assert.equal((await c.member.request('POST', `/projects/${ids.project}/contract/requests/${rid}/withdraw`, {})).status, 403);
    assert.equal((await c.pm.request('POST', `/projects/${ids.other}/contract/requests/${rid}/withdraw`, {})).status, 404, 'another project');
    const r = await c.deputy.request('POST', `/projects/${ids.project}/contract/requests/${rid}/withdraw`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await t.pool.query(`SELECT status FROM contract_link_requests WHERE id = $1`, [rid])).rows[0].status, 'withdrawn');
    assert.equal((await get('pm')).request, null);
    assert.equal((await c.deputy.request('POST', `/projects/${ids.project}/contract/requests/${rid}/withdraw`, {})).status, 409);
  });

  test('after 30 days an unmatched request shows "not found yet"; a matched one never does', async () => {
    await request('pm', 'NOPE', ids.project);
    await request('pm', 'C-0001', ids.other);
    assert.equal((await get('pm')).request.notFoundYet, false);
    await t.pool.query(`UPDATE contract_link_requests SET requested_at = requested_at - interval '31 days'`);
    assert.equal((await get('pm')).request.notFoundYet, true);
    assert.equal((await get('pm', ids.other)).request.notFoundYet, false);
  });

  test('the PM or a handler unlinks, with a reason', async () => {
    assert.equal((await link('handler', 'M')).status, 201);
    assert.equal((await c.member.request('POST', `/projects/${ids.project}/contract/unlink`, { reason: 'x' })).status, 403);
    assert.equal((await c.stranger.request('POST', `/projects/${ids.project}/contract/unlink`, { reason: 'x' })).status, 404);
    assert.equal((await c.pm.request('POST', `/projects/${ids.project}/contract/unlink`, { reason: '' })).status, 400);
    assert.equal((await c.pm.request('POST', `/projects/${ids.project}/contract/unlink`, { reason: 'Linked by mistake' })).status, 200);
    assert.equal((await get('member')).section, null);
    assert.equal((await c.pm.request('POST', `/projects/${ids.project}/contract/unlink`, { reason: 'Again' })).status, 409);
    // A handler who is not on the project.
    assert.equal((await link('handler', 'M', ids.other)).status, 201);
    assert.equal((await c.handler.request('POST', `/projects/${ids.other}/contract/unlink`, { reason: 'Contract ended' })).status, 200);
    assert.deepEqual((await events('M')).map((e) => [e.kind, e.reason]), [['linked', null], ['unlinked', 'Linked by mistake'], ['linked', null], ['unlinked', 'Contract ended']]);
  });

  test('a new project and a new sub-project: the setting at creation, the parent as default, the parent contract inherited', async () => {
    const made = await c.pm.request('POST', '/projects', { name: 'Audit preparation 2027', purpose: 'p', owningDepartmentId: ids.dept, isParent: true, contract: { required: true } });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const parent = made.body.project.id as string;
    assert.equal((await get('pm', parent)).required, true);
    assert.deepEqual(await changes(parent), [{ actorId: ids.pm, reason: null, previous: null, next: { required: true } }]);
    const plain = await c.pm.request('POST', '/projects', { name: 'Plain project', purpose: 'p', owningDepartmentId: ids.dept });
    assert.equal((await get('pm', plain.body.project.id)).required, false);
    assert.equal((await c.pm.request('POST', '/projects', { name: 'Bad', purpose: 'p', owningDepartmentId: ids.dept, contract: { required: 'yes' } })).status, 400);

    assert.equal((await link('handler', 'M', parent)).status, 201, 'a Draft project is in the picker (D189)');
    await t.pool.query(`UPDATE projects SET status = 'active' WHERE id = $1`, [parent]);
    const sub = await c.pm.request('POST', `/projects/${parent}/sub-projects`, { name: 'Finance department' });
    assert.equal(sub.status, 201, JSON.stringify(sub.body));
    const seen = await get('pm', sub.body.id);
    assert.equal(seen.required, true, "the parent's setting is the default");
    assert.equal(seen.section.inherited, true);
    assert.equal(seen.section.contract.id, contract.M);
    assert.deepEqual(await changes(sub.body.id), [{ actorId: ids.pm, reason: null, previous: null, next: { required: true } }]);

    assert.equal((await setRequired('pm', false, 'Not for this department', sub.body.id)).status, 200);
    assert.equal((await get('pm', sub.body.id)).section, null, 'Not required hides it, even with a parent contract');

    // Its own link wins over the parent's.
    assert.equal((await setRequired('pm', true, 'Back on', sub.body.id)).status, 200);
    await t.pool.query(`UPDATE contract_group_rights SET scope = 'all', category_id = NULL WHERE level = 'handle'`);
    await t.pool.query(`UPDATE projects SET status = 'planned' WHERE id = $1`, [sub.body.id]); // a new sub-project is a Draft
    assert.equal((await link('handler', 'S', sub.body.id, 'prerequisite')).status, 201);
    const own = await get('pm', sub.body.id);
    assert.deepEqual([own.section.inherited, own.section.contract.id, own.section.contract.relation], [false, contract.S, 'prerequisite']);
  });

  test('closing a prerequisite project tells the contract owner', async () => {
    assert.equal((await link('handler', 'M', ids.project, 'prerequisite')).status, 201);
    assert.equal((await link('handler', 'M', ids.other, 'delivers')).status, 201);
    for (const p of [ids.project, ids.other]) {
      const r = await c.sponsor.request('POST', `/projects/${p}/transition`, { to: 'closed', reason: 'Done', outcome: 'delivered', objectivesMet: true });
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    assert.deepEqual(await notices(ids.owner), [{ summary: 'Project Kestrel upgrade, a prerequisite for C-0001, is closed.', link: `#/contracts/${contract.M}` }]);
  });

  test('handler pickers and the lookups', async () => {
    const targets = await c.handler.request('GET', '/contracts/link-targets');
    assert.equal(targets.status, 200);
    assert.deepEqual(targets.body, [{ id: ids.other, name: 'Harbour survey' }, { id: ids.project, name: 'Kestrel upgrade' }]);
    assert.equal((await c.reader.request('GET', '/contracts/link-targets')).status, 403);
    assert.deepEqual((await c.handler.request('GET', '/contracts/handled')).body, [{ id: contract.M, number: 'C-0001', title: 'MOU University X' }]);
    assert.deepEqual((await c.member.request('GET', '/contracts/handled')).body, []);

    const mine = await c.handler.request('GET', '/contracts/lookups');
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body.categories, [{ id: ids.moa, name: 'MOA & MOU', financial: false }]);
    const people = mine.body.people.map((p: { name: string }) => p.name);
    assert.ok(people.includes('handler') && people.includes('member'));
    assert.ok(!people.includes('partner'), 'no external partner');
    assert.deepEqual(mine.body.departments.map((d: { name: string }) => d.name).includes('Legal Affairs'), true);
    assert.ok(Array.isArray(mine.body.currencies) && mine.body.currencies.includes('MYR'));
    const empty = { categories: [], people: [], departments: [], currencies: [] };
    assert.deepEqual((await c.reader.request('GET', '/contracts/lookups')).body, empty, 'a Read holder handles nothing, so gets no lists');
    assert.deepEqual((await c.member.request('GET', '/contracts/lookups')).body, empty);
  });

  test('register Off: every route answers 404', async () => {
    await link('handler', 'M');
    await request('pm', 'NOPE', ids.other);
    const rid = (await t.pool.query(`SELECT id FROM contract_link_requests`)).rows[0].id;
    await c.admin.request('PUT', `${ADMIN}/settings`, { settings: { enabled: false }, reason: 'Pause' });
    const calls: Array<[string, string, string, unknown?]> = [
      ['pm', 'GET', `/projects/${ids.project}/contract`],
      ['pm', 'PUT', `/projects/${ids.project}/contract/settings`, { required: false, reason: 'x' }],
      ['pm', 'POST', `/projects/${ids.other}/contract/requests`, { reference: 'C-0001', relation: 'delivers' }],
      ['pm', 'POST', `/projects/${ids.other}/contract/requests/${rid}/withdraw`, {}],
      ['pm', 'POST', `/projects/${ids.project}/contract/unlink`, { reason: 'x' }],
      ['handler', 'GET', '/contracts/link-targets'],
      ['handler', 'GET', '/contracts/handled'],
      ['handler', 'GET', '/contracts/lookups'],
      ['handler', 'POST', `/contracts/${contract.M}/links`, { projectId: ids.other, relation: 'delivers' }],
      ['handler', 'POST', `/contracts/link-requests/${rid}/confirm`, {}],
      ['handler', 'POST', `/contracts/link-requests/${rid}/decline`, { reason: 'x' }],
    ];
    for (const [who, method, path, body] of calls) assert.equal((await c[who].request(method, path, body)).status, 404, `${method} ${path}`);
    // Nothing is told while Off: a new project's setting is not written.
    const made = await c.pm.request('POST', '/projects', { name: 'Quiet project', purpose: 'p', owningDepartmentId: ids.dept, contract: { required: true } });
    assert.equal(made.status, 201);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM project_contract_settings WHERE project_id = $1`, [made.body.project.id])).rows[0].n, 0);
    // Closing a prerequisite project tells nobody while Off.
    await t.pool.query(`UPDATE contract_project_links SET relation = 'prerequisite'`);
    await c.sponsor.request('POST', `/projects/${ids.project}/transition`, { to: 'closed', reason: 'Done', outcome: 'delivered', objectivesMet: true });
    assert.deepEqual(await notices(ids.owner), []);
  });

  test('a link-request email is dropped once the register is Off, the request or its contract is closed, or the handler loses the right', async () => {
    await request('pm', 'C-0001', ids.project);
    const rid = (await t.pool.query(`SELECT id FROM contract_link_requests`)).rows[0].id as string;
    const row = (await t.pool.query(`SELECT relevance FROM email_outbox WHERE kind = 'contract_link_request'`)).rows;
    assert.equal(row.length, 1);
    assert.deepEqual(row[0].relevance, { kind: 'contract_link_request', requestId: rid, userId: ids.handler, scope: 'account' });
    const check = { kind: 'contract_link_request' as const, requestId: rid, userId: ids.handler };
    assert.equal(await stillRelevant(t.pool, check), true);
    assert.equal(await stillRelevant(t.pool, { ...check, userId: ids.reader }), false, 'a Read holder does not handle it');

    await t.pool.query(`UPDATE contract_settings SET enabled = false`);
    assert.equal(await stillRelevant(t.pool, check), false, 'register Off');
    await t.pool.query(`UPDATE contract_settings SET enabled = true`);
    assert.equal(await stillRelevant(t.pool, check), true);

    await t.pool.query(`UPDATE contract_group_rights SET removed_at = now(), removed_by = $1 WHERE level = 'handle'`, [ids.admin]);
    assert.equal(await stillRelevant(t.pool, check), false, 'the right was removed');
    await t.pool.query(`UPDATE contract_group_rights SET removed_at = NULL, removed_by = NULL WHERE level = 'handle'`);
    assert.equal(await stillRelevant(t.pool, check), true);

    const status = (s: string) => t.pool.query(`UPDATE contracts SET status = $2 WHERE id = $1`, [contract.M, s]);
    await status('closed');
    assert.equal(await stillRelevant(t.pool, check), false, 'the contract closed');
    await status('draft');
    assert.equal(await stillRelevant(t.pool, check), true, 'a draft can be linked');
    assert.equal((await c.handler.request('POST', `/contracts/${contract.M}/withdraw`, { reason: 'Not needed' })).status, 200);
    assert.equal(await stillRelevant(t.pool, check), false, 'the draft withdrawn by hand');
    await status('active');
    assert.equal(await stillRelevant(t.pool, check), true);

    await t.pool.query(`UPDATE contract_link_requests SET status = 'withdrawn', decided_by = $1, decided_at = now()`, [ids.pm]);
    assert.equal(await stillRelevant(t.pool, check), false, 'no longer open');
  });

  test('a Closed project is never linked; a direct link closes an open request for another contract', async () => {
    await request('pm', 'C-0001', ids.project);
    const rid = (await t.pool.query(`SELECT id FROM contract_link_requests`)).rows[0].id as string;
    await t.pool.query(`UPDATE projects SET status = 'closed', closure_outcome = 'delivered' WHERE id = $1`, [ids.project]);
    assert.equal((await c.handler.request('POST', `/contracts/link-requests/${rid}/confirm`, {})).status, 409);
    // A direct link answers a Closed project as it answers an unknown id: it is not in the picker.
    const direct = await link('handler', 'M');
    assert.equal(direct.status, 400);
    assert.equal(direct.body.message, 'Choose a project from the list.');
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM contract_project_links`)).rows[0].n, 0);
    // A Draft project is in the picker (D189): it is offered and can be linked.
    await t.pool.query(`UPDATE projects SET status = 'draft', closure_outcome = NULL WHERE id = $1`, [ids.project]);
    const targets = await c.handler.request('GET', '/contracts/link-targets');
    assert.ok(Array.isArray(targets.body) && targets.body.some((p: { id: string }) => p.id === ids.project), JSON.stringify(targets.body));
    await t.pool.query(`UPDATE projects SET status = 'active', closure_outcome = NULL WHERE id = $1`, [ids.project]);

    // The open request names C-0001; the handler links C-0002 directly instead.
    await t.pool.query(`UPDATE contract_group_rights SET scope = 'all', category_id = NULL WHERE level = 'handle'`);
    assert.equal((await link('handler', 'S')).status, 201);
    const closed = (await t.pool.query(`SELECT status, reason, decided_by AS "by" FROM contract_link_requests WHERE id = $1`, [rid])).rows[0];
    assert.deepEqual(closed, { status: 'declined', reason: 'Another contract was linked to the project.', by: ids.handler });
    assert.equal((await get('pm')).request, null);
    assert.deepEqual((await events('M')).map((e) => e.kind), ['link_requested'], 'nothing confirmed on the requested contract');
  });

  test('mayLink and mayUnlink show only the buttons the viewer may use', async () => {
    // The handler and the contract's owner on the project too.
    for (const who of ['handler', 'owner']) {
      await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), ids.project, ids[who]]);
    }
    const flags = async (who: string) => {
      const b = await get(who);
      return [b.mayLink, b.mayUnlink];
    };
    const before: Record<string, boolean[]> = { pm: [false, false], handler: [true, false], reader: [false, false], owner: [false, false], member: [false, false] };
    for (const [who, want] of Object.entries(before)) assert.deepEqual(await flags(who), want, `${who} before`);
    assert.equal((await link('handler', 'M')).status, 201);
    const after: Record<string, boolean[]> = { pm: [false, true], handler: [false, true], reader: [false, false], owner: [false, false], member: [false, false] };
    for (const [who, want] of Object.entries(after)) assert.deepEqual(await flags(who), want, `${who} after`);
    // Closed: nothing.
    await t.pool.query(`UPDATE projects SET status = 'closed', closure_outcome = 'delivered' WHERE id = $1`, [ids.project]);
    for (const who of ['pm', 'handler']) assert.deepEqual(await flags(who), [false, false], `${who} closed`);
  });
});
