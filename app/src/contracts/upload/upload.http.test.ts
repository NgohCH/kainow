import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import ExcelJS from 'exceljs';
import { readSheets } from '../../imports/sheets';
import { OperationsState } from '../../ops/state';
import { SKIP_NO_DB } from '../../testing/db';
import { type Client, type Reply, type TestApp, multipart, startTestApp, uploadFile } from '../../testing/http';
import { captureLogs } from '../../testing/logs';
import { seedDepartment, seedUser } from '../../testing/projects';
import { runContractsDaily } from '../daily';
import { CONTRACT_HEADINGS, CONTRACTS_SHEET, OBLIGATION_HEADINGS, OBLIGATIONS_SHEET, OTHER_SHEETS, TO_FIX } from './columns';
import { uploadFileName } from './upload.service';

const ADMIN = '/admin/contracts';
const UPLOADS = '/contracts/uploads';
const CHANGED = 'Something changed since you checked this file. Check it again.';
const NONE_READY = 'No contracts are ready to save. Fix the rows listed and try again.';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Cells = Record<string, string | number>;

/** An .xlsx with these rows under the template's headings. */
async function workbook(contracts: Cells[], obligations: Cells[] = [], change?: (wb: ExcelJS.Workbook) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sheets = [['Contracts', CONTRACT_HEADINGS, contracts], ['Obligations', OBLIGATION_HEADINGS, obligations]] as const;
  for (const [name, headings, rows] of sheets) {
    const ws = wb.addWorksheet(name);
    ws.addRow([...headings]);
    for (const r of rows) {
      for (const h of Object.keys(r)) assert.ok(headings.includes(h), h);
      ws.addRow(headings.map((h) => r[h] ?? null));
    }
  }
  change?.(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** An active, open-ended contract with nothing to fix; its Review date keeps it free of warnings. */
const row = (over: Cells = {}): Cells => ({
  Title: 'Cloud ERP licence', Category: 'Software', Counterparty: 'Vendor A', 'Owner email': 'owner@example.org', 'Signed date': '2026-03-12', 'Review date': '2027-06-01', ...over,
});
/** The same with a fixed period. */
const fixed = (over: Cells = {}): Cells => row({ 'Effective date': '2026-04-01', 'End date': '2027-03-31', 'Review date': '', ...over });

test('the name a file is kept under', () => {
  /** As a browser's UTF-8 name arrives: read as Latin-1. */
  const sent = (name: string) => Buffer.from(name, 'utf8').toString('latin1');
  assert.equal(uploadFileName('contracts.xlsx'), 'contracts.xlsx');
  assert.equal(uploadFileName(sent('Verträge 合同 📄.xlsx')), 'Verträge 合同 📄.xlsx');
  assert.equal(uploadFileName('Verträge.xlsx'), 'Verträge.xlsx', 'really Latin-1');
  assert.equal(uploadFileName('合同.xlsx'), '合同.xlsx', 'already decoded');
  assert.equal(uploadFileName('C:\\Users\\ada\\contracts.xlsx'), 'contracts.xlsx');
  assert.equal(uploadFileName('/home/ada/contracts.xlsx'), 'contracts.xlsx');
  assert.equal(uploadFileName('con\u0000tra\u001bcts\u007f\n.xlsx'), 'contracts.xlsx');
  assert.equal(uploadFileName('合\ud83d同\udcc4.xlsx'), '合同.xlsx', 'halves of a character');
  assert.equal(uploadFileName(sent(`${'a'.repeat(299)}📄📄.xlsx`)), `${'a'.repeat(299)}📄`);
  assert.equal(uploadFileName(' \u0000 '), 'contracts.xlsx');
});

// The test clock starts on 9 Nov 2026, 10:00 (UTC+8).
describe('uploading contracts (D185)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let handler: Client;
  let reader: Client;
  let owner: Client;
  let partner: Client;
  const ids: Record<string, string> = {};

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['handler', 'reader', 'owner', 'pic', 'obpic']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.partner = await seedUser(t.pool, 'partner@partnerco.example');
    partner = await t.signIn('partner@partnerco.example'); // signed in first: an outside account gets no emailed code
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.partner]);
    ids.legal = await seedDepartment(t.pool, 'Legal');
    admin = await t.signIn('admin@example.org');
    handler = await t.signIn('handler@example.org');
    reader = await t.signIn('reader@example.org');
    owner = await t.signIn('owner@example.org');

    const ok = async (method: string, path: string, body: unknown) => {
      const r = await admin.request(method, path, body);
      assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await ok('PUT', `${ADMIN}/settings`, { settings: { enabled: true }, reason: 'Start' });
    for (const name of ['Software', 'Corporate', 'MOA']) ids[name] = (await ok('POST', `${ADMIN}/categories`, { name, financial: false, reason: 'Set up' })).id;
    const group = async (name: string, member: string, level: string, categoryId: string) => {
      const g = (await ok('POST', `${ADMIN}/groups`, { name, reason: 'Set up' })).id;
      await ok('POST', `${ADMIN}/groups/${g}/members`, { userId: member, reason: 'Set up' });
      return (await ok('POST', `${ADMIN}/groups/${g}/rights`, { scope: 'category', categoryId, level, reason: 'Set up' })).id;
    };
    await group('Software desk', ids.handler, 'handle', ids.Software);
    ids.corporateRight = await group('Corporate desk', ids.handler, 'handle', ids.Corporate);
    await group('Readers', ids.reader, 'read', ids.Software);
  });
  afterEach(async () => {
    await t?.close();
  });

  const rows = async (sql: string, values: unknown[] = []): Promise<any[]> => (await t.pool.query(sql, values)).rows;

  const preview = async (file: Buffer) => {
    const r = await uploadFile(handler, `${UPLOADS}/preview`, 'contracts.xlsx', file);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  const save = (file: Buffer, check: string | undefined, name = 'contracts.xlsx'): Promise<Reply> =>
    uploadFile(handler, check === undefined ? UPLOADS : `${UPLOADS}?check=${check}`, name, file);
  /** Previews and saves, as the page does. */
  const upload = async (file: Buffer, name?: string) => {
    const r = await save(file, (await preview(file)).checkId, name);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body as { uploadId: string; contracts: number; obligations: number; first: string; last: string };
  };
  const refused = (r: Reply, status: number, message: string, what?: string) => assert.deepEqual([r.status, r.body.message], [status, message], what);
  const runDaily = (day: string) => runContractsDaily({ pool: t.pool, appUrl: 'https://kainow.example.org' }, new Date(`${day}T01:00:00Z`));

  /** Everything an upload could write, counted. Signing in adds audit rows and an email of its own. */
  const written = async () =>
    (await rows(
      `SELECT (SELECT count(*) FROM contracts)::int AS contracts, (SELECT count(*) FROM contract_terms)::int AS terms,
              (SELECT count(*) FROM contract_obligations)::int AS obligations, (SELECT count(*) FROM contract_uploads)::int AS uploads,
              (SELECT count(*) FROM contract_events)::int AS events, (SELECT count(*) FROM audit_events)::int AS audit,
              (SELECT count(*) FROM notifications)::int AS notices, (SELECT count(*) FROM email_outbox)::int AS emails`,
    ))[0];

  /** A contract as the register holds it, without ids, its number, its Reference and its upload. */
  const stored = async (id: string) => ({
    contract: (await rows(
      `SELECT title, category_id, counterparty, department_id, owner_id, pic_id, term_kind, start_on::text AS start_on, end_on::text AS end_on, review_on::text AS review_on,
              signed_on::text AS signed_on, renewal, notice_days, conditional, value_amount::text AS value_amount, value_currency, document_ref, notes, status, term_no, created_by
         FROM contracts WHERE id = $1`,
      [id],
    ))[0],
    terms: await rows(
      `SELECT term_no, kind, start_on::text AS s, end_on::text AS e, value_amount::text AS value, value_currency, document_ref, actor_id, reason
         FROM contract_terms WHERE contract_id = $1 ORDER BY term_no`,
      [id],
    ),
    obligations: await rows(
      `SELECT type, title, due_on::text AS due, pic_id, amount::text AS amount, currency, repeat, occurrence_no, auto, term_no, status, reason, created_by, series_id = id AS first
         FROM contract_obligations WHERE contract_id = $1 ORDER BY id`,
      [id],
    ),
    events: await rows(
      `SELECT kind, actor_id, reason, detail - 'number' - 'uploadId' AS detail, obligation_id IS NOT NULL AS of_obligation FROM contract_events WHERE contract_id = $1 ORDER BY seq`,
      [id],
    ),
  });
  const idsOf = async (title: string): Promise<string[]> => (await rows(`SELECT id FROM contracts WHERE title = $1 ORDER BY number`, [title])).map((r) => r.id);
  /** The contract notices, without the contract's number. */
  const notices = async () =>
    (await rows(
      `SELECT c.id AS contract, u.display_name AS who, n.kind, n.urgent, n.summary
         FROM notifications n JOIN users u ON u.id = n.user_id JOIN contracts c ON n.link = '#/contracts/' || c.id ORDER BY n.created_at, n.summary, who`,
    )).map((n) => ({ ...n, summary: n.summary.replace(/^C-\d+ /, '') }));

  test('who may use each route; rights come before the file', async () => {
    const good = await workbook([row()]);
    const broken = Buffer.from('not a spreadsheet');
    const { checkId } = await preview(good);
    /** The template, the preview, the rows to fix and saving. */
    const every = async (who: Client, file: Buffer) => {
      const body = await multipart('contracts.xlsx', file);
      const out = [(await who.download('GET', `${UPLOADS}/template`)).status];
      for (const path of ['/preview', '/fixes', `?check=${checkId}`]) out.push((await who.download('POST', `${UPLOADS}${path}`, body)).status);
      return out;
    };
    const owned = { title: 'Owned', categoryId: ids.Software, counterparty: 'Vendor B', ownerId: ids.owner, picId: ids.owner, termKind: 'open', startOn: '2026-01-01' };
    assert.equal((await handler.request('POST', '/contracts', owned)).status, 201);
    for (const file of [good, broken]) {
      assert.deepEqual(await every(reader, file), [403, 403, 403, 403], 'a Read holder');
      assert.deepEqual(await every(owner, file), [403, 403, 403, 403], 'the owner of a contract, without Handle');
      assert.deepEqual(await every(admin, file), [403, 403, 403, 403], 'the Administrator, without Handle');
      assert.deepEqual(await every(partner, file), [404, 404, 404, 404], 'an external partner');
    }
    refused(await uploadFile(reader, `${UPLOADS}/preview`, 'contracts.xlsx', good), 403, 'Only a handler of this category can do this.');
    assert.equal((await t.anonymous('GET', `${UPLOADS}/template`)).status, 401);

    const protective = async (on: boolean) => {
      await t.pool.query(`UPDATE operations_state SET protective = $1, reason = $2, since = $3`, [on, on ? 'low_space' : null, on ? t.clock.now() : null]);
      t.app.get(OperationsState).invalidate();
    };
    await protective(true);
    assert.deepEqual(await every(handler, good), [200, 503, 503, 503], 'protective mode: only the template');
    await protective(false);

    await t.pool.query(`UPDATE contract_settings SET enabled = false`);
    for (const who of [handler, reader, admin, partner]) assert.deepEqual(await every(who, good), [404, 404, 404, 404], 'the register Off');
    await t.pool.query(`UPDATE contract_settings SET enabled = true`);

    assert.deepEqual(await every(handler, good), [200, 200, 200, 201]);
    refused(await handler.request('POST', `${UPLOADS}/preview`, {}), 400, 'Choose a file to upload.');
    refused(await uploadFile(handler, `${UPLOADS}/preview`, 'contracts.csv', good), 400, 'Choose an .xlsx file made from the template.');
    for (const path of ['/preview', '/fixes', `?check=${checkId}`]) assert.equal((await uploadFile(handler, `${UPLOADS}${path}`, 'contracts.xlsx', broken)).status, 400, path);
  });

  test("the template holds the person's own choices and isn't kept by the browser", async () => {
    assert.equal((await admin.request('PATCH', `${ADMIN}/categories/${ids.Corporate}`, { status: 'retired', reason: 'Old' })).status, 200);
    const r = await handler.download('GET', `${UPLOADS}/template`);
    assert.deepEqual(['content-type', 'cache-control', 'content-disposition'].map((h) => r.headers.get(h)), [
      XLSX, 'private, no-store', 'attachment; filename="contracts-template.xlsx"',
    ]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.bytes as never);
    const list = (n: number) => (wb.getWorksheet('Lists')!.getColumn(n).values as unknown[]).filter((v) => v !== undefined && v !== null);
    assert.deepEqual([list(1), list(2)], [['Category', 'Software'], ['Department', 'Legal']]);
    assert.deepEqual((await preview(r.bytes)).contracts, []);
  });

  test('the preview: each row, the counts and what was not used; it writes nothing', async () => {
    const file = await workbook(
      [
        row({ 'Row label': 'A' }),
        fixed({ Title: 'Office lease', 'End date': '2026-10-31', 'Row label': 'B' }),
        row({ Title: 'MOU', 'Signed date': '', 'Effective date': '2027-01-01', Category: 'Corporate' }),
        row({ Title: 'Broken', 'Owner email': 'nobody@example.org', 'Row label': 'D' }),
      ],
      [
        { Contract: 'A', Type: 'Payment', 'Due date': '2026-11-01' },
        { Contract: 'B', Type: 'Other', 'Due date': '2026-12-01' },
        { Contract: 'D', Type: 'Other', 'Due date': '2026-01-01' },
        { Contract: 'Z', Type: 'Other', 'Due date': '2026-12-01' },
      ],
      (wb) => {
        wb.getWorksheet('Contracts')!.getCell(1, CONTRACT_HEADINGS.length + 1).value = 'Colour';
        wb.getWorksheet('Obligations')!.getCell(1, OBLIGATION_HEADINGS.length + 1).value = 'Colour';
        wb.getWorksheet('Obligations')!.getCell(1, OBLIGATION_HEADINGS.length + 2).value = 'Weight';
        wb.addWorksheet('Old list').addRow(['x']);
      },
    );
    const before = await written();
    const p = await preview(file);
    assert.deepEqual(await written(), before);
    assert.deepEqual(Object.keys(p).sort(), ['checkId', 'contracts', 'counts', 'notUsed', 'notUsedSheets', 'strays']);
    assert.match(p.checkId, /^[0-9a-f]{64}$/);
    assert.deepEqual(p.contracts.map((k: any) => [k.line, k.title, k.category, k.owner, k.comesInAs, k.result, k.obligations]), [
      [2, 'Cloud ERP licence', 'Software', 'owner', 'active', 'warning', 1],
      [3, 'Office lease', 'Software', 'owner', 'expired', 'warning', 1],
      [4, 'MOU', 'Corporate', 'owner', 'draft', 'warning', 0],
      [5, 'Broken', 'Software', '', null, 'needs_fixing', 1],
    ]);
    assert.deepEqual(p.contracts[3].reasons, ['Owner email: not an active user from the organisation']);
    assert.ok(p.contracts.every((k: object) => !('fields' in k)));
    assert.deepEqual(p.strays, [{ line: 5, contract: 'Z', reason: 'Contract: no contract in the file has this Row label or Reference' }]);
    assert.deepEqual([p.notUsed, p.notUsedSheets], [['Colour', 'Weight'], ['Old list']]);
    assert.deepEqual(p.counts, { ready: 3, needsFixing: 1, obligations: 2, overdue: 1, byStatus: { active: 1, expired: 1, draft: 1 } }, 'of the ready contracts');
    assert.equal((await preview(file)).checkId, p.checkId, 'the same file and register give the same id');
  });

  test('contracts already in the register: named only in a category the person handles', async () => {
    const add = async (title: string) => {
      const r = await handler.request('POST', '/contracts', {
        title, categoryId: ids.Software, counterparty: 'Vendor A', ownerId: ids.owner, picId: ids.owner, termKind: 'open', startOn: '2026-03-12',
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body as { id: string; number: string };
    };
    await add('Secret deal');
    await t.pool.query(`UPDATE contracts SET category_id = $1, reference = 'ÉCO-1'`, [ids.MOA]);
    assert.deepEqual([(await add('Twice')).number, (await add('twice')).number], ['C-0002', 'C-0003']);
    const gone = await add('Gone');
    assert.equal((await handler.request('POST', `/contracts/${gone.id}/withdraw`, { reason: 'Not needed' })).status, 200);
    const p = await preview(await workbook([
      row({ Title: 'Secret deal', Category: 'MOA' }), row({ Title: 'Secret deal' }), row({ Title: 'Taken', Reference: 'éco-1' }), row({ Title: ' TWICE' }), row({ Title: 'Gone' }),
    ]));
    assert.deepEqual(p.contracts.map((k: any) => k.reasons), [
      ['Category: choose one you handle'], [], ['Reference: another contract already has this reference'], ['Already in the register as C-0002'], [],
    ]);
  });

  test('save: the ready rows, with numbers, terms, obligations and history; the others are left', async () => {
    const file = await workbook(
      [
        fixed({ Reference: 'LIC-1', 'Row label': 'A', Value: 1200.5, Currency: 'MYR', Department: 'legal', 'PIC email': 'PIC@example.org', 'Notice period (days)': 60 }),
        row({ Title: 'Broken', Counterparty: '' }),
        row({ Title: 'A draft', 'Signed date': '', 'Effective date': '2027-01-01', Category: 'corporate' }),
      ],
      [
        { Contract: 'A', Type: 'Payment', 'Due date': '2026-12-01', Amount: 100, Currency: 'MYR', Repeats: 'Every month', 'PIC email': 'obpic@example.org' },
        { Contract: 'LIC-1', Type: 'Stamp duty', 'Due date': '2026-11-30' },
      ],
    );
    const before = await written();
    const r = await upload(file, 'Verträge 合同.xlsx');
    assert.deepEqual(r, { uploadId: r.uploadId, contracts: 2, obligations: 2, first: 'C-0001', last: 'C-0002' });
    const contracts = await rows(`SELECT id, number, title, reference, status, upload_id FROM contracts ORDER BY number`);
    assert.deepEqual(contracts.map(({ id: _id, ...k }) => k), [
      { number: 1, title: 'Cloud ERP licence', reference: 'LIC-1', status: 'active', upload_id: r.uploadId },
      { number: 2, title: 'A draft', reference: null, status: 'draft', upload_id: r.uploadId },
    ]);
    const licence = await stored(contracts[0].id);
    const draft = await stored(contracts[1].id);
    const { department_id, pic_id, signed_on, value_amount, created_by } = licence.contract;
    assert.deepEqual([department_id, pic_id, signed_on, value_amount, created_by], [ids.legal, ids.pic, '2026-03-12', '1200.50', ids.handler]);
    assert.deepEqual(licence.terms.map((x) => [x.term_no, x.kind, x.s, x.e, x.value]), [[1, 'initial', '2026-04-01', '2027-03-31', '1200.50']]);
    assert.deepEqual(licence.obligations.map((o) => [o.type, o.title, o.due, o.pic_id, o.amount, o.auto]), [
      ['payment', 'Payment', '2026-12-01', ids.obpic, '100.00', false],
      ['stamp_duty', 'Stamp duty', '2026-11-30', ids.pic, null, false],
      ['renewal_decision', 'Renewal decision', '2027-01-30', ids.pic, null, true],
    ]);
    assert.deepEqual(licence.events.map((e) => e.kind), ['created', 'obligation_added', 'obligation_added', 'signed', 'obligation_added']);
    assert.deepEqual([draft.terms, draft.obligations, draft.events.map((e) => e.kind)], [[], [], ['created']]);
    assert.deepEqual(await rows(`SELECT detail, actor_id FROM contract_events WHERE kind = 'created' ORDER BY seq`), [
      { detail: { number: 'C-0001', uploadId: r.uploadId }, actor_id: ids.handler },
      { detail: { number: 'C-0002', uploadId: r.uploadId }, actor_id: ids.handler },
    ]);

    const [{ seq }] = await rows(`SELECT max(seq) AS seq FROM contract_events`);
    assert.deepEqual(await rows(`SELECT id, file_name, contract_count, obligation_count, uploaded_by, uploaded_at, last_event_seq, undone_at FROM contract_uploads`), [
      { id: r.uploadId, file_name: 'Verträge 合同.xlsx', contract_count: 2, obligation_count: 2, uploaded_by: ids.handler, uploaded_at: t.clock.now(), last_event_seq: seq, undone_at: null },
    ]);
    assert.deepEqual(await rows(`SELECT actor_user_id, subject_type, subject_id, detail FROM audit_events WHERE action = 'contracts.uploaded'`), [
      { actor_user_id: ids.handler, subject_type: 'contract_upload', subject_id: r.uploadId, detail: { uploadId: r.uploadId, contracts: 2, obligations: 2 } },
    ]);
    const after = await written();
    assert.deepEqual([after.audit - before.audit, after.notices - before.notices, after.emails - before.emails], [1, 0, 0], 'one audit row, no notice, no email');
  });

  test('uploaded equals typed in: fields, terms, obligations, history and the next reminders', async () => {
    const signed = { signedOn: '2026-03-12' };
    const cases: Array<{ cells: Cells; obligations: Cells[]; form: Record<string, unknown>; add: Array<Record<string, unknown>>; sign?: Record<string, unknown> }> = [
      {
        cells: fixed({
          Title: 'Licence', 'End date': '2027-01-31', Renewal: 'By decision', 'Notice period (days)': 45, Value: '12,000', Currency: 'MYR', Department: 'Legal',
          'PIC email': 'pic@example.org', 'Document reference': 'File 7', Notes: 'Two lines\nof notes',
        }),
        obligations: [
          { Type: 'Payment', Title: 'Licence fee', 'Due date': '2026-11-20', 'PIC email': 'obpic@example.org', Amount: 1000, Currency: 'MYR', Repeats: 'Every month', 'Repeat until': '2027-03-20' },
          { Type: 'Stamp duty', 'Due date': '2026-11-05' },
        ],
        form: {
          termKind: 'fixed', startOn: '2026-04-01', endOn: '2027-01-31', renewal: 'decision', noticeDays: 45, valueAmount: '12000.00', valueCurrency: 'MYR',
          departmentId: ids.legal, picId: ids.pic, documentRef: 'File 7', notes: 'Two lines\nof notes',
        },
        add: [
          { type: 'payment', title: 'Licence fee', dueOn: '2026-11-20', picId: ids.obpic, amount: '1000.00', currency: 'MYR', repeat: { rule: { every: 'month', day: 20 }, end: { until: '2027-03-20' } } },
          { type: 'stamp_duty', title: 'Stamp duty', dueOn: '2026-11-05', picId: ids.pic },
        ],
        sign: signed,
      },
      {
        cells: fixed({ Title: 'Renews itself', 'Effective date': '2025-12-16', 'End date': '2026-12-15', Renewal: 'Renews automatically' }),
        obligations: [],
        form: { termKind: 'fixed', startOn: '2025-12-16', endOn: '2026-12-15', renewal: 'auto' },
        add: [],
        sign: signed,
      },
      {
        cells: row({ Title: 'Cleaning', 'Signed date': '', Signed: 'Yes', 'Effective date': '2024-01-01', 'Review date': '2026-12-10' }),
        obligations: [],
        form: { termKind: 'open', startOn: '2024-01-01', reviewOn: '2026-12-10' },
        add: [],
        sign: { dateNotKnown: true },
      },
      {
        cells: row({ Title: 'Conditional', Conditional: 'Yes', Term: 'One-off', 'Review date': '' }),
        obligations: [{ Type: 'Condition', Title: 'Board approval', 'Due date': '2026-11-16' }],
        form: { termKind: 'one_off', startOn: '2026-03-12', conditional: true },
        add: [{ type: 'condition', title: 'Board approval', dueOn: '2026-11-16', picId: ids.owner }],
        sign: signed,
      },
      {
        cells: row({ Title: 'Draft', 'Signed date': '', 'Effective date': '2026-12-01' }),
        obligations: [{ Type: 'Other', 'Due date': '2026-11-01' }],
        form: { termKind: 'open', startOn: '2026-12-01', reviewOn: '2027-06-01' },
        add: [{ type: 'other', title: 'Other', dueOn: '2026-11-01', picId: ids.owner }],
      },
    ];
    // The file first: the upload refuses a contract already in the register, the form doesn't.
    await upload(
      await workbook(
        cases.map((k, i) => ({ ...k.cells, 'Row label': `R${i}` })),
        cases.flatMap((k, i) => k.obligations.map((o) => ({ Contract: `R${i}`, ...o }))),
      ),
    );
    const post = async (path: string, body: unknown) => {
      const r = await handler.request('POST', path, body);
      assert.ok(r.status < 300, `${path}: ${JSON.stringify(r.body)}`);
      return r.body;
    };
    for (const k of cases) {
      const { id } = await post('/contracts', { title: k.cells.Title, categoryId: ids.Software, counterparty: 'Vendor A', ownerId: ids.owner, picId: ids.owner, ...k.form });
      for (const o of k.add) await post(`/contracts/${id}/obligations`, o);
      if (k.sign) await post(`/contracts/${id}/sign`, k.sign);
    }
    const compare = async () => {
      const all = await notices();
      for (const { cells, sign } of cases) {
        const title = cells.Title as string;
        const [uploaded, typed, ...more] = await idsOf(title);
        assert.deepEqual(more, []);
        assert.deepEqual(await stored(uploaded), await stored(typed), title);
        const sent = (id: string) => all.filter((n) => n.contract === id).map(({ contract: _contract, ...n }) => n);
        assert.deepEqual(sent(uploaded), sent(typed), title);
        if (all.length > 0) assert.equal(sent(uploaded).length > 0, sign !== undefined, `${title}: a signed contract is followed up, a draft never`);
      }
      return all.length;
    };
    assert.equal(await compare(), 0);
    for (let d = 0; d < 45; d += 1) await runDaily(new Date(Date.UTC(2026, 10, 10 + d)).toISOString().slice(0, 10));
    assert.ok((await compare()) > 0);
  });

  test('dates already past (design 6.4), then a daily run that sends only what is listed', async () => {
    const r = await upload(
      await workbook(
        [
          fixed({ Title: 'Ended', 'End date': '2026-10-31', 'Notice period (days)': 30 }),
          fixed({ Title: 'Ended, by decision', 'End date': '2026-10-31', Renewal: 'By decision' }),
          fixed({ Title: 'Ended, conditional', 'End date': '2026-11-08', Conditional: 'Yes', 'Row label': 'cond' }),
          fixed({ Title: 'Renews', 'Signed date': '2023-10-01', 'Effective date': '2023-11-01', 'End date': '2024-10-31', Renewal: 'Renews automatically', 'Notice period (days)': 60 }),
          fixed({
            Title: 'Renewed before', 'Signed date': '2015-03-01', 'Effective date': '2015-04-01', 'Current term started': '2025-04-01', 'End date': '2026-03-31', Renewal: 'Renews automatically',
            Value: 500, Currency: 'MYR',
          }),
          fixed({ Title: 'Deadline past', 'End date': '2026-12-31', 'Notice period (days)': 90 }),
          row({ Title: 'Late payment', 'Row label': 'late' }),
          row({ Title: 'Review past', 'Review date': '2026-10-01' }),
          fixed({
            Title: 'Renews, conditional', 'Signed date': '2024-10-01', 'Effective date': '2024-11-01', 'End date': '2025-10-31', Renewal: 'Renews automatically', Conditional: 'Yes',
            'Row label': 'cond auto',
          }),
          fixed({ Title: 'Old draft', 'Signed date': '', 'Effective date': '2020-01-01', 'End date': '2020-12-31', Renewal: 'Renews automatically', 'Row label': 'draft' }),
        ],
        [
          { Contract: 'cond', Type: 'Condition', 'Due date': '2027-06-01' },
          { Contract: 'cond auto', Type: 'Condition', 'Due date': '2027-06-01' },
          { Contract: 'late', Type: 'Payment', 'Due date': '2026-11-01' },
          { Contract: 'draft', Type: 'Payment', 'Due date': '2020-02-01' },
        ],
      ),
    );
    assert.equal(r.contracts, 10);
    const at = async (title: string) => stored((await idsOf(title))[0]);
    const expected: Record<string, { status: string; termNo: number; endOn: string | null; terms: string[]; obligations: string[] }> = {
      Ended: { status: 'expired', termNo: 1, endOn: '2026-10-31', terms: ['initial 2026-04-01 2026-10-31'], obligations: [] },
      'Ended, by decision': { status: 'expired', termNo: 1, endOn: '2026-10-31', terms: ['initial 2026-04-01 2026-10-31'], obligations: [] },
      'Ended, conditional': { status: 'expired', termNo: 1, endOn: '2026-11-08', terms: ['initial 2026-04-01 2026-11-08'], obligations: ['condition 2027-06-01 open'] },
      Renews: {
        status: 'active',
        termNo: 4,
        endOn: '2027-10-31',
        terms: ['initial 2023-11-01 2024-10-31', 'automatic 2024-11-01 2025-10-31', 'automatic 2025-11-01 2026-10-31', 'automatic 2026-11-01 2027-10-31'],
        obligations: ['renewal_decision 2027-09-01 open'],
      },
      'Renewed before': {
        status: 'active',
        termNo: 3,
        endOn: '2027-03-31',
        terms: ['before 2015-04-01 2025-03-31', 'initial 2025-04-01 2026-03-31', 'automatic 2026-04-01 2027-03-31'],
        obligations: [],
      },
      'Deadline past': { status: 'active', termNo: 1, endOn: '2026-12-31', terms: ['initial 2026-04-01 2026-12-31'], obligations: ['renewal_decision 2026-11-09 open'] },
      'Late payment': { status: 'active', termNo: 1, endOn: null, terms: ['initial 2026-03-12 null'], obligations: ['payment 2026-11-01 open', 'review 2027-06-01 open'] },
      'Review past': { status: 'active', termNo: 1, endOn: null, terms: ['initial 2026-03-12 null'], obligations: ['review 2026-11-09 open'] },
      'Renews, conditional': {
        status: 'pending_conditions',
        termNo: 3,
        endOn: '2027-10-31',
        terms: ['initial 2024-11-01 2025-10-31', 'automatic 2025-11-01 2026-10-31', 'automatic 2026-11-01 2027-10-31'],
        obligations: ['condition 2027-06-01 open'],
      },
      'Old draft': { status: 'draft', termNo: 1, endOn: '2020-12-31', terms: [], obligations: ['payment 2020-02-01 open'] },
    };
    const asExpected = async (when: string) => {
      for (const [title, want] of Object.entries(expected)) {
        const { contract, terms, obligations } = await at(title);
        assert.deepEqual(
          { status: contract.status, termNo: contract.term_no, endOn: contract.end_on, terms: terms.map((x) => `${x.kind} ${x.s} ${x.e}`), obligations: obligations.map((o) => `${o.type} ${o.due} ${o.status}`) },
          want,
          `${title}, ${when}`,
        );
      }
    };
    await asExpected('as saved');
    assert.deepEqual(await notices(), []);
    const renews = await at('Renews');
    assert.deepEqual(
      renews.events.map((e) => [e.kind, e.actor_id]),
      [['created', ids.handler], ['signed', ids.handler], ['renewed_automatically', null], ['renewed_automatically', null], ['renewed_automatically', null], ['obligation_added', null]],
      'no Renewal decision was made for a term already over',
    );
    assert.deepEqual(renews.events[3].detail, { termNo: 3, previous: { startOn: '2024-11-01', endOn: '2025-10-31' }, next: { startOn: '2025-11-01', endOn: '2026-10-31' } });
    assert.deepEqual((await at('Renewed before')).terms.map((x) => [x.value, x.actor_id]), [[null, ids.handler], ['500.00', ids.handler], ['500.00', null]]);
    assert.deepEqual((await at('Ended')).events.map((e) => e.kind), ['created', 'signed', 'expired']);

    const sent = async () => (await notices()).map((n) => `${n.who}: ${n.summary}`).sort();
    const sameDay = ['handler: Late payment: Payment overdue by 8 days (due 1 Nov 2026)', 'owner: Late payment: Payment overdue by 8 days (due 1 Nov 2026)'];
    await runDaily('2026-11-09');
    await asExpected('after a daily run the same day');
    assert.deepEqual(await sent(), sameDay, 'nothing yet about what is due today');
    await runDaily('2026-11-10');
    await asExpected('after the next daily run');
    assert.deepEqual(await sent(), [
      ...sameDay,
      'owner: Deadline past: Renewal decision overdue by 1 day (due 9 Nov 2026)',
      'owner: Review past: Review overdue by 1 day (due 9 Nov 2026)',
    ].sort());
  });

  test('the 2015 example renews to 2028-03-31', async () => {
    const file = await workbook([
      fixed({ 'Signed date': '2015-03-12', 'Effective date': '2015-04-01', 'Current term started': '2026-04-01', 'End date': '2027-03-31', Renewal: 'Renews automatically' }),
    ]);
    assert.ok((await preview(file)).contracts[0].filled.includes('Next renewal runs to 31 March 2028'));
    await upload(file);
    const ends = async () => (await rows(`SELECT end_on::text AS ends FROM contracts`))[0].ends;
    await runDaily('2027-03-31');
    assert.equal(await ends(), '2027-03-31');
    await runDaily('2027-04-01');
    assert.equal(await ends(), '2028-03-31');
  });

  test('a stray obligation blocks saving, and so does a file with nothing ready', async () => {
    const before = await written();
    const stray = await workbook([row()], [{ Contract: 'Nobody', Type: 'Other', 'Due date': '2026-12-01' }]);
    refused(await save(stray, (await preview(stray)).checkId), 400, 'Some obligations name no contract in the file. Fix or remove them first.');
    for (const none of [await workbook([row({ Title: '' })]), await workbook([])]) refused(await save(none, (await preview(none)).checkId), 400, NONE_READY);
    assert.deepEqual(await written(), before);
  });

  test('something changed since the preview: nothing is saved', async () => {
    const unchanged = (r: Reply, what: string) => refused(r, 409, CHANGED, what);
    const file = await workbook([row(), row({ Title: 'Second', Category: 'Corporate' })]);
    const { checkId } = await preview(file);
    const before = await written();
    unchanged(await save(file, undefined), 'no check');
    unchanged(await save(file, ''), 'an empty check');
    unchanged(await save(file, checkId.replace(/^./, (c: string) => (c === '0' ? '1' : '0'))), 'a wrong check');
    unchanged(await save(file, `${checkId}&check=${checkId}`), 'two checks');
    unchanged(await save(await workbook([row(), row({ Title: 'Other', Category: 'Corporate' })]), checkId), 'a different file');

    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [ids.owner]);
    unchanged(await save(file, checkId), 'the owner disabled');
    await t.pool.query(`UPDATE users SET status = 'active' WHERE id = $1`, [ids.owner]);

    await t.pool.query(`UPDATE contract_group_rights SET removed_by = $2, removed_at = now() WHERE id = $1`, [ids.corporateRight, ids.admin]);
    unchanged(await save(file, checkId), 'Handle removed on one of two categories');
    await t.pool.query(`UPDATE contract_group_rights SET removed_by = NULL, removed_at = NULL WHERE id = $1`, [ids.corporateRight]);

    const endsToday = await workbook([fixed({ 'End date': '2026-11-09' })]);
    const today = await preview(endsToday);
    assert.equal(today.contracts[0].comesInAs, 'active');
    assert.deepEqual(await written(), before);
    t.clock.advanceSeconds(14 * 3600);
    handler = await t.signIn('handler@example.org'); // a session lasts 12 hours
    unchanged(await save(endsToday, today.checkId), 'midnight passed onto its end date');
    assert.deepEqual([(await written()).contracts, (await written()).uploads], [0, 0]);
    assert.equal((await save(file, checkId)).status, 201, 'a new day alone changes nothing');
  });

  /** The app's connections held up by a lock. */
  const waiting = async (): Promise<number> =>
    (await rows(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND usename = 'kainow_app' AND wait_event_type = 'Lock'`))[0].n;
  const pause = () => new Promise((r) => setTimeout(r, 25));
  /** Waits until the app is held up by a lock. */
  const heldUp = async () => {
    for (let i = 0; i < 200; i += 1) {
      if ((await waiting()) > 0) return;
      await pause();
    }
    assert.fail('the save never waited');
  };
  /** Runs one change on its own, giving up after half a second behind a lock. Says whether it went through. */
  const goesThrough = async (sql: string, values: unknown[]): Promise<boolean> => {
    const c = await t.pool.connect();
    try {
      await c.query(`BEGIN`);
      await c.query(`SET LOCAL lock_timeout = '500ms'`);
      await c.query(sql, values);
      await c.query('COMMIT');
      return true;
    } catch (err) {
      await c.query('ROLLBACK');
      assert.equal((err as { code?: string }).code, '55P03');
      return false;
    } finally {
      c.release();
    }
  };

  test('what decides is the check inside the saving transaction', async () => {
    const file = await workbook([row()]);
    const { checkId } = await preview(file);
    const c = await t.pool.connect();
    try {
      for (const [change, back, id] of [
        [`UPDATE users SET status = 'disabled' WHERE id = $1`, `UPDATE users SET status = 'active' WHERE id = $1`, ids.owner],
        [`UPDATE contract_categories SET status = 'retired' WHERE id = $1`, `UPDATE contract_categories SET status = 'active' WHERE id = $1`, ids.Software],
      ]) {
        await c.query('BEGIN');
        await c.query(`SELECT pg_advisory_xact_lock(hashtext('kainow.contract-upload'))`);
        const saving = save(file, checkId);
        await heldUp();
        await t.pool.query(change, [id]);
        await c.query('COMMIT');
        refused(await saving, 409, CHANGED, change);
        await t.pool.query(back, [id]);
      }
    } finally {
      c.release();
    }
    assert.equal((await written()).contracts, 0);
  });

  test('saves wait their turn without each holding a database connection', async () => {
    const file = await workbook([row()]);
    const { checkId } = await preview(file);
    const c = await t.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('kainow.contract-upload'))`);
      const saving = [1, 2, 3, 4].map(() => save(file, checkId));
      await heldUp();
      for (let i = 0; i < 80; i += 1) {
        assert.equal(await waiting(), 1);
        await pause();
      }
      await c.query('COMMIT');
      // The refused ones pass the turn on as well.
      assert.deepEqual((await Promise.all(saving)).map((r) => r.status).sort(), [201, 409, 409, 409]);
    } finally {
      c.release();
    }
    assert.equal((await upload(await workbook([row({ Title: 'Later' })]))).contracts, 1);
  });

  test('an account disabled during an upload by an Administrator: one waits for the other, with no deadlock', async () => {
    ids.admin2 = await seedUser(t.pool, 'admin2@example.org', 'enterprise_administrator'); // its id comes after the owner's
    await t.pool.query(
      `INSERT INTO contract_group_members (id, group_id, user_id, added_by, added_at) SELECT gen_random_uuid(), id, $1, $2, now() FROM contract_groups WHERE name = 'Software desk'`,
      [ids.admin2, ids.admin],
    );
    handler = await t.signIn('admin2@example.org');
    const file = await workbook([row()]);
    const { checkId } = await preview(file);
    const c = await t.pool.connect();
    try {
      // As UsersService.disable: every active Administrator first, then the person.
      await c.query('BEGIN');
      await c.query(`SET LOCAL lock_timeout = '3s'`);
      await c.query(`SELECT id FROM users WHERE role = 'enterprise_administrator' AND status = 'active' ORDER BY id FOR UPDATE`);
      const saving = save(file, checkId);
      await heldUp();
      await c.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [ids.owner]);
      await c.query('COMMIT');
      refused(await saving, 409, CHANGED);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });

  test('a Reference taken by a form save in between is the same refusal', async () => {
    const file = await workbook([row({ Title: 'First' }), row({ Title: 'Second', Reference: 'PO-9' })]);
    const { checkId } = await preview(file);
    const c = await t.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(
        `INSERT INTO contracts (id, number, reference, title, category_id, counterparty, owner_id, pic_id, term_kind, start_on, status, created_by, created_at, updated_at)
         VALUES (gen_random_uuid(), nextval('contract_number_seq'), 'po-9', 'By form', $1, 'Vendor B', $2, $2, 'open', '2026-01-01', 'draft', $2, now(), now())`,
        [ids.Software, ids.owner],
      );
      const saving = save(file, checkId);
      await heldUp();
      const edit = `UPDATE contract_categories SET description = 'New' WHERE id = $1`;
      assert.deepEqual([await goesThrough(edit, [ids.Software]), await goesThrough(edit, [ids.Corporate])], [false, true], 'only the categories in the file are held');
      await c.query('COMMIT');
      refused(await saving, 409, CHANGED);
    } finally {
      c.release();
    }
    assert.deepEqual(await rows(`SELECT title FROM contracts`), [{ title: 'By form' }]);
    assert.equal((await written()).uploads, 0);
  });

  test('the same file again adds nothing', async () => {
    const file = await workbook([row(), row({ Title: 'Second' })]);
    const { checkId } = await preview(file);
    assert.equal((await save(file, checkId)).status, 201);
    refused(await save(file, checkId), 409, CHANGED);
    const again = await preview(file);
    assert.deepEqual(again.contracts.map((k: any) => k.reasons), [['Already in the register as C-0001'], ['Already in the register as C-0002']]);
    refused(await save(file, again.checkId), 400, NONE_READY);
    assert.equal((await written()).contracts, 2);
  });

  test('two saves at once: one set of contracts', async () => {
    const file = await workbook([row(), row({ Title: 'Second' })]);
    const { checkId } = await preview(file);
    const both = await Promise.all([save(file, checkId), save(file, checkId)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    assert.equal(both.find((r) => r.status === 409)?.body.message, CHANGED);
    const now = await written();
    assert.deepEqual([now.contracts, now.uploads], [2, 1]);
  });

  test('a failure in the last contract saves none', async () => {
    await t.pool.query(`CREATE FUNCTION fail_last() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'made to fail'; END $$`);
    await t.pool.query(`CREATE TRIGGER fail_last BEFORE INSERT ON contracts FOR EACH ROW WHEN (NEW.title = 'Last') EXECUTE FUNCTION fail_last()`);
    const file = await workbook([row({ 'Row label': 'A' }), row({ Title: 'Last' })], [{ Contract: 'A', Type: 'Other', 'Due date': '2026-12-01' }]);
    const { checkId } = await preview(file);
    const before = await written();
    assert.equal((await save(file, checkId)).status, 500);
    assert.deepEqual(await written(), before);
    await t.pool.query(`DROP TRIGGER fail_last ON contracts`);
    assert.equal((await save(file, checkId)).status, 201);
  });

  test("a row the database refuses: nothing is saved, and none of its text is logged, by upload or by form", async () => {
    await t.pool.query(`ALTER TABLE contracts ADD CONSTRAINT made_to_fail CHECK (title <> 'Secret title')`);
    const file = await workbook([row({ Title: 'Fine' }), row({ Title: 'Secret title', Counterparty: 'Secret party', Value: 98765, Currency: 'MYR', Notes: 'Secret notes' })]);
    const { checkId } = await preview(file);
    const before = await written();
    const form = {
      title: 'Secret title', categoryId: ids.Software, counterparty: 'Secret party', ownerId: ids.owner, picId: ids.owner, termKind: 'open', startOn: '2026-01-01', notes: 'Secret notes',
      valueAmount: '98765.00', valueCurrency: 'MYR',
    };
    for (const send of [() => save(file, checkId), () => handler.request('POST', '/contracts', form)]) {
      const cap = captureLogs();
      let r: Reply;
      try {
        r = await send();
      } finally {
        cap.stop();
      }
      assert.deepEqual([r.status, r.body], [500, { statusCode: 500, message: 'Internal server error' }]);
      const log = cap.lines.join('\n');
      assert.match(log, /23514.*made_to_fail/);
      for (const text of ['Secret', '98765', 'Vendor A', 'contracts.xlsx']) assert.ok(!log.includes(text), `${text} in: ${log}`);
      assert.deepEqual(await written(), before);
    }
  });

  test('the rows to fix: only faulty contracts with all their obligations, and strays; corrected, they are ready', async () => {
    const file = await workbook(
      [
        row({ Title: 'Fine', 'Row label': 'fine' }),
        row({ Title: 'No party', Counterparty: '', 'Row label': 'party' }),
        row({ Title: 'Same', Reference: 'S-1' }),
        row({ Title: 'Bad obligation', 'Row label': 'ob' }),
        row({ Title: 'Same too', Reference: 's-1' }),
      ],
      [
        { Contract: 'fine', Type: 'Other', 'Due date': '2026-12-01' },
        { Contract: 'ob', Type: 'Payment', 'Due date': '03/04/2027' },
        { Contract: 'nobody', Type: 'Notice', 'Due date': '2026-12-02' },
        { Contract: 'party', Type: 'Other', 'Due date': '2026-12-03' },
        { Contract: 'ob', Type: 'Deliverable', 'Due date': '2026-12-04' },
      ],
    );
    const before = await written();
    const r = await handler.download('POST', `${UPLOADS}/fixes`, await multipart('contracts.xlsx', file));
    assert.equal(r.status, 200);
    assert.deepEqual(await written(), before);
    assert.deepEqual(['content-type', 'cache-control', 'content-disposition'].map((h) => r.headers.get(h)), [
      XLSX, 'private, no-store', 'attachment; filename="contracts-to-fix.xlsx"',
    ]);
    const read = await readSheets(
      { originalname: 'x.xlsx', buffer: r.bytes },
      [
        { ...CONTRACTS_SHEET, headings: [...CONTRACT_HEADINGS, TO_FIX], ignored: [] },
        { ...OBLIGATIONS_SHEET, headings: [...OBLIGATION_HEADINGS, TO_FIX], ignored: [] },
      ],
      OTHER_SHEETS,
    );
    assert.ok(!('error' in read));
    // The row numbers are those of this file, not of the one uploaded.
    const badDate = 'Due date: write it as 2027-03-31, or use an Excel date';
    assert.deepEqual(read.sheets.Contracts.rows.map((x) => [x.line, x.cells.Title, x.cells['Signed date'], x.cells[TO_FIX]]), [
      [2, 'No party', '2026-03-12', 'Counterparty missing'],
      [3, 'Same', '2026-03-12', 'Reference: also used on row 5'],
      [4, 'Bad obligation', '2026-03-12', `Obligations row 2: ${badDate}`],
      [5, 'Same too', '2026-03-12', 'Reference: also used on row 3'],
    ]);
    assert.deepEqual(read.sheets.Obligations.rows.map((x) => [x.line, x.cells.Contract, x.cells['Due date'], x.cells[TO_FIX] ?? '']), [
      [2, 'ob', '03/04/2027', badDate],
      [3, 'nobody', '2026-12-02', 'Contract: no contract in the file has this Row label or Reference'],
      [4, 'party', '2026-12-03', ''],
      [5, 'ob', '2026-12-04', ''],
    ]);

    await upload(await workbook([row({ Title: 'Fine' })]));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.bytes as never);
    const contract = (line: number, heading: string, v: string) => (wb.getWorksheet('Contracts')!.getCell(line, CONTRACT_HEADINGS.indexOf(heading) + 1).value = v);
    const obligation = (line: number, heading: string, v: string) => (wb.getWorksheet('Obligations')!.getCell(line, OBLIGATION_HEADINGS.indexOf(heading) + 1).value = v);
    contract(2, 'Counterparty', 'Vendor C');
    contract(5, 'Reference', 'S-2');
    obligation(2, 'Due date', '2027-04-03');
    obligation(3, 'Contract', 'party');
    const corrected = Buffer.from(await wb.xlsx.writeBuffer());
    const p = await preview(corrected);
    assert.deepEqual([p.contracts.map((k: any) => k.reasons), p.strays, p.notUsed, p.notUsedSheets], [[[], [], [], []], [], [], []]);
    assert.deepEqual(p.counts, { ready: 4, needsFixing: 0, obligations: 4, overdue: 0, byStatus: { active: 4 } });
    const saved = await upload(corrected);
    assert.deepEqual([saved.contracts, saved.obligations], [4, 4]);
  });

  test("characters the database or a spreadsheet can't hold: a reason, never a failure", async () => {
    // In a spreadsheet, _x0000_ stands for the character with that code.
    const file = await workbook([row({ 'Owner email': 'ow_x0000_ner@example.org' }), row({ Title: 'Ha_xD800_lf' }), row({ Title: 'O_xFFFF_dd', Counterparty: '' })]);
    const p = await preview(file);
    assert.deepEqual(p.contracts.map((k: any) => k.reasons), [
      ['Owner email: not an active user from the organisation'], ["Title: holds a character that can't be saved. Type the text again"], ['Counterparty missing'],
    ]);
    const fix = await handler.download('POST', `${UPLOADS}/fixes`, await multipart('contracts.xlsx', file));
    assert.equal(fix.status, 200);
    assert.equal((await preview(fix.bytes)).contracts.length, 3, 'the file of rows to fix can be read');
  });
});
