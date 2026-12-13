import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type Reply, type TestApp, startTestApp, uploadFile } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain, seedSiblings } from '../testing/sub-projects';
import { slowStyles } from '../testing/workbooks';
import { IMPORT_HEADINGS } from './parse';
import { XLSX_LIMITS, XLSX_TOO_HEAVY } from './xlsx-runner';

const HEAD = IMPORT_HEADINGS.join(',');
/** A task list as csv: each row an object of the headings it fills in. */
const csv = (...rows: Array<Partial<Record<(typeof IMPORT_HEADINGS)[number], string>>>): Buffer =>
  Buffer.from([HEAD, ...rows.map((r) => IMPORT_HEADINGS.map((h) => `"${(r[h] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n'));

describe('importing a task list', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let project: string;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  const T = (over: Record<string, string> = {}) => ({ Task: 'Order the samples', 'Assignee email': 'mem@example.org', 'Due date': '2026-12-31', ...over });

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'dep', 'own', 'mem']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    await allowExampleDomain(t.pool, ids.admin);
    project = await seedProject(t.pool, {
      status: 'active',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.dep, role: 'deputy_pm' },
        { userId: ids.own, role: 'owner' },
        { userId: ids.mem, role: 'member' },
      ],
    });
    // The project is created now, on the fake clock.
    await t.pool.query(`UPDATE projects SET created_at = $2 WHERE id = $1`, [project, t.clock.now()]);
    for (const p of ['pm', 'dep', 'own', 'mem']) c[p] = await t.signIn(`${p}@example.org`);
  });
  afterEach(async () => {
    await t?.close();
  });

  const preview = (file: Buffer, who = c.pm, p = project): Promise<Reply> => uploadFile(who, `/projects/${p}/imports/preview`, 'tasks.csv', file);
  const doImport = (file: Buffer, who = c.pm, p = project): Promise<Reply> => uploadFile(who, `/projects/${p}/imports`, 'tasks.csv', file);
  const events = async (kind: string) => (await t.pool.query(`SELECT detail FROM project_events WHERE project_id = $1 AND kind = $2`, [project, kind])).rows;

  test('the window: open at 23 h 59 min 59 s, closed at exactly 24 h, the same in Draft', async () => {
    await t.pool.query(`UPDATE projects SET status = 'draft' WHERE id = $1`, [project]);
    // Sessions do not last a day on the fake clock, so the project's creation moves back instead.
    const createdAt = (seconds: number) => t.pool.query(`UPDATE projects SET created_at = $2 WHERE id = $1`, [project, new Date(t.clock.now().getTime() - seconds * 1000)]);
    await createdAt(24 * 3600 - 1);
    const open = await preview(csv(T()));
    assert.equal(open.status, 200, JSON.stringify(open.body));
    await createdAt(24 * 3600);
    const closed = await preview(csv(T()));
    assert.equal(closed.status, 409);
    assert.equal(closed.body.message, 'Importing tasks is open for 24 hours after a project is created. Propose tasks one at a time instead.');
    assert.equal((await doImport(csv(T()))).status, 409);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM import_batches`)).rows[0].n, 0);
  });

  test('GET window: open, then closed; the closing is written once', async () => {
    const w = (await c.pm.request('GET', `/projects/${project}/imports/window`)).body;
    assert.deepEqual([w.open, w.mayImport], [true, true]);
    const created = (await t.pool.query(`SELECT created_at FROM projects WHERE id = $1`, [project])).rows[0].created_at as Date;
    assert.equal(new Date(w.closesAt).getTime(), created.getTime() + 24 * 3600_000);
    assert.equal((await c.mem.request('GET', `/projects/${project}/imports/window`)).body.mayImport, false);
    assert.equal((await c.own.request('GET', `/projects/${project}/imports/window`)).body.mayImport, false);
    assert.equal((await events('import_window_closed')).length, 0);
    await t.pool.query(`UPDATE projects SET created_at = $2 WHERE id = $1`, [project, new Date(t.clock.now().getTime() - 24 * 3600_000)]);
    const closed = (await c.pm.request('GET', `/projects/${project}/imports/window`)).body;
    assert.deepEqual([closed.open, closed.mayImport], [false, false]);
    await c.dep.request('GET', `/projects/${project}/imports/window`);
    assert.equal((await events('import_window_closed')).length, 1);
  });

  test('the template is an .xlsx with the headings and an example row', async () => {
    const r = await c.pm.raw('GET', `/projects/${project}/imports/template`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') ?? '', /spreadsheetml\.sheet/);
    assert.equal(r.text.slice(0, 2), 'PK');
    assert.equal((await c.mem.raw('GET', `/projects/${project}/imports/template`)).status, 200, 'anyone in the project may download it');
  });

  test('preview: every reason reaches the reply, and nothing is written', async () => {
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = true`);
    await seedUser(t.pool, 'off@example.org');
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE email = 'off@example.org'`);
    const r = await preview(
      csv(
        T({ Ref: 'A' }),
        T({ Task: '', 'Assignee email': 'off@example.org' }),
        T({ 'Assignee email': 'guest@elsewhere.test' }),
        T({ 'Assignee email': 'new@example.org' }),
        T({ 'Assignee email': 'off@example.org' }),
        T({ Task: 'x'.repeat(2001) }),
      ),
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const rows = r.body.rows;
    assert.equal(rows[0].status, 'ready');
    assert.deepEqual(rows[1].reasons.sort(), ['Task missing', 'That account is disabled; an Administrator must enable it first.'].sort());
    assert.deepEqual([rows[2].status, rows[2].note], ['ready', 'Ready (will be invited as an external partner)']);
    assert.deepEqual([rows[3].status, rows[3].note], ['ready', 'Ready (will be invited as Member)']);
    assert.deepEqual(rows[4].reasons, ['That account is disabled; an Administrator must enable it first.']);
    assert.equal(rows[5].status, 'needs_fixing');
    assert.match(rows[5].reasons[0], /too long/);
    assert.deepEqual([r.body.ready, r.body.needsFixing, r.body.summary], [3, 3, '3 rows ready, 3 need fixing.']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM human_proposals`)).rows[0].n, 0);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM import_batches`)).rows[0].n, 0);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM users WHERE email = 'new@example.org'`)).rows[0].n, 0, 'no account is made');
  });

  test('preview: an external address is refused while external partners are not allowed', async () => {
    await t.pool.query(`UPDATE sign_in_settings SET outside_members_allowed = false`);
    const r = await preview(csv(T({ 'Assignee email': 'guest@elsewhere.test' })));
    assert.deepEqual(r.body.rows[0].reasons, ["This address is outside your organisation, and external partners aren't allowed"]);
    assert.equal(r.body.rows[0].status, 'needs_fixing');
  });

  test('preview: a Member whose appointment is on hold is refused with the same words as the task form', async () => {
    const lapsed = await seedUser(t.pool, 'held@example.org');
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on, held_at, hold_reason) VALUES (gen_random_uuid(), $1, $2, 'member', '2026-10-01', now(), 'On leave')`, [project, lapsed]);
    const r = await preview(csv(T({ 'Assignee email': 'held@example.org' })));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.rows[0].reasons, ['This person already has a Member appointment here; extend or restore it on the People tab, then choose them.']);
  });

  test('file errors are 400 with the reader\'s message', async () => {
    const r = await uploadFile(c.pm, `/projects/${project}/imports/preview`, 'tasks.csv', Buffer.from('Name\nx\n'));
    assert.equal(r.status, 400);
    assert.equal(r.body.message, 'The first row needs a "Task" heading.');
    assert.equal((await c.pm.request('POST', `/projects/${project}/imports/preview`, {})).status, 400);
  });

  test('import: 48 ready rows and 2 needing fixing make 47 proposals (one holds the subtask) in one batch', async () => {
    const rows: Array<Record<string, string>> = [];
    for (let i = 1; i <= 46; i += 1) rows.push(T({ Ref: `R${i}`, Task: `Task ${i}` }));
    rows.push(T({ Ref: 'S1', Task: 'A subtask', 'Subtask of': 'R1', Estimate: '2 h' })); // line 48, folded into R1
    rows.push(T({ Ref: 'L', Task: 'Starts after two', 'Starts after': 'R1;R2' }));
    rows.push(T({ Task: '', Ref: 'BAD1' }));
    rows.push(T({ Task: 'Bad due', 'Due date': 'soon' }));
    const r = await doImport(csv(...rows));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    // 46 + the "starts after" row = 47 top-level proposals; the subtask is inside R1. Two rows need fixing.
    assert.equal(r.body.created, 47);
    assert.equal(r.body.skipped.length, 2);
    const batch = (await t.pool.query(`SELECT * FROM import_batches WHERE id = $1`, [r.body.batchId])).rows[0];
    // The batch counts its tasks, as every line about it does ("47 tasks"); the subtask row is inside its task.
    assert.equal(batch.row_count, 47);
    assert.equal(batch.file_name, 'tasks.csv');
    assert.equal(batch.skipped_rows.length, 2);
    assert.deepEqual(Object.keys(batch.skipped_rows[0]).sort(), ['line', 'reasons']);
    const props = (await t.pool.query(`SELECT * FROM human_proposals WHERE import_batch_id = $1 ORDER BY import_line`, [r.body.batchId])).rows;
    assert.equal(props.length, 47);
    assert.ok(props.every((p) => p.kind === 'action' && p.review_status === 'pending' && p.assignee_id === ids.mem));
    assert.equal(props[0].proposed_subtasks.length, 1);
    assert.deepEqual([props[0].proposed_subtasks[0].title, props[0].proposed_subtasks[0].dueOn, props[0].proposed_subtasks[0].assigneeId, props[0].proposed_subtasks[0].effortHours], ['A subtask', '2026-12-31', ids.mem, 2]);
    const last = props[props.length - 1];
    assert.deepEqual(last.starts_after.sort(), [props[0].id, props[1].id].sort(), 'links hold proposal ids');
    assert.equal(await t.pool.query(`SELECT count(*)::int AS n FROM tasks`).then((x) => x.rows[0].n), 0);
    // The project's history: counts, ids and the file name only.
    const line = await events('import');
    assert.equal(line.length, 1);
    assert.deepEqual(line[0].detail, { batchId: r.body.batchId, rows: 48 });
    const text = JSON.stringify(line[0].detail);
    assert.ok(!text.includes('@') && !text.includes('Task 1'));
  });

  test('import: an address to invite is stored on the proposal; no account is made', async () => {
    const r = await doImport(csv(T({ 'Assignee email': 'New.Person@example.org' })));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const p = (await t.pool.query(`SELECT assignee_id, invite_email, due_on::text AS due_on FROM human_proposals WHERE import_batch_id = $1`, [r.body.batchId])).rows[0];
    assert.deepEqual([p.assignee_id, p.invite_email, p.due_on], [null, 'new.person@example.org', '2026-12-31']);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM users WHERE email = 'new.person@example.org'`)).rows[0].n, 0);
  });

  test('import: nothing ready is refused and writes nothing', async () => {
    const r = await doImport(csv(T({ Task: '' })));
    assert.equal(r.status, 400);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM import_batches`)).rows[0].n, 0);
  });

  test('a withdrawn proposal is not found by search', async () => {
    const r = await doImport(csv(T({ Task: 'Quokka census' })));
    const search = async () => (await c.pm.request('GET', `/search?q=Quokka`)).body;
    assert.match(JSON.stringify(await search()), /Quokka census/);
    await t.pool.query(`UPDATE human_proposals SET review_status = 'withdrawn', reviewed_by = $2, reviewed_at = now() WHERE import_batch_id = $1`, [r.body.batchId, ids.pm]);
    assert.doesNotMatch(JSON.stringify(await search()), /Quokka census/);
  });

  test('a Member and the Owner are refused (403); a parent is refused (409)', async () => {
    assert.equal((await preview(csv(T()), c.mem)).status, 403);
    assert.equal((await doImport(csv(T()), c.own)).status, 403);
    assert.equal((await doImport(csv(T()), c.dep)).status, 201, 'a Deputy may import');
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [project]);
    const r = await doImport(csv(T()));
    assert.equal(r.status, 409);
    assert.match(r.body.message, /parent project has no tasks of its own/);
    assert.equal((await preview(csv(T()))).status, 409);
    assert.equal((await c.pm.request('GET', `/projects/${project}/imports/window`)).body.mayImport, false);
  });

  const ago = (days: number) => new Date(t.clock.now().getTime() - days * 24 * 3600_000);

  test('a duplicated project has its own window', async () => {
    await t.pool.query(`UPDATE projects SET created_at = $2 WHERE id = $1`, [project, ago(2)]);
    assert.equal((await preview(csv(T()))).status, 409, 'the original closed');
    const offer = (await c.pm.request('GET', `/projects/${project}/duplicate`)).body;
    const r = await c.pm.request('POST', `/projects/${project}/duplicate`, {
      name: 'Copy of it', plannedEnd: '2027-12-31', purpose: 'Again', owningDepartmentId: offer.original.owningDepartment.id,
      contributingDepartmentIds: [], asOf: offer.asOf, stages: offer.stages, holidays: offer.holidays, tasks: [], risks: [], resources: [], oldTerms: [], confirmedKeys: [],
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const copy = r.body.project.id as string;
    const ok = await preview(csv(T({ 'Assignee email': 'pm@example.org' })), c.pm, copy);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });

  test('an over-limit workbook is refused in plain words, and the API answers other requests meanwhile', async () => {
    const saved = XLSX_LIMITS.timeoutMs;
    XLSX_LIMITS.timeoutMs = 1500;
    try {
      let previewDone = 0;
      const slow = uploadFile(c.pm, `/projects/${project}/imports/preview`, 'tasks.xlsx', slowStyles()).then((r) => ((previewDone = performance.now()), r));
      await new Promise((go) => setTimeout(go, 200));
      const other = await c.dep.request('GET', `/projects/${project}/imports/window`);
      const otherDone = performance.now();
      assert.equal(other.status, 200);
      const refused = await slow;
      assert.ok(otherDone < previewDone, 'the other request was answered while the file was being read');
      assert.equal(refused.status, 400);
      assert.equal(refused.body.message, XLSX_TOO_HEAVY);
      const made = await uploadFile(c.pm, `/projects/${project}/imports`, 'tasks.xlsx', slowStyles());
      assert.deepEqual([made.status, made.body.message], [400, XLSX_TOO_HEAVY], 'the import itself is refused the same way');
    } finally {
      XLSX_LIMITS.timeoutMs = saved;
    }
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM import_batches`)).rows[0].n, 0);
  });
});

describe('importing into a sub-project', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await startTestApp();
  });
  afterEach(async () => {
    await t?.close();
  });

  test('a sub-project has its own window, after the original closed', async () => {
    const fam = await seedSiblings(t);
    await t.pool.query(`UPDATE projects SET created_at = $1 WHERE id = ANY($2)`, [new Date(t.clock.now().getTime() - 48 * 3600_000), [fam.parent.id, fam.a.id, fam.b.id]]);
    const up = (who: Client, id: string) => uploadFile(who, `/projects/${id}/imports/preview`, 'tasks.csv', csv({ Task: 'Pack', 'Assignee email': 'mem-a@example.org', 'Due date': '2026-12-31' }));
    assert.equal((await up(fam.pm, fam.a.id)).status, 409, 'the first sub-project closed');
    assert.equal((await up(fam.pm, fam.parent.id)).status, 409);
    const made = await fam.pm.request('POST', `/projects/${fam.parent.id}/sub-projects`, { name: 'Programme Cedar' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const ok = await up(fam.pm, made.body.id);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });
});
