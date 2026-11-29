import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { POSSIBLE_COPY_TEXT, UNDER_REVIEW_TEXT } from '../quarantine/labels';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { seedSiblings } from '../testing/sub-projects';

interface Row {
  id: string;
  title: string;
  slack: number | null;
  critical: boolean;
  startsAfter: { id: string; state: string }[];
  warnings: { kind: string; afterId: string }[];
  pushedBy: string | null;
  forecastFinish: string;
}

describe('the schedule reply shows only what the reader may see (11a.4)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;

  afterEach(async () => {
    await t?.close();
  });

  describe('in one project', () => {
    let projectId: string;
    const ids: Record<string, string> = {};
    const people: Record<string, Client> = {};

    beforeEach(async () => {
      t = await startTestApp();
      ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
      for (const p of ['pm', 'mem']) ids[p] = await seedUser(t.pool, `${p}@example.org`);
      projectId = await seedProject(t.pool, {
        status: 'active',
        members: [
          { userId: ids.pm, role: 'pm' },
          { userId: ids.mem, role: 'member' },
        ],
      });
      for (const p of ['pm', 'mem', 'admin']) people[p] = await t.signIn(`${p}@example.org`);
    });

    const task = async (title: string, over: { start?: string | null; due: string }) => {
      const id = uuidv7();
      await t.pool.query(
        `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, planned_start)
         VALUES ($1, $2, NULL, 0, $3, $4, $5, 'not_started', $4, now(), $6)`,
        [id, projectId, title, ids.mem, over.due, over.start ?? null],
      );
      return id;
    };
    const link = (taskId: string, afterId: string) =>
      t.pool.query(`INSERT INTO task_start_links (task_id, after_task_id, project_id, added_by, added_at) VALUES ($1, $2, $3, $4, now())`, [taskId, afterId, projectId, ids.pm]);
    const openCase = async (itemKind: string, itemId: string) => {
      const caseId = uuidv7();
      await t.pool.query(
        `INSERT INTO quarantine_cases (id, project_id, item_kind, item_id, reason, marked_length, state, waiting_for_key, reported_at)
         VALUES ($1, $2, $3, $4, 'Reported', 8, 'held', true, now())`,
        [caseId, projectId, itemKind, itemId],
      );
      return caseId;
    };
    const schedule = async (who = 'mem') => {
      const r = await people[who].request('GET', `/projects/${projectId}/schedule`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body;
    };

    test('a held, uncleaned task is absent from rows, links, warnings and pushedBy; criticalShown false; forecastFinish still counts it', async () => {
      const h = await task('Secret pipe', { start: '2026-11-10', due: '2026-11-24' });
      const a = await task('Alpha', { start: '2026-11-12', due: '2026-11-13' });
      const b = await task('Beta', { due: '2026-11-20' });
      await link(a, h);
      const caseId = await openCase('task', h);
      await t.pool.query(`UPDATE tasks SET held_case_id = $2 WHERE id = $1`, [h, caseId]);

      for (const who of ['mem', 'pm']) {
        const body = await schedule(who);
        const text = JSON.stringify(body);
        assert.doesNotMatch(text, new RegExp(h), 'the held task id appears nowhere');
        assert.doesNotMatch(text, /Secret/);
        assert.deepEqual(body.rows.map((r: Row) => r.id).sort(), [a, b].sort());
        const alpha = body.rows.find((r: Row) => r.id === a) as Row;
        assert.deepEqual([alpha.startsAfter, alpha.warnings, alpha.pushedBy, alpha.forecastFinish], [[], [], null, '2026-11-13'], 'worked out over the visible tasks');
        assert.equal(body.criticalShown, false);
        for (const r of body.rows as Row[]) assert.deepEqual([r.slack, r.critical], [null, false]);
        assert.deepEqual(body.summary, { lateCount: 0, criticalCount: 0, warningCount: 0 });
        // Alpha starts after the held task, which finishes on 24 November: counted over every task.
        assert.equal(body.forecastFinish, '2026-11-26');
      }
      assert.equal((await people.mem.request('GET', `/projects/${projectId}/dashboard`)).body.measures.forecastFinish, '2026-11-26');

      // Once the case is cleaned the task is back, under its label, and the critical marks return.
      await t.pool.query(`UPDATE quarantine_cases SET state = 'cleaned', cleaned_at = now(), waiting_for_key = false WHERE id = $1`, [caseId]);
      const body = await schedule();
      const held = body.rows.find((r: Row) => r.id === h) as Row;
      assert.equal(held.title, UNDER_REVIEW_TEXT);
      assert.equal(body.criticalShown, true);
      assert.deepEqual((body.rows.find((r: Row) => r.id === a) as Row).pushedBy, h);
      assert.doesNotMatch(JSON.stringify(body), /Secret/);
    });

    test('a possible-copy task shows the masked title', async () => {
      const p = await task('Password is hunter2', { due: '2026-11-20' });
      const caseId = await openCase('note', uuidv7());
      await t.pool.query(`INSERT INTO quarantine_possible_copies (case_id, item_kind, item_id, found_at, masked) VALUES ($1, 'task', $2, now(), true)`, [caseId, p]);
      let body = await schedule();
      assert.equal(body.rows[0].title, POSSIBLE_COPY_TEXT);
      assert.doesNotMatch(JSON.stringify(body), /hunter2/);
      assert.equal(body.criticalShown, true, 'a possible copy keeps its dates in view');
      // Dismissed: the title shows again at once (titles are never cached).
      await t.pool.query(`UPDATE quarantine_possible_copies SET decision = 'dismissed', decided_by = $2, decided_at = now() WHERE case_id = $1`, [caseId, ids.pm]);
      body = await schedule();
      assert.equal(body.rows[0].title, 'Password is hunter2');
    });

    test('a reader without content access gets 403', async () => {
      await task('Alpha', { due: '2026-11-20' });
      const r = await people.admin.request('GET', `/projects/${projectId}/schedule`);
      assert.equal(r.status, 403, JSON.stringify(r.body));
      assert.doesNotMatch(JSON.stringify(r.body), /Alpha/);
      const stranger = await seedUser(t.pool, 'stranger@example.org');
      assert.ok(stranger);
      const s = await (await t.signIn('stranger@example.org')).request('GET', `/projects/${projectId}/schedule`);
      assert.equal(s.status, 404, JSON.stringify(s.body));
    });
  });

  test("a sub-project member cannot read a sibling's schedule", async () => {
    t = await startTestApp();
    const f = await seedSiblings(t);
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
       VALUES ($1, $2, NULL, 0, 'Birch secret works', $3, '2026-11-20', 'not_started', $4, now())`,
      [id, f.b.id, f.b.memberId, f.ids.pm],
    );
    const own = await f.b.member.request('GET', `/projects/${f.b.id}/schedule`);
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.equal(own.body.rows.length, 1);
    const sibling = await f.a.member.request('GET', `/projects/${f.b.id}/schedule`);
    assert.equal(sibling.status, 404, JSON.stringify(sibling.body));
    assert.doesNotMatch(JSON.stringify(sibling.body), /Birch secret/);
    // On the parent a sub-project's Member reaches only its name and announcements.
    const parent = await f.a.member.request('GET', `/projects/${f.parent.id}/schedule`);
    assert.ok(parent.status === 403 || parent.status === 404, JSON.stringify(parent.body));
  });
});
