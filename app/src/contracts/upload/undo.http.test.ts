import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import type { PoolClient } from 'pg';
import { uuidv7 } from '../../common/uuid7';
import { stillRelevant } from '../../email/relevance';
import { OperationsState } from '../../ops/state';
import { type Cells, fixed, row, untilHeldUp, uploadContracts, workbook } from '../../testing/contract-uploads';
import { SKIP_NO_DB } from '../../testing/db';
import { type Client, type Reply, type TestApp, startTestApp } from '../../testing/http';
import { captureLogs } from '../../testing/logs';
import { seedProject, seedUser } from '../../testing/projects';
import { runContractsDaily } from '../daily';

const ADMIN = '/admin/contracts';
const UPLOADS = '/contracts/uploads';
const HANDLER_ONLY = 'Only a handler of this category can do this.';
const TOO_LATE = 'An upload can be undone for 7 days.';
const ALREADY = 'This upload has already been undone.';
const changed = (...numbers: string[]) => `These contracts have changed since the upload: ${numbers.join(', ')}. Nothing was undone.`;
const DAY = 86_400_000;

// The test clock starts on 9 Nov 2026, 10:00 (UTC+8).
describe('undoing an upload (D185)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let admin: Client;
  let handler: Client;
  let colleague: Client;
  let reader: Client;
  let obpic: Client;
  let pm: Client;
  let partner: Client;
  const ids: Record<string, string> = {};

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['handler', 'colleague', 'reader', 'owner', 'obpic', 'pm']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.partner = await seedUser(t.pool, 'partner@partnerco.example');
    partner = await t.signIn('partner@partnerco.example'); // signed in first: an outside account gets no emailed code
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.partner]);
    admin = await t.signIn('admin@example.org');
    handler = await t.signIn('handler@example.org');
    colleague = await t.signIn('colleague@example.org');
    reader = await t.signIn('reader@example.org');
    obpic = await t.signIn('obpic@example.org');
    pm = await t.signIn('pm@example.org');
    await ok(admin, 'PUT', `${ADMIN}/settings`, { settings: { enabled: true }, reason: 'Start' });
    for (const name of ['Software', 'Corporate']) ids[name] = (await ok(admin, 'POST', `${ADMIN}/categories`, { name, financial: false, reason: 'Set up' })).id;
    const group = async (name: string, members: string[], level: string, categoryId: string) => {
      const g = (await ok(admin, 'POST', `${ADMIN}/groups`, { name, reason: 'Set up' })).id;
      for (const userId of members) await ok(admin, 'POST', `${ADMIN}/groups/${g}/members`, { userId, reason: 'Set up' });
      return (await ok(admin, 'POST', `${ADMIN}/groups/${g}/rights`, { scope: 'category', categoryId, level, reason: 'Set up' })).id;
    };
    await group('Software desk', [ids.handler, ids.colleague], 'handle', ids.Software);
    ids.corporateRight = await group('Corporate desk', [ids.handler, ids.colleague], 'handle', ids.Corporate);
    await group('Readers', [ids.reader], 'read', ids.Software);
  });
  afterEach(async () => {
    await t?.close();
  });

  const ok = async (who: Client, method: string, path: string, body?: unknown) => {
    const r = await who.request(method, path, body);
    assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const rows = async (sql: string, values: unknown[] = []): Promise<any[]> => (await t.pool.query(sql, values)).rows;
  const refused = (r: Reply, status: number, message: string, what?: string) => assert.deepEqual([r.status, r.body.message], [status, message], what);
  const undo = (id: string, reason: unknown = 'Wrong file', who = handler) => who.request('POST', `${UPLOADS}/${id}/undo`, { reason });
  const recent = async (who = handler) => (await ok(who, 'GET', UPLOADS)).uploads;
  const runDaily = (day: string) => runContractsDaily({ pool: t.pool, appUrl: 'https://kainow.example.org' }, new Date(`${day}T01:00:00Z`));
  const uploaded = (uploadId: string) =>
    rows(`SELECT id, 'C-' || lpad(number::text, 4, '0') AS no, title, status, status_reason AS reason FROM contracts WHERE upload_id = $1 ORDER BY number`, [uploadId]);
  /** Everything an undo could write, so that a refusal can be shown to have written nothing. */
  const state = async () => ({
    uploads: await rows(`SELECT * FROM contract_uploads ORDER BY id`),
    contracts: await rows(`SELECT id, status, status_reason, updated_at FROM contracts ORDER BY id`),
    obligations: await rows(`SELECT id, status, reason FROM contract_obligations ORDER BY id`),
    events: await rows(`SELECT max(seq) AS seq FROM contract_events`),
    audit: await rows(`SELECT count(*)::int AS n FROM audit_events WHERE action = 'contracts.upload_undone'`),
  });
  const contractNotices = async () => rows(`SELECT link, summary FROM notifications WHERE link LIKE '#/contracts/%'`);

  test('undo: withdrawn with the reason, obligations cancelled, no more reminders, and the file can be uploaded again', async () => {
    const file = await workbook(
      [
        fixed({ Reference: 'LIC-1', Renewal: 'By decision', 'End date': '2026-12-09' }),
        row({ Title: 'Cleaning', 'Review date': '2026-11-16' }),
        fixed({ Title: 'Ended', 'End date': '2026-10-31', 'Row label': 'ended' }),
        row({ Title: 'Conditional', Category: 'Corporate', Conditional: 'Yes', 'Row label': 'cond' }),
        row({ Title: 'A draft', 'Signed date': '', 'Effective date': '2027-01-01', 'Row label': 'draft' }),
      ],
      [
        { Contract: 'LIC-1', Type: 'Payment', 'Due date': '2026-11-01', Repeats: 'Every month' },
        { Contract: 'ended', Type: 'Deliverable', 'Due date': '2026-11-02' },
        { Contract: 'cond', Type: 'Condition', 'Due date': '2026-11-16' },
        { Contract: 'draft', Type: 'Other', 'Due date': '2026-11-16' },
      ],
    );
    const byHand = await ok(handler, 'POST', '/contracts', {
      title: 'By hand', categoryId: ids.Software, counterparty: 'Vendor B', ownerId: ids.owner, picId: ids.owner, termKind: 'open', startOn: '2026-01-01',
    });
    const first = await uploadContracts(handler, file);
    const before = await uploaded(first.uploadId);
    assert.deepEqual(before.map((k) => k.status), ['active', 'active', 'expired', 'pending_conditions', 'draft']);
    const open = await rows(`SELECT id, contract_id AS contract FROM contract_obligations WHERE status = 'open'`);
    assert.equal(open.length, 7, 'four from the file and three made by Kainow');
    const [{ seq }] = await rows(`SELECT last_event_seq AS seq FROM contract_uploads`);
    t.clock.advanceMinutes(5);

    const r = await undo(first.uploadId.toUpperCase(), '  Wrong file '); // recorded under the id as stored
    assert.deepEqual([r.status, r.body], [200, { withdrawn: 5 }]);
    assert.deepEqual(await uploaded(first.uploadId), before.map((k) => ({ ...k, status: 'withdrawn', reason: 'Wrong file' })));
    const at = t.clock.now();
    assert.deepEqual(
      await rows(`SELECT DISTINCT status, reason, closed_by, closed_at FROM contract_obligations`),
      [{ status: 'cancelled', reason: 'Wrong file', closed_by: ids.handler, closed_at: at }],
    );
    const events = await rows(`SELECT contract_id AS contract, obligation_id AS obligation, kind, actor_id AS actor, at, reason, detail FROM contract_events WHERE seq > $1 ORDER BY seq`, [seq]);
    const by = { actor: ids.handler, at, reason: 'Wrong file' };
    const key = (e: { contract: string; obligation: string | null }) => `${e.contract} ${e.obligation}`;
    const sorted = <E extends { contract: string; obligation: string | null }>(list: E[]) => [...list].sort((a, b) => (key(a) < key(b) ? -1 : 1));
    assert.deepEqual(sorted(events), sorted([
      ...open.map((o) => ({ contract: o.contract, obligation: o.id, kind: 'obligation_cancelled', ...by, detail: null })),
      ...before.map((k) => ({ contract: k.id, obligation: null, kind: 'withdrawn', ...by, detail: { previous: k.status, next: 'withdrawn' } })),
    ]));
    assert.deepEqual(await rows(`SELECT undone_by, undone_at, undo_reason FROM contract_uploads`), [{ undone_by: ids.handler, undone_at: at, undo_reason: 'Wrong file' }]);
    assert.deepEqual(await rows(`SELECT actor_user_id, subject_type, subject_id, detail FROM audit_events WHERE action = 'contracts.upload_undone'`), [
      { actor_user_id: ids.handler, subject_type: 'contract_upload', subject_id: first.uploadId, detail: { uploadId: first.uploadId, contracts: 5 } },
    ]);
    assert.deepEqual(await rows(`SELECT status FROM contracts WHERE id = $1`, [byHand.id]), [{ status: 'draft' }], 'no other contract is touched');

    assert.deepEqual(await runDaily('2026-11-10'), { notices: 0, emails: 0 });
    assert.deepEqual(await contractNotices(), []);

    const again = await uploadContracts(handler, file);
    assert.equal(again.contracts, 5);
    const now = await uploaded(again.uploadId);
    assert.deepEqual(await rows(`SELECT id, status FROM contracts WHERE reference = 'LIC-1' ORDER BY number`), [{ id: before[0].id, status: 'withdrawn' }, { id: now[0].id, status: 'active' }]);
    // A project that asks for the Reference finds the new contract.
    const project = await seedProject(t.pool, { status: 'active', members: [{ userId: ids.pm, role: 'pm' }] });
    await ok(pm, 'POST', `/projects/${project}/contract/requests`, { reference: 'lic-1', relation: 'delivers' });
    assert.deepEqual(await rows(`SELECT contract_id FROM contract_link_requests`), [{ contract_id: now[0].id }]);
    await t.pool.query(`DELETE FROM notifications`);
    await runDaily('2026-11-10');
    const links = new Set((await contractNotices()).map((n) => n.link));
    assert.ok(links.size > 0 && [...links].every((l) => now.some((k) => l === `#/contracts/${k.id}`)), 'the same dates do send reminders for the new contracts');
  });

  test('7 days: until the last second, then refused; the list holds the same 7 days', async () => {
    const at = t.clock.ms;
    const first = await uploadContracts(handler, await workbook([row()]), 'First.xlsx');
    const second = await uploadContracts(handler, await workbook([row({ Title: 'Second' })]), 'Second.xlsx');
    t.clock.ms = at + 7 * DAY - 3_600_000;
    handler = await t.signIn('handler@example.org'); // a session lasts 12 hours
    t.clock.ms = at + 7 * DAY - 1000;
    assert.equal((await recent()).length, 2);
    assert.equal((await undo(first.uploadId)).status, 200);
    t.clock.ms = at + 7 * DAY;
    const before = await state();
    refused(await undo(second.uploadId), 409, TOO_LATE);
    assert.deepEqual(await state(), before);
    assert.deepEqual(await recent(), []);
  });

  test("the list: the person's own uploads, newest first, with the undone ones", async () => {
    assert.deepEqual(await recent(), []);
    const at = t.clock.ms;
    const iso = (ms: number) => new Date(ms).toISOString();
    const first = await uploadContracts(handler, await workbook([row(), row({ Title: 'Two' })]), 'First.xlsx');
    t.clock.ms = at + 60_000;
    const second = await uploadContracts(handler, await workbook([row({ Title: 'Three' })]), 'Verträge 合同.xlsx');
    await uploadContracts(colleague, await workbook([row({ Title: 'Four' })]), 'Not yours.xlsx');
    t.clock.ms = at + 120_000;
    assert.equal((await undo(first.uploadId)).status, 200);
    assert.deepEqual(await recent(), [
      { id: second.uploadId, fileName: 'Verträge 合同.xlsx', at: iso(at + 60_000), contracts: 1, undoneAt: null, undoUntil: iso(at + 60_000 + 7 * DAY) },
      { id: first.uploadId, fileName: 'First.xlsx', at: iso(at), contracts: 2, undoneAt: iso(at + 120_000), undoUntil: iso(at + 7 * DAY) },
    ]);
    assert.deepEqual((await recent(colleague)).map((u: any) => u.fileName), ['Not yours.xlsx']);
  });

  test("refused after a person's change, whatever it was, naming the contracts; nothing is undone", async () => {
    let n = 0;
    /** A licence with a payment, a draft with an obligation, an ended contract, one with a Review and an untouched one; each time new ones. */
    const fresh = async () => {
      n += 1;
      const titled = (what: string, over: Cells = {}) => ({ Title: `${what} ${n}`, 'Row label': what, ...over });
      const { uploadId } = await uploadContracts(
        handler,
        await workbook(
          [
            fixed(titled('Licence')), row(titled('Draft', { 'Signed date': '', 'Effective date': '2026-12-01' })), fixed(titled('Ended', { 'End date': '2026-10-31' })), row(titled('Reviewed', { 'Review date': '2027-04-01' })), row(titled('Untouched')),
          ],
          [
            { Contract: 'Licence', Type: 'Payment', 'Due date': '2026-12-01', 'PIC email': 'obpic@example.org' },
            { Contract: 'Draft', Type: 'Other', 'Due date': '2026-12-01' },
          ],
        ),
      );
      const [licence, draft, ended, reviewed] = await uploaded(uploadId);
      const obligation = async (k: { id: string }) => `/contracts/${k.id}/obligations/${(await rows(`SELECT id FROM contract_obligations WHERE contract_id = $1`, [k.id]))[0].id}`;
      t.clock.advanceSeconds(1);
      return { uploadId, licence, draft, ended, reviewed, payment: await obligation(licence), other: await obligation(draft) };
    };
    type Fresh = Awaited<ReturnType<typeof fresh>>;
    const project = () => seedProject(t.pool, { status: 'active', members: [{ userId: ids.pm, role: 'pm' }] });
    const link = async (k: { id: string }) => {
      const projectId = await project();
      await ok(colleague, 'POST', `/contracts/${k.id}/links`, { projectId, relation: 'delivers' });
      return projectId;
    };
    const reason = 'A reason';
    const changes: Record<string, (u: Fresh) => Promise<Array<{ no: string }>>> = {
      'two contracts edited, the later first': async (u) => {
        await ok(colleague, 'PATCH', `/contracts/${u.ended.id}`, { title: `New name ${n}` });
        await ok(handler, 'PATCH', `/contracts/${u.licence.id}`, { notes: 'Checked' });
        return [u.licence, u.ended];
      },
      'a draft edited, which its history leaves out': async (u) => {
        await ok(colleague, 'PATCH', `/contracts/${u.draft.id}`, { notes: 'Checked' });
        return [u.draft];
      },
      'a new PIC, who takes over the Review': async (u) => {
        await ok(colleague, 'PATCH', `/contracts/${u.reviewed.id}`, { picId: ids.obpic, reason });
        assert.deepEqual(await rows(`SELECT type, pic_id AS pic FROM contract_obligations WHERE contract_id = $1`, [u.reviewed.id]), [{ type: 'review', pic: ids.obpic }]);
        return [u.reviewed];
      },
      'an obligation done by its PIC': async (u) => {
        await ok(obpic, 'POST', `${u.payment}/done`, { doneOn: '2026-11-09' });
        return [u.licence];
      },
      'an obligation waived': async (u) => {
        await ok(colleague, 'POST', `${u.payment}/waive`, { reason });
        return [u.licence];
      },
      'an obligation cancelled': async (u) => {
        await ok(colleague, 'POST', `${u.payment}/cancel`, { reason });
        return [u.licence];
      },
      'an obligation of a draft edited': async (u) => {
        await ok(colleague, 'PATCH', u.other, { title: 'Renamed' });
        return [u.draft];
      },
      'an obligation added': async (u) => {
        await ok(colleague, 'POST', `/contracts/${u.ended.id}/obligations`, { type: 'other', title: 'Hand over', dueOn: '2026-12-01' });
        return [u.ended];
      },
      'a draft signed': async (u) => {
        await ok(colleague, 'POST', `/contracts/${u.draft.id}/sign`, { signedOn: '2026-11-01' });
        return [u.draft];
      },
      'a draft withdrawn': async (u) => {
        await ok(colleague, 'POST', `/contracts/${u.draft.id}/withdraw`, { reason });
        return [u.draft];
      },
      renewed: async (u) => {
        await ok(colleague, 'POST', `/contracts/${u.ended.id}/renew`, { endOn: '2027-10-31', reason });
        return [u.ended];
      },
      terminated: async (u) => {
        await ok(colleague, 'POST', `/contracts/${u.licence.id}/terminate`, { reason });
        return [u.licence];
      },
      closed: async (u) => {
        await ok(colleague, 'POST', `/contracts/${u.ended.id}/close`, { reason });
        return [u.ended];
      },
      'linked to a project': async (u) => {
        await link(u.licence);
        return [u.licence];
      },
      'linked to a project and unlinked': async (u) => {
        await ok(pm, 'POST', `/projects/${await link(u.licence)}/contract/unlink`, { reason });
        return [u.licence];
      },
      'a link request confirmed': async (u) => {
        await ok(pm, 'POST', `/projects/${await project()}/contract/requests`, { reference: u.licence.no, relation: 'delivers' });
        const [{ id }] = await rows(`SELECT id FROM contract_link_requests WHERE contract_id = $1`, [u.licence.id]);
        await ok(colleague, 'POST', `/contracts/link-requests/${id}/confirm`);
        return [u.licence];
      },
    };
    for (const [what, change] of Object.entries(changes)) {
      const u = await fresh();
      const touched = await change(u);
      const before = await state();
      refused(await undo(u.uploadId), 409, changed(...touched.map((k) => k.no)), what);
      assert.deepEqual(await state(), before, what);
    }
  });

  test("neither the daily job's own changes nor a link request blocks it", async () => {
    const { uploadId } = await uploadContracts(
      handler,
      await workbook([
        fixed({ Title: 'Renews', 'Effective date': '2025-11-11', 'End date': '2026-11-10', Renewal: 'Renews automatically', 'Notice period (days)': 30 }),
        fixed({ Title: 'Ends', 'End date': '2026-11-10', Renewal: 'By decision' }),
        row({ Title: 'Reviewed' }),
        row({ Title: 'Asked for', 'Review date': '2026-12-01' }),
        row({ Title: 'A draft', 'Signed date': '', 'Effective date': '2026-11-10' }),
      ]),
    );
    // As for a contract signed before Kainow made Reviews: the daily run makes the one missing.
    await t.pool.query(`UPDATE contract_obligations SET status = 'cancelled' WHERE contract_id = (SELECT id FROM contracts WHERE title = 'Reviewed')`);
    const [{ seq }] = await rows(`SELECT last_event_seq AS seq FROM contract_uploads`);
    t.clock.advanceSeconds(2 * 86_400);
    await runDaily('2026-11-11');
    handler = await t.signIn('handler@example.org');
    pm = await t.signIn('pm@example.org');
    const kinds = (title: string) =>
      rows(`SELECT e.kind FROM contract_events e JOIN contracts k ON k.id = e.contract_id WHERE k.title = $1 AND e.seq > $2 ORDER BY e.seq`, [title, seq]).then((l) => l.map((e) => e.kind));
    assert.deepEqual(
      [await kinds('Renews'), await kinds('Ends'), await kinds('Reviewed')],
      [['obligation_cancelled', 'renewed_automatically', 'obligation_added'], ['expired', 'obligation_cancelled'], ['obligation_added']],
    );
    const asked = (await uploaded(uploadId))[3];
    const ask = async () => {
      const project = await seedProject(t.pool, { status: 'active', members: [{ userId: ids.pm, role: 'pm' }] });
      await ok(pm, 'POST', `/projects/${project}/contract/requests`, { reference: asked.no, relation: 'delivers' });
      return (await rows(`SELECT id FROM contract_link_requests WHERE project_id = $1`, [project]))[0].id;
    };
    await ok(handler, 'POST', `/contracts/link-requests/${await ask()}/decline`, { reason: 'Not this one' });
    const open = await ask();
    assert.deepEqual(await kinds('Asked for'), ['link_requested', 'link_declined', 'link_requested']);
    const email = { kind: 'contract_link_request' as const, requestId: open, userId: ids.colleague };
    assert.equal(await stillRelevant(t.pool, email), true);

    const r = await undo(uploadId);
    assert.deepEqual([r.status, r.body], [200, { withdrawn: 5 }]);
    assert.deepEqual([...new Set((await uploaded(uploadId)).map((k) => k.status))], ['withdrawn']);
    assert.deepEqual(await rows(`SELECT count(*)::int AS n FROM contract_obligations WHERE status = 'open'`), [{ n: 0 }]);
    assert.deepEqual(await rows(`SELECT status FROM contract_link_requests WHERE id = $1`, [open]), [{ status: 'open' }], 'left as when a draft is withdrawn by hand');
    assert.equal(await stillRelevant(t.pool, email), false, 'an email still waiting about the request is not sent');
  });

  test('who may undo, when, and with what reason', async () => {
    const { uploadId } = await uploadContracts(handler, await workbook([row(), row({ Title: 'Second', Category: 'Corporate' })]));
    const before = await state();
    const missing = [uuidv7(), 'nope'];
    refused(await undo(uploadId, 'Wrong file', colleague), 404, 'Not found.', 'another handler of both categories');
    for (const id of missing) refused(await undo(id), 404, 'Not found.', id);
    for (const id of [uploadId, ...missing]) {
      refused(await undo(id, 'Wrong file', reader), 403, HANDLER_ONLY, 'a Read holder, whatever the id');
      refused(await undo(id, 'Wrong file', admin), 403, HANDLER_ONLY, 'the Administrator, whatever the id');
      assert.equal((await undo(id, 'Wrong file', partner)).status, 404, 'an external partner');
    }
    assert.deepEqual([(await reader.request('GET', UPLOADS)).status, (await admin.request('GET', UPLOADS)).status, (await partner.request('GET', UPLOADS)).status], [403, 403, 404]);
    assert.deepEqual([(await t.anonymous('GET', UPLOADS)).status, (await t.anonymous('POST', `${UPLOADS}/${uploadId}/undo`, { reason: 'x' })).status], [401, 401]);

    for (const none of [null, '', '   ', 5, 'x'.repeat(1001)]) refused(await undo(uploadId, none), 400, 'Give a reason (up to 1,000 characters).', String(none));
    for (const odd of ['Wrong\u0000file', 'Wrong \ud83d file']) refused(await undo(uploadId, odd), 400, "Reason holds a character that can't be saved. Type the text again.");
    for (const body of [undefined, {}, []]) refused(await handler.request('POST', `${UPLOADS}/${uploadId}/undo`, body), 400, 'Give a reason (up to 1,000 characters).', 'no reason');

    const right = (removed: boolean) =>
      t.pool.query(`UPDATE contract_group_rights SET removed_by = $2, removed_at = $3 WHERE id = $1`, [ids.corporateRight, removed ? ids.admin : null, removed ? t.clock.now() : null]);
    await right(true);
    refused(await undo(uploadId), 403, HANDLER_ONLY, 'Handle lost on one of its two categories');
    await right(false);

    await t.pool.query(`UPDATE contract_settings SET enabled = false`);
    assert.deepEqual([(await undo(uploadId)).status, (await handler.request('GET', UPLOADS)).status], [404, 404], 'the register Off');
    await t.pool.query(`UPDATE contract_settings SET enabled = true`);

    const protective = async (on: boolean) => {
      await t.pool.query(`UPDATE operations_state SET protective = $1, reason = $2, since = $3`, [on, on ? 'low_space' : null, on ? t.clock.now() : null]);
      t.app.get(OperationsState).invalidate();
    };
    await protective(true);
    assert.deepEqual([(await undo(uploadId)).status, (await handler.request('GET', UPLOADS)).status], [503, 200], 'protective mode: only reading');
    await protective(false);

    // A failure part-way undoes nothing, and the log holds none of the text.
    await t.pool.query(`ALTER TABLE contracts ADD CONSTRAINT made_to_fail CHECK (title <> 'Second' OR status <> 'withdrawn')`);
    const cap = captureLogs();
    const failed = await undo(uploadId, 'Secret reason').finally(() => cap.stop());
    assert.deepEqual([failed.status, failed.body], [500, { statusCode: 500, message: 'Internal server error' }]);
    const log = cap.lines.join('\n');
    assert.match(log, /23514.*made_to_fail/);
    for (const text of ['Secret', 'Second', 'Vendor A', 'contracts.xlsx']) assert.ok(!log.includes(text), `${text} in: ${log}`);
    await t.pool.query(`ALTER TABLE contracts DROP CONSTRAINT made_to_fail`);

    assert.deepEqual(await state(), before);
    const both = await Promise.all([undo(uploadId), undo(uploadId)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], 'two at once: one undoes it');
    const after = await state();
    refused(await undo(uploadId), 409, ALREADY);
    assert.deepEqual(await state(), after);
  });

  test('what decides is what is true once the contracts are locked, and no other change can deadlock with it', async () => {
    const { uploadId } = await uploadContracts(handler, await workbook([row(), row({ Title: 'Second', Category: 'Corporate' })]));
    const [first, second] = await uploaded(uploadId);
    /** Starts an undo that waits for what `hold` locks, then goes on with `change` in the same transaction. */
    const during = async (hold: (c: PoolClient) => Promise<unknown>, change: (c: PoolClient) => Promise<unknown>): Promise<Reply> => {
      const c = await t.pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(`SET LOCAL lock_timeout = '3s'`);
        await hold(c);
        const undoing = undo(uploadId);
        await untilHeldUp(t.pool);
        await change(c);
        await c.query('COMMIT');
        return await undoing;
      } finally {
        await c.query('ROLLBACK');
        c.release();
      }
    };
    const lock = (k: { id: string }) => (c: PoolClient) => c.query(`SELECT id FROM contracts WHERE id = $1 FOR UPDATE`, [k.id]);
    // Taken out and put back, the first contract lies after the second, so only an explicit order locks it first.
    for (const id of [null, uploadId]) await t.pool.query(`UPDATE contracts SET upload_id = $2 WHERE id = $1`, [first.id, id]);

    refused(
      await during(lock(first), (c) => c.query(`UPDATE contract_group_rights SET removed_by = $2, removed_at = now() WHERE id = $1`, [ids.corporateRight, ids.admin])),
      403, HANDLER_ONLY, 'a right removed while it waits',
    );
    await t.pool.query(`UPDATE contract_group_rights SET removed_by = NULL, removed_at = NULL`);

    // As an account is disabled: the person first. The undo holds no contract yet.
    const disabled = await during(
      (c) => c.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [ids.handler]),
      async (c) => {
        await lock(first)(c);
        await lock(second)(c);
        await c.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [ids.handler]);
      },
    );
    refused(disabled, 404, 'Not found.', 'disabled while it waits');
    await t.pool.query(`UPDATE users SET status = 'active' WHERE id = $1`, [ids.handler]);

    // As the daily job and then a person: the contracts in the order of their numbers.
    const edited = await during(lock(first), async (c) => {
      await lock(second)(c);
      await c.query(`INSERT INTO contract_events (id, contract_id, kind, actor_id, at, detail) VALUES ($1, $2, 'edited', $3, now(), '{}')`, [uuidv7(), second.id, ids.colleague]);
    });
    refused(edited, 409, changed(second.no), 'changed while it waits');
    assert.deepEqual((await uploaded(uploadId)).map((k) => k.status), ['active', 'active']);
  });
});
