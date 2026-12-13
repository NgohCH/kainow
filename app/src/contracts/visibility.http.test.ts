import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';

const ADMIN = '/admin/contracts';
/** Keys that must never reach a summary viewer, at any depth (design §2 anti-goals, §22.1). */
const SECRET_KEYS = ['value', 'valueAmount', 'amount', 'notes', 'documentRef', 'terms'];
const CSV_COLUMNS = ['No.', 'Title', 'Category', 'Counterparty', 'Owner', 'PIC', 'Next action', 'Due', 'Ends', 'Notice deadline', 'Status', 'Value'];
const EXPORT_REFUSED = 'Only members of a contract access group can export the register.';

/** Every key of every object in the JSON, at any depth. */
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
/** Titles of other people's obligations: an obligation PIC's summary must never show them. */
const OTHERS_TITLES = ['Supplier audit hold', 'Fit-out deposit'];
function assertNoSecrets(v: unknown, where: string) {
  const keys = keysOf(v);
  for (const k of SECRET_KEYS) assert.ok(!keys.has(k), `${where}: has the key "${k}"`);
  const text = JSON.stringify(v);
  for (const secret of ['120000', '5000', 'LV-2026-031', 'Price agreed', 'Corp vault', 'Lease notes', ...OTHERS_TITLES]) assert.ok(!text.includes(secret), `${where}: shows "${secret}"`);
}

/** The data rows of a CSV export (after the `#` lines and the header), split on commas (the fixture has none in cells). */
function csvOf(text: string): { header: string[]; rows: string[][] } {
  const lines = text.split('\r\n').filter((l) => l !== '' && !l.startsWith('#'));
  return { header: lines[0].split(','), rows: lines.slice(1).map((l) => l.split(',')) };
}

// The test clock starts on 9 Nov 2026 (UTC+8).
describe('contract visibility matrix: list, page and CSV (D167, D168)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  const contract: Record<string, string> = {};

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    const people = ['handler', 'reader', 'allholder', 'cfo', 'owner', 'pic', 'obpic', 'member', 'stranger'];
    for (const p of people) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.partner = await seedUser(t.pool, 'partner@partnerco.example');
    c.partner = await t.signIn('partner@partnerco.example'); // signed in first: an outside account gets no emailed code
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.partner]);
    c.admin = await t.signIn('admin@example.org');
    for (const p of people) c[p] = await t.signIn(`${p}@example.org`);
    ids.dept = await seedDepartment(t.pool, 'Legal Affairs');

    const ok = async (method: string, path: string, body: unknown) => {
      const r = await c.admin.request(method, path, body);
      assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await ok('PUT', `${ADMIN}/settings`, { settings: { enabled: true }, reason: 'Start' });
    ids.moa = (await ok('POST', `${ADMIN}/categories`, { name: 'MOA & MOU', financial: false, reason: 'Set up' })).id;
    ids.software = (await ok('POST', `${ADMIN}/categories`, { name: 'Software licences', financial: true, reason: 'Set up' })).id;
    ids.corporate = (await ok('POST', `${ADMIN}/categories`, { name: 'Corporate', financial: false, reason: 'Set up' })).id;
    const grp = async (name: string, member: string, scope: string, categoryId: string | null, level: string) => {
      const g = (await ok('POST', `${ADMIN}/groups`, { name, reason: 'Set up' })).id;
      await ok('POST', `${ADMIN}/groups/${g}/members`, { userId: member, reason: 'Set up' });
      await ok('POST', `${ADMIN}/groups/${g}/rights`, { scope, categoryId, level, reason: 'Set up' });
      return g as string;
    };
    ids.legal = await grp('Legal', ids.reader, 'all', null, 'read');
    ids.leadership = await grp('Leadership', ids.allholder, 'all', null, 'read');
    ids.finance = await grp('Finance', ids.cfo, 'financial', null, 'read');
    ids.desk = await grp('MOA desk', ids.handler, 'category', ids.moa, 'handle');

    // Contracts, written directly so their statuses and dates are exact.
    const at = '2026-11-01T00:00:00Z';
    const insert = async (f: {
      title: string; category: string; counterparty: string; owner: string; pic: string; status: string; startOn: string; endOn: string;
      noticeDays?: number | null; value?: [string, string] | null; notes?: string | null; documentRef?: string | null; department?: string | null; reference?: string | null;
    }) => {
      const id = uuidv7();
      const n = (await t.pool.query(`SELECT nextval('contract_number_seq')::int AS n`)).rows[0].n;
      await t.pool.query(
        `INSERT INTO contracts (id, number, reference, title, category_id, counterparty, department_id, owner_id, pic_id, term_kind, start_on, end_on,
                                signed_on, renewal, notice_days, value_amount, value_currency, document_ref, notes, status, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'fixed', $10, $11, $10, 'decision', $12, $13, $14, $15, $16, $17, $18, $19, $19)`,
        [id, n, f.reference ?? null, f.title, f.category, f.counterparty, f.department ?? null, f.owner, f.pic, f.startOn, f.endOn, f.noticeDays ?? null,
          f.value?.[0] ?? null, f.value?.[1] ?? null, f.documentRef ?? null, f.notes ?? null, f.status, ids.handler, at],
      );
      await t.pool.query(
        `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, value_amount, value_currency, document_ref, kind, actor_id, at)
         VALUES ($1, $2, 1, $3, $4, $5, $6, $7, 'initial', $8, $9)`,
        [uuidv7(), id, f.startOn, f.endOn, f.value?.[0] ?? null, f.value?.[1] ?? null, f.documentRef ?? null, ids.handler, at],
      );
      await t.pool.query(`INSERT INTO contract_events (id, contract_id, kind, actor_id, at, detail) VALUES ($1, $2, 'created', $3, $4, '{}')`, [uuidv7(), id, ids.handler, at]);
      return id;
    };
    const obligation = async (contractId: string, f: { type: string; title: string; dueOn: string; pic: string; amount?: [string, string] }) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, amount, currency, series_id, created_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $1, $9, $10)`,
        [id, contractId, f.type, f.title, f.dueOn, f.pic, f.amount?.[0] ?? null, f.amount?.[1] ?? null, ids.handler, at],
      );
      return id;
    };

    // S: Software (Financial), owner and PIC; expiring by its notice deadline; an overdue payment for the obligation PIC.
    contract.S = await insert({
      title: 'Cloud ERP licence', category: ids.software, counterparty: 'Vendor A', owner: ids.owner, pic: ids.pic, status: 'active',
      startOn: '2026-02-01', endOn: '2027-01-31', noticeDays: 30, value: ['120000.00', 'MYR'], notes: 'Price agreed after review',
      documentRef: 'Legal vault, LV-2026-031', department: ids.dept, reference: 'LV-2026-031',
    });
    ids.sPayment = await obligation(contract.S, { type: 'payment', title: 'Licence fee', dueOn: '2026-11-06', pic: ids.obpic, amount: ['5000.00', 'MYR'] });
    // An earlier, overdue obligation of someone else: the obligation PIC's row must still show only their own.
    ids.sAudit = await obligation(contract.S, { type: 'other', title: 'Supplier audit hold', dueOn: '2026-11-01', pic: ids.pic });
    ids.sDecision = await obligation(contract.S, { type: 'renewal_decision', title: 'Renewal decision', dueOn: '2027-01-01', pic: ids.pic });
    // M: MOA, the handler's own.
    contract.M = await insert({
      title: 'MOU University X', category: ids.moa, counterparty: 'University X', owner: ids.handler, pic: ids.handler, status: 'active',
      startOn: '2026-01-01', endOn: '2027-09-30',
    });
    await obligation(contract.M, { type: 'review', title: 'Annual review', dueOn: '2027-01-15', pic: ids.handler });
    // K: Corporate, pending conditions; the CFO is PIC of its stamp duty only.
    contract.K = await insert({
      title: 'Office lease', category: ids.corporate, counterparty: 'Landlord B', owner: ids.allholder, pic: ids.allholder, status: 'pending_conditions',
      startOn: '2026-12-01', endOn: '2029-11-30', noticeDays: 90, value: ['36000.00', 'MYR'], notes: 'Lease notes', documentRef: 'Corp vault 7',
    });
    ids.kDeposit = await obligation(contract.K, { type: 'other', title: 'Fit-out deposit', dueOn: '2026-11-03', pic: ids.allholder });
    ids.kDuty = await obligation(contract.K, { type: 'stamp_duty', title: 'Stamp duty', dueOn: '2026-12-02', pic: ids.cfo, amount: ['5000.00', 'MYR'] });
    // X: Software, closed.
    contract.X = await insert({
      title: 'Old CRM licence', category: ids.software, counterparty: 'Vendor A', owner: ids.owner, pic: ids.pic, status: 'closed',
      startOn: '2024-01-01', endOn: '2025-12-31',
    });

    // A project that delivers S, with a member who is no contract person; an open link request to M.
    ids.project = await seedProject(t.pool, { status: 'active', name: 'Kestrel upgrade', members: [{ userId: ids.member, role: 'pm' }] });
    await t.pool.query(
      `INSERT INTO contract_project_links (id, project_id, contract_id, relation, linked_by, linked_at) VALUES ($1, $2, $3, 'delivers', $4, $5)`,
      [uuidv7(), ids.project, contract.S, ids.handler, at],
    );
    await t.pool.query(
      `INSERT INTO contract_link_requests (id, project_id, reference, relation, contract_id, requested_by, requested_at) VALUES ($1, $2, 'C-0002', 'prerequisite', $3, $4, $5)`,
      [uuidv7(), ids.project, contract.M, ids.member, at],
    );
  });
  afterEach(async () => {
    await t?.close();
  });

  const list = async (who: string, query = '') => {
    const r = await c[who].request('GET', `/contracts${query}`);
    assert.equal(r.status, 200, `${who} ${query}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as { counts: Record<string, number>; rows: Array<Record<string, unknown>>; categories: unknown[]; people: unknown[]; departments: unknown[] };
  };
  const listed = async (who: string, query = '') => (await list(who, query)).rows.map((r) => `${r.id}:${r.access}`);
  const name = (k: string) => (id: string) => `${id}:${k}`;
  const full = name('full');
  const summary = name('summary');
  const page = async (who: string, key: string) => c[who].request('GET', `/contracts/${contract[key]}`);
  const access = async (who: string, key: string) => {
    const r = await page(who, key);
    if (r.status === 404) return 404;
    assert.equal(r.status, 200, `${who} ${key}: ${r.status}`);
    return r.body.access as string;
  };
  const csv = async (who: string, query = '') => c[who].raw('GET', `/contracts/export.csv${query}`);

  test('each viewer sees exactly the contracts section 7 gives them, on the list, the page and the CSV', async () => {
    const { S, M, K, X } = contract;
    // ---- The list (default: open contracts), sorted by next action due, then number.
    assert.deepEqual(await listed('handler'), [full(M)]);
    assert.deepEqual(await listed('reader'), [full(S), full(K), full(M)]);
    assert.deepEqual(await listed('allholder'), [full(S), full(K), full(M)]);
    assert.deepEqual(await listed('cfo'), [full(S), summary(K)]);
    assert.deepEqual(await listed('owner'), [full(S)]);
    assert.deepEqual(await listed('pic'), [full(S)]);
    assert.deepEqual(await listed('obpic'), [summary(S)]);
    assert.deepEqual(await listed('member'), []);
    assert.deepEqual(await listed('admin'), []);
    assert.deepEqual(await listed('stranger'), []);
    assert.equal((await c.partner.request('GET', '/contracts')).status, 404, 'an external partner is refused as if absent');

    // ---- The page: full, summary or 404.
    const pages: Record<string, Record<string, number | string>> = {
      handler: { S: 404, M: 'full', K: 404, X: 404 },
      reader: { S: 'full', M: 'full', K: 'full', X: 'full' },
      allholder: { S: 'full', M: 'full', K: 'full', X: 'full' },
      cfo: { S: 'full', M: 404, K: 'summary', X: 'full' },
      owner: { S: 'full', M: 404, K: 404, X: 'full' },
      pic: { S: 'full', M: 404, K: 404, X: 'full' },
      obpic: { S: 'summary', M: 404, K: 404, X: 404 },
      member: { S: 404, M: 404, K: 404, X: 404 },
      admin: { S: 404, M: 404, K: 404, X: 404 },
      stranger: { S: 404, M: 404, K: 404, X: 404 },
      partner: { S: 404, M: 404, K: 404, X: 404 },
    };
    for (const [who, expected] of Object.entries(pages)) {
      for (const [key, want] of Object.entries(expected)) assert.equal(await access(who, key), want, `${who} on ${key}`);
    }
    for (const p of ['/contracts/nope', '/contracts/12345', `/contracts/${uuidv7()}`]) assert.equal((await c.reader.request('GET', p)).status, 404, p);

    // ---- The CSV: the rows and columns of the screen, or refused.
    const rowsOf = async (who: string, query = '') => {
      const r = await csv(who, query);
      assert.equal(r.status, 200, `${who}: ${r.status} ${r.text}`);
      assert.match(r.headers.get('content-type') ?? '', /text\/csv/);
      const parsed = csvOf(r.text);
      assert.deepEqual(parsed.header, CSV_COLUMNS);
      return parsed.rows;
    };
    assert.deepEqual((await rowsOf('handler')).map((r) => r[0]), ['C-0002']);
    assert.deepEqual((await rowsOf('reader')).map((r) => r[0]), ['C-0001', 'C-0003', 'C-0002']);
    assert.deepEqual((await rowsOf('allholder')).map((r) => r[0]), ['C-0001', 'C-0003', 'C-0002']);
    const cfoRows = await rowsOf('cfo');
    assert.deepEqual(cfoRows.map((r) => r[0]), ['C-0001', 'C-0003']);
    assert.equal(cfoRows[0][11], 'MYR 120000.00', 'the Value of a full row');
    assert.equal(cfoRows[1][11], '', 'no Value on a summary row');
    assert.equal(cfoRows[1][9], '', 'no notice deadline on a summary row');
    assert.deepEqual(cfoRows[1].slice(0, 8), ['C-0003', 'Office lease', 'Corporate', 'Landlord B', 'allholder', 'allholder', 'Stamp duty', '2026-12-02']);
    assert.ok(!cfoRows.flat().some((cell) => cell.includes('36000')), 'no value of a summary row anywhere');
    for (const who of ['owner', 'pic', 'obpic', 'member', 'admin', 'stranger']) {
      const r = await csv(who);
      assert.equal(r.status, 403, who);
      assert.equal(JSON.parse(r.text).message, EXPORT_REFUSED);
    }
    assert.equal((await csv('partner')).status, 404);
    const audits = (await t.pool.query(`SELECT actor_user_id, detail FROM audit_events WHERE action = 'contracts.exported' ORDER BY occurred_at, id`)).rows;
    assert.equal(audits.length, 4, 'only the allowed exports are recorded');
    const byReader = audits.find((a) => a.actor_user_id === ids.reader);
    assert.equal(byReader?.detail.rows, 3);
    assert.equal(byReader?.detail.filters.status, 'open');

    // ---- Closed contracts, on their own view or with every status.
    assert.deepEqual(await listed('owner', '?view=closed'), [full(X)]);
    assert.deepEqual(await listed('owner', '?status=all'), [full(S), full(X)]);
    assert.deepEqual(await listed('obpic', '?view=closed'), []);
  });

  test('summary rows and pages carry no value, amounts, notes, document reference or terms; full ones do', async () => {
    const cfo = await list('cfo');
    const k = cfo.rows.find((r) => r.id === contract.K) as Record<string, unknown>;
    assertNoSecrets(k, 'cfo summary row');
    assert.ok(!('department' in k), 'the department is left out of a summary row');
    assert.equal(k.counterparty, 'Landlord B', 'the counterparty is part of the summary (§22.1)');
    assert.equal(k.startOn, '2026-12-01', 'the start date is part of the summary (§22.1)');
    assert.deepEqual(k.nextAction, { title: 'Stamp duty', dueOn: '2026-12-02', overdueDays: 0 });
    const s = cfo.rows.find((r) => r.id === contract.S) as Record<string, unknown>;
    assert.deepEqual(s.value, { amount: '120000.00', currency: 'MYR' });
    assert.equal(s.noticeDeadline, '2027-01-01');
    assert.equal(s.expiring, true);
    assert.deepEqual(s.nextAction, { title: 'Supplier audit hold', dueOn: '2026-11-01', overdueDays: 8 }, 'a full row: the earliest open obligation');
    assert.deepEqual(cfo.counts, { open: 2, expiring: 1, overdue: 2, pending: 1 }, "S's two overdue obligations; none of K's, which the cfo sees only as a summary");
    const cfoCsv = (await csv('cfo')).text;
    assert.ok(!cfoCsv.includes('Fit-out deposit'), "the CSV's summary row shows only the cfo's own obligation");
    assert.equal(csvOf(cfoCsv).rows[1][6], 'Stamp duty');

    const ob = await list('obpic');
    assertNoSecrets(ob, 'obligation PIC list');
    assert.deepEqual(ob.rows[0].nextAction, { title: 'Licence fee', dueOn: '2026-11-06', overdueDays: 3 }, 'their own obligation');
    assert.deepEqual(ob.departments, []);
    assert.deepEqual(ob.counts, { open: 1, expiring: 1, overdue: 1, pending: 0 });

    // The summary page: only the summary and the viewer's own obligations.
    const sp = await page('obpic', 'S');
    assertNoSecrets(sp.body, 'obligation PIC page');
    assert.deepEqual(Object.keys(sp.body).sort(), ['access', 'category', 'counterparty', 'endOn', 'id', 'number', 'obligations', 'oneOff', 'owner', 'pic', 'startOn', 'status', 'title']);
    assert.equal(sp.body.oneOff, false);
    assert.deepEqual(sp.body.obligations.map((o: { id: string }) => o.id), [ids.sPayment]);
    assert.equal(sp.body.obligations[0].mayMarkDone, true);
    const kp = await page('cfo', 'K');
    assertNoSecrets(kp.body, 'cfo summary page');
    assert.deepEqual(kp.body.obligations.map((o: { id: string }) => o.id), [ids.kDuty]);
    await t.pool.query(`UPDATE contracts SET term_kind = 'one_off', end_on = NULL, renewal = NULL, notice_days = NULL WHERE id = $1`, [contract.K]);
    assert.equal((await page('cfo', 'K')).body.oneOff, true, 'a one-off says so, for the label of its date');

    // The full page: every field, terms, obligations (open first), linked projects, events with names.
    const fp = (await page('reader', 'S')).body;
    assert.equal(fp.access, 'full');
    assert.deepEqual(fp.value, { amount: '120000.00', currency: 'MYR' });
    assert.equal(fp.notes, 'Price agreed after review');
    assert.equal(fp.documentRef, 'Legal vault, LV-2026-031');
    assert.equal(fp.terms.length, 1);
    assert.deepEqual(fp.obligations.map((o: { id: string }) => o.id), [ids.sAudit, ids.sPayment, ids.sDecision]);
    assert.deepEqual(fp.obligations.map((o: { mayMarkDone: boolean }) => o.mayMarkDone), [false, false, false], 'a Read holder marks nothing done');
    assert.deepEqual(fp.projects, [{ projectId: ids.project, name: 'Kestrel upgrade', relation: 'delivers' }]);
    assert.equal(fp.events[0].actor, 'handler');
    assert.equal(fp.mayHandle, false);
    assert.deepEqual(fp.linkRequests, []);
    const ownerPage = (await page('owner', 'S')).body;
    assert.deepEqual(ownerPage.obligations.map((o: { mayMarkDone: boolean }) => o.mayMarkDone), [true, true, true], 'the owner may mark any done');
    const picPage = (await page('pic', 'S')).body;
    assert.deepEqual(picPage.obligations.map((o: { mayMarkDone: boolean }) => o.mayMarkDone), [true, false, true], 'the PIC marks only their own');
    // Open link requests go to handlers only.
    const handlerPage = (await page('handler', 'M')).body;
    assert.equal(handlerPage.mayHandle, true);
    assert.equal(handlerPage.linkRequests.length, 1);
    assert.equal(handlerPage.linkRequests[0].reference, 'C-0002');
    assert.deepEqual((await page('reader', 'M')).body.linkRequests, []);
  });

  test('filters: views, category, people, department and search; department never matches a summary row', async () => {
    const { S, M, K } = contract;
    assert.deepEqual(await listed('reader', '?view=expiring'), [full(S)]);
    assert.deepEqual(await listed('reader', '?view=overdue'), [full(S), full(K)]);
    assert.deepEqual(await listed('cfo', '?view=overdue'), [full(S)], "K's overdue deposit is not the cfo's: their summary row is not overdue");
    assert.deepEqual(await listed('reader', '?view=pending'), [full(K)]);
    assert.deepEqual(await listed('reader', `?category=${ids.moa}`), [full(M)]);
    assert.deepEqual(await listed('reader', `?owner=${ids.allholder}`), [full(K)]);
    assert.deepEqual(await listed('reader', `?pic=${ids.pic}`), [full(S)]);
    assert.deepEqual(await listed('reader', '?q=vendor'), [full(S)]);
    assert.deepEqual(await listed('reader', '?q=c-0003'), [full(K)]);
    assert.deepEqual(await listed('reader', '?status=pending_conditions'), [full(K)]);
    assert.deepEqual(await listed('cfo', `?department=${ids.dept}`), [full(S)]);
    assert.deepEqual(await listed('obpic', `?department=${ids.dept}`), [], 'a summary row has no department to match');
    assert.deepEqual(await listed('obpic', '?q=LV-2026'), [], 'the reference is not searched on a summary row');
    assert.deepEqual(await listed('reader', '?q=LV-2026'), [full(S)]);
    for (const bad of ['?view=mine', '?status=gone', '?category=nope', '?owner=1']) assert.equal((await c.reader.request('GET', `/contracts${bad}`)).status, 400, bad);
    const r = await csv('reader', '?view=pending');
    assert.deepEqual(csvOf(r.text).rows.map((x) => x[0]), ['C-0003'], 'the CSV follows the filters');
  });

  test('the menu flag: who is shown the register, who may export, what they handle', async () => {
    const me = async (who: string) => {
      const r = await c[who].request('GET', '/contracts/me');
      assert.equal(r.status, 200, who);
      return r.body;
    };
    assert.deepEqual(await me('handler'), { enabled: true, show: true, mayExport: true, handles: [ids.moa] });
    assert.deepEqual(await me('reader'), { enabled: true, show: true, mayExport: true, handles: [] });
    assert.deepEqual(await me('cfo'), { enabled: true, show: true, mayExport: true, handles: [] });
    assert.deepEqual(await me('owner'), { enabled: true, show: true, mayExport: false, handles: [] });
    assert.deepEqual(await me('obpic'), { enabled: true, show: true, mayExport: false, handles: [] });
    for (const who of ['member', 'admin', 'stranger']) assert.deepEqual(await me(who), { enabled: true, show: false, mayExport: false, handles: [] }, who);
    assert.deepEqual(await me('partner'), { enabled: false, show: false, mayExport: false, handles: [] });
    // The PIC of a done obligation only is not shown it.
    await t.pool.query(`UPDATE contract_obligations SET status = 'done', done_on = '2026-11-08' WHERE id = $1`, [ids.sPayment]);
    assert.equal((await me('obpic')).show, false);
    // An open, overdue obligation on a closed contract: not shown in the menu, and not marked overdue.
    const late = uuidv7();
    await t.pool.query(
      `INSERT INTO contract_obligations (id, contract_id, type, title, due_on, pic_id, series_id, created_at) VALUES ($1, $2, 'other', 'Archive handover', '2026-11-02', $3, $1, now())`,
      [late, contract.X, ids.obpic],
    );
    assert.equal((await me('obpic')).show, false);
    const closed = await list('obpic', '?view=closed');
    assert.deepEqual(closed.rows.map((x) => x.id), [contract.X]);
    assert.deepEqual(closed.rows[0].nextAction, { title: 'Archive handover', dueOn: '2026-11-02', overdueDays: 0 });
    assert.equal(closed.counts.overdue, 0);
  });

  test('financial scope: unmarking a category takes it from a Financial holder at once, everywhere', async () => {
    assert.equal(await access('cfo', 'S'), 'full');
    const r = await c.admin.request('PATCH', `${ADMIN}/categories/${ids.software}`, { financial: false, reason: 'Not financial after all' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await listed('cfo'), [summary(contract.K)]);
    assert.equal(await access('cfo', 'S'), 404);
    assert.equal(await access('cfo', 'X'), 404);
    const rows = csvOf((await csv('cfo')).text).rows;
    assert.deepEqual(rows.map((x) => x[0]), ['C-0003']);
    assert.equal(rows[0][11], '');
  });

  test("one upload's contracts: only those the viewer may see, on the list and the CSV", async () => {
    const { S, M, K, X } = contract;
    const upload = uuidv7();
    const other = uuidv7();
    for (const id of [upload, other]) {
      await t.pool.query(
        `INSERT INTO contract_uploads (id, file_name, contract_count, obligation_count, uploaded_by, uploaded_at) VALUES ($1, 'Secret name.xlsx', 1, 0, $2, '2026-11-01T00:00:00Z')`,
        [id, ids.handler],
      );
    }
    await t.pool.query(`UPDATE contracts SET upload_id = $1 WHERE id = ANY($2::uuid[])`, [upload, [S, M, X]]);
    await t.pool.query(`UPDATE contracts SET upload_id = $1 WHERE id = $2`, [other, K]);
    const q = `?upload=${upload}`;
    assert.deepEqual(await listed('reader', q), [full(S), full(M)]);
    assert.deepEqual(await listed('reader', `${q}&status=all`), [full(S), full(M), full(X)], 'together with another filter');
    assert.deepEqual(await listed('handler', q), [full(M)], 'a right on one of its two categories');
    assert.deepEqual(await listed('cfo', q), [full(S)], 'a Read right on the other');
    assert.deepEqual(await listed('owner', q), [full(S)]);

    // Which upload a contract came in isn't part of the summary: to these viewers the id is like one never used.
    const unknown = `?upload=${uuidv7()}`;
    for (const [who, query] of [['obpic', q], ['cfo', `?upload=${other}`], ['stranger', q], ['admin', q]]) {
      const seen = await list(who, query);
      assert.deepEqual(seen.rows, [], who);
      assert.deepEqual(seen, await list(who, unknown), who);
    }
    assert.deepEqual((await list('reader', q)).counts, (await list('reader')).counts, 'the counts stay those of everything visible');
    assert.ok(!JSON.stringify(await list('reader', q)).includes('Secret name'));

    const capitals = `?upload=${upload.toUpperCase()}`;
    assert.deepEqual(await listed('reader', capitals), [full(S), full(M)], 'an id in capitals is the same id');
    const file = await csv('handler', capitals);
    assert.deepEqual(csvOf(file.text).rows.map((x) => x[0]), ['C-0002']);
    assert.ok(!file.text.includes('Secret name'));
    const audits = (await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'contracts.exported'`)).rows;
    assert.deepEqual(audits.map((a) => [a.detail.filters.upload, a.detail.rows]), [[upload, 1]]);

    for (const bad of ['?upload=nope', '?upload=1', `${q}&upload=${upload}`]) {
      const r = await c.reader.request('GET', `/contracts${bad}`);
      assert.deepEqual([r.status, r.body.message], [400, "That filter isn't one of the choices."], bad);
      assert.equal((await csv('reader', bad)).status, 400, bad);
    }
  });

  test('leaving: removed from the group or disabled, refused on the next request', async () => {
    assert.equal(await access('reader', 'S'), 'full');
    const removed = await c.admin.request('POST', `${ADMIN}/groups/${ids.legal}/members/${ids.reader}/remove`, { reason: 'Moved to another team' });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(await access('reader', 'S'), 404);
    assert.deepEqual(await listed('reader'), []);
    assert.equal((await csv('reader')).status, 403);

    assert.equal(await access('allholder', 'S'), 'full');
    const exportsBefore = (await t.pool.query(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'contracts.exported'`)).rows[0].n;
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [ids.allholder]);
    for (const path of [`/contracts/${contract.S}`, `/contracts/${contract.K}`, '/contracts', '/contracts/export.csv']) {
      const status = (await c.allholder.request('GET', path)).status;
      assert.ok(status === 401 || status === 404, `${path}: ${status}`);
    }
    const exportsAfter = (await t.pool.query(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'contracts.exported'`)).rows[0].n;
    assert.equal(exportsAfter, exportsBefore, "a disabled account's export request records nothing");
  });

  test('register Off: 404 on the list, the page and the CSV; the menu flag answers Off', async () => {
    const r = await c.admin.request('PUT', `${ADMIN}/settings`, { settings: { enabled: false }, reason: 'Pause' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    for (const who of ['handler', 'reader', 'owner', 'obpic']) {
      assert.equal((await c[who].request('GET', '/contracts')).status, 404, who);
      assert.equal((await page(who, 'S')).status, 404, who);
      assert.equal((await csv(who)).status, 404, who);
      assert.deepEqual((await c[who].request('GET', '/contracts/me')).body, { enabled: false, show: false, mayExport: false, handles: [] });
    }
    assert.equal(await t.pool.query(`SELECT 1 FROM audit_events WHERE action = 'contracts.exported'`).then((x) => x.rowCount), 0);
  });
});
