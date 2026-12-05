import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { allowExampleDomain } from '../testing/sub-projects';
import { GENERAL_TEMPLATE_ID } from './stage-templates';

const SOFTWARE = 'd1310000-0000-4000-8000-000000000002';
const DAY = 24 * 60 * 60 * 1000;

describe('lessons learned (D165)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  const c: Record<string, Client> = {};
  let project: string;
  let other: string;

  beforeEach(async () => {
    t = await startTestApp();
    const admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    await allowExampleDomain(t.pool, admin);
    for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'ann', 'ben', 'stranger']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
    ids.out = await seedUser(t.pool, 'jane@partnerco.example');
    project = await seedProject(t.pool, {
      status: 'active',
      name: 'Harbour survey',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.deputy, role: 'deputy_pm' },
        { userId: ids.owner, role: 'owner' },
        { userId: ids.sponsor, role: 'sponsor' },
        { userId: ids.ann, role: 'member' },
        { userId: ids.ben, role: 'member' },
        { userId: ids.out, role: 'member' },
      ],
    });
    other = await seedProject(t.pool, { status: 'active', name: 'Bridge works', members: [{ userId: ids.stranger, role: 'pm' }, { userId: ids.ann, role: 'member' }] });
    for (const p of ['pm', 'deputy', 'owner', 'sponsor', 'ann', 'ben', 'stranger']) c[p] = await t.signIn(`${p}@example.org`);
    // Signed in first (an outside account gets no emailed code), then marked outside, as the walls tests do.
    c.out = await t.signIn('jane@partnerco.example');
    await t.pool.query(`UPDATE users SET outside = true WHERE id = $1`, [ids.out]);
  });
  afterEach(async () => {
    await t?.close();
  });

  const add = (who: Client, body: object = {}, p = project) => who.request('POST', `/projects/${p}/lessons`, { kind: 'repeat', text: 'Book the crane early', ...body });
  const list = async (who: Client, p = project) => (await who.request('GET', `/projects/${p}/lessons`)).body;
  const edit = (who: Client, id: string, body: object) => who.request('POST', `/projects/${project}/lessons/${id}/edit`, body);
  const del = (who: Client, id: string, body: object = {}) => who.request('POST', `/projects/${project}/lessons/${id}/delete`, body);
  const passOn = (who: Client, lessonIds: string[], p = project) => who.request('POST', `/projects/${p}/lessons/pass-on`, { lessonIds });
  const withdraw = (who: Client, lessonIds: string[]) => who.request('POST', `/projects/${project}/lessons/withdraw`, { lessonIds });
  const box = async (who: Client, type: string, all = false) => who.request('GET', `/lessons/passed-on?type=${type}${all ? '&all=1' : ''}`);
  const setStatus = (status: string, p = project) => t.pool.query(`UPDATE projects SET status = $2 WHERE id = $1`, [p, status]);
  const closedDaysAgo = async (days: number, p = project) => {
    await t.pool.query(`UPDATE projects SET status = 'closed', closure_outcome = 'abandoned' WHERE id = $1`, [p]);
    await t.pool.query(
      `INSERT INTO project_transitions (id, project_id, from_status, to_status, actor_id, reason, closure_outcome, fast_track, at) VALUES ($1, $2, 'active', 'closed', $3, 'Done', 'abandoned', false, $4)`,
      [uuidv7(), p, ids.owner, new Date(t.clock.now().getTime() - days * DAY)],
    );
  };
  const kinds = async () => (await t.pool.query(`SELECT kind FROM lesson_events WHERE project_id = $1 ORDER BY at, seq`, [project])).rows.map((r) => r.kind);

  test('who may add, edit and delete', async () => {
    const a = await add(c.ann);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const lesson = a.body.lesson.id as string;
    // An external partner Member records lessons in their own project like any Member.
    assert.equal((await add(c.out, { kind: 'avoid', text: 'Late permits' })).status, 201);
    // Someone outside the project sees nothing of it.
    assert.equal((await add(c.stranger)).status, 404);
    assert.equal((await c.stranger.request('GET', `/projects/${project}/lessons`)).status, 404);

    // Only the author edits.
    const notMine = await edit(c.ben, lesson, { text: 'Changed' });
    assert.deepEqual([notMine.status, notMine.body.message], [403, 'Only the person who wrote a lesson can change it.']);
    assert.equal((await edit(c.pm, lesson, { text: 'Changed' })).status, 403);
    assert.equal((await edit(c.ann, lesson, { kind: 'avoid', text: 'Book the crane a month early' })).status, 200);

    // A Member can't delete someone else's; the PM and a Deputy can, with a reason.
    assert.equal((await del(c.ben, lesson)).status, 403);
    const noReason = await del(c.pm, lesson);
    assert.deepEqual([noReason.status, noReason.body.message], [400, "Give a reason for deleting someone else's lesson."]);
    assert.equal((await del(c.deputy, lesson, { reason: 'Duplicate of another lesson' })).status, 200);
    assert.equal((await del(c.deputy, lesson, { reason: 'Again' })).status, 409);
    // The author deletes their own without a reason.
    const own = (await add(c.ben)).body.lesson.id;
    assert.equal((await del(c.ben, own)).status, 200);

    const view = await list(c.ann);
    assert.deepEqual(view.lessons.map((l: { text: string }) => l.text), ['Late permits']);
    assert.equal(view.lessons[0].addedBy.outside, true);
    assert.equal(view.may.add, true);
    assert.equal(view.may.passOn, false);
    assert.equal((await list(c.deputy)).may.deleteAny, true);
    assert.deepEqual(await kinds(), ['added', 'added', 'edited', 'deleted', 'added', 'deleted']);
    const reason = (await t.pool.query(`SELECT reason FROM lesson_events WHERE kind = 'deleted' ORDER BY at, seq LIMIT 1`)).rows[0].reason;
    assert.equal(reason, 'Duplicate of another lesson');
  });

  test('the states lessons may be recorded in, and the 30-day limit after closing', async () => {
    await setStatus('draft');
    const draft = await add(c.ann);
    assert.deepEqual([draft.status, draft.body.message], [409, 'Lessons can be recorded once the project is Planned.']);
    for (const s of ['planned', 'active', 'deferred']) {
      await setStatus(s);
      assert.equal((await add(c.ann, { text: `In ${s}` })).status, 201, s);
    }
    const id = (await list(c.ann)).lessons[0].id;
    await closedDaysAgo(31);
    const late = await add(c.ann, { text: 'Day 31' });
    assert.deepEqual([late.status, late.body.message], [409, 'Lessons can be added or changed for 30 days after the project closes.']);
    assert.equal((await edit(c.ann, id, { text: 'Too late' })).status, 409);
    assert.equal((await del(c.ann, id)).status, 409);
    const view = await list(c.ann);
    assert.deepEqual([view.open, view.may.add, view.lessons.length], [false, false, 3]);
    // Passing on still works after the limit: it changes who sees a lesson, not the lesson.
    assert.equal((await passOn(c.owner, [id])).status, 200);
    // The latest closing counts: closed again 29 days ago (after a reopening), lessons are open again.
    await closedDaysAgo(29);
    assert.equal((await add(c.ann, { text: 'Day 29' })).status, 201);
    assert.ok((await list(c.ann)).openUntil);
  });

  test('closing without lessons is recorded; closing with one is not', async () => {
    const close = (p: string, who: Client) => who.request('POST', `/projects/${p}/transition`, { to: 'closed', reason: 'Finished', outcome: 'abandoned' });
    const closed = await close(project, c.owner);
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.deepEqual(await kinds(), ['closed_without_lessons']);
    const history = (await list(c.ann)).history;
    assert.equal(history[0].kind, 'closed_without_lessons');
    assert.equal(history[0].actor.displayName, 'owner');

    const third = await seedProject(t.pool, { status: 'active', members: [{ userId: ids.pm, role: 'pm' }, { userId: ids.owner, role: 'owner' }, { userId: ids.ann, role: 'member' }] });
    assert.equal((await add(c.ann, {}, third)).status, 201);
    assert.equal((await close(third, c.owner)).status, 200);
    const thirdKinds = (await t.pool.query(`SELECT kind FROM lesson_events WHERE project_id = $1`, [third])).rows.map((r) => r.kind);
    assert.deepEqual(thirdKinds, ['added']);
  });

  test('passing on and withdrawing', async () => {
    const one = (await add(c.ann)).body.lesson.id;
    const two = (await add(c.ben, { kind: 'avoid', text: 'Skipping the site visit' })).body.lesson.id;
    const member = await passOn(c.ann, [one]);
    assert.deepEqual([member.status, member.body.message], [403, 'Only the Project Manager, the Owner or a Sponsor can pass lessons on, or stop passing them on.']);
    assert.equal((await passOn(c.deputy, [one])).status, 403);
    for (const who of ['pm', 'owner', 'sponsor']) assert.equal((await list(c[who])).may.passOn, true, who);
    const done = await passOn(c.owner, [one, two]);
    assert.deepEqual([done.status, done.body.changed], [200, 2]);
    const row = (await t.pool.query(`SELECT passed_on_by, stage_template_id FROM lessons WHERE id = $1`, [one])).rows[0];
    assert.deepEqual(row, { passed_on_by: ids.owner, stage_template_id: GENERAL_TEMPLATE_ID });
    assert.equal((await passOn(c.pm, [one])).body.changed, 0, 'already passed on');
    assert.equal((await list(c.ann)).lessons[0].passedOn.by, 'owner');

    // Changing a passed-on lesson stops passing it on.
    const changed = await edit(c.ben, two, { text: 'Skipping the second site visit' });
    assert.deepEqual([changed.status, changed.body.withdrawn], [200, true]);
    assert.equal((await t.pool.query(`SELECT passed_on_at FROM lessons WHERE id = $1`, [two])).rows[0].passed_on_at, null);

    assert.equal((await withdraw(c.sponsor, [one])).body.changed, 1);
    assert.equal((await box(c.stranger, GENERAL_TEMPLATE_ID)).body.total, 0);
    assert.deepEqual(await kinds(), ['added', 'added', 'passed_on', 'passed_on', 'edited', 'withdrawn', 'withdrawn']);

    // A project with no type can't pass lessons on.
    await t.pool.query(`UPDATE projects SET stage_template_id = NULL WHERE id = $1`, [project]);
    const untyped = await passOn(c.owner, [one]);
    assert.deepEqual([untyped.status, untyped.body.message], [409, "This project has no type, so its lessons can't be passed on."]);
    // A lesson of another project is not found here.
    const elsewhere = (await add(c.ann, {}, other)).body.lesson.id;
    assert.equal((await withdraw(c.owner, [elsewhere])).status, 404);
  });

  test("external partners can't pass on, nor read the New project box", async () => {
    const one = (await add(c.out)).body.lesson.id;
    // Even holding a leadership role in the data (which the role rules never allow), the mark decides.
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'sponsor', '2026-11-01')`, [uuidv7(), project, ids.out]);
    const refused = await passOn(c.out, [one]);
    assert.deepEqual([refused.status, refused.body.message], [403, "External partners can't pass lessons on."]);
    const boxed = await box(c.out, GENERAL_TEMPLATE_ID);
    assert.deepEqual([boxed.status, boxed.body.message], [403, 'External partners cannot use this.']);
  });

  test('the New project box shows only passed-on lessons of the type, with no links or people', async () => {
    const task = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) VALUES ($1, $2, 0, 'Crane booking', $3, '2026-12-20', 'not_started', $4, now())`,
      [task, project, ids.ann, ids.owner],
    );
    const linked = await add(c.ann, { text: 'Book the crane early', linkKind: 'task', linkId: task });
    assert.equal(linked.status, 201, JSON.stringify(linked.body));
    assert.deepEqual((await list(c.ann)).lessons[0].link, { kind: 'task', id: task, title: 'Crane booking' });
    const kept = (await add(c.ben, { text: 'Not passed on' })).body.lesson.id;
    const gone = (await add(c.ben, { kind: 'avoid', text: 'Deleted after passing on' })).body.lesson.id;
    assert.equal((await passOn(c.owner, [linked.body.lesson.id, gone])).status, 200);
    assert.equal((await del(c.ben, gone)).status, 200);
    // Another type's lesson.
    const software = await seedProject(t.pool, { status: 'active', name: 'App rollout', stageTemplateId: SOFTWARE, members: [{ userId: ids.pm, role: 'pm' }] });
    const swLesson = (await add(c.pm, { text: 'Freeze scope' }, software)).body.lesson.id;
    assert.equal((await passOn(c.pm, [swLesson], software)).status, 200);
    await closedDaysAgo(3);

    const r = await box(c.stranger, GENERAL_TEMPLATE_ID);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.total, 1);
    const month = new Date(t.clock.now().getTime() - 3 * DAY + 8 * 60 * 60 * 1000).toISOString().slice(0, 7);
    assert.deepEqual(r.body.lessons, [{ id: linked.body.lesson.id, kind: 'repeat', text: 'Book the crane early', projectName: 'Harbour survey', closedOn: month }]);
    const text = JSON.stringify(r.body);
    for (const leak of ['Crane booking', task, ids.ann, ids.owner, 'ann', 'owner', 'Not passed on', kept, 'Deleted after passing on', 'Freeze scope']) {
      assert.ok(!text.includes(leak), `the box shows ${leak}`);
    }
    const sw = (await box(c.stranger, SOFTWARE)).body;
    assert.deepEqual(sw.lessons.map((l: { text: string; closedOn: string | null }) => [l.text, l.closedOn]), [['Freeze scope', null]]);
    assert.deepEqual((await box(c.stranger, uuidv7())).body, { total: 0, lessons: [] });
    assert.equal((await box(c.stranger, 'not-a-type')).status, 400);
  });

  test('the box shows ten, newest first, and all on request', async () => {
    const made: string[] = [];
    for (let i = 1; i <= 12; i++) {
      made.push((await add(c.ann, { text: `Lesson ${i}` })).body.lesson.id);
    }
    for (const id of made) {
      t.clock.advanceSeconds(1);
      await passOn(c.owner, [id]);
    }
    const ten = (await box(c.stranger, GENERAL_TEMPLATE_ID)).body;
    assert.equal(ten.total, 12);
    assert.deepEqual(ten.lessons.map((l: { text: string }) => l.text).slice(0, 2), ['Lesson 12', 'Lesson 11']);
    assert.equal(ten.lessons.length, 10);
    assert.equal((await box(c.stranger, GENERAL_TEMPLATE_ID, true)).body.lessons.length, 12);
  });

  test('validation', async () => {
    const expect = async (body: object, status: number, message: string) => {
      const r = await add(c.ann, body);
      assert.deepEqual([r.status, r.body.message], [status, message], JSON.stringify(body));
    };
    await expect({ text: '   ' }, 400, 'Write the lesson (up to 2,000 characters).');
    await expect({ text: 'x'.repeat(2001) }, 400, 'Write the lesson (up to 2,000 characters).');
    assert.equal((await add(c.ann, { text: 'x'.repeat(2000) })).status, 201);
    await expect({ kind: 'maybe' }, 400, 'Choose whether the next project should repeat this or avoid it.');
    await expect({ linkKind: 'note', linkId: uuidv7() }, 400, 'Choose a task, risk or decision of this project to link, or none.');
    const foreign = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) VALUES ($1, $2, 0, 'Other task', $3, '2026-12-20', 'not_started', $3, now())`,
      [foreign, other, ids.stranger],
    );
    await expect({ linkKind: 'task', linkId: foreign }, 400, 'Choose a task, risk or decision of this project to link, or none.');
    assert.equal((await passOn(c.owner, [])).status, 400);
  });
});
