import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type Reply, type TestApp, startTestApp } from '../testing/http';
import { seedDepartment, seedProject, seedUser } from '../testing/projects';
import { PARENT_DEFERRED, SUB_PROJECTS_OPEN } from './lifecycle';
import { PROJECT_MATRIX } from './matrix';
import { NOT_DUPLICABLE } from './duplicate.service';
import { NAME_TAKEN, PARENT_ARCHIVED, PARENT_FIXED, SUB_PROJECTS_NOT_CLOSED } from './projects.service';
import { SHARED_AT_CREATION } from './shared-leadership';
import { FROM_PARENT_REASON, MAX_SUB_PROJECTS, NOT_A_PARENT, ONE_LEVEL, TOO_MANY_SUB_PROJECTS, UNDER_REVIEW } from './sub-projects.service';

const CREATE_REFUSAL = PROJECT_MATRIX['subproject.create'].refusal;

describe('parent projects and sub-projects (D144)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let dept: string;

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const p of ['pm', 'own', 'mem', 'other']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    dept = await seedDepartment(t.pool, 'Registry');
    await t.pool.query(
      `INSERT INTO eligible_domains (id, domain, added_by, added_at) SELECT $1, 'example.org', $2, now()
        WHERE NOT EXISTS (SELECT 1 FROM eligible_domains WHERE domain = 'example.org' AND removed_at IS NULL)`,
      [uuidv7(), ids.admin],
    );
    // Projects may set their own settings, so a parent's own ones are carried to its sub-projects.
    await t.pool.query(`UPDATE notification_settings SET projects_may_change_calendar = true, projects_may_change_timings = true, projects_may_change_digest = true`);
    await t.pool.query(`UPDATE storage_settings SET projects_may_change_formats = true, projects_may_set_export_roles = true`);
    await t.pool.query(`UPDATE approval_policy SET projects_may_override = true`);
    for (const p of ['admin', 'pm', 'own', 'mem', 'other']) c[p] = await t.signIn(`${p}@example.org`);
  });
  afterEach(async () => {
    await t?.close();
  });

  /** A parent with its leadership only: the Project Manager and the Owner. */
  const parentProject = async (status: 'draft' | 'planned' | 'active' | 'deferred' | 'closed' = 'active', name = 'Full accreditation') => {
    const id = await seedProject(t.pool, { status, name, departmentId: dept, members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.own, role: 'owner' }] });
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [id]);
    return id;
  };
  const createSub = (parent: string, body: object, who = c.pm): Promise<Reply> => who.request('POST', `/projects/${parent}/sub-projects`, body);
  const sub = async (parent: string, name: string) => {
    const r = await createSub(parent, { name });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.id as string;
  };
  /** A sub-project has the parent's leadership already; its own Member is appointed directly. */
  const staff = async (project: string) => {
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), project, ids.mem]);
  };
  const setStatus = (project: string, status: string) =>
    t.pool.query(`UPDATE projects SET status = $2, closure_outcome = CASE WHEN $2 = 'closed' THEN 'delivered' END WHERE id = $1`, [project, status]);
  const statusOf = async (project: string) => (await t.pool.query(`SELECT status FROM projects WHERE id = $1`, [project])).rows[0].status as string;
  const move = (who: Client, project: string, body: object) => {
    t.clock.advanceSeconds(60);
    return who.request('POST', `/projects/${project}/transition`, body);
  };
  const refused = (r: Reply, status: number, message: string) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.equal(r.body.message, message);
  };

  test('a parent becomes Planned with only its leadership (no Member)', async () => {
    const parent = await parentProject('draft');
    const made = await c.pm.request('POST', '/projects', { name: 'Accreditation', purpose: 'Accredit ten programmes', owningDepartmentId: dept, isParent: true });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.project.isParent, true);
    assert.equal(made.body.project.parent, null);
    assert.equal(made.body.project.subProjectCount, 0);
    assert.equal((await c.pm.request('POST', '/projects', { name: 'X', purpose: 'Y', owningDepartmentId: dept, isParent: 'yes' })).status, 400);

    assert.equal((await move(c.pm, parent, { to: 'planned' })).status, 200);
    const active = await move(c.own, parent, { to: 'active' });
    assert.equal(active.status, 200, JSON.stringify(active.body));
    assert.equal(active.body.project.missingAccountability, false);
    assert.deepEqual(active.body.project.missingRoles, []);
    // Still needs its leadership.
    const leaderless = await seedProject(t.pool, { departmentId: dept, members: [{ userId: ids.pm, role: 'pm' }] });
    await t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [leaderless]);
    refused(await move(c.pm, leaderless, { to: 'planned' }), 409, 'The required roles are not all accepted yet. Still needed: an Owner or a Sponsor.');
  });

  test('an ordinary project still needs a Member who is not the Project Manager', async () => {
    const ordinary = await seedProject(t.pool, { departmentId: dept, members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.own, role: 'owner' }] });
    refused(await move(c.pm, ordinary, { to: 'planned' }), 409, 'The required roles are not all accepted yet. Still needed: a Member who is not the Project Manager.');
    const made = await c.pm.request('POST', '/projects', { name: 'Plain', purpose: 'Ordinary work', owningDepartmentId: dept });
    assert.equal(made.body.project.isParent, false);
    // An Active ordinary project without a Member is missing a required role, as before.
    await setStatus(ordinary, 'active');
    assert.deepEqual((await c.pm.request('GET', `/projects/${ordinary}`)).body.project.missingRoles, ['a Member who is not the Project Manager']);
  });

  test("only the parent's PM creates a sub-project, only while the parent is Planned or Active (403 / 409 otherwise)", async () => {
    const parent = await parentProject('active');
    refused(await createSub(parent, { name: 'Programme A' }, c.own), 403, CREATE_REFUSAL);
    assert.equal((await createSub(parent, { name: 'Programme A' }, c.other)).status, 404);
    refused(await createSub(parent, { name: 'Programme A' }, c.admin), 403, CREATE_REFUSAL);
    assert.equal((await createSub(parent, { name: 'Programme A' })).status, 201);
    for (const status of ['draft', 'deferred', 'closed'] as const) {
      refused(await createSub(await parentProject(status, `Parent ${status}`), { name: 'Programme A' }), 409, CREATE_REFUSAL);
    }
    assert.equal((await createSub(await parentProject('planned', 'Parent planned'), { name: 'Programme A' })).status, 201);
    const ordinary = await seedProject(t.pool, { status: 'active', departmentId: dept, members: [{ userId: ids.pm, role: 'pm' }] });
    refused(await createSub(ordinary, { name: 'Programme A' }), 400, NOT_A_PARENT);
    assert.equal((await createSub(parent, { name: '' })).status, 400);
    // Nothing was made by any refusal.
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM projects WHERE parent_id IS NOT NULL`)).rows[0].n, 2);
  });

  test('a sub-project copies stages, holidays, required approvals, notification and output settings', async () => {
    const parent = await parentProject('active');
    const contributing = await seedDepartment(t.pool, 'Stores');
    await t.pool.query(`UPDATE projects SET purpose = 'Accredit every programme', planned_end = '2027-06-30', required_approvals = 2 WHERE id = $1`, [parent]);
    await t.pool.query(`INSERT INTO project_departments (project_id, department_id) VALUES ($1, $2)`, [parent, contributing]);
    await t.pool.query(`UPDATE project_stages SET status = 'retired', retired_by = $2, retired_at = now() WHERE project_id = $1 AND position = 1`, [parent, ids.pm]);
    await t.pool.query(`INSERT INTO holidays (id, project_id, on_date, name, added_by, added_at) VALUES ($1, $2, '2027-01-04', 'Founders day', $3, now())`, [uuidv7(), parent, ids.pm]);
    await t.pool.query(
      `INSERT INTO holidays (id, project_id, on_date, name, added_by, added_at, removed_by, removed_at) VALUES ($1, $2, '2027-01-05', 'Removed day', $3, now(), $3, now())`,
      [uuidv7(), parent, ids.pm],
    );
    await t.pool.query(
      `INSERT INTO project_notification_settings (project_id, day_counting, lead_days, digest_enabled, digest_frequency, digest_weekday, digest_time, updated_by)
       VALUES ($1, 'calendar', '{5,2}', true, 'weekly', 1, '09:00', $2)`,
      [parent, ids.pm],
    );
    await t.pool.query(
      `INSERT INTO project_output_settings (project_id, input_formats, output_formats, export_roles, updated_by, updated_at) VALUES ($1, '{txt}', '{pdf,csv}', '{pm,owner}', $2, now())`,
      [parent, ids.pm],
    );

    const made = await createSub(parent, { name: '  Programme A  ' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual(Object.keys(made.body), ['id']);
    const id = made.body.id as string;
    const row = (
      await t.pool.query(
        `SELECT name, purpose, status, owning_department_id AS dept, to_char(planned_end, 'YYYY-MM-DD') AS "plannedEnd", required_approvals AS approvals,
                is_parent AS "isParent", parent_id AS "parentId", stage_template_id = (SELECT stage_template_id FROM projects WHERE id = $2) AS "sameTemplate"
           FROM projects WHERE id = $1`,
        [id, parent],
      )
    ).rows[0];
    assert.deepEqual(row, {
      name: 'Programme A', purpose: 'Accredit every programme', status: 'draft', dept, plannedEnd: '2027-06-30', approvals: 2,
      isParent: false, parentId: parent, sameTemplate: true,
    });
    assert.deepEqual((await t.pool.query(`SELECT department_id AS d FROM project_departments WHERE project_id = $1`, [id])).rows, [{ d: contributing }]);
    const stages = async (p: string) => (await t.pool.query(`SELECT name, substages FROM project_stages WHERE project_id = $1 AND status = 'active' ORDER BY position`, [p])).rows;
    const copied = await stages(id);
    assert.deepEqual(copied, await stages(parent));
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM project_stages WHERE project_id = $1`, [id])).rows[0].n, copied.length);
    // It starts in the first of them.
    assert.deepEqual((await t.pool.query(`SELECT stage FROM project_stage_periods WHERE project_id = $1 AND ended_at IS NULL`, [id])).rows, [{ stage: copied[0].name }]);
    assert.deepEqual(
      (await t.pool.query(`SELECT to_char(on_date, 'YYYY-MM-DD') AS date, name FROM holidays WHERE project_id = $1 AND removed_at IS NULL`, [id])).rows,
      [{ date: '2027-01-04', name: 'Founders day' }],
    );
    assert.deepEqual(
      (
        await t.pool.query(
          `SELECT day_counting, lead_days, digest_enabled, digest_frequency, digest_weekday, to_char(digest_time, 'HH24:MI') AS digest_time
             FROM project_notification_settings WHERE project_id = $1`,
          [id],
        )
      ).rows,
      [{ day_counting: 'calendar', lead_days: [5, 2], digest_enabled: true, digest_frequency: 'weekly', digest_weekday: 1, digest_time: '09:00' }],
    );
    assert.deepEqual(
      (await t.pool.query(`SELECT destination_id, input_formats, output_formats, export_roles FROM project_output_settings WHERE project_id = $1`, [id])).rows,
      [{ destination_id: null, input_formats: ['txt'], output_formats: ['pdf', 'csv'], export_roles: ['pm', 'owner'] }],
    );
    // Each copied setting starts its history with the same reason.
    const reasons = [
      ...(await t.pool.query(`SELECT reason FROM approval_policy_changes WHERE project_id = $1`, [id])).rows,
      ...(await t.pool.query(`SELECT DISTINCT reason FROM notification_settings_changes WHERE project_id = $1`, [id])).rows,
      ...(await t.pool.query(`SELECT reason FROM project_output_settings_changes WHERE project_id = $1`, [id])).rows,
    ];
    assert.deepEqual(reasons.map((r) => r.reason), [FROM_PARENT_REASON, FROM_PARENT_REASON, FROM_PARENT_REASON]);
    // Its first memberships: the parent's leadership, shared from the parent (D144).
    assert.deepEqual(
      (
        await t.pool.query(
          `SELECT m.user_id AS "userId", m.role, e.reason, m.from_parent IS NOT NULL AS "fromParent"
             FROM memberships m JOIN membership_events e ON e.membership_id = m.id WHERE m.project_id = $1 ORDER BY m.role`,
          [id],
        )
      ).rows,
      [
        { userId: ids.own, role: 'owner', reason: SHARED_AT_CREATION, fromParent: true },
        { userId: ids.pm, role: 'pm', reason: SHARED_AT_CREATION, fromParent: true },
      ],
    );
    const audit = (await t.pool.query(`SELECT detail FROM audit_events WHERE action = 'project.created' AND subject_id = $1`, [id])).rows[0].detail;
    assert.equal(audit.parentId, parent);

    const detail = (await c.pm.request('GET', `/projects/${id}`)).body.project;
    assert.deepEqual([detail.isParent, detail.parent, detail.subProjectCount], [false, { id: parent, name: 'Full accreditation' }, 0]);
    const parentDetail = (await c.pm.request('GET', `/projects/${parent}`)).body.project;
    assert.deepEqual([parentDetail.isParent, parentDetail.parent, parentDetail.subProjectCount], [true, null, 1]);
    // A purpose may be given.
    const own = await createSub(parent, { name: 'Programme B', purpose: 'Accredit programme B' });
    assert.equal((await t.pool.query(`SELECT purpose FROM projects WHERE id = $1`, [own.body.id])).rows[0].purpose, 'Accredit programme B');
  });

  test('a sub-project name is unique per parent ignoring case (409 NAME_TAKEN)', async () => {
    const parent = await parentProject('active');
    const a = await sub(parent, 'Programme A');
    refused(await createSub(parent, { name: 'PROGRAMME a' }), 409, NAME_TAKEN);
    const b = await sub(parent, 'Programme B');
    // Under another parent the name is free.
    assert.equal((await createSub(await parentProject('active', 'Roll-out'), { name: 'Programme A' })).status, 201);
    // Renaming to a sibling's name is refused the same way; its own name in other case is fine.
    refused(await c.pm.request('POST', `/projects/${b}/edit`, { name: 'programme a' }), 409, NAME_TAKEN);
    assert.equal((await c.pm.request('POST', `/projects/${a}/edit`, { name: 'PROGRAMME A' })).status, 200);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM projects WHERE parent_id = $1`, [parent])).rows[0].n, 2);
  });

  test('a sub-project cannot be made a parent, and a parent cannot be given a parent (400 ONE_LEVEL)', async () => {
    const parent = await parentProject('active');
    const a = await sub(parent, 'Programme A');
    await setStatus(a, 'active');
    refused(await createSub(a, { name: 'Deeper' }), 400, ONE_LEVEL);
    refused(await createSub(parent, { name: 'Programme B', isParent: true }), 400, ONE_LEVEL);
    refused(await createSub(parent, { name: 'Programme B', isParent: 'yes' }), 400, ONE_LEVEL);
    const other = await parentProject('active', 'Roll-out');
    await assert.rejects(t.pool.query(`UPDATE projects SET parent_id = $2 WHERE id = $1`, [other, parent]), /projects_one_level/);
    await assert.rejects(t.pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [a]), /projects_one_level/);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM projects WHERE parent_id IS NOT NULL`)).rows[0].n, 1);
  });

  test('the 301st sub-project is refused (409 TOO_MANY_SUB_PROJECTS)', async () => {
    const parent = await parentProject('active');
    await t.pool.query(
      `INSERT INTO projects (id, name, purpose, owning_department_id, status, created_by, created_at, parent_id)
       SELECT gen_random_uuid(), 'Branch ' || n, 'Roll out', $2, 'draft', $3, now(), $1 FROM generate_series(1, $4::int - 1) AS n`,
      [parent, dept, ids.pm, MAX_SUB_PROJECTS],
    );
    assert.equal((await createSub(parent, { name: 'Branch 300' })).status, 201);
    refused(await createSub(parent, { name: 'Branch 301' }), 409, TOO_MANY_SUB_PROJECTS);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM projects WHERE parent_id = $1`, [parent])).rows[0].n, MAX_SUB_PROJECTS);
  });

  test("deferring the parent defers each Active sub-project with the parent's reason in its own project_transitions; Draft and Planned ones keep their state", async () => {
    const parent = await parentProject('active');
    const [a, b, planned, draft] = [await sub(parent, 'A'), await sub(parent, 'B'), await sub(parent, 'Planned one'), await sub(parent, 'Draft one')];
    for (const s of [a, b, planned]) await staff(s);
    await setStatus(a, 'active');
    await setStatus(b, 'active');
    await setStatus(planned, 'planned');
    const task = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) VALUES ($1, $2, 0, 'Prepare the file', $3, '2026-12-01', 'in_progress', $3, now())`,
      [task, a, ids.mem],
    );
    const r = await move(c.own, parent, { to: 'deferred', reason: 'Funding paused' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(
      [await statusOf(parent), await statusOf(a), await statusOf(b), await statusOf(planned), await statusOf(draft)],
      ['deferred', 'deferred', 'deferred', 'planned', 'draft'],
    );
    for (const s of [a, b]) {
      assert.deepEqual(
        (await t.pool.query(`SELECT from_status, to_status, reason, actor_id AS actor FROM project_transitions WHERE project_id = $1`, [s])).rows,
        [{ from_status: 'active', to_status: 'deferred', reason: 'Funding paused', actor: ids.own }],
      );
    }
    for (const s of [planned, draft]) assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM project_transitions WHERE project_id = $1`, [s])).rows[0].n, 0);
    // Today's deferral rules ran in the sub-project: outstanding tasks need a new date.
    assert.equal((await t.pool.query(`SELECT deadline_review_required AS r FROM tasks WHERE id = $1`, [task])).rows[0].r, true);
    const audits = (await t.pool.query(`SELECT subject_id AS s, detail FROM audit_events WHERE action = 'project.transition' AND detail->>'byParent' = $1`, [parent])).rows;
    assert.deepEqual(audits.map((x) => x.s).sort(), [a, b].sort());
  });

  test('a sub-project cannot move forward while its parent is Deferred (409 PARENT_DEFERRED)', async () => {
    const parent = await parentProject('active');
    const [planned, draft, active] = [await sub(parent, 'Planned one'), await sub(parent, 'Draft one'), await sub(parent, 'Active one')];
    for (const s of [planned, draft, active]) await staff(s);
    await setStatus(planned, 'planned');
    await setStatus(active, 'active');
    assert.equal((await move(c.pm, parent, { to: 'deferred', reason: 'Funding paused' })).status, 200);
    refused(await move(c.pm, planned, { to: 'active' }), 409, PARENT_DEFERRED);
    refused(await move(c.pm, draft, { to: 'planned' }), 409, PARENT_DEFERRED);
    refused(await move(c.pm, draft, { to: 'active', reason: 'Fast track' }), 409, PARENT_DEFERRED);
    refused(await move(c.pm, active, { to: 'active', reason: 'Carry on', stage: 'Execution' }), 409, PARENT_DEFERRED);
    // Who may act is still said first.
    refused(await move(c.mem, planned, { to: 'active' }), 403, 'Only the Project Manager, the Owner or a Sponsor can make the project Active.');
    // Closing is not moving forward.
    assert.equal((await move(c.own, planned, { to: 'closed', reason: 'Withdrawn', outcome: 'abandoned' })).status, 200);
    // Once the parent resumes, they may.
    assert.equal((await move(c.pm, parent, { to: 'active', reason: 'Funded', stage: 'Execution' })).status, 200);
    assert.equal((await move(c.pm, draft, { to: 'planned' })).status, 200);
  });

  test('resuming the parent resumes no sub-project', async () => {
    const parent = await parentProject('active');
    const a = await sub(parent, 'A');
    await staff(a);
    await setStatus(a, 'active');
    assert.equal((await move(c.pm, parent, { to: 'deferred', reason: 'Funding paused' })).status, 200);
    const resumed = await move(c.pm, parent, { to: 'active', reason: 'Funded', stage: 'Execution' });
    assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
    assert.deepEqual([await statusOf(parent), await statusOf(a)], ['active', 'deferred']);
    // The sub-project resumes under today's rules, by itself.
    assert.equal((await move(c.pm, a, { to: 'active', reason: 'Funded', stage: 'Execution' })).status, 200);
  });

  test('the parent cannot close while a sub-project is Draft, Planned or Active (409 SUB_PROJECTS_OPEN)', async () => {
    const parent = await parentProject('active');
    const s = await sub(parent, 'A');
    await staff(s);
    for (const status of ['draft', 'planned', 'active']) {
      await setStatus(s, status);
      refused(await move(c.own, parent, { to: 'closed', reason: 'Finished', outcome: 'delivered', objectivesMet: true }), 409, SUB_PROJECTS_OPEN);
    }
    // Who may act is still said first.
    refused(await move(c.pm, parent, { to: 'closed', reason: 'Finished', outcome: 'delivered' }), 403, 'Only the Owner or a Sponsor can close the project.');
    assert.equal(await statusOf(parent), 'active');
    // No closure cascade: a Deferred or Closed sub-project lets the parent close, and keeps its own state.
    await setStatus(s, 'deferred');
    const closed = await move(c.own, parent, { to: 'closed', reason: 'Finished', outcome: 'delivered', objectivesMet: true });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.deepEqual([await statusOf(parent), await statusOf(s)], ['closed', 'deferred']);
  });

  test('archiving is refused while any sub-project is not Closed; archiving a parent archives every sub-project', async () => {
    const parent = await parentProject('active');
    const [a, b, early] = [await sub(parent, 'A'), await sub(parent, 'B'), await sub(parent, 'Early')];
    for (const s of [a, b, early]) {
      await staff(s);
      await setStatus(s, 'active');
    }
    assert.equal((await move(c.own, a, { to: 'closed', reason: 'Done', outcome: 'delivered', objectivesMet: true })).status, 200);
    assert.equal((await move(c.own, early, { to: 'closed', reason: 'Done', outcome: 'delivered', objectivesMet: true })).status, 200);
    t.clock.advanceSeconds(60);
    assert.equal((await c.own.request('POST', `/projects/${early}/archive`, { reason: 'Filed early' })).status, 200);
    assert.equal((await move(c.own, b, { to: 'deferred', reason: 'Withdrawn for now' })).status, 200);
    assert.equal((await move(c.own, parent, { to: 'closed', reason: 'Finished', outcome: 'delivered', objectivesMet: true })).status, 200);
    t.clock.advanceSeconds(60);
    refused(await c.own.request('POST', `/projects/${parent}/archive`, { reason: 'Filed' }), 409, SUB_PROJECTS_NOT_CLOSED);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM project_archive_events WHERE project_id = ANY($1::uuid[])`, [[parent, a, b]])).rows[0].n, 0);

    assert.equal((await move(c.own, b, { to: 'closed', reason: 'Withdrawn', outcome: 'abandoned' })).status, 200);
    t.clock.advanceSeconds(60);
    const archived = await c.own.request('POST', `/projects/${parent}/archive`, { reason: 'Filed' });
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    assert.equal(archived.body.project.archived, true);
    for (const s of [a, b, early]) assert.equal((await c.pm.request('GET', `/projects/${s}`)).body.project.archived, true);
    const events = async (p: string) => (await t.pool.query(`SELECT kind, reason, actor_id AS actor FROM project_archive_events WHERE project_id = $1 ORDER BY at`, [p])).rows;
    for (const p of [parent, a, b]) assert.deepEqual(await events(p), [{ kind: 'archived', reason: 'Filed', actor: ids.own }]);
    // The one archived already keeps only its own event.
    assert.deepEqual(await events(early), [{ kind: 'archived', reason: 'Filed early', actor: ids.own }]);
  });

  test('isParent cannot be changed by edit', async () => {
    const ordinary = await seedProject(t.pool, { departmentId: dept, members: [{ userId: ids.pm, role: 'pm' }] });
    const parent = await parentProject('active');
    refused(await c.pm.request('POST', `/projects/${ordinary}/edit`, { isParent: true }), 400, PARENT_FIXED);
    refused(await c.pm.request('POST', `/projects/${parent}/edit`, { isParent: false }), 400, PARENT_FIXED);
    // Sending the value it has already changes nothing about it.
    assert.equal((await c.pm.request('POST', `/projects/${parent}/edit`, { isParent: true, name: 'Accreditation 2027' })).status, 200);
    const rows = (await t.pool.query(`SELECT id, is_parent AS p FROM projects WHERE id = ANY($1::uuid[])`, [[ordinary, parent]])).rows;
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.p])), { [ordinary]: false, [parent]: true });
  });

  /** A suspected credential under review in the parent (here its purpose). */
  const openCase = (db: { query: TestApp['pool']['query'] }, project: string) =>
    db.query(
      `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reporter_id, reason, marked_length, state, reported_at)
       VALUES ($1, $2, 'project', $2, $3, 'x', 5, 'held', now())`,
      [uuidv7(), project, ids.pm],
    );
  const subCount = async (parent: string) => (await t.pool.query(`SELECT count(*)::int AS n FROM projects WHERE parent_id = $1`, [parent])).rows[0].n as number;

  test("a sub-project is not created while the parent's text is under review (409 UNDER_REVIEW)", async () => {
    const parent = await parentProject('active');
    await openCase(t.pool, parent);
    refused(await createSub(parent, { name: 'Programme A' }), 409, UNDER_REVIEW);
    assert.equal(await subCount(parent), 0);
    // Once the case is released, it may.
    await t.pool.query(`UPDATE quarantine_cases SET state = 'released', closed_at = now(), closed_by = $2, close_reason = 'x' WHERE project_id = $1`, [parent, ids.pm]);
    assert.equal((await createSub(parent, { name: 'Programme A' })).status, 201);
  });

  test("creating a sub-project waits for a sweep of the parent under way, then sees its case", async () => {
    const parent = await parentProject('active');
    const db = await t.pool.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('kainow.quarantine:' || $1::text, 0))`, [parent]);
      await openCase(db, parent);
      let answered = false;
      const waiting = createSub(parent, { name: 'Programme A' }).then((r) => {
        answered = true;
        return r;
      });
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(answered, false, 'Create waits for the sweep');
      await db.query('COMMIT');
      refused(await waiting, 409, UNDER_REVIEW);
    } finally {
      await db.query('ROLLBACK').catch(() => undefined);
      db.release();
    }
    assert.equal(await subCount(parent), 0);
  });

  test('automatic archiving follows the parent rule, in every reader of the archive state', async () => {
    const parent = await parentProject('active');
    const [a, b] = [await sub(parent, 'A'), await sub(parent, 'B')];
    await setStatus(parent, 'closed');
    await setStatus(a, 'closed');
    await setStatus(b, 'deferred');
    const closing = (project: string, day: string) =>
      t.pool.query(`INSERT INTO project_transitions (id, project_id, from_status, to_status, actor_id, closure_outcome, at) VALUES ($1, $2, 'active', 'closed', $3, 'delivered', $4)`, [
        uuidv7(), project, ids.own, `${day}T02:00:00Z`,
      ]);
    // Today is 2026-11-09; twelve months after these closings has passed.
    await closing(parent, '2025-06-01');
    await closing(a, '2025-07-01');
    const read = async (id: string) => {
      const detail = (await c.pm.request('GET', `/projects/${id}`)).body.project;
      const listed = (await c.pm.request('GET', '/projects')).body.projects.find((p: { id: string }) => p.id === id);
      const home = (await c.pm.request('GET', '/dashboard/me?includeArchived=1')).body.projects.find((p: { id: string }) => p.id === id);
      return [detail.archived, detail.archivedAutomatically, listed.archived, home?.archived ?? false];
    };
    // A sub-project is Deferred: the parent is not archived, by time or by hand.
    assert.deepEqual(await read(parent), [false, false, false, false]);
    assert.deepEqual(await read(a), [true, true, true, true]);
    // B closes recently: the parent's year counts from B's closing.
    await setStatus(b, 'closed');
    await closing(b, '2026-03-01');
    assert.deepEqual(await read(parent), [false, false, false, false]);
    // A year after B's closing: the parent is archived automatically, and with it B, which was unarchived alone after its
    // own year was up.
    t.clock.advanceSeconds(121 * 86_400); // 2027-03-10
    for (const p of ['pm', 'own']) c[p] = await t.signIn(`${p}@example.org`);
    await t.pool.query(`INSERT INTO project_archive_events (id, project_id, kind, actor_id, reason, at) VALUES ($1, $2, 'unarchived', $3, 'Still needed', '2027-03-05T02:00:00Z')`, [uuidv7(), b, ids.own]);
    assert.deepEqual(await read(parent), [true, true, true, true]);
    assert.deepEqual(await read(b), [true, true, true, true]);
    assert.deepEqual(await read(a), [true, true, true, true]);
    // Unarchiving the parent by hand brings every sub-project back with it.
    const r = await c.own.request('POST', `/projects/${parent}/unarchive`, { reason: 'Audit' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    for (const id of [parent, a, b]) assert.deepEqual(await read(id), [false, false, false, false], id);
  });

  test('unarchiving a parent unarchives every sub-project, each with its own event; a sub-project alone waits for its parent', async () => {
    const parent = await parentProject('active');
    const [a, b] = [await sub(parent, 'A'), await sub(parent, 'B')];
    for (const s of [a, b]) {
      await staff(s);
      await setStatus(s, 'active');
      assert.equal((await move(c.own, s, { to: 'closed', reason: 'Done', outcome: 'delivered', objectivesMet: true })).status, 200);
    }
    assert.equal((await move(c.own, parent, { to: 'closed', reason: 'Finished', outcome: 'delivered', objectivesMet: true })).status, 200);
    t.clock.advanceSeconds(60);
    assert.equal((await c.own.request('POST', `/projects/${parent}/archive`, { reason: 'Filed' })).status, 200);
    t.clock.advanceSeconds(60);
    refused(await c.own.request('POST', `/projects/${a}/unarchive`, { reason: 'Need it' }), 409, PARENT_ARCHIVED);
    t.clock.advanceSeconds(60);
    const r = await c.own.request('POST', `/projects/${parent}/unarchive`, { reason: 'Audit' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.project.archived, false);
    for (const s of [a, b]) {
      assert.equal((await c.pm.request('GET', `/projects/${s}`)).body.project.archived, false);
      assert.deepEqual(
        (await t.pool.query(`SELECT kind, reason FROM project_archive_events WHERE project_id = $1 ORDER BY at`, [s])).rows,
        [{ kind: 'archived', reason: 'Filed' }, { kind: 'unarchived', reason: 'Audit' }],
      );
    }
    const audits = (await t.pool.query(`SELECT subject_id AS s FROM audit_events WHERE action = 'project.unarchived' AND detail->>'byParent' = $1`, [parent])).rows;
    assert.deepEqual(audits.map((x) => x.s).sort(), [a, b].sort());
    // A sub-project alone may be archived and unarchived while its parent is not archived.
    t.clock.advanceSeconds(60);
    assert.equal((await c.own.request('POST', `/projects/${a}/archive`, { reason: 'Filed alone' })).status, 200);
    t.clock.advanceSeconds(60);
    assert.equal((await c.own.request('POST', `/projects/${a}/unarchive`, { reason: 'Back' })).status, 200);
  });

  test('a parent or a sub-project cannot be duplicated', async () => {
    const parent = await parentProject('active');
    const a = await sub(parent, 'A');
    for (const id of [parent, a]) {
      refused(await c.pm.request('GET', `/projects/${id}/duplicate`), 409, NOT_DUPLICABLE);
      refused(await c.pm.request('POST', `/projects/${id}/duplicate`, { name: 'Copy' }), 409, NOT_DUPLICABLE);
    }
    // Who may duplicate is still said first.
    assert.equal((await c.own.request('GET', `/projects/${parent}/duplicate`)).status, 403);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM projects WHERE copied_from_id IS NOT NULL`)).rows[0].n, 0);
  });
});
