import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { type Cells, fixed, row, workbook } from '../../testing/contract-uploads';
import { SKIP_NO_DB } from '../../testing/db';
import { type Client, type TestApp, startTestApp, uploadFile } from '../../testing/http';
import { seedUser } from '../../testing/projects';
import { MAX_CONTRACTS, MAX_OBLIGATIONS } from './columns';

const UPLOADS = '/contracts/uploads';

// The design's limits for the largest file: checked in under 5 seconds and saved in under 15.
describe('the speed of a contract upload (D185)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let handler: Client;

  beforeEach(async () => {
    t = await startTestApp();
    await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    const handlerId = await seedUser(t.pool, 'handler@example.org');
    await seedUser(t.pool, 'owner@example.org');
    const admin = await t.signIn('admin@example.org');
    handler = await t.signIn('handler@example.org');
    const ok = async (method: string, path: string, body: object) => {
      const r = await admin.request(method, `/admin/contracts${path}`, { ...body, reason: 'Set up' });
      assert.ok(r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body;
    };
    await ok('PUT', '/settings', { settings: { enabled: true } });
    const categoryId = (await ok('POST', '/categories', { name: 'Software', financial: false })).id;
    const group = (await ok('POST', '/groups', { name: 'Software desk' })).id;
    await ok('POST', `/groups/${group}/members`, { userId: handlerId });
    await ok('POST', `/groups/${group}/rights`, { scope: 'category', categoryId, level: 'handle' });
  });
  afterEach(async () => {
    await t?.close();
  });

  test('500 contracts with 2,000 obligations', async (ctx) => {
    // The test clock is on 9 Nov 2026. A fifth each: running, already renewed, past its end and renewed up to today,
    // open-ended with a Review date, and conditional.
    const kinds: Array<(more: Cells) => Cells> = [
      fixed,
      (more) => fixed({ 'Effective date': '2015-04-01', 'Signed date': '2015-03-12', 'Current term started': '2026-04-01', Renewal: 'Renews automatically', 'Notice period (days)': 60, ...more }),
      (more) => fixed({ 'Effective date': '2015-04-01', 'Signed date': '2015-03-12', 'End date': '2016-03-31', Renewal: 'Renews automatically', ...more }),
      row,
      (more) => fixed({ Conditional: 'Yes', ...more }),
    ];
    const contracts = Array.from({ length: MAX_CONTRACTS }, (_, i) =>
      kinds[i % kinds.length]({ Title: `Contract ${i}`, Reference: `REF-${i}`, Value: 1200.5, Currency: 'MYR', Notes: 'Kept in the finance cabinet' }),
    );
    const obligations = Array.from({ length: MAX_OBLIGATIONS }, (_, i): Cells => {
      const at = i % MAX_CONTRACTS;
      const condition = at % kinds.length === 4 && i < MAX_CONTRACTS;
      return { Contract: `REF-${at}`, 'Due date': '2027-01-28', ...(condition ? { Type: 'Condition' } : { Type: 'Payment', Title: `Payment ${i}`, Amount: 100.25, Currency: 'MYR', Repeats: 'Every month' }) };
    });
    const file = await workbook(contracts, obligations);

    let from = performance.now();
    const checked = await uploadFile(handler, `${UPLOADS}/preview`, 'contracts.xlsx', file);
    const preview = performance.now() - from;
    assert.equal(checked.status, 200, JSON.stringify(checked.body));
    const { ready, obligations: read } = checked.body.counts;
    assert.deepEqual([ready, read], [MAX_CONTRACTS, MAX_OBLIGATIONS]);

    from = performance.now();
    const saved = await uploadFile(handler, `${UPLOADS}?check=${checked.body.checkId}`, 'contracts.xlsx', file);
    const save = performance.now() - from;
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.deepEqual([saved.body.contracts, saved.body.obligations], [MAX_CONTRACTS, MAX_OBLIGATIONS]);

    ctx.diagnostic(`500 contracts with 2,000 obligations: checked in ${(preview / 1000).toFixed(2)} s, saved in ${(save / 1000).toFixed(2)} s`);
    assert.ok(preview < 5000, `checked in ${Math.round(preview)} ms`);
    assert.ok(save < 15_000, `saved in ${Math.round(save)} ms`);
  });
});
