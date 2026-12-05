import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { MAX_AUTHORISE_MANY } from '../records/records.service';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp, uploadFile } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain } from '../testing/sub-projects';
import { IMPORT_HEADINGS } from './parse';

const HEAD = IMPORT_HEADINGS.join(',');
const csv = (...rows: Array<Partial<Record<(typeof IMPORT_HEADINGS)[number], string>>>): Buffer =>
  Buffer.from([HEAD, ...rows.map((r) => IMPORT_HEADINGS.map((h) => `"${(r[h] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n'));

type Result = { proposalId: string; line: number; outcome: string; reason?: string; taskId?: string };

describe('authorising, correcting and withdrawing an imported batch', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let project: string;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  const T = (over: Record<string, string> = {}) => ({ Task: 'Order the samples', 'Assignee email': 'mem@example.org', 'Due date': '2026-12-31', ...over });

  const setUp = async (status: 'active' | 'draft') => {
    project = await seedProject(t.pool, {
      status,
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.dep, role: 'deputy_pm' },
        { userId: ids.own, role: 'owner' },
        { userId: ids.spo, role: 'sponsor' },
        { userId: ids.mem, role: 'member' },
      ],
    });
    await t.pool.query(`UPDATE projects SET created_at = $2, planned_end = '2027-06-30' WHERE id = $1`, [project, t.clock.now()]);
  };

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'dep', 'own', 'spo', 'mem']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    await allowExampleDomain(t.pool, ids.admin);
    await setUp('active');
    for (const p of ['pm', 'dep', 'own', 'spo', 'mem']) c[p] = await t.signIn(`${p}@example.org`);
  });
  afterEach(async () => {
    await t?.close();
  });

  /** Imports the rows as the Project Manager; the batch id and its proposals by line. */
  const importRows = async (...rows: Array<Record<string, string>>) => {
    const r = await uploadFile(c.pm, `/projects/${project}/imports`, 'tasks.csv', csv(...rows));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const props = (await t.pool.query(`SELECT id, import_line AS line FROM human_proposals WHERE import_batch_id = $1`, [r.body.batchId])).rows;
    return { batchId: r.body.batchId as string, byLine: new Map<number, string>(props.map((p) => [p.line, p.id])) };
  };
  const authorise = (who: Client, batchId: string, leaveOut: string[] = []) => who.request('POST', `/projects/${project}/imports/${batchId}/authorise`, { leaveOut });
  const byLine = (results: Result[]) => new Map(results.map((r) => [r.line, r]));
  const taskOf = async (proposalId: string) =>
    (await t.pool.query(`SELECT id, title, is_milestone, effort_hours::float8 AS effort FROM tasks WHERE origin_proposal_id = $1 AND depth = 0`, [proposalId])).rows[0];
  const linksOf = async (taskId: string) => (await t.pool.query(`SELECT after_task_id AS id FROM task_start_links WHERE task_id = $1`, [taskId])).rows.map((r) => r.id);
  const twoApprovals = () => t.pool.query(`UPDATE approval_policy SET required = 2`);

  test(`a 500-row batch (over ${MAX_AUTHORISE_MANY}) is authorised in one call, links resolved, well within time (spec: under 10 s on the load-test machine)`, async (ctx) => {
    const rows: Array<Record<string, string>> = [];
    for (let i = 1; i <= 500; i += 1) {
      // Every fourth row starts after the row below it, so the order is by link, not by line.
      const over: Record<string, string> = { Ref: `R${i}`, Task: `Task ${i}` };
      if (i % 4 === 0 && i < 500) over['Starts after'] = `R${i + 1}`;
      if (i === 7) Object.assign(over, { Milestone: 'yes' });
      if (i === 9) Object.assign(over, { Estimate: '6 h' });
      rows.push(T(over));
    }
    const { batchId, byLine: lines } = await importRows(...rows);
    const started = Date.now();
    const r = await authorise(c.own, batchId);
    const elapsed = Date.now() - started;
    assert.equal(r.status, 200, JSON.stringify(r.body));
    ctx.diagnostic(`500 rows authorised in ${elapsed} ms`);
    // A loose bound so a shared CI runner does not flake: it catches an order-of-magnitude slowdown, not a small one. The measured time is logged above.
    assert.ok(elapsed < 30_000, `took ${elapsed} ms`);
    const results = r.body.results as Result[];
    assert.equal(results.length, 500);
    assert.ok(results.every((x) => x.outcome === 'created' && typeof x.taskId === 'string'), JSON.stringify(results.filter((x) => x.outcome !== 'created')));
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks WHERE project_id = $1`, [project])).rows[0].n, 500);
    for (let i = 4; i < 500; i += 4) {
      const after = await taskOf(lines.get(i + 2) as string); // Ref R(i+1) is on line i+2
      assert.deepEqual(await linksOf((await taskOf(lines.get(i + 1) as string)).id), [after.id], `row ${i + 1}`);
    }
    // The file's values are the terms: the milestone mark and the estimate.
    assert.equal((await taskOf(lines.get(8) as string)).is_milestone, true);
    assert.equal((await taskOf(lines.get(10) as string)).effort, 6);
    // One batch line, one change request per row sharing the import's id.
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM change_requests WHERE batch_id = $1 AND status = 'authorised'`, [batchId])).rows[0].n, 500);
    const label = (await t.pool.query(`SELECT kind, label FROM change_batches WHERE id = $1`, [batchId])).rows[0];
    assert.deepEqual(label, { kind: 'import', label: 'Imported from tasks.csv · 500 tasks' });
    const listed = (await c.own.request('GET', `/projects/${project}/changes?status=authorised`)).body;
    const requests = (Array.isArray(listed) ? listed : listed.requests) as Array<{ batchLabel: string | null }>;
    assert.ok(requests.length > 0 && requests.every((x) => x.batchLabel === 'Imported from tasks.csv · 500 tasks'));
    const imports = (await c.own.request('GET', `/projects/${project}/imports`)).body;
    assert.deepEqual([imports[0].status, imports[0].pending, imports[0].created, imports[0].mayAuthorise], ['done', 0, 500, false]);
  });

  test('a row with subtasks is made with them: each subtask keeps its assignee, due date and estimate', async () => {
    const { batchId, byLine: lines } = await importRows(
      T({ Ref: 'P', Task: 'Prepare the site' }),
      T({ Task: 'Fence it', 'Subtask of': 'P', 'Assignee email': 'dep@example.org', 'Due date': '2026-12-20', Estimate: '3 h' }),
      T({ Task: 'Light it', 'Subtask of': 'P', 'Assignee email': 'sparky@example.org', 'Due date': '2026-12-22' }),
    );
    const r = await authorise(c.own, batchId);
    assert.deepEqual((r.body.results as Result[]).map((x) => [x.line, x.outcome]), [[2, 'created']], JSON.stringify(r.body));
    const parent = await taskOf(lines.get(2) as string);
    const subs = (
      await t.pool.query(
        `SELECT t.title, u.email, to_char(t.due_on, 'YYYY-MM-DD') AS due, t.effort_hours::float8 AS effort, t.depth
           FROM tasks t JOIN users u ON u.id = t.assignee_id WHERE t.parent_id = $1 ORDER BY t.title`,
        [parent.id],
      )
    ).rows;
    assert.deepEqual(subs, [
      { title: 'Fence it', email: 'dep@example.org', due: '2026-12-20', effort: 3, depth: 1 },
      { title: 'Light it', email: 'sparky@example.org', due: '2026-12-22', effort: null, depth: 1 },
    ]);
    // The address to invite became an Invited account with a Member invitation.
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM invitations WHERE email = 'sparky@example.org' AND project_id = $1`, [project])).rows[0].n, 1);
  });

  test('a project that became a parent after the import is refused (409): no task and no shared item', async () => {
    const { batchId } = await importRows(T({ Task: 'One' }), T({ Task: 'Two' }));
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [project]);
    const r = await authorise(c.own, batchId);
    assert.equal(r.status, 409);
    assert.equal(r.body.message, 'A parent project has no tasks of its own. Propose the work as a shared item: each sub-project receives a copy.');
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks`)).rows[0].n, 0);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM shared_items`)).rows[0].n, 0);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM change_requests WHERE batch_id = $1`, [batchId])).rows[0].n, 0);
  });

  test('a row whose description looks like a credential is held with the usual refusal; the rest are made', async () => {
    const { batchId } = await importRows(T({ Task: 'One' }), T({ Task: 'Two', Description: 'password: hunter2hunter2' }), T({ Task: 'Three' }));
    const out = byLine((await authorise(c.own, batchId)).body.results);
    assert.equal(out.get(3)?.outcome, 'held');
    assert.match(out.get(3)?.reason ?? '', /^Not posted: this looks like it contains .+\. Remove it and post again\.$/);
    assert.deepEqual([out.get(2)?.outcome, out.get(4)?.outcome], ['created', 'created']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks WHERE project_id = $1`, [project])).rows[0].n, 2);
  });

  test('a row to leave out that is not a waiting row of the batch is refused (400)', async () => {
    const { batchId } = await importRows(T());
    const r = await authorise(c.own, batchId, ['0190a0a0-0000-7000-8000-000000000000']);
    assert.equal(r.status, 400);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks`)).rows[0].n, 0);
  });

  test('two approvals: the Owner leaves every row waiting, the Sponsor makes them; each task names both', async () => {
    await twoApprovals();
    const { batchId, byLine: lines } = await importRows(T({ Ref: 'A', Task: 'First' }), T({ Task: 'Second', 'Starts after': 'A' }), T({ Task: 'Third' }));
    const first = await authorise(c.own, batchId);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual((first.body.results as Result[]).map((x) => x.outcome), ['waiting', 'waiting', 'waiting']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks WHERE project_id = $1`, [project])).rows[0].n, 0);
    const listed = (await c.own.request('GET', `/projects/${project}/imports`)).body[0];
    assert.deepEqual([listed.pending, listed.waiting, listed.approvals, listed.required, listed.mayAuthorise], [3, 3, 1, 2, true]);
    t.clock.advanceSeconds(60);
    const second = await authorise(c.spo, batchId);
    assert.deepEqual((second.body.results as Result[]).map((x) => x.outcome), ['created', 'created', 'created']);
    const a = await taskOf(lines.get(2) as string);
    const b = await taskOf(lines.get(3) as string);
    assert.deepEqual(await linksOf(b.id), [a.id], 'the link is resolved once both are made');
    for (const task of [a, b]) {
      const view = (await c.pm.request('GET', `/records/tasks/${task.id}`)).body;
      assert.ok(view.history.some((h: { kind: string }) => h.kind === 'authorised'));
      assert.deepEqual(view.authorised.approvers.map((x: { name: string }) => x.name), ['own', 'spo']);
      assert.equal(view.authorised.by, 'spo');
    }
  });

  test('two approvals: Approve all on the Work tab is refused for an import (409); the batch is labelled as an import, with its tasks waiting', async () => {
    await twoApprovals();
    const { batchId } = await importRows(T({ Ref: 'A', Task: 'First' }), T({ Task: 'Second', 'Starts after': 'A' }), T({ Task: 'Third' }));
    assert.equal((await authorise(c.own, batchId)).status, 200);
    const waiting = (await c.spo.request('GET', `/projects/${project}/changes?status=pending`)).body.requests as Array<{ batchId: string; batchLabel: string; batchKind: string; status: string }>;
    const mine = waiting.filter((r) => r.batchId === batchId && r.status === 'pending');
    assert.equal(mine.length, 3);
    assert.deepEqual([...new Set(mine.map((r) => `${r.batchKind}|${r.batchLabel}`))], ['import|Imported from tasks.csv · 3 tasks waiting']);
    const r = await c.spo.request('POST', `/changes/batch/${batchId}/approve`);
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.message, 'Approve this import on the Proposals tab with Review import.');
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks WHERE project_id = $1`, [project])).rows[0].n, 0, 'nothing approved request by request');
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM approvals a JOIN change_requests r ON r.id = a.request_id WHERE r.batch_id = $1`, [batchId])).rows[0].n, 3, "only the Owner's approvals");
    const second = await authorise(c.spo, batchId);
    assert.deepEqual((second.body.results as Result[]).map((x) => x.outcome), ['created', 'created', 'created'], 'Review import still works');
  });

  test('the count is of tasks, not rows: an import of 2 tasks and 1 subtask says "2 tasks" everywhere', async () => {
    const { batchId } = await importRows(T({ Ref: 'A', Task: 'Parent' }), T({ Task: 'Child', 'Subtask of': 'A' }), T({ Task: 'Other' }));
    const listed = (await c.own.request('GET', `/projects/${project}/imports`)).body[0];
    assert.equal(listed.rowCount, 2);
    assert.equal((await t.pool.query(`SELECT row_count FROM import_batches WHERE id = $1`, [batchId])).rows[0].row_count, 2);
    await twoApprovals();
    assert.equal((await authorise(c.own, batchId)).status, 200);
    assert.equal((await t.pool.query(`SELECT label FROM change_batches WHERE id = $1`, [batchId])).rows[0].label, 'Imported from tasks.csv · 2 tasks');
  });

  test('the proposals list gives the rows of an import in the order of the file, with the terms of each subtask', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => T({ Task: `Row ${i + 1}`, ...(i === 0 ? { Ref: 'P' } : {}) }));
    rows.splice(1, 0, T({ Task: 'Sub of P', 'Subtask of': 'P', 'Due date': '2026-12-20', Estimate: '1.5 d' }));
    await importRows(...rows);
    const listed = ((await c.own.request('GET', `/projects/${project}/proposals`)).body.proposals as Array<{ importLine: number; text: string; proposedSubtasks: Array<Record<string, unknown>> }>).filter((p) => p.importLine !== null);
    assert.deepEqual(listed.map((p) => p.importLine), [...listed.map((p) => p.importLine)].sort((a, b) => a - b));
    const sub = listed[0].proposedSubtasks[0];
    assert.deepEqual([sub.title, sub.assigneeId, sub.dueOn, sub.effortHours], ['Sub of P', ids.mem, '2026-12-20', 12]);
  });

  test('a Deputy may withdraw but is not offered Correct (the server refuses a Deputy)', async () => {
    await importRows(T());
    const dep = (await c.dep.request('GET', `/projects/${project}/imports`)).body[0];
    assert.deepEqual([dep.mayWithdraw, dep.mayCorrect], [true, false]);
    const pm = (await c.pm.request('GET', `/projects/${project}/imports`)).body[0];
    assert.equal(pm.mayCorrect, true);
  });

  test('a row that cannot be authorised is held with its reason; the row after it waits; the rest are made', async () => {
    const { batchId, byLine: lines } = await importRows(
      T({ Task: 'One' }), T({ Task: 'Two' }), T({ Ref: 'C', Task: 'Three', 'Assignee email': 'late@example.org' }), T({ Task: 'Four', 'Starts after': 'C' }), T({ Task: 'Five' }),
    );
    // The address to invite now belongs to a disabled account.
    await seedUser(t.pool, 'late@example.org');
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE email = 'late@example.org'`);
    const r = await authorise(c.own, batchId);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const out = byLine(r.body.results);
    assert.deepEqual([out.get(4)?.outcome, out.get(4)?.reason], ['held', 'That account is disabled; an Administrator must enable it first.']);
    assert.deepEqual([out.get(5)?.outcome, out.get(5)?.reason], ['held', 'Waits for row 4']);
    assert.deepEqual([2, 3, 6].map((l) => out.get(l)?.outcome), ['created', 'created', 'created']);
    assert.equal(await taskOf(lines.get(4) as string), undefined);
    assert.equal(await taskOf(lines.get(5) as string), undefined);
    assert.equal((await t.pool.query(`SELECT status FROM import_batches WHERE id = $1`, [batchId])).rows[0].status, 'pending');

    await t.pool.query(`UPDATE users SET status = 'active' WHERE email = 'late@example.org'`);
    const again = await authorise(c.own, batchId);
    assert.deepEqual((again.body.results as Result[]).map((x) => [x.line, x.outcome]), [[4, 'created'], [5, 'created']]);
    const three = await taskOf(lines.get(4) as string);
    assert.deepEqual(await linksOf((await taskOf(lines.get(5) as string)).id), [three.id]);
    assert.equal((await t.pool.query(`SELECT status FROM import_batches WHERE id = $1`, [batchId])).rows[0].status, 'done');
  });

  test('rows left out stay pending, and the rows after them are held', async () => {
    const { batchId, byLine: lines } = await importRows(T({ Ref: 'A', Task: 'One' }), T({ Ref: 'B', Task: 'Two', 'Starts after': 'A' }), T({ Task: 'Three', 'Starts after': 'B' }), T({ Task: 'Four' }));
    const r = await authorise(c.own, batchId, [lines.get(2) as string]);
    const out = byLine(r.body.results);
    assert.deepEqual([...out.values()].map((x) => [x.line, x.outcome, x.reason ?? null]), [
      [2, 'left_out', null], [3, 'held', 'Waits for row 2'], [4, 'held', 'Waits for row 3'], [5, 'created', null],
    ]);
    const status = (await t.pool.query(`SELECT import_line AS line, review_status AS s FROM human_proposals WHERE import_batch_id = $1 ORDER BY import_line`, [batchId])).rows;
    assert.deepEqual(status.map((x) => x.s), ['pending', 'pending', 'pending', 'approved']);
  });

  test('in Draft authorising is refused; once the project is Planned it works', async () => {
    await setUp('draft');
    const { batchId } = await importRows(T());
    const refused = await authorise(c.own, batchId);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.message, 'Imported tasks are authorised once the project is Planned or Active.');
    t.clock.advanceSeconds(60);
    const moved = await c.pm.request('POST', `/projects/${project}/transition`, { to: 'planned' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const ok = await authorise(c.own, batchId);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual((ok.body.results as Result[]).map((x) => x.outcome), ['created']);
  });

  test('a correction after one approval sets it aside and says so; the corrected terms are made', async () => {
    await twoApprovals();
    const { batchId, byLine: lines } = await importRows(T({ Task: 'Ordr the samples' }), T({ Task: 'Pack' }));
    await authorise(c.own, batchId);
    const corrected = await c.pm.request('POST', `/proposals/${lines.get(2)}/correct`, { terms: { title: 'Order the samples', effortHours: 3, dueOn: '2026-12-20' }, reason: 'Typing error in the file' });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    assert.equal(corrected.body.notice, 'This import changed after 1 approval. It needs approving again.');
    const requests = (await t.pool.query(`SELECT status FROM change_requests WHERE batch_id = $1`, [batchId])).rows.map((r) => r.status);
    assert.deepEqual(requests, ['superseded', 'superseded']);
    const listed = (await c.own.request('GET', `/projects/${project}/imports`)).body[0];
    assert.deepEqual([listed.approvalsReset, listed.approvals, listed.waiting], [1, 0, 0]);
    const event = (await t.pool.query(`SELECT detail, reason FROM project_events WHERE project_id = $1 AND kind = 'import_row_corrected'`, [project])).rows[0];
    assert.deepEqual([event.detail.fields, event.reason], [['title', 'dueOn', 'effortHours'], 'Typing error in the file']);
    // A second correction with no approvals given since says nothing.
    const quiet = await c.pm.request('POST', `/proposals/${lines.get(3)}/correct`, { terms: { isMilestone: true }, reason: 'A moment, not work' });
    assert.equal(quiet.status, 200);
    assert.equal(quiet.body.notice, undefined);
    assert.deepEqual((await authorise(c.own, batchId)).body.results.map((x: Result) => x.outcome), ['waiting', 'waiting']);
    assert.deepEqual((await authorise(c.spo, batchId)).body.results.map((x: Result) => x.outcome), ['created', 'created']);
    const made = (await t.pool.query(`SELECT title, to_char(due_on, 'YYYY-MM-DD') AS due, effort_hours::float8 AS effort FROM tasks WHERE origin_proposal_id = $1`, [lines.get(2)])).rows[0];
    assert.deepEqual(made, { title: 'Order the samples', due: '2026-12-20', effort: 3 });
    assert.equal((await taskOf(lines.get(3) as string)).is_milestone, true);
    // Only a pending imported row is corrected here.
    const again = await c.pm.request('POST', `/proposals/${lines.get(2)}/correct`, { terms: { title: 'Late' }, reason: 'x' });
    assert.equal(again.status, 409);
    assert.equal(again.body.message, 'Only an imported proposal waiting for approval can be corrected here.');
    const own = (await c.pm.request('POST', `/projects/${project}/proposals`, { kind: 'action', text: 'By hand' })).body.proposal.id;
    assert.equal((await c.pm.request('POST', `/proposals/${own}/correct`, { terms: { title: 'x' }, reason: 'x' })).status, 409);
  });

  test('withdrawing the import: rows withdrawn, nothing left to authorise, not listed as proposals', async () => {
    const { batchId, byLine: lines } = await importRows(T({ Task: 'One' }), T({ Task: 'Two' }));
    await twoApprovals();
    await authorise(c.own, batchId);
    assert.equal((await c.mem.request('POST', `/projects/${project}/imports/${batchId}/withdraw`, { reason: 'Wrong file' })).status, 403);
    const w = await c.dep.request('POST', `/projects/${project}/imports/${batchId}/withdraw`, { reason: 'Wrong file' });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    const rows = (await t.pool.query(`SELECT review_status AS s FROM human_proposals WHERE import_batch_id = $1`, [batchId])).rows;
    assert.ok(rows.every((x) => x.s === 'withdrawn'));
    const requests = (await t.pool.query(`SELECT status FROM change_requests WHERE batch_id = $1`, [batchId])).rows;
    assert.ok(requests.length === 2 && requests.every((x) => x.status === 'withdrawn'));
    assert.equal((await t.pool.query(`SELECT status FROM import_batches WHERE id = $1`, [batchId])).rows[0].status, 'withdrawn');
    const event = (await t.pool.query(`SELECT detail, reason FROM project_events WHERE project_id = $1 AND kind = 'import_withdrawn'`, [project])).rows[0];
    assert.deepEqual([event.detail, event.reason], [{ batchId, rows: 2 }, 'Wrong file']);
    const r = await authorise(c.own, batchId);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.results, []);
    const listed = (await c.pm.request('GET', `/projects/${project}/proposals`)).body.proposals as Array<{ id: string }>;
    assert.ok(!listed.some((p) => p.id === lines.get(2)), 'a withdrawn row is not listed as a proposal');
    assert.equal((await c.pm.request('POST', `/projects/${project}/imports/${batchId}/withdraw`, { reason: 'Again' })).status, 409);
  });

  test('one imported row may be withdrawn by the importer; the rest of the batch goes on', async () => {
    const { batchId, byLine: lines } = await importRows(T({ Ref: 'A', Task: 'One' }), T({ Task: 'Two', 'Starts after': 'A' }), T({ Task: 'Three' }));
    assert.equal((await c.mem.request('POST', `/proposals/${lines.get(2)}/withdraw`, { reason: 'Not needed' })).status, 403);
    const w = await c.pm.request('POST', `/proposals/${lines.get(2)}/withdraw`, { reason: 'Not needed' });
    assert.equal(w.status, 200, JSON.stringify(w.body));
    const out = byLine((await authorise(c.own, batchId)).body.results);
    assert.deepEqual([out.get(3)?.outcome, out.get(3)?.reason, out.get(4)?.outcome], ['held', 'Waits for row 2', 'created']);
    assert.equal((await c.pm.request('POST', `/proposals/${lines.get(2)}/withdraw`, { reason: 'Again' })).status, 409);
  });

  test('an Owner rejects one imported row the existing way; the rest of the batch goes on, and a Member may not', async () => {
    const { batchId, byLine: lines } = await importRows(T({ Task: 'One' }), T({ Task: 'Two' }));
    assert.equal((await c.mem.request('POST', `/proposals/${lines.get(3)}/reject`, { reason: 'No' })).status, 403);
    const r = await c.own.request('POST', `/proposals/${lines.get(3)}/reject`, { reason: 'Not wanted' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const out = (await authorise(c.own, batchId)).body.results as Result[];
    assert.deepEqual(out.map((x) => [x.line, x.outcome]), [[2, 'created']]);
    assert.equal((await t.pool.query(`SELECT review_status FROM human_proposals WHERE id = $1`, [lines.get(3)])).rows[0].review_status, 'rejected');
  });

  test('a Member cannot authorise (403) or correct (403)', async () => {
    const { batchId, byLine: lines } = await importRows(T());
    assert.equal((await authorise(c.mem, batchId)).status, 403);
    assert.equal((await authorise(c.pm, batchId)).status, 403, 'nor the Project Manager: only an Owner or Sponsor approves');
    assert.equal((await c.mem.request('POST', `/proposals/${lines.get(2)}/correct`, { terms: { title: 'Mine' }, reason: 'Because' })).status, 403);
    const imports = (await c.mem.request('GET', `/projects/${project}/imports`)).body;
    assert.deepEqual([imports[0].mayAuthorise, imports[0].mayWithdraw], [false, false]);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks`)).rows[0].n, 0);
  });

  test('the single authorise route takes an imported row\'s terms from its row, not from the client', async () => {
    const { byLine: lines } = await importRows(T({ Task: 'One', Estimate: '2 h' }));
    const r = await c.own.request('POST', `/proposals/${lines.get(2)}/authorise`, { assigneeId: ids.pm, dueOn: '2027-01-15' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const made = (await t.pool.query(`SELECT assignee_id, to_char(due_on, 'YYYY-MM-DD') AS due, effort_hours::float8 AS effort FROM tasks WHERE id = $1`, [r.body.record.id])).rows[0];
    assert.deepEqual(made, { assignee_id: ids.mem, due: '2026-12-31', effort: 2 });
  });
});
