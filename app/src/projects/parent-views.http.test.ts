import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { Sweep } from '../notifications/sweep';
import { runFanOuts } from '../shared-items/fan-out';
import { SKIP_NO_DB } from '../testing/db';
import { testEnv } from '../testing/fakes';
import { type TestApp, startTestApp, uploadFile } from '../testing/http';
import { seedUser } from '../testing/projects';
import { type SiblingFamily, seedSiblings, seedSubProjects } from '../testing/sub-projects';

/**
 * The parent's combined views (D144, spec §8): the grid, the sub-projects table and the overview, their CSV exports and
 * the status report; one digest per parent for the leadership (spec §11); and Reviews and Needs you grouped under the
 * parent. Each sub-project's local items appear as counts only; evidence as counts only.
 */

const APP_URL = 'https://kainow.example.org';
/** In B's local work only: a local task title, a block note, an evidence file name. Never in the parent's views. */
const MARK = 'quillmarrow';
const SHARED = 'Submit the self-assessment report';
const SOON = 'Book the panel room';

const text = (x: unknown) => JSON.stringify(x).toLowerCase();
/** 09:00 UTC+8 on a November day as epoch ms. */
const at = (day: number, h: number, m = 0): number => Date.UTC(2026, 10, day, h - 8, m);

describe('combined views on a parent (D144 spec §8)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let f: SiblingFamily;
  let items: { shared: string; soon: string };
  let copies: Record<string, { shared: string; soon: string }>;
  let localB: string;
  let localA: string;

  const fanOut = () => runFanOuts({ pool: t.pool, clock: t.clock.now, secret: testEnv('').AUTH_SECRET as string });
  const authoriseShared = async (title: string, dueOn: string) => {
    const proposed = await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: title });
    assert.equal(proposed.status, 201, JSON.stringify(proposed.body));
    const authorised = await f.own.request('POST', `/proposals/${proposed.body.proposal.id}/authorise`, { dueOn });
    assert.equal(authorised.status, 201, JSON.stringify(authorised.body));
    return authorised.body.record.id as string;
  };
  const copyOf = async (projectId: string, itemId: string) =>
    (await t.pool.query(`SELECT id FROM tasks WHERE project_id = $1 AND shared_item_id = $2`, [projectId, itemId])).rows[0].id as string;
  const localTask = async (projectId: string, title: string, assignee: string, dueOn: string, status = 'in_progress') => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
       VALUES ($1, $2, 0, $3, $4, $5, $6, $7, now())`,
      [id, projectId, title, assignee, dueOn, status, f.ids.own],
    );
    return id;
  };

  beforeEach(async () => {
    t = await startTestApp();
    f = await seedSiblings(t);
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = true`);
    items = { shared: await authoriseShared(SHARED, '2026-12-01'), soon: await authoriseShared(SOON, '2026-11-12') };
    await fanOut();
    copies = {};
    for (const s of [f.a, f.b]) copies[s.id] = { shared: await copyOf(s.id, items.shared), soon: await copyOf(s.id, items.soon) };
    // A finishes its copy of the shared item; B's is blocked with a note naming the marker and has evidence named by it.
    for (const s of [f.a, f.b]) {
      assert.equal((await f.pm.request('POST', `/records/tasks/${copies[s.id].shared}/assign`, { assigneeId: s.memberId })).status, 200);
    }
    assert.equal((await f.a.member.request('POST', `/records/tasks/${copies[f.a.id].shared}/start`, {})).status, 200);
    assert.equal((await f.a.member.request('POST', `/records/tasks/${copies[f.a.id].shared}/complete`, { note: 'Sent' })).status, 200);
    const blocked = await f.b.member.request('POST', `/records/tasks/${copies[f.b.id].shared}/block`, { note: `Waiting for the ${MARK} signatures` });
    assert.equal(blocked.status, 200, JSON.stringify(blocked.body));
    const up = await uploadFile(f.b.member, `/records/tasks/${copies[f.b.id].shared}/evidence/upload`, `${MARK}-visit.txt`, Buffer.from('The site visit was held.'));
    assert.equal(up.status, 201, JSON.stringify(up.body));
    // B's copy of the item due soon has its own (earlier) due date, now past.
    await t.pool.query(`UPDATE tasks SET own_dates = true, due_on = '2026-11-04' WHERE id = $1`, [copies[f.b.id].soon]);
    // Local items: B's is overdue and named by the marker; A's is on time.
    localB = await localTask(f.b.id, `Prepare the ${MARK} pack`, f.b.memberId, '2026-11-05');
    localA = await localTask(f.a.id, 'Collect the module outlines', f.a.memberId, '2026-11-30');
  });
  afterEach(async () => {
    await t?.close();
  });

  test("the grid shows each copy's status and labels, never local titles", async () => {
    const r = await f.pm.request('GET', `/projects/${f.parent.id}/grid`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // Most overdue first: B has its local task and its own-dated copy overdue.
    assert.deepEqual(
      r.body.subProjects.map((s: Record<string, unknown>) => [s.name, s.state, s.progress, s.overdue, s.blocked, s.dueSoon]),
      [
        [f.b.name, 'active', 0, 2, 1, 0],
        [f.a.name, 'active', 50, 0, 0, 1],
      ],
    );
    // The latest event in B's history (here its copies' events), in UTC+8.
    const latest = (
      await t.pool.query(
        `SELECT to_char(max(e.at) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"') AS at FROM task_events e JOIN tasks x ON x.id = e.task_id WHERE x.project_id = $1`,
        [f.b.id],
      )
    ).rows[0].at;
    assert.match(latest, /^2026-11-09T\d\d:\d\d:\d\d\+08:00$/);
    assert.equal(r.body.subProjects[0].lastActivity, latest);
    assert.deepEqual([r.body.page, r.body.pages], [1, 1]);
    // Rows by stage then due date; one cell per sub-project on the page, in the page's order.
    assert.deepEqual(
      r.body.rows.map((row: Record<string, unknown>) => [row.sharedItemId, row.title, row.stage, row.due]),
      [
        [items.soon, SOON, null, '2026-11-12'],
        [items.shared, SHARED, null, '2026-12-01'],
      ],
    );
    assert.deepEqual(r.body.rows[0].cells, [
      { subProjectId: f.b.id, taskId: copies[f.b.id].soon, status: 'not_started', labels: ['Overdue', 'Own due date'], evidenceCount: 0 },
      { subProjectId: f.a.id, taskId: copies[f.a.id].soon, status: 'not_started', labels: ['Due soon'], evidenceCount: 0 },
    ]);
    assert.deepEqual(r.body.rows[1].cells, [
      { subProjectId: f.b.id, taskId: copies[f.b.id].shared, status: 'blocked', labels: ['Blocked'], evidenceCount: 1 },
      { subProjectId: f.a.id, taskId: copies[f.a.id].shared, status: 'completed', labels: [], evidenceCount: 0 },
    ]);
    // Local items as counts only, linked by sub-project.
    assert.deepEqual(r.body.local, [
      { subProjectId: f.b.id, counts: { not_started: 0, in_progress: 1, blocked: 0, completed: 0, cancelled: 0 } },
      { subProjectId: f.a.id, counts: { not_started: 0, in_progress: 1, blocked: 0, completed: 0, cancelled: 0 } },
    ]);
    const seen = text(r.body);
    for (const word of [MARK, 'module outlines', localA, localB]) assert.ok(!seen.includes(word.toLowerCase()), `the grid holds ${word}`);

    // Sorted and filtered: by name; only Blocked cells' rows; a Deferred sub-project only when asked for.
    const byName = await f.pm.request('GET', `/projects/${f.parent.id}/grid?sort=name`);
    assert.deepEqual(byName.body.subProjects.map((s: { id: string }) => s.id), [f.a.id, f.b.id]);
    const onlyBlocked = await f.pm.request('GET', `/projects/${f.parent.id}/grid?statuses=blocked`);
    assert.deepEqual(onlyBlocked.body.rows.map((row: { sharedItemId: string }) => row.sharedItemId), [items.shared]);
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [f.b.id]);
    assert.deepEqual((await f.pm.request('GET', `/projects/${f.parent.id}/grid`)).body.subProjects.map((s: { id: string }) => s.id), [f.a.id]);
    const deferred = await f.pm.request('GET', `/projects/${f.parent.id}/grid?states=deferred`);
    assert.deepEqual(deferred.body.subProjects.map((s: { id: string }) => s.id), [f.b.id]);
    assert.equal((await f.pm.request('GET', `/projects/${f.parent.id}/grid?sort=title`)).status, 400);
  });

  test("the history of a Deleted record never moves a sub-project's last activity", async () => {
    const before = (await f.pm.request('GET', `/projects/${f.parent.id}/grid`)).body.subProjects.find((s: { id: string }) => s.id === f.b.id).lastActivity;
    assert.ok(before);
    // B's local task is Deleted, and an event of it lies later than anything else in B's history.
    await t.pool.query(`UPDATE tasks SET deleted_at = now(), deleted_by = $2, delete_reason = 'Recorded twice' WHERE id = $1`, [localB, f.ids.own]);
    await t.pool.query(
      `INSERT INTO task_events (id, task_id, kind, from_status, to_status, actor_id, at) VALUES ($1, $2, 'started', 'in_progress', 'in_progress', $3, '2026-11-20T02:00:00Z')`,
      [uuidv7(), localB, f.b.memberId],
    );
    const after = (await f.pm.request('GET', `/projects/${f.parent.id}/grid`)).body.subProjects.find((s: { id: string }) => s.id === f.b.id).lastActivity;
    assert.equal(after, before);
    // The same event on a live task does move it.
    await t.pool.query(`UPDATE tasks SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1`, [localB]);
    const live = (await f.pm.request('GET', `/projects/${f.parent.id}/grid`)).body.subProjects.find((s: { id: string }) => s.id === f.b.id).lastActivity;
    assert.equal(live, '2026-11-20T10:00:00+08:00');
  });

  test('ten sub-projects a page, sorted across all of them', async () => {
    await seedSubProjects(t.pool, f.parent.id, 11);
    const first = await f.pm.request('GET', `/projects/${f.parent.id}/grid`);
    assert.deepEqual([first.body.subProjects.length, first.body.page, first.body.pages], [10, 1, 2]);
    assert.equal(first.body.subProjects[0].id, f.b.id, 'the most overdue leads, whatever page it was made on');
    assert.ok(first.body.rows.every((row: { cells: unknown[] }) => row.cells.length === 10));
    const second = await f.pm.request('GET', `/projects/${f.parent.id}/grid?page=2`);
    assert.deepEqual([second.body.subProjects.length, second.body.page], [3, 2]);
    assert.ok(second.body.rows.every((row: { cells: unknown[] }) => row.cells.length === 3));
    // A seeded sub-project has no copies: its cells are empty and its progress is not measured.
    const empty = second.body.subProjects.find((s: { progress: number | null }) => s.progress === null);
    assert.ok(empty);
    const cell = second.body.rows[0].cells.find((c: { subProjectId: string }) => c.subProjectId === empty.id);
    assert.deepEqual(cell, { subProjectId: empty.id, taskId: null, status: null, labels: [], evidenceCount: 0 });
  });

  test('a Member of a sub-project gets 404 on the grid', async () => {
    const paths = ['grid', 'sub-projects', 'overview', 'export?kind=grid', 'export?kind=sub-projects', 'export?kind=status'];
    for (const p of paths) {
      assert.equal((await f.pm.raw('GET', `/projects/${f.parent.id}/${p}`)).status, 200, `the leadership reads ${p}`);
      for (const viewer of [f.a.member, f.b.member, f.outsider]) {
        const r = await viewer.raw('GET', `/projects/${f.parent.id}/${p}`);
        assert.equal(r.status, 404, p);
        for (const word of [f.a.name, f.b.name, MARK]) assert.ok(!r.text.toLowerCase().includes(word.toLowerCase()), `${p} named ${word}`);
      }
    }
    // A sub-project is not a parent: it has no combined views.
    assert.equal((await f.pm.request('GET', `/projects/${f.a.id}/grid`)).status, 404);
    // The Administrator with no role sees details, never content.
    assert.equal((await f.admin.request('GET', `/projects/${f.parent.id}/grid`)).status, 403);
  });

  test('the sub-projects table names each lead and shows a vacancy; Deferred and Closed are apart', async () => {
    const deputy = await seedUser(t.pool, 'deputy-a@example.org');
    const membership = uuidv7();
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'deputy_pm', '2026-11-01')`, [membership, f.a.id, deputy]);
    assert.equal((await f.pm.request('POST', `/projects/${f.parent.id}/sub-projects/${f.a.id}/lead`, { membershipId: membership })).status, 200);
    const third = await f.pm.request('POST', `/projects/${f.parent.id}/sub-projects`, { name: 'Programme Cedar' });
    assert.equal(third.status, 201, JSON.stringify(third.body));
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [third.body.id]);

    const r = await f.pm.request('GET', `/projects/${f.parent.id}/sub-projects?sort=name`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(
      r.body.subProjects.map((s: Record<string, unknown>) => [s.name, s.lead, s.vacancy, s.progress]),
      [
        [f.a.name, { userId: deputy, displayName: 'deputy-a', marked: true }, false, 50],
        [f.b.name, { userId: f.ids.pm, displayName: 'pm', marked: false }, true, 0],
      ],
    );
    assert.deepEqual(r.body.apart.map((s: Record<string, unknown>) => [s.name, s.state, s.vacancy]), [['Programme Cedar', 'deferred', true]]);
    assert.deepEqual([r.body.page, r.body.pages], [1, 1]);
    assert.ok(!text(r.body).includes(MARK));
  });

  test('the overview totals the open sub-projects; budget and resources for the leadership only', async () => {
    const auditor = await seedUser(t.pool, 'auditor@example.org');
    await t.pool.query(
      `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision)
       VALUES ($1, $2, $3, 'audit', 'Review', 'All', '2026-11-01', '2026-12-31', $4, now(), 'approved')`,
      [uuidv7(), f.parent.id, auditor, f.ids.own],
    );
    for (const [projectId, amount] of [[f.a.id, '1000.00'], [f.b.id, '250.50']]) {
      await t.pool.query(`INSERT INTO project_finance_settings (project_id, tracking, currency) VALUES ($1, 'enabled', 'MYR')`, [projectId]);
      const cr = uuidv7();
      await t.pool.query(
        `INSERT INTO change_requests (id, project_id, kind, target_kind, target_id, version, required_approvals, status, submitted_by, submitted_at)
         VALUES ($1, $2, 'set_budget', 'project_budget', $2, 1, 1, 'authorised', $3, now())`,
        [cr, projectId, f.ids.own],
      );
      await t.pool.query(`INSERT INTO budget_versions (id, project_id, amount, currency, change_request_id, approved_at) VALUES ($1, $2, $3, 'MYR', $4, now())`, [uuidv7(), projectId, amount, cr]);
    }
    const lead = await f.pm.request('GET', `/projects/${f.parent.id}/overview`);
    assert.equal(lead.status, 200, JSON.stringify(lead.body));
    assert.deepEqual(lead.body.items, { not_started: 2, in_progress: 2, blocked: 1, completed: 1, cancelled: 0 });
    assert.deepEqual([lead.body.overdue, lead.body.blocked], [2, 1]);
    assert.deepEqual(lead.body.mostBehind.map((s: { id: string }) => s.id), [f.b.id, f.a.id]);
    assert.deepEqual(lead.body.apart, { deferred: 0, closed: 0 });
    assert.deepEqual(lead.body.budget, [{ currency: 'MYR', budget: '1250.50', spent: '0.00', subProjects: 2 }]);
    assert.deepEqual(lead.body.resources, { needed: 0, arranged: 0, in_use: 0, finished: 0, cancelled: 0 });

    const audit = await (await t.signIn('auditor@example.org')).request('GET', `/projects/${f.parent.id}/overview`);
    assert.equal(audit.status, 200, JSON.stringify(audit.body));
    assert.deepEqual(audit.body.items, lead.body.items);
    assert.ok(!('budget' in audit.body) && !('resources' in audit.body), 'a grant holder sees no budget or resources');
    assert.equal((await (await t.signIn('auditor@example.org')).request('GET', `/projects/${f.parent.id}/grid`)).status, 200);
  });

  test('CSV holds the grid without evidence names', async () => {
    const grid = await f.pm.raw('GET', `/projects/${f.parent.id}/export?kind=grid`);
    assert.equal(grid.status, 200, grid.text);
    assert.match(grid.headers.get('content-type') ?? '', /text\/csv/);
    const lines = grid.text.split('\r\n');
    assert.ok(lines.includes('# Export: Grid'), grid.text);
    assert.ok(lines.includes('shared item id,shared item,stage,planned start,due date,sub-project,status,labels,evidence (count)'), grid.text);
    assert.ok(lines.includes(`${items.shared},${SHARED},,,2026-12-01,${f.b.name},Blocked,Blocked,1`), grid.text);
    assert.ok(lines.includes(`${items.shared},${SHARED},,,2026-12-01,${f.a.name},Completed,,0`), grid.text);
    assert.ok(lines.includes(`${items.soon},${SOON},,,2026-11-12,${f.b.name},Not started,Overdue; Own due date,0`), grid.text);
    const subs = await f.pm.raw('GET', `/projects/${f.parent.id}/export?kind=sub-projects`);
    assert.equal(subs.status, 200, subs.text);
    assert.ok(subs.text.includes(`${f.b.id},${f.b.name},Active,pm,no,0,2,1,0,`), subs.text);
    const status = await f.pm.raw('GET', `/projects/${f.parent.id}/export?kind=status`);
    assert.equal(status.status, 200, status.text);
    assert.ok(status.text.split('\r\n').some((l) => l.startsWith(`${f.b.name},Active,0,0,2,2,1,0,1,0,`)), status.text);
    assert.ok(status.text.split('\r\n').some((l) => l.startsWith(`${f.a.name},Active,50,1,2,0,0,1,1,0,`)), status.text);
    assert.ok(status.text.split('\r\n').some((l) => l.startsWith('All open sub-projects,,25,1,4,2,1,1,2,0,')), status.text);
    for (const csv of [grid.text, subs.text, status.text]) {
      for (const word of [MARK, 'module outlines', 'signatures', 'visit']) assert.ok(!csv.toLowerCase().includes(word), `the CSV holds ${word}`);
    }
    // Saved, the status report is an output of the parent, filed as a status report.
    const saved = await f.pm.request('POST', `/projects/${f.parent.id}/export/save`, { kind: 'status' });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    const type = (await t.pool.query(`SELECT t.name FROM outputs o JOIN report_types t ON t.id = o.report_type_id WHERE o.id = $1`, [saved.body.id])).rows[0];
    assert.equal(type.name, 'Status reports');
    // The parent kinds are for a parent only.
    assert.equal((await f.pm.raw('GET', `/projects/${f.a.id}/export?kind=grid`)).status, 400);
    // Under the export rules (D106): the parent's export roles, and the organisation's switch.
    await t.pool.query(
      `INSERT INTO project_output_settings (project_id, export_roles, updated_by, updated_at) VALUES ($1, $2, $3, now())`,
      [f.parent.id, ['owner'], f.ids.pm],
    );
    assert.equal((await f.pm.raw('GET', `/projects/${f.parent.id}/export?kind=grid`)).status, 403);
    assert.equal((await f.own.raw('GET', `/projects/${f.parent.id}/export?kind=grid`)).status, 200);
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = false`);
    assert.equal((await f.own.raw('GET', `/projects/${f.parent.id}/export?kind=grid`)).status, 403);
  });

  test('the leadership receives one bounded digest for a parent with 3 sub-projects: counts, the 5 most urgent tasks of each, and "And n more"', async () => {
    const third = await f.pm.request('POST', `/projects/${f.parent.id}/sub-projects`, { name: 'Programme Cedar' });
    assert.equal(third.status, 201, JSON.stringify(third.body));
    await t.pool.query(`UPDATE projects SET status = 'active' WHERE id = $1`, [third.body.id]);
    // Cedar has 8 urgent tasks (6 overdue, 1 due soon, 1 blocked) and one that is not urgent.
    for (let i = 1; i <= 6; i += 1) await localTask(third.body.id, `Cedar overdue ${i}`, f.ids.pm, `2026-11-0${i}`);
    await localTask(third.body.id, 'Cedar due soon', f.ids.pm, '2026-11-12', 'not_started');
    await localTask(third.body.id, 'Cedar blocked', f.ids.pm, '2026-12-20', 'blocked');
    await localTask(third.body.id, 'Draft the cedar timetable', f.ids.pm, '2026-12-15');
    // Dogwood has open work, none of it urgent: it is left out.
    const fourth = await f.pm.request('POST', `/projects/${f.parent.id}/sub-projects`, { name: 'Programme Dogwood' });
    assert.equal(fourth.status, 201, JSON.stringify(fourth.body));
    await t.pool.query(`UPDATE projects SET status = 'active' WHERE id = $1`, [fourth.body.id]);
    await localTask(fourth.body.id, 'Plan the dogwood visit', f.ids.pm, '2026-12-15');
    await t.pool.query(`UPDATE notification_settings SET projects_may_change_digest = true`);
    for (const p of [f.parent.id, f.a.id, f.b.id, third.body.id, fourth.body.id]) {
      await t.pool.query(
        `INSERT INTO project_notification_settings (project_id, digest_enabled, digest_frequency, digest_time) VALUES ($1, true, 'daily', '09:00')
         ON CONFLICT (project_id) DO UPDATE SET digest_enabled = true, digest_frequency = 'daily', digest_time = '09:00'`,
        [p],
      );
    }
    t.clock.ms = at(10, 9, 1);
    await new Sweep({ pool: t.appPool, clock: t.clock.now, appUrl: APP_URL, nudge: { nudge: async () => undefined }, log: { warn: () => undefined } }).run();
    const digests = async (email: string) =>
      (await t.pool.query(`SELECT subject, text_body AS body FROM email_outbox WHERE kind = 'digest' AND to_address = $1 ORDER BY subject`, [email])).rows as Array<{ subject: string; body: string }>;
    for (const email of ['pm@example.org', 'own@example.org']) {
      const mine = await digests(email);
      assert.deepEqual(mine.map((d) => d.subject), [`Action items: ${f.parent.name}`], `${email}: one digest, the parent's`);
      const body = mine[0].body;
      // A section per sub-project with something urgent, in name order: its counts, then its most urgent tasks.
      const at1 = body.indexOf(f.a.name);
      const at2 = body.indexOf(f.b.name);
      const at3 = body.indexOf('Programme Cedar');
      assert.ok(at1 > 0 && at2 > at1 && at3 > at2, body);
      assert.ok(!body.includes('Programme Dogwood') && !body.includes('dogwood') && !body.includes('Draft the cedar timetable'), body);
      const section = (from: number, to: number) => body.slice(from, to === -1 ? undefined : to);
      const a = section(at1, at2);
      assert.ok(a.includes('Overdue: 0; Due soon: 1; Blocked: 0') && a.includes(SOON) && !a.includes(SHARED) && !a.includes('more'), a);
      const b = section(at2, at3);
      assert.ok(b.includes('Overdue: 2; Due soon: 0; Blocked: 1') && b.includes(SHARED) && !b.includes('more'), b);
      const cedar = section(at3, -1);
      assert.ok(cedar.includes('Overdue: 6; Due soon: 1; Blocked: 1'), cedar);
      const listed = cedar.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
      assert.deepEqual(listed, ['Cedar overdue 1', 'Cedar overdue 2', 'Cedar overdue 3', 'Cedar overdue 4', 'Cedar overdue 5']);
      assert.ok(cedar.includes(`And 3 more. See them all on the grid: ${APP_URL}/#/projects/${f.parent.id}/grid`), cedar);
    }
    // Each sub-project's Member gets that sub-project's own digest, as today, and nothing of the others.
    const a = await digests('mem-a@example.org');
    assert.deepEqual(a.map((d) => d.subject), [`Action items: ${f.a.name}`]);
    assert.ok(!a[0].body.includes(f.b.name) && !a[0].body.includes(MARK) && !a[0].body.includes('Cedar'));
    assert.deepEqual((await digests('mem-b@example.org')).map((d) => d.subject), [`Action items: ${f.b.name}`]);
    // A leader who is also an ordinary Member of a sub-project still gets that sub-project's digest.
    t.clock.ms = at(11, 9, 1);
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), f.a.id, f.ids.own]);
    await new Sweep({ pool: t.appPool, clock: t.clock.now, appUrl: APP_URL, nudge: { nudge: async () => undefined }, log: { warn: () => undefined } }).run();
    assert.deepEqual((await digests('own@example.org')).map((d) => d.subject), [`Action items: ${f.parent.name}`, `Action items: ${f.parent.name}`, `Action items: ${f.a.name}`]);
    assert.equal((await digests('pm@example.org')).length, 2);
  });

  test('Reviews group under the parent', async () => {
    // A's Member asks for more time on their local task; the shared Owner approves it in A.
    const asked = await f.a.member.request('POST', `/projects/${f.a.id}/changes`, {
      kind: 'amend_task', targetKind: 'task', targetId: localA, terms: { dueOn: '2026-12-10', reason: 'The outlines arrive late' },
    });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    const own = (await f.own.request('GET', '/dashboard/me')).body.needsYou as Array<{ kind: string; projectId: string; parent?: unknown }>;
    const approval = own.find((i) => i.kind === 'approval' && i.projectId === f.a.id);
    assert.ok(approval, JSON.stringify(own));
    assert.deepEqual(approval.parent, { id: f.parent.id, name: f.parent.name });
    // Needs you too: the Project Manager's blocked and overdue items in B carry the parent.
    const pm = (await f.pm.request('GET', '/dashboard/me')).body.needsYou as Array<{ kind: string; projectId: string; parent?: unknown }>;
    const inB = pm.filter((i) => i.projectId === f.b.id);
    assert.ok(inB.length > 0 && inB.every((i) => text(i.parent) === text({ id: f.parent.id, name: f.parent.name })), JSON.stringify(pm));
    // A sub-project's Member does not group by the parent: their items carry no parent.
    await localTask(f.a.id, 'Print the outlines', f.a.memberId, '2026-11-10');
    const mine = (await f.a.member.request('GET', '/dashboard/me')).body.needsYou as Array<Record<string, unknown>>;
    assert.ok(mine.length > 0 && mine.every((i) => !('parent' in i)), JSON.stringify(mine));
  });
});
