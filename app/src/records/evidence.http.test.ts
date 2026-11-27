import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { EVIDENCE } from '../projects/matrix';
import { SKIP_NO_DB } from '../testing/db';
import { makeDocx } from '../testing/files';
import { type TestApp, startTestApp, uploadFile } from '../testing/http';
import { seedUser } from '../testing/projects';
import { type SiblingFamily, seedSiblings } from '../testing/sub-projects';
import { EVIDENCE_LABEL } from '../notes/notes.service';
import { MAX_UPLOAD_BYTES } from '../notes/text';
import { EVIDENCE_OUTPUT_APPROVED, evidenceCount } from './evidence.service';

/** Evidence on a task (D144, spec §7). */
describe('evidence on tasks', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let f: SiblingFamily;
  /** A's task, given to A's Member. */
  let task: string;

  const newTask = async (projectId: string, assigneeId: string, title = 'Collect the module outlines') => {
    const id = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
       VALUES ($1, $2, 0, $3, $4, '2026-11-30', 'in_progress', $5, now())`,
      [id, projectId, title, assigneeId, f.ids.own],
    );
    return id;
  };

  beforeEach(async () => {
    t = await startTestApp();
    f = await seedSiblings(t);
    task = await newTask(f.a.id, f.a.memberId);
  });
  afterEach(async () => {
    await t?.close();
  });

  test("a Member assignee uploads evidence; it becomes an Evidence source readable by the sub-project's participants", async () => {
    const up = await uploadFile(f.a.member, `/records/tasks/${task}/evidence/upload`, 'site-visit.txt', Buffer.from('Site visit held on 10 November.'));
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const sourceId = up.body.source.id as string;
    assert.equal(up.body.source.title, 'site-visit');

    // An Evidence source with the default audience: the sub-project's participants.
    const src = (await t.pool.query(`SELECT s.kind, s.project_id AS "projectId", s.publication, a.mode FROM sources s JOIN audiences a ON a.id = s.audience_id WHERE s.id = $1`, [sourceId])).rows[0];
    assert.deepEqual(src, { kind: 'evidence', projectId: f.a.id, publication: 'published', mode: 'project' });
    // Through today's import path: the original is kept and queued for the protected source area.
    const original = await f.a.member.raw('GET', `/notes/${sourceId}/versions/1/original`);
    assert.equal(original.status, 200);
    assert.equal(original.text, 'Site visit held on 10 November.');
    const queued = (await t.pool.query(`SELECT original_stored_file_id IS NOT NULL AS stored FROM source_versions WHERE source_id = $1`, [sourceId])).rows[0];
    assert.equal(queued.stored, true);

    for (const reader of [f.a.member, f.pm, f.own]) {
      const note = await reader.request('GET', `/notes/${sourceId}`);
      assert.equal(note.status, 200, JSON.stringify(note.body));
      assert.equal(note.body.source.label, EVIDENCE_LABEL);
      assert.equal(note.body.mayAddVersion, false);
      const list = await reader.request('GET', `/projects/${f.a.id}/notes`);
      assert.deepEqual(list.body.sources.map((s: { id: string; kind: string }) => [s.id, s.kind]), [[sourceId, 'evidence']]);
      const page = await reader.request('GET', `/records/tasks/${task}`);
      assert.equal(page.status, 200, JSON.stringify(page.body));
      assert.deepEqual(page.body.evidence, [{ id: up.body.evidence.id, label: 'site-visit, version 1', readable: true, href: `#/notes/${sourceId}/v/1` }]);
      assert.equal(page.body.task.evidenceCount, 1);
    }
    // Outside the sub-project it does not exist.
    for (const outside of [f.b.member, f.outsider]) assert.equal((await outside.request('GET', `/notes/${sourceId}`)).status, 404);

    // The task's history records it, without names.
    const history = (await f.a.member.request('GET', `/records/tasks/${task}`)).body.history as Array<{ kind: string; detail: unknown }>;
    assert.deepEqual(history.filter((h) => h.kind.startsWith('evidence')).map((h) => [h.kind, h.detail]), [['evidence_added', { evidenceId: up.body.evidence.id }]]);
    // The count for the grid: counts only, by task.
    const other = await newTask(f.a.id, f.a.memberId, 'Second task');
    assert.deepEqual([...(await evidenceCount(t.pool, [task, other])).entries()], [[task, 1]]);
  });

  test('only the assignee among Members, and only while the project is Active; formats and the size limit hold', async () => {
    const other = await seedUser(t.pool, 'mem-a2@example.org');
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), f.a.id, other]);
    const notAssignee = await t.signIn('mem-a2@example.org');
    const refused = await uploadFile(notAssignee, `/records/tasks/${task}/evidence/upload`, 'a.txt', Buffer.from('x'));
    assert.equal(refused.status, 403);
    assert.equal(refused.body.message, EVIDENCE);
    // Another sub-project's Member and an outsider find nothing.
    for (const c of [f.b.member, f.outsider]) assert.equal((await uploadFile(c, `/records/tasks/${task}/evidence/upload`, 'a.txt', Buffer.from('x'))).status, 404);
    // Today's formats and limit.
    assert.equal((await uploadFile(f.a.member, `/records/tasks/${task}/evidence/upload`, 'virus.exe', Buffer.from('MZ'))).status, 400);
    assert.equal((await uploadFile(f.a.member, `/records/tasks/${task}/evidence/upload`, 'big.txt', Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x61))).status, 413);
    // The leadership may add evidence to a task that is not theirs.
    assert.equal((await uploadFile(f.pm, `/records/tasks/${task}/evidence/upload`, 'pm.txt', Buffer.from('From the PM.'))).status, 201);
    // Not while the project is Deferred.
    await t.pool.query(`UPDATE projects SET status = 'deferred' WHERE id = $1`, [f.a.id]);
    assert.equal((await uploadFile(f.a.member, `/records/tasks/${task}/evidence/upload`, 'a.txt', Buffer.from('x'))).status, 403);
    assert.equal(Number((await t.pool.query(`SELECT count(*) AS n FROM task_evidence`)).rows[0].n), 1);
  });

  test('that Member still cannot import an ordinary note (403)', async () => {
    assert.equal((await uploadFile(f.a.member, `/records/tasks/${task}/evidence/upload`, 'ok.txt', Buffer.from('Fine.'))).status, 201);
    const paste = await f.a.member.request('POST', `/projects/${f.a.id}/notes`, { title: 'Notes', text: 'Ordinary notes' });
    assert.equal(paste.status, 403, JSON.stringify(paste.body));
    assert.equal((await uploadFile(f.a.member, `/projects/${f.a.id}/notes/upload`, 'notes.txt', Buffer.from('Ordinary notes'))).status, 403);
    // Nor a new version of the evidence (an evidence source takes none).
    const sourceId = (await t.pool.query(`SELECT id FROM sources WHERE kind = 'evidence'`)).rows[0].id;
    assert.equal((await f.a.member.request('POST', `/notes/${sourceId}/versions`, { text: 'Changed' })).status, 403);
    assert.equal((await f.pm.request('POST', `/notes/${sourceId}/versions`, { text: 'Changed' })).status, 409);
    assert.deepEqual((await t.pool.query(`SELECT kind FROM sources ORDER BY created_at`)).rows, [{ kind: 'evidence' }]);
  });

  test('a line pointing at a restricted source shows only "Evidence you cannot open" to a reader outside its audience', async () => {
    const note = await f.pm.request('POST', `/projects/${f.a.id}/notes`, { title: 'Panel scores', text: 'Scores for each module.' });
    assert.equal(note.status, 201, JSON.stringify(note.body));
    await t.pool.query(`UPDATE audiences SET mode = 'restricted' WHERE id = (SELECT audience_id FROM sources WHERE id = $1)`, [note.body.source.id]);
    // The Member cannot link what they cannot see.
    assert.equal((await f.a.member.request('POST', `/records/tasks/${task}/evidence`, { sourceVersionId: note.body.version.id })).status, 404);
    const added = await f.pm.request('POST', `/records/tasks/${task}/evidence`, { sourceVersionId: note.body.version.id });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal((await f.pm.request('POST', `/records/tasks/${task}/evidence`, { sourceVersionId: note.body.version.id })).status, 409);

    const seenByMember = await f.a.member.request('GET', `/records/tasks/${task}`);
    assert.deepEqual(seenByMember.body.evidence, [{ id: added.body.evidence.id, label: null, readable: false, href: null }]);
    assert.ok(!JSON.stringify(seenByMember.body).includes('Panel scores'));
    assert.equal(seenByMember.body.task.evidenceCount, 1);
    const seenByPm = await f.pm.request('GET', `/records/tasks/${task}`);
    assert.deepEqual(seenByPm.body.evidence, [{ id: added.body.evidence.id, label: 'Panel scores, version 1', readable: true, href: `#/notes/${note.body.source.id}/v/1` }]);

    // An output: only an approved one, and the same rule for its readers.
    const output = async (status: string, restricted: boolean) => {
      const id = uuidv7();
      let audience: string | null = null;
      if (restricted) {
        audience = uuidv7();
        await t.pool.query(`INSERT INTO audiences (id, project_id, mode, created_at) VALUES ($1, $2, 'restricted', now())`, [audience, f.a.id]);
        await t.pool.query(`INSERT INTO audience_members (audience_id, user_id, added_by, added_at) VALUES ($1, $2, $2, now())`, [audience, f.ids.pm]);
      }
      await t.pool.query(
        `INSERT INTO outputs (id, project_id, title, audience_id, status, author_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, now())`,
        [id, f.a.id, `Interim report (${status})`, audience, status, f.ids.pm],
      );
      return id;
    };
    const submitted = await f.pm.request('POST', `/records/tasks/${task}/evidence`, { outputId: await output('submitted', false) });
    assert.equal(submitted.status, 409);
    assert.equal(submitted.body.message, EVIDENCE_OUTPUT_APPROVED);
    // Lines are listed in the order they were added.
    t.clock.advanceSeconds(1);
    const open = await f.pm.request('POST', `/records/tasks/${task}/evidence`, { outputId: await output('registered', false) });
    t.clock.advanceSeconds(1);
    const closed = await f.pm.request('POST', `/records/tasks/${task}/evidence`, { outputId: await output('registered', true) });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    assert.equal(closed.status, 201, JSON.stringify(closed.body));
    const lines = (await f.a.member.request('GET', `/records/tasks/${task}`)).body.evidence as Array<{ label: string | null }>;
    assert.deepEqual(lines.map((l) => l.label), [null, 'Interim report (registered)', null]);
    // Exactly one target, and only from this project.
    assert.equal((await f.pm.request('POST', `/records/tasks/${task}/evidence`, {})).status, 400);
    const elsewhere = await f.pm.request('POST', `/projects/${f.b.id}/notes`, { title: 'B notes', text: 'B only.' });
    assert.equal((await f.pm.request('POST', `/records/tasks/${task}/evidence`, { sourceVersionId: elsewhere.body.version.id })).status, 404);
  });

  test('removal is recorded and the source is kept', async () => {
    const up = await uploadFile(f.a.member, `/records/tasks/${task}/evidence/upload`, 'minutes-scan.txt', Buffer.from('Signed minutes.'));
    assert.equal(up.status, 201, JSON.stringify(up.body));
    const evidenceId = up.body.evidence.id as string;
    // Another sub-project's Member cannot remove it.
    assert.equal((await f.b.member.request('POST', `/records/tasks/${task}/evidence/${evidenceId}/remove`)).status, 404);
    t.clock.advanceSeconds(1);
    const removed = await f.a.member.request('POST', `/records/tasks/${task}/evidence/${evidenceId}/remove`);
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal((await f.a.member.request('POST', `/records/tasks/${task}/evidence/${evidenceId}/remove`)).status, 404);

    const page = await f.a.member.request('GET', `/records/tasks/${task}`);
    assert.deepEqual(page.body.evidence, []);
    assert.equal(page.body.task.evidenceCount, 0);
    assert.deepEqual(
      (page.body.history as Array<{ kind: string; detail: unknown }>).filter((h) => h.kind.startsWith('evidence')).map((h) => [h.kind, h.detail]),
      [
        ['evidence_added', { evidenceId }],
        ['evidence_removed', { evidenceId }],
      ],
    );
    const row = (await t.pool.query(`SELECT removed_at IS NOT NULL AS removed, removed_by AS "removedBy" FROM task_evidence WHERE id = $1`, [evidenceId])).rows[0];
    assert.deepEqual(row, { removed: true, removedBy: f.a.memberId });
    // The source is kept, still readable by the sub-project.
    assert.equal((await f.a.member.request('GET', `/notes/${up.body.source.id}`)).status, 200);
    assert.equal((await t.pool.query(`SELECT status FROM sources WHERE id = $1`, [up.body.source.id])).rows[0].status, 'active');
    // The line's history is fixed: no deletion, no second removal, no new target.
    await assert.rejects(t.pool.query(`DELETE FROM task_evidence`), /never deleted/);
    await assert.rejects(t.pool.query(`UPDATE task_evidence SET removed_at = now() WHERE id = $1`, [evidenceId]), /only by being removed/);
    // The same file can be linked again.
    assert.equal((await f.a.member.request('POST', `/records/tasks/${task}/evidence`, { sourceVersionId: up.body.version.id })).status, 201);
  });

  test('a credential in an uploaded file is held as today', async () => {
    const key = `sk-${'a1B2c3D4e5'.repeat(3)}`;
    const r = await uploadFile(f.a.member, `/records/tasks/${task}/evidence/upload`, 'keys.docx', makeDocx([`The portal key is ${key}`]));
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.message, 'Not posted: this looks like it contains API secret key (sk-). Remove it and post again.');
    assert.ok(!JSON.stringify(r.body).includes(key), 'the key is not repeated');
    assert.equal(Number((await t.pool.query(`SELECT count(*) AS n FROM sources`)).rows[0].n), 0);
    assert.equal(Number((await t.pool.query(`SELECT count(*) AS n FROM task_evidence`)).rows[0].n), 0);
  });
});
