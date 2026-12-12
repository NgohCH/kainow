import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RequestView } from './changes.ts';
import { approveAllLabel, approveAllQuestion, summariseBatches } from './batchApproval.ts';

const req = (over: Partial<RequestView>): RequestView =>
  ({ id: 'r', kind: 'deadline_review', status: 'pending', batchId: 'b1', mayApprove: true, submittedBy: 'Pat', submittedAt: '2026-12-01T02:00:00.000Z', terms: {}, ...over }) as RequestView;

const dates = { one: 'new due date', many: 'new due dates' };

test('each group is counted with what the screen shows, oldest first, only where this person may approve', () => {
  const list = [
    req({ id: 'a' }),
    req({ id: 'b' }),
    req({ id: 'c', kind: 'amend_task' }),
    req({ id: 'd', batchId: 'b0', submittedBy: 'Sam', submittedAt: '2026-11-30T02:00:00.000Z' }),
    req({ id: 'e', batchId: 'b2', mayApprove: false }),
    req({ id: 'f', batchId: null }),
    req({ id: 'g', status: 'approved' }),
  ];
  const out = summariseBatches(list, (r) => r.kind === 'deadline_review');
  assert.deepEqual(out.map((b) => [b.batchId, b.count, b.submittedBy]), [['b0', 1, 'Sam'], ['b1', 2, 'Pat']]);
});

test('Approve all names its count, and who sent it when there is more than one group', () => {
  const [b] = summariseBatches([req({ id: 'a' }), req({ id: 'b' }), req({ id: 'c' })], () => true);
  assert.equal(approveAllLabel(b, dates, false), 'Approve all 3 new due dates');
  assert.match(approveAllLabel(b, dates, true), /^Approve all 3 new due dates sent by Pat, /);
  assert.equal(approveAllLabel({ ...b, count: 1 }, dates, false), 'Approve all 1 new due date');
  assert.match(approveAllQuestion(b, dates), /^Approve all 3 new due dates sent by Pat on .+\? Each is approved on its own; any that is not approved is listed afterwards\.$/);
});
