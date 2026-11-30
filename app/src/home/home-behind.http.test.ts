import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { seedSiblings } from '../testing/sub-projects';

// The test clock starts at 2026-11-09T02:00Z: today is Monday 2026-11-09 (UTC+8).
type Cell = { value: number | null; link: string | null };
type Value = { kind: 'tile'; value: number; link: string } | { kind: 'chart'; rows: { label: string; cells: Cell[] }[] };
type Reply = { items: Record<string, Value> };
type Behind = { has: string; total: number; rows: { id: string; name: string; status: string; count: number }[]; computedAt: string };

describe('the projects behind a project figure', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let harbour: string;
  let quay: string;
  let dock: string;
  const ids: Record<string, string> = {};
  const people = {} as Record<'lead' | 'mem' | 'loner', Client>;

  async function task(o: { project: string; assignee: string; dueOn: string; status?: string; parent?: string }): Promise<string> {
    const id = uuidv7();
    const status = o.status ?? 'not_started';
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, completed_at, authorised_by, authorised_at)
       VALUES ($1, $2, $3, $4, 'Task', $5, $6, $7, $8, $9, now())`,
      [id, o.project, o.parent ?? null, o.parent ? 1 : 0, o.assignee, o.dueOn, status, status === 'completed' ? '2026-11-05T02:00:00Z' : null, ids.lead],
    );
    return id;
  }
  async function proposal(project: string, kind: 'risk' | 'question'): Promise<string> {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO human_proposals (id, project_id, kind, text, proposed_by, proposed_at, review_status, reviewed_by, reviewed_at)
       VALUES ($1, $2, $3, 'Proposed', $4, now(), 'approved', $4, now())`,
      [id, project, kind, ids.lead],
    );
    return id;
  }
  async function risk(project: string, severity: string): Promise<void> {
    await t.pool.query(
      `INSERT INTO risks (id, project_id, description, severity, responsible_id, review_on, status, origin_proposal_id, authorised_by, authorised_at)
       VALUES ($1, $2, 'Risk text', $3, $4, NULL, 'open', $5, $4, now())`,
      [uuidv7(), project, severity, ids.lead, await proposal(project, 'risk')],
    );
  }
  async function question(project: string, status: string): Promise<void> {
    await t.pool.query(
      `INSERT INTO questions (id, project_id, text, requester_id, status, origin_proposal_id, authorised_by, authorised_at)
       VALUES ($1, $2, 'Question text', $3, $4, $5, $3, '2026-11-02T02:00:00Z')`,
      [uuidv7(), project, ids.lead, status, await proposal(project, 'question')],
    );
  }

  beforeEach(async () => {
    t = await startTestApp();
    const adminId = await seedUser(t.pool, 'root@example.com', 'enterprise_administrator');
    await t.pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, 'example.com', $2, now())`, [uuidv7(), adminId]);
    for (const p of ['lead', 'mem', 'loner']) ids[p] = await seedUser(t.pool, `${p}@example.com`);
    harbour = await seedProject(t.pool, { status: 'active', name: 'Harbour works', members: [{ userId: ids.lead, role: 'pm' }, { userId: ids.mem, role: 'member' }] });
    quay = await seedProject(t.pool, { status: 'active', name: 'Quay lights', members: [{ userId: ids.lead, role: 'member' }, { userId: ids.mem, role: 'member' }] });
    dock = await seedProject(t.pool, { status: 'planned', name: 'Dock repairs', members: [{ userId: ids.lead, role: 'owner' }, { userId: ids.mem, role: 'member' }] });
    // Quay lights counts its days by the calendar, the others by working days.
    await t.pool.query(`INSERT INTO project_notification_settings (project_id, day_counting) VALUES ($1, 'calendar')`, [quay]);
    // Harbour works.
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-05', status: 'in_progress' });
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-20', status: 'blocked' });
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-09' });
    await task({ project: harbour, assignee: ids.mem, dueOn: '2026-11-06', status: 'completed' });
    const parent = await task({ project: harbour, assignee: ids.lead, dueOn: '2026-11-02' });
    await task({ project: harbour, assignee: ids.lead, dueOn: '2026-11-03', status: 'blocked', parent });
    await risk(harbour, 'high');
    await question(harbour, 'open');
    // Quay lights: the lead is only a Member here, so its risk and question are not counted.
    await task({ project: quay, assignee: ids.mem, dueOn: '2026-11-06' });
    await task({ project: quay, assignee: ids.mem, dueOn: '2026-11-10', status: 'in_progress' });
    await task({ project: quay, assignee: ids.mem, dueOn: '2026-11-13' });
    await risk(quay, 'critical');
    await question(quay, 'answered');
    // Dock repairs (Planned, the lead owns it).
    await task({ project: dock, assignee: ids.mem, dueOn: '2026-11-11', status: 'blocked' });
    await task({ project: dock, assignee: ids.mem, dueOn: '2026-11-25' });
    await risk(dock, 'critical');
    await risk(dock, 'low');
    await question(dock, 'open');
    await question(dock, 'answered');
    // A held task whose cleaning is done still counts (ruling R6).
    const cleaned = await task({ project: dock, assignee: ids.mem, dueOn: '2026-11-04', status: 'blocked' });
    const caseId = uuidv7();
    await t.pool.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at, cleaned_at)
       VALUES ($1, $2, 'task', $3, 'Reported', 8, 'cleaned', false, now(), now())`,
      [caseId, dock, cleaned],
    );
    await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [cleaned, caseId]);
    for (const p of ['lead', 'mem', 'loner'] as const) people[p] = await t.signIn(`${p}@example.com`);
  });
  afterEach(async () => {
    await t?.close();
  });

  const home = async (c: Client): Promise<Reply> => {
    const r = await c.request('GET', '/dashboard/home');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as Reply;
  };
  /** Calls the endpoint a tile or cell link names: `#/projects?has=…` becomes `/dashboard/home/projects?has=…`. */
  const behind = async (c: Client, link: string): Promise<Behind> => {
    assert.ok(link.startsWith('#/projects?'), link);
    const r = await c.request('GET', `/dashboard/home/projects?${link.slice('#/projects?'.length)}`);
    assert.equal(r.status, 200, `${link}: ${JSON.stringify(r.body)}`);
    return r.body as Behind;
  };
  const tile = (r: Reply, key: string) => r.items[key] as Extract<Value, { kind: 'tile' }>;
  const chart = (r: Reply, key: string) => r.items[key] as Extract<Value, { kind: 'chart' }>;

  test('count equals list', async () => {
    for (const who of ['mem', 'lead'] as const) {
      const c = people[who];
      const r = await home(c);
      let checked = 0;
      const same = async (label: string, value: number | null, link: string | null) => {
        assert.ok(link, `${who} ${label} has a link`);
        const b = await behind(c, link);
        assert.equal(b.total, value, `${who} ${label}: ${link}`);
        assert.equal(
          b.rows.reduce((s, x) => s + x.count, 0),
          b.total,
          `${who} ${label}: rows add up`,
        );
        assert.ok(b.rows.every((x) => x.count > 0), 'no empty rows');
        checked += 1;
      };
      for (const key of ['proj.overdue', 'proj.blocked', 'proj.risks', 'proj.questions']) {
        const v = r.items[key] as Extract<Value, { kind: 'tile' }> | undefined;
        if (v) await same(key, v.value, v.link);
        else assert.equal(who, 'mem', `${key} only for the management`);
      }
      for (const key of ['proj.byState', 'proj.dueWeeks']) {
        for (const row of chart(r, key).rows) for (const cell of row.cells) await same(`${key} ${row.label}`, cell.value, cell.link);
      }
      assert.ok(checked >= (who === 'lead' ? 4 + 4 + 7 : 2 + 4 + 7), `${who} checked ${checked}`);
      assert.deepEqual(tile(r, 'proj.overdue').value > 0, true);
    }
  });

  test('the list names each project with its own count', async () => {
    const b = await behind(people.mem, '#/projects?has=overdue');
    assert.deepEqual(b.rows.map((x) => [x.name, x.status, x.count]), [['Harbour works', 'active', 3], ['Dock repairs', 'planned', 1], ['Quay lights', 'active', 1]]);
    assert.equal(b.rows[0].id, harbour);
    assert.ok(b.computedAt);
    const lead = await behind(people.lead, '#/projects?has=risks');
    assert.deepEqual(lead.rows.map((x) => [x.id, x.count]), [[dock, 1], [harbour, 1]]);
    assert.ok(!lead.rows.some((x) => x.id === quay), 'a project the person only is a Member of is not listed for risks');
    const qs = await behind(people.lead, '#/projects?has=questions');
    assert.equal(qs.total, 3, 'open and answered in the two led projects');
  });

  test('a person who does not lead gets no risks or questions', async () => {
    for (const has of ['risks', 'questions']) assert.deepEqual((await behind(people.mem, `#/projects?has=${has}`)).rows, []);
  });

  test('due lists open tasks due in the range, and Overdue the late ones', async () => {
    const week = await behind(people.mem, '#/projects?has=due&from=2026-11-09&to=2026-11-15');
    assert.equal(week.total, 4, 'Harbour 1 (today), Quay 2 (10 and 13 Nov), Dock 1 (11 Nov)');
    const late = await behind(people.mem, '#/projects?has=due&from=overdue&to=overdue');
    assert.equal(late.total, (await behind(people.mem, '#/projects?has=overdue')).total);
  });

  test('a parent is one row holding its sub-projects', async () => {
    const f = await seedSiblings(t);
    const mk = async (project: string, assignee: string, dueOn: string, status = 'not_started') => {
      await t.pool.query(
        `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
         VALUES ($1, $2, NULL, 0, 'Task', $3, $4, $5, $3, now())`,
        [uuidv7(), project, assignee, dueOn, status],
      );
    };
    await mk(f.a.id, f.a.memberId, '2026-11-02');
    await mk(f.b.id, f.b.memberId, '2026-11-03');
    const pm = await behind(f.pm, '#/projects?has=overdue');
    assert.deepEqual(pm.rows.map((x) => [x.id, x.name, x.count]), [[f.parent.id, `${f.parent.name} (all items)`, 2]]);
    const own = await behind(f.a.member, '#/projects?has=overdue');
    assert.deepEqual(own.rows.map((x) => [x.id, x.name, x.count]), [[f.a.id, f.a.name, 1]]);
    assert.ok(!JSON.stringify(own).includes(f.b.name), 'nothing of the sibling');
  });

  test('outsider gets an empty list', async () => {
    for (const link of ['has=overdue', 'has=blocked', 'has=risks', 'has=questions', 'has=completed', 'has=due&from=overdue&to=overdue']) {
      const b = await behind(people.loner, `#/projects?${link}`);
      assert.equal(b.total, 0, link);
      assert.deepEqual(b.rows, [], link);
    }
    const json = JSON.stringify(await behind(people.loner, '#/projects?has=overdue'));
    for (const secret of [harbour, quay, 'Harbour works']) assert.ok(!json.includes(secret));
  });

  test('a suspended, revoked or expired grant lists nothing of the project behind has=overdue', async () => {
    const grant = async (expiresOn: string, extra: string) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision, decided_by, decided_at)
         VALUES ($1, $2, $3, 'audit', 'Annual audit', 'Everything', '2026-11-01', $4, $5, now(), 'approved', $5, now())`,
        [id, harbour, ids.loner, expiresOn, ids.lead],
      );
      if (extra) await t.pool.query(`UPDATE access_grants SET ${extra} WHERE id = $1`, [id, ids.lead]);
    };
    // The approved grant is the positive control: the project and its overdue tasks are listed.
    await grant('2026-12-31', '');
    const ok = await behind(people.loner, '#/projects?has=overdue');
    assert.deepEqual(ok.rows.map((x) => [x.id, x.count]), [[harbour, 3]]);
    await t.pool.query(`DELETE FROM access_grants`);
    for (const [label, expiresOn, extra] of [
      ['suspended', '2026-12-31', 'suspended_at = now(), suspended_by = $2'],
      ['revoked', '2026-12-31', 'revoked_at = now(), revoked_by = $2'],
      ['expired', '2026-11-08', ''],
    ] as const) {
      await grant(expiresOn, extra);
      const b = await behind(people.loner, '#/projects?has=overdue');
      assert.equal(b.total, 0, label);
      const json = JSON.stringify(b);
      for (const secret of [harbour, 'Harbour works']) assert.ok(!json.includes(secret), `${label}: no ${secret}`);
      await t.pool.query(`DELETE FROM access_grants`);
    }
  });

  test('bad has is refused', async () => {
    for (const q of ['', '?has=', '?has=nonsense', '?has=due%20soon', '?has=sort']) {
      const r = await people.mem.request('GET', `/dashboard/home/projects${q}`);
      assert.equal(r.status, 400, q);
      assert.match(JSON.stringify(r.body), /Choose what to list\./);
    }
    for (const q of ['?has=due', '?has=due&from=2026-11-09', '?has=due&to=2026-11-15', '?has=due&from=soon&to=later', '?has=due&from=2026-11-15&to=2026-11-09']) {
      const r = await people.mem.request('GET', `/dashboard/home/projects${q}`);
      assert.equal(r.status, 400, q);
      assert.match(JSON.stringify(r.body), /Choose a date range\./);
    }
  });
});
