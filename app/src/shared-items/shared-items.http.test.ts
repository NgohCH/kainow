import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { loadReportRecords } from '../assist/reports.service';
import { uuidv7 } from '../common/uuid7';
import { buildDigest } from '../digests/digest';
import { Sweep } from '../notifications/sweep';
import { ProjectAccess } from '../projects/access.service';
import { NO_TASKS_ON_PARENT, NOT_ASSIGNED, RecordsService, SHARED_ITEM_NO_ASSIGNEE, SHARED_ITEM_NO_SUBTASKS, START_LINKS_ON_PARENT } from '../records/records.service';
import { START_AFTER_DUE } from '../forecast/links';
import { COMMON_PART_ON_PARENT } from '../changes/task-handlers';
import { SKIP_NO_DB } from '../testing/db';
import type { Client, Reply, TestApp } from '../testing/http';
import { startTestApp } from '../testing/http';
import { seedUser } from '../testing/projects';
import { type SiblingFamily, seedSiblings } from '../testing/sub-projects';
import {
  HELD_TEXT, MAX_SHARED_ITEMS, NOT_APPLIED_WORDS, REFUSAL_WORDS, RESEND_AFTER_MINUTES, SHARED_FROM_PARENT, TOO_MANY_SHARED_ITEMS, WAITING_WORDS, applyFanOut, retryRefusedByDate, runFanOuts,
  sendFanOutOutbox,
} from './fan-out';
import { ALREADY_ASSIGNED, NOTHING_CHANGED_SHARED, NOT_A_COPY, NO_TYPED_MARKER, ONLY_LEAD_ASSIGNS, UNDER_REVIEW as SHARED_ITEM_UNDER_REVIEW } from './shared-items.service';
import { QUEUES, startQueues } from '../worker/queues';
import { PG_POOL } from '../db/database.module';
import { testDatabaseUrl } from '../testing/db';
import { registerFanOutWorker } from './fan-out.worker';
import { cleanWaitingCases } from '../quarantine/cases.service';
import { MARKER } from '../quarantine/clean-text';
import { loadProtectedKey } from '../quarantine/protected-key';
import { testEnv } from '../testing/fakes';
import { projectHolding, standaloneCases } from '../testing/quarantine';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The fan-out's digest key in these tests (the API's AUTH_SECRET, as the worker is given it). */
const FAN_OUT_SECRET = testEnv('').AUTH_SECRET as string;

/** A credential-looking value, in no other text of the tests. */
const SECRET = 'quokkamarsh-9921';

/** A fresh protected key (as the worker loads one). */
function protectedKey() {
  const dir = mkdtempSync(join(tmpdir(), 'kainow-key-'));
  try {
    const file = join(dir, 'key');
    writeFileSync(file, randomBytes(32));
    const key = loadProtectedKey(file);
    if (!key) throw new Error('no key');
    return key;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Shared items (D144, spec §6 and §13): an item authorised once on the parent reaches every Planned or Active
 * sub-project as an unassigned task copy, through the queue, one sub-project at a time. Here the queue's job is run
 * directly (`runFanOuts`), as the worker runs it.
 */
describe('shared items and their copies (D144)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let f: SiblingFamily;
  /** How often the queue was nudged after a commit. */
  let nudges = 0;

  beforeEach(async () => {
    nudges = 0;
    t = await startTestApp(undefined, { fanOutNudge: { nudge: async () => void (nudges += 1) } });
    f = await seedSiblings(t);
  });
  afterEach(async () => {
    await t?.close();
  });

  const ok = (r: Reply, status = 200) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    return r.body;
  };
  const refused = (r: Reply, status: number, message: string) => {
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.equal(r.body.message, message);
  };
  const fanOut = () => runFanOuts({ pool: t.pool, clock: t.clock.now, secret: FAN_OUT_SECRET });
  /** A shared item proposed on the parent by its PM and authorised by its Owner: its id. */
  const share = async (text: string, body: Record<string, unknown> = { dueOn: '2026-12-01' }): Promise<string> => {
    const p = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text }), 201);
    const a = ok(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, body), 201);
    assert.equal(a.record.kind, 'shared_item');
    return a.record.id as string;
  };
  /** The parent's Owner proposes and approves a change at once (the parent's policy needs one approval). */
  const change = async (projectId: string, kind: string, targetKind: string, targetId: string, terms: Record<string, unknown>, who: Client = f.own) =>
    who.request('POST', `/projects/${projectId}/changes`, { kind, targetKind, targetId, terms, approve: true });
  const copyIn = async (subId: string, itemId: string) =>
    (
      await t.pool.query(
        `SELECT id, assignee_id AS "assigneeId", status, title, description, to_char(planned_start, 'YYYY-MM-DD') AS "plannedStart",
                to_char(due_on, 'YYYY-MM-DD') AS "dueOn", own_dates AS "ownDates"
           FROM tasks WHERE project_id = $1 AND shared_item_id = $2`,
        [subId, itemId],
      )
    ).rows;
  const historyOf = async (taskId: string) =>
    (await t.pool.query(`SELECT kind, note, detail FROM task_events WHERE task_id = $1 ORDER BY at, id`, [taskId])).rows as Array<{ kind: string; note: string | null; detail: Record<string, unknown> | null }>;
  /** A sub-project of the family made through the API, with its own Member, in the given state. */
  const addSub = async (name: string, status: 'draft' | 'planned' | 'active', email: string) => {
    const r = ok(await f.pm.request('POST', `/projects/${f.parent.id}/sub-projects`, { name }), 201);
    const memberId = await seedUser(t.pool, email);
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), r.id, memberId]);
    if (status !== 'draft') await t.pool.query(`UPDATE projects SET status = $2 WHERE id = $1`, [r.id, status]);
    return { id: r.id as string, memberId };
  };
  const items = async (who: Client = f.pm) => ok(await who.request('GET', `/projects/${f.parent.id}/shared-items`)).sharedItems as Array<Record<string, any>>;

  test('authorising a shared item on a parent creates one unassigned copy per Planned or Active sub-project, none in Draft', async () => {
    const draft = await addSub('Programme Cedar', 'draft', 'mem-c@example.org');
    const item = await share('Submit the self-assessment report', { dueOn: '2026-12-01', description: 'Use the 2026 template.' });

    // Queued: one pending row per Planned or Active sub-project, none for the Draft one; no copy until the job runs.
    const rows = (await t.pool.query(`SELECT sub_project_id AS sub, state, change_kind AS change, sent_at FROM shared_item_fanouts WHERE shared_item_id = $1 ORDER BY sub_project_id`, [item])).rows;
    assert.deepEqual(rows.map((r) => [r.sub, r.state, r.change, r.sent_at]).sort(), [[f.a.id, 'pending', 'create', null], [f.b.id, 'pending', 'create', null]].sort());
    assert.deepEqual(await copyIn(f.a.id, item), []);
    const before = (await items()).find((i) => i.id === item);
    assert.deepEqual(before?.progress, { total: 2, applied: 0, pending: 2, refused: [], waiting: [], notApplied: [] });

    assert.deepEqual(await fanOut(), { applied: 2, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    for (const sub of [f.a.id, f.b.id]) {
      const [copy] = await copyIn(sub, item);
      assert.deepEqual(
        { ...copy, id: undefined },
        { id: undefined, assigneeId: null, status: 'not_started', title: 'Submit the self-assessment report', description: 'Use the 2026 template.', plannedStart: null, dueOn: '2026-12-01', ownDates: false },
      );
      const [first] = await historyOf(copy.id);
      assert.equal(first.kind, 'authorised');
      assert.equal(first.note, SHARED_FROM_PARENT);
    }
    assert.deepEqual(await copyIn(draft.id, item), []);
    const after = (await items()).find((i) => i.id === item);
    assert.deepEqual(after?.progress, { total: 2, applied: 2, pending: 0, refused: [], waiting: [], notApplied: [] });
    assert.equal(after?.title, 'Submit the self-assessment report');

    // Never a second copy: a row sent again, or applied twice, finds the copy there.
    const row = (await t.pool.query(`SELECT id FROM shared_item_fanouts WHERE shared_item_id = $1 AND sub_project_id = $2`, [item, f.a.id])).rows[0].id;
    assert.equal(await applyFanOut({ pool: t.pool, clock: t.clock.now, secret: FAN_OUT_SECRET }, row), 'skipped');
    await t.pool.query(`UPDATE shared_item_fanouts SET state = 'pending' WHERE shared_item_id = $1`, [item]);
    assert.deepEqual(await fanOut(), { applied: 2, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    assert.equal((await copyIn(f.a.id, item)).length, 1);
    assert.equal((await copyIn(f.b.id, item)).length, 1);

    // The proposal shows the shared item it became.
    const proposals = ok(await f.pm.request('GET', `/projects/${f.parent.id}/proposals`)).proposals as Array<{ record: { kind: string; id: string } | null }>;
    assert.deepEqual(proposals[0].record, { kind: 'shared_item', id: item });
  });

  test('the outbox sends one job per shared item with unsent changes, and each change once', async () => {
    const one = await share('Collect the module outlines');
    const two = await share('Book the panel room');
    const sent: Array<{ queue: string; data: unknown; key: unknown }> = [];
    const boss = { send: async (queue: string, data: object, opts: { singletonKey?: string }) => (sent.push({ queue, data, key: opts.singletonKey }), 'job') };
    assert.equal(await sendFanOutOutbox(t.pool, boss as never), 4);
    assert.deepEqual(
      sent.map((s) => [s.queue, s.data, s.key]).sort(),
      [[QUEUES.sharedItems, { sharedItemId: one }, one], [QUEUES.sharedItems, { sharedItemId: two }, two]].sort(),
    );
    assert.equal(await sendFanOutOutbox(t.pool, boss as never), 0);
    assert.equal(sent.length, 2);
  });

  test('the worker sends the outbox and applies each job, one sub-project at a time', async () => {
    const item = await share('Submit the self-assessment report');
    const SCHEMA = 'pgboss_shared_items';
    await t.pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    const boss = await startQueues(testDatabaseUrl() as string, SCHEMA);
    try {
      await registerFanOutWorker(boss, { pool: t.pool, clock: t.clock.now, secret: FAN_OUT_SECRET, log: () => undefined });
      // The one-minute tick, run now.
      await boss.send(QUEUES.sharedItemsOutbox, {});
      const end = Date.now() + 20_000;
      while ((await copyIn(f.a.id, item)).length + (await copyIn(f.b.id, item)).length < 2) {
        if (Date.now() > end) throw new Error('timed out waiting for the worker');
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.deepEqual((await items()).find((i) => i.id === item)?.progress, { total: 2, applied: 2, pending: 0, refused: [], waiting: [], notApplied: [] });
    } finally {
      await boss.stop({ graceful: true, timeout: 5000 });
      await t.pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    }
  });

  test('every change queued by a transaction nudges the queue right after it commits; nothing else does', async () => {
    const item = await share('Submit the self-assessment report');
    assert.equal(nudges, 1, 'authorising');
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Submit the final report', reason: 'Wording' }), 201);
    assert.equal(nudges, 2, 'amending');
    // A refused change (nothing to change) rolls back: no nudge.
    assert.equal((await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Submit the final report', reason: 'Again' })).status, 409);
    assert.equal(nudges, 2);
    // A refused sub-project retried by a membership change.
    await t.pool.query(`UPDATE shared_item_fanouts SET state = 'refused', reason = 'missing_accountability' WHERE sub_project_id = $1`, [f.b.id]);
    const sponsor = await seedUser(t.pool, 'sponsor@example.org');
    ok(await f.admin.request('POST', `/projects/${f.parent.id}/members`, { userId: sponsor, role: 'sponsor', startsOn: '2026-11-09' }), 201);
    assert.equal(nudges, 3, 'requeueing');
    // A membership change with nothing refused queues nothing.
    const deputy = await seedUser(t.pool, 'deputy@example.org');
    ok(await f.pm.request('POST', `/projects/${f.a.id}/members`, { userId: deputy, role: 'deputy_pm', startsOn: '2026-11-09' }), 201);
    assert.equal(nudges, 3);
    ok(await change(f.parent.id, 'remove_shared_item', 'shared_item', item, { reason: 'Dropped' }), 201);
    assert.equal(nudges, 4, 'removing');
    const draft = await addSub('Programme Cedar', 'draft', 'mem-c@example.org');
    const kept = await share('Book the panel room');
    assert.equal(nudges, 5);
    t.clock.advanceSeconds(60);
    ok(await f.pm.request('POST', `/projects/${draft.id}/transition`, { to: 'planned' }));
    assert.equal(nudges, 6, 'a Draft sub-project becoming Planned');
    assert.equal((await t.pool.query(`SELECT state FROM shared_item_fanouts WHERE sub_project_id = $1 AND shared_item_id = $2`, [draft.id, kept])).rows[0].state, 'pending');
  });

  test('with the real nudge a copy appears at once, without the minute tick', async () => {
    const SCHEMA = 'pgboss_shared_items_nudge';
    const pool = t.pool;
    await pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    // No schedules run here: only the nudge can send the work.
    const boss = await startQueues(testDatabaseUrl() as string, SCHEMA, { schedule: false });
    try {
      await t.close();
      t = await startTestApp(undefined, { fanOutNudge: { nudge: async () => void (await sendFanOutOutbox(t.pool, boss)) } });
      f = await seedSiblings(t);
      await registerFanOutWorker(boss, { pool: t.pool, clock: t.clock.now, secret: FAN_OUT_SECRET, log: () => undefined });
      const started = Date.now();
      const item = await share('Submit the self-assessment report');
      while ((await copyIn(f.a.id, item)).length + (await copyIn(f.b.id, item)).length < 2) {
        if (Date.now() - started > 20_000) throw new Error('no copy without the tick');
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(Date.now() - started < 30_000);
      // Removing it nudges too: both copies are cancelled at once, by the same item's next job, without the minute tick.
      const removing = Date.now();
      ok(await change(f.parent.id, 'remove_shared_item', 'shared_item', item, { reason: 'Dropped' }), 201);
      const open = async () => (await copyIn(f.a.id, item)).concat(await copyIn(f.b.id, item)).filter((c) => c.status !== 'cancelled').length;
      while ((await open()) > 0) {
        if (Date.now() - removing > 20_000) throw new Error('the removal waited for the tick');
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(Date.now() - removing < 20_000);
    } finally {
      await boss.stop({ graceful: true, timeout: 5000 });
      await t.pool.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    }
  });

  test('a job that dies leaves its rows sent; the tick sends them again once overdue, and they are applied', async () => {
    const item = await share('Submit the self-assessment report');
    const sent: unknown[] = [];
    const boss = { send: async (_q: string, data: unknown) => (sent.push(data), 'job') };
    assert.equal(await sendFanOutOutbox(t.pool, boss as never), 2);
    // The job dies before it ends anything: the database is gone when it starts.
    const broken = { query: async () => { throw new Error('connection terminated'); }, connect: async () => { throw new Error('connection terminated'); } };
    await assert.rejects(runFanOuts({ pool: broken as never, clock: t.clock.now, secret: FAN_OUT_SECRET }, item));
    const stuck = async () => (await t.pool.query(`SELECT count(*)::int AS n FROM shared_item_fanouts WHERE shared_item_id = $1 AND state = 'pending' AND sent_at IS NOT NULL`, [item])).rows[0].n;
    assert.equal(await stuck(), 2);
    // Not yet overdue: not sent twice.
    assert.equal(await sendFanOutOutbox(t.pool, boss as never), 0);
    // Ten minutes on, with no outcome: sent again, and the next job applies them.
    await t.pool.query(`UPDATE shared_item_fanouts SET sent_at = now() - make_interval(mins => $2 + 1) WHERE shared_item_id = $1`, [item, RESEND_AFTER_MINUTES]);
    assert.equal(await sendFanOutOutbox(t.pool, boss as never), 2);
    assert.deepEqual(sent, [{ sharedItemId: item }, { sharedItemId: item }]);
    assert.deepEqual(await fanOut(), { applied: 2, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    assert.deepEqual((await items()).find((i) => i.id === item)?.progress, { total: 2, applied: 2, pending: 0, refused: [], waiting: [], notApplied: [] });
  });

  test("a copy held for review waits, is not counted as applied, and takes the latest change when it is cleaned; the parent's item holding the same text is held and cleaned with it", async () => {
    const item = await share('Rotate the shelf keys', { dueOn: '2026-12-01', description: `The ${SECRET} goes on the form.` });
    await fanOut();
    const [copyB] = await copyIn(f.b.id, item);
    // The parent's date changes; before the change is applied, Kainow reports the credential in B's copy while the
    // protected key is missing: the copy is held, uncleaned, and so is the parent's item that holds the same text.
    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-12-08', reason: 'Panel moved' }), 201);
    const { caseId } = await standaloneCases(t.pool, t.clock.now, false).report('kainow', { projectId: f.b.id, kind: 'task', id: copyB.id, marked: [SECRET], reason: null });
    assert.equal((await items()).find((i) => i.id === item)?.title, HELD_TEXT);
    t.clock.advanceSeconds(60);
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-12-09', reason: 'Again' }), 409, SHARED_ITEM_UNDER_REVIEW);
    // A takes the date only; B's copy waits.
    assert.deepEqual(await fanOut(), { applied: 1, refused: 0, waiting: 1, not_applied: 0, skipped: 0, failed: 0 });
    assert.deepEqual((await items()).find((i) => i.id === item)?.progress, {
      total: 2, applied: 1, pending: 0, refused: [],
      waiting: [{ subProjectId: f.b.id, name: f.b.name, reason: WAITING_WORDS.copy_held }], notApplied: [],
    });
    assert.equal((await copyIn(f.b.id, item))[0].dueOn, '2026-12-01');
    assert.equal((await copyIn(f.a.id, item))[0].dueOn, '2026-12-08');

    // The key arrives and the case is cleaned: B's copy and the parent's item are cleaned, and B's copy, back in view,
    // takes the date at once; A takes the cleaning.
    const before = nudges;
    assert.equal(await cleanWaitingCases(t.pool, protectedKey(), t.clock.now()), 1);
    assert.equal(nudges, before + 1);
    assert.deepEqual(await fanOut(), { applied: 2, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    const b = (await copyIn(f.b.id, item))[0];
    assert.equal(b.dueOn, '2026-12-08');
    assert.ok(b.description.includes(MARKER) && !b.description.includes(SECRET), b.description);
    for (const p of [f.parent.id, f.a.id, f.b.id]) assert.deepEqual(await projectHolding(t.pool, p, SECRET), [], p);
    // Once B's Project Manager confirms the parent's item as a copy, the parent may change it again.
    const place = (await t.pool.query(`SELECT item_kind AS kind, item_id AS id FROM quarantine_possible_copies WHERE case_id = $1`, [caseId])).rows;
    ok(await f.pm.request('POST', `/quarantine/cases/${caseId}/copies`, { decisions: [{ ...place[0], decision: 'confirmed' }] }));
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-12-09', reason: 'Again' }), 201);
    await fanOut();
    assert.equal((await copyIn(f.b.id, item))[0].dueOn, '2026-12-09');
    assert.deepEqual(await projectHolding(t.pool, f.b.id, SECRET), []);
  });

  test("while a shared item's text is held it is copied nowhere and read by nobody; its cleaned text then reaches every copy, a deleted one when restored", async () => {
    const proposal = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Rotate the shelf keys', description: `The ${SECRET} goes on the form.` }), 201).proposal.id as string;
    const item = ok(await f.own.request('POST', `/proposals/${proposal}/authorise`, { dueOn: '2026-12-01' }), 201).record.id as string;
    await fanOut();
    // B's copy is finished and deleted before anyone notices.
    const [copyB] = await copyIn(f.b.id, item);
    ok(await f.pm.request('POST', `/records/tasks/${copyB.id}/assign`, { assigneeId: f.b.memberId }));
    ok(await f.b.member.request('POST', `/records/tasks/${copyB.id}/complete`, { note: 'Done' }));
    ok(await f.own.request('POST', `/records/task/${copyB.id}/delete`, { reason: 'Recorded twice' }));
    // A Draft sub-project, made before (none is made while the parent's text is under review).
    const late = await addSub('Programme Cedar', 'draft', 'mem-c@example.org');

    // Kainow reports the credential in the parent's proposal while the key is missing: the item's text is held.
    await standaloneCases(t.pool, t.clock.now, false).report('kainow', { projectId: f.parent.id, kind: 'human_proposal', id: proposal, marked: [SECRET], reason: null });
    const lead = (await items()).find((i) => i.id === item);
    assert.deepEqual([lead?.title, lead?.description], [HELD_TEXT, null]);
    assert.ok(!JSON.stringify(await items(f.a.member)).includes(SECRET));
    assert.ok(!JSON.stringify(ok(await f.a.member.request('GET', `/projects/${f.parent.id}`))).includes(SECRET));

    // The item does not change while held; a sub-project starting now waits for the text.
    t.clock.advanceSeconds(60);
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-12-08', reason: 'Panel moved' }), 409, SHARED_ITEM_UNDER_REVIEW);
    t.clock.advanceSeconds(60);
    ok(await f.pm.request('POST', `/projects/${late.id}/transition`, { to: 'planned' }));
    await fanOut();
    assert.equal((await copyIn(f.a.id, item))[0].dueOn, '2026-12-01');
    assert.deepEqual(await copyIn(late.id, item), []);
    const waiting = (await items()).find((i) => i.id === item)?.progress.waiting;
    assert.deepEqual(waiting, [{ subProjectId: late.id, name: 'Programme Cedar', reason: WAITING_WORDS.item_held }]);

    // The key arrives: the proposal and the item are cleaned, and the cleaned text goes out like an amendment.
    assert.equal(await cleanWaitingCases(t.pool, protectedKey(), t.clock.now()), 1);
    await fanOut();
    const a = (await copyIn(f.a.id, item))[0];
    assert.ok(a.description.includes(MARKER) && !a.description.includes(SECRET), a.description);
    const [c] = await copyIn(late.id, item);
    assert.ok(c.description.includes(MARKER) && !c.description.includes(SECRET), c.description);
    const changedA = (await historyOf(a.id)).find((h) => h.kind === 'shared_changed' && (h.detail?.fields as string[]).includes('description'));
    assert.equal(changedA?.note, 'Changed by the parent project: description');
    assert.deepEqual(changedA?.detail?.fields, ['description']);
    // B's deleted copy waits, and is cleaned once restored.
    assert.deepEqual((await items()).find((i) => i.id === item)?.progress.waiting, [{ subProjectId: f.b.id, name: f.b.name, reason: WAITING_WORDS.copy_deleted }]);
    ok(await f.own.request('POST', `/records/task/${copyB.id}/restore`, { reason: 'Not a duplicate' }));
    await fanOut();
    assert.ok(!(await copyIn(f.b.id, item))[0].description.includes(SECRET));
    for (const p of [f.parent.id, f.a.id, f.b.id, late.id]) assert.deepEqual(await projectHolding(t.pool, p, SECRET), [], p);
    assert.deepEqual((await items()).find((i) => i.id === item)?.progress, { total: 3, applied: 3, pending: 0, refused: [], waiting: [], notApplied: [] });
  });

  test("an amendment that adds a credential, reported and cleaned on the parent, leaves no copy's history holding it", async () => {
    const proposal = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Rotate the shelf keys' }), 201).proposal.id as string;
    const item = ok(await f.own.request('POST', `/proposals/${proposal}/authorise`, { dueOn: '2026-12-01' }), 201).record.id as string;
    await fanOut();
    // The parent's leadership amends the wording with the credential in it; every copy takes it.
    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { description: `The ${SECRET} goes on the form.`, reason: 'Add the code' }), 201);
    await fanOut();
    const copies = [(await copyIn(f.a.id, item))[0], (await copyIn(f.b.id, item))[0]];
    for (const copy of copies) {
      assert.ok(copy.description.includes(SECRET));
      const line = (await historyOf(copy.id)).find((h) => h.kind === 'shared_changed');
      // The history names the field, never its wording.
      assert.equal(line?.note, 'Changed by the parent project: description');
      assert.deepEqual(line?.detail?.fields, ['description']);
      assert.ok(!JSON.stringify(line).includes(SECRET));
    }
    // It is reported on the parent's proposal (with the key): the item is cleaned there, and the cleaning reaches the copies.
    await standaloneCases(t.pool, t.clock.now).report('kainow', { projectId: f.parent.id, kind: 'human_proposal', id: proposal, marked: [SECRET], reason: null });
    // The amendment's text was the item's: cleaned with it (shared_items and the request's terms are on the parent).
    await fanOut();
    for (const copy of copies) {
      const now = (await t.pool.query(`SELECT description FROM tasks WHERE id = $1`, [copy.id])).rows[0].description as string;
      assert.ok(now.includes(MARKER) && !now.includes(SECRET), now);
      const raw = (await t.pool.query(`SELECT count(*)::int AS n FROM task_events WHERE task_id = $1 AND (strpos(coalesce(note, ''), $2) > 0 OR strpos(coalesce(detail::text, ''), $2) > 0)`, [copy.id, SECRET])).rows[0].n;
      assert.equal(raw, 0);
    }
    for (const p of [f.parent.id, f.a.id, f.b.id]) assert.deepEqual(await projectHolding(t.pool, p, SECRET), [], p);
  });

  test('more concurrent fan-out commits than the pool has connections all complete: the nudge waits for the release', async () => {
    // The nudge takes a connection of the application's own pool, as the real one does.
    const sent: string[] = [];
    const boss = { send: async (_q: string, data: { sharedItemId: string }) => (sent.push(data.sharedItemId), 'job') };
    await t.close();
    t = await startTestApp(undefined, { fanOutNudge: { nudge: async () => void (await sendFanOutOutbox(t.app.get(PG_POOL), boss as never)) } });
    f = await seedSiblings(t);
    const appPool = t.app.get(PG_POOL) as { options: { max?: number } };
    const size = appPool.options.max ?? 10;
    const ids: string[] = [];
    for (let i = 0; i < size + 5; i += 1) ids.push(await share(`Collect form ${i + 1}`));
    t.clock.advanceSeconds(60);
    // All at once: each holds a connection while it waits for the parent's lock, then commits and nudges.
    const all = Promise.all(ids.map((id, i) => change(f.parent.id, 'amend_shared_item', 'shared_item', id, { dueOn: '2026-12-08', reason: `Move ${i}` })));
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('the API hung: the pool was exhausted')), 30_000);
    });
    const replies = await Promise.race([all, timeout]).finally(() => clearTimeout(timer));
    for (const r of replies) assert.equal(r.status, 201, JSON.stringify(r.body));
    // And the API still answers.
    assert.equal((await f.pm.request('GET', `/projects/${f.parent.id}/shared-items`)).status, 200);
  });

  test('while its text is held a shared item is neither changed nor removed; both are allowed once it is cleaned or released', async () => {
    const proposal = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Rotate the shelf keys', description: `The ${SECRET} goes on the form.` }), 201).proposal.id as string;
    const item = ok(await f.own.request('POST', `/proposals/${proposal}/authorise`, { dueOn: '2026-12-01' }), 201).record.id as string;
    await fanOut();
    // Proposed before the hold (the Project Manager is no approver), approved during it: refused when it would apply.
    const asked = ok(await f.pm.request('POST', `/projects/${f.parent.id}/changes`, { kind: 'amend_shared_item', targetKind: 'shared_item', targetId: item, terms: { dueOn: '2026-12-09', reason: 'Later' } }), 201);
    assert.equal(asked.request.status, 'pending');
    const { caseId } = await standaloneCases(t.pool, t.clock.now, false).report('kainow', { projectId: f.parent.id, kind: 'human_proposal', id: proposal, marked: [SECRET], reason: null });
    t.clock.advanceSeconds(60);
    refused(await f.own.request('POST', `/changes/${asked.request.id}/approve`, { version: 1 }), 409, SHARED_ITEM_UNDER_REVIEW);
    ok(await f.pm.request('POST', `/changes/${asked.request.id}/withdraw`, { reason: 'Wait for the review' }));
    // Proposed during the hold: refused at once.
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-12-08', reason: 'Panel moved' }), 409, SHARED_ITEM_UNDER_REVIEW);
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Rotate the keys', reason: 'Wording' }), 409, SHARED_ITEM_UNDER_REVIEW);
    refused(await change(f.parent.id, 'remove_shared_item', 'shared_item', item, { reason: 'Dropped' }), 409, SHARED_ITEM_UNDER_REVIEW);
    assert.equal((await t.pool.query(`SELECT to_char(due_on, 'YYYY-MM-DD') AS d FROM shared_items WHERE id = $1`, [item])).rows[0].d, '2026-12-01');

    // Cleaned: changes are allowed again.
    assert.equal(await cleanWaitingCases(t.pool, protectedKey(), t.clock.now()), 1);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-12-08', reason: 'Panel moved' }), 201);
    // Released by the parent's Project Manager: and removal too.
    ok(await f.pm.request('POST', `/quarantine/cases/${caseId}/release`, { reason: 'Credential removed and rotated' }));
    ok(await change(f.parent.id, 'remove_shared_item', 'shared_item', item, { reason: 'Dropped' }), 201);
  });

  test('a further cleaning ("mark more") reaches every copy, open or finished: none keeps the missed variant', async () => {
    const VARIANT = 'heronvale-5530';
    const proposal = ok(
      await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Rotate the shelf keys', description: `The ${SECRET} and the spare ${VARIANT} go on the form.` }),
      201,
    ).proposal.id as string;
    const item = ok(await f.own.request('POST', `/proposals/${proposal}/authorise`, { dueOn: '2026-12-01' }), 201).record.id as string;
    await fanOut();
    // B's copy is finished; A's is open.
    const [copyB] = await copyIn(f.b.id, item);
    ok(await f.pm.request('POST', `/records/tasks/${copyB.id}/assign`, { assigneeId: f.b.memberId }));
    ok(await f.b.member.request('POST', `/records/tasks/${copyB.id}/complete`, { note: 'Done' }));
    // Reported with the key: the first value is cleaned at once, and the cleaning reaches both copies.
    const cases = standaloneCases(t.pool, t.clock.now);
    const { caseId } = await cases.report('kainow', { projectId: f.parent.id, kind: 'human_proposal', id: proposal, marked: [SECRET], reason: null });
    await fanOut();
    for (const sub of [f.a.id, f.b.id]) {
      const text = (await copyIn(sub, item))[0].description as string;
      assert.ok(!text.includes(SECRET) && text.includes(VARIANT), text);
    }
    // The parent's Project Manager marks the missed variant: the further cleaning reaches both, the finished one too.
    await cases.markMore({ id: f.ids.pm, email: 'pm@example.org', displayName: 'pm', role: 'member', outside: false }, caseId, [VARIANT]);
    await fanOut();
    for (const sub of [f.a.id, f.b.id]) {
      const text = (await copyIn(sub, item))[0].description as string;
      assert.ok(!text.includes(SECRET) && !text.includes(VARIANT) && text.split(MARKER).length - 1 === 2, text);
      assert.deepEqual(await projectHolding(t.pool, sub, VARIANT), [], sub);
    }
    assert.equal((await copyIn(f.b.id, item))[0].status, 'completed');
    assert.deepEqual(await projectHolding(t.pool, f.parent.id, VARIANT), []);
  });

  test("after the parent's item is cleaned, a change to its wording reaches every open copy, and no finished one", async () => {
    const proposal = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Rotate the shelf keys', description: `The ${SECRET} goes on the form.` }), 201).proposal.id as string;
    const item = ok(await f.own.request('POST', `/proposals/${proposal}/authorise`, { dueOn: '2026-12-01' }), 201).record.id as string;
    await fanOut();
    // B's copy is finished; A's is open.
    const [copyB] = await copyIn(f.b.id, item);
    ok(await f.pm.request('POST', `/records/tasks/${copyB.id}/assign`, { assigneeId: f.b.memberId }));
    ok(await f.b.member.request('POST', `/records/tasks/${copyB.id}/complete`, { note: 'Done' }));
    // Reported on the parent with the key: the item is cleaned, and the cleaning reaches both copies.
    await standaloneCases(t.pool, t.clock.now).report('kainow', { projectId: f.parent.id, kind: 'human_proposal', id: proposal, marked: [SECRET], reason: null });
    await fanOut();
    const cleaned = (await copyIn(f.a.id, item))[0].description as string;
    assert.ok(cleaned.includes(MARKER) && !cleaned.includes(SECRET), cleaned);
    assert.equal((await copyIn(f.b.id, item))[0].description, cleaned);

    // The leadership rewrites the wording: the open copy takes it, though it held the marker; the finished one does not.
    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Rotate the shelf keys today', description: 'The new code is in the safe.', reason: 'Clearer' }), 201);
    assert.deepEqual(await fanOut(), { applied: 2, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    const a = (await copyIn(f.a.id, item))[0];
    assert.deepEqual([a.title, a.description], ['Rotate the shelf keys today', 'The new code is in the safe.']);
    const b = (await copyIn(f.b.id, item))[0];
    assert.deepEqual([b.title, b.description, b.status], ['Rotate the shelf keys', cleaned, 'completed']);
    assert.deepEqual((await items()).find((i) => i.id === item)?.progress, { total: 2, applied: 2, pending: 0, refused: [], waiting: [], notApplied: [] });
    // And again: the open copy keeps following the parent.
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { description: 'The new code is in the top drawer.', reason: 'Moved' }), 201);
    await fanOut();
    assert.equal((await copyIn(f.a.id, item))[0].description, 'The new code is in the top drawer.');
  });

  test("a credential reported in one sub-project's copy is cleaned on the parent's shared item, and from there in every copy", async () => {
    const item = await share(`Rotate the ${SECRET} shelf keys`, { dueOn: '2026-11-12', description: `The ${SECRET} goes on the form.` });
    await fanOut();
    const [copyA] = await copyIn(f.a.id, item);
    // Before: the parent's views, its exports and its digest all show the text.
    const leaderReads = async () => {
      const grid = await f.pm.raw('GET', `/projects/${f.parent.id}/grid`);
      const csv = await f.pm.raw('GET', `/projects/${f.parent.id}/export?kind=grid`);
      const digest = await buildDigest(t.pool, f.parent.id, f.ids.pm, t.clock.now(), 'https://kainow.example.org');
      return [grid.text, csv.text, digest.body, JSON.stringify(await items())];
    };
    const childReads = async () => [JSON.stringify(await items(f.a.member)), (await f.a.member.raw('GET', `/projects/${f.parent.id}`)).text];
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = true`);
    for (const r of [...(await leaderReads()), ...(await childReads())]) assert.ok(r.includes(SECRET), r.slice(0, 300));

    // Kainow reports it in A's copy, with the key: the copy is cleaned, and the parent's shared item is masked at once
    // as a possible copy (its text held for review meanwhile).
    const cases = standaloneCases(t.pool, t.clock.now);
    const { caseId } = await cases.report('kainow', { projectId: f.a.id, kind: 'task', id: copyA.id, marked: [SECRET], reason: null });
    const places = (await t.pool.query(`SELECT item_kind AS kind, item_id AS id, masked FROM quarantine_possible_copies WHERE case_id = $1`, [caseId])).rows;
    assert.deepEqual(places.map((p) => [p.kind, p.masked]), [['human_proposal', true]]);
    // The cleaning goes out like any other: every copy, B's too, takes the cleaned text at once.
    await fanOut();
    for (const p of [f.parent.id, f.a.id, f.b.id]) assert.deepEqual(await projectHolding(t.pool, p, SECRET), [], p);
    const b = (await copyIn(f.b.id, item))[0];
    assert.ok(b.title.includes(MARKER) && b.description.includes(MARKER), JSON.stringify(b));
    for (const r of [...(await leaderReads()), ...(await childReads())]) assert.ok(!r.includes(SECRET), r.slice(0, 300));
    assert.equal((await items()).find((i) => i.id === item)?.title, HELD_TEXT);

    // A's Project Manager confirms the place: the parent's cleaned text is shown again, and still holds nothing.
    ok(await f.pm.request('POST', `/quarantine/cases/${caseId}/copies`, { decisions: [{ kind: 'human_proposal', id: places[0].id, decision: 'confirmed' }] }));
    await fanOut();
    for (const p of [f.parent.id, f.a.id, f.b.id]) assert.deepEqual(await projectHolding(t.pool, p, SECRET), [], p);
    for (const r of [...(await leaderReads()), ...(await childReads())]) assert.ok(!r.includes(SECRET), r.slice(0, 300));
    const lead = (await items()).find((i) => i.id === item);
    assert.ok(lead?.title.includes(MARKER), lead?.title);
    assert.deepEqual(lead?.progress, { total: 2, applied: 2, pending: 0, refused: [], waiting: [], notApplied: [] });
  });

  test('a copy cleaned in its own sub-project keeps its cleaning against a later change of wording, and is shown as not applied with the reason', async () => {
    const item = await share('Rotate the shelf keys', { dueOn: '2026-12-01', description: `The ${SECRET} goes on the form.` });
    await fanOut();
    // Reported in A's copy with the key: cleaned there at once, and the parent's item masked as a possible copy. A's
    // Project Manager dismisses that place, so the parent's item holds the value again; A's copy keeps its cleaning.
    const [copyA] = await copyIn(f.a.id, item);
    const cases = standaloneCases(t.pool, t.clock.now);
    const { caseId } = await cases.report('kainow', { projectId: f.a.id, kind: 'task', id: copyA.id, marked: [SECRET], reason: null });
    const place = (await t.pool.query(`SELECT item_kind AS kind, item_id AS id FROM quarantine_possible_copies WHERE case_id = $1`, [caseId])).rows;
    assert.deepEqual(place.map((p) => p.kind), ['human_proposal']);
    await cases.decideCopies({ id: f.ids.pm, email: 'pm@example.org', displayName: 'pm', role: 'member', outside: false }, caseId, [{ ...place[0], decision: 'dismissed' }]);
    assert.ok(JSON.stringify(await items()).includes(SECRET));
    const cleaned = (await copyIn(f.a.id, item))[0].description as string;
    assert.ok(cleaned.includes(MARKER) && !cleaned.includes(SECRET), cleaned);

    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Rotate the shelf keys today', description: `The ${SECRET} goes in the safe.`, dueOn: '2026-12-08', reason: 'Clearer' }), 201);
    assert.deepEqual(await fanOut(), { applied: 1, refused: 0, waiting: 0, not_applied: 1, skipped: 0, failed: 0 });
    // A keeps its cleaned description, and takes the rest; B takes it all.
    const a = (await copyIn(f.a.id, item))[0];
    assert.deepEqual([a.title, a.description, a.dueOn], ['Rotate the shelf keys today', cleaned, '2026-12-08']);
    const b = (await copyIn(f.b.id, item))[0];
    assert.deepEqual([b.title, b.description], ['Rotate the shelf keys today', `The ${SECRET} goes in the safe.`]);
    assert.deepEqual(await projectHolding(t.pool, f.a.id, SECRET), []);
    // The parent's leadership sees A as not applied, with the reason, never as applied.
    assert.deepEqual((await items()).find((i) => i.id === item)?.progress, {
      total: 2, applied: 1, pending: 0, refused: [], waiting: [],
      notApplied: [{ subProjectId: f.a.id, name: f.a.name, reason: NOT_APPLIED_WORDS.copy_cleaned }],
    });
    assert.equal(NOT_APPLIED_WORDS.copy_cleaned, 'Not applied: the wording was cleaned in this sub-project.');
  });

  test('a change to the wording that contains the credential marker itself is refused', async () => {
    const item = await share('Rotate the shelf keys', { dueOn: '2026-12-01', description: 'The code is on the form.' });
    await fanOut();
    t.clock.advanceSeconds(60);
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: `Rotate ${MARKER}`, reason: 'Hide it' }), 400, NO_TYPED_MARKER);
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { description: `The ${MARKER} is on the form.`, reason: 'Hide it' }), 400, NO_TYPED_MARKER);
    const now = (await t.pool.query(`SELECT title, description FROM shared_items WHERE id = $1`, [item])).rows[0];
    assert.deepEqual([now.title, now.description], ['Rotate the shelf keys', 'The code is on the form.']);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { description: 'The code is in the safe.', reason: 'Moved' }), 201);
  });

  test('a Draft sub-project that moves to Planned receives every live shared item', async () => {
    const draft = await addSub('Programme Cedar', 'draft', 'mem-c@example.org');
    const live = await share('Submit the self-assessment report');
    const gone = await share('Order the old forms');
    ok(await change(f.parent.id, 'remove_shared_item', 'shared_item', gone, { reason: 'No longer needed' }), 201);
    await fanOut();
    assert.deepEqual(await copyIn(draft.id, live), []);

    t.clock.advanceSeconds(60);
    ok(await f.pm.request('POST', `/projects/${draft.id}/transition`, { to: 'planned' }));
    const queued = (await t.pool.query(`SELECT shared_item_id AS item, state FROM shared_item_fanouts WHERE sub_project_id = $1`, [draft.id])).rows;
    assert.deepEqual(queued, [{ item: live, state: 'pending' }]);
    await fanOut();
    const [copy] = await copyIn(draft.id, live);
    assert.equal(copy.assigneeId, null);
    assert.equal(copy.status, 'not_started');
    assert.deepEqual(await copyIn(draft.id, gone), []);
  });

  test('a sub-project created later receives every live shared item at its current common part', async () => {
    const item = await share('Submit the self-assessment report');
    await fanOut();
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Submit the self-assessment report (version 2)', dueOn: '2026-12-04', reason: 'New template' }), 201);
    await fanOut();

    const late = await addSub('Programme Cedar', 'draft', 'mem-c@example.org');
    t.clock.advanceSeconds(60);
    ok(await f.pm.request('POST', `/projects/${late.id}/transition`, { to: 'active', reason: 'Fast start' }));
    await fanOut();
    const [copy] = await copyIn(late.id, item);
    assert.equal(copy.title, 'Submit the self-assessment report (version 2)');
    assert.equal(copy.dueOn, '2026-12-04');
    assert.deepEqual((await historyOf(copy.id)).map((h) => h.kind), ['authorised']);
    const progress = (await items()).find((i) => i.id === item)?.progress;
    assert.deepEqual(progress, { total: 3, applied: 3, pending: 0, refused: [], waiting: [], notApplied: [] });
  });

  test("amending the common part updates every copy except Completed, Cancelled and own-dates ones; each copy's history shows shared_changed", async () => {
    const c = await addSub('Programme Cedar', 'active', 'mem-c@example.org');
    const d = await addSub('Programme Dahlia', 'active', 'mem-d@example.org');
    const item = await share('Submit the self-assessment report', { dueOn: '2026-12-01', description: 'Use the 2026 template.' });
    await fanOut();
    const [copyA] = await copyIn(f.a.id, item);
    const [copyB] = await copyIn(f.b.id, item);
    const [copyC] = await copyIn(c.id, item);
    const [copyD] = await copyIn(d.id, item);
    // A's copy is done; B's is cancelled; C has its own due date (approved in C by the shared Owner).
    ok(await f.pm.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: f.a.memberId }));
    ok(await f.a.member.request('POST', `/records/tasks/${copyA.id}/complete`, { note: 'Sent' }));
    ok(await change(f.b.id, 'cancel_task', 'task', copyB.id, { reason: 'Programme withdrew' }), 201);
    ok(await change(c.id, 'set_own_dates', 'task', copyC.id, { dueOn: '2026-12-20', reason: 'Panel later' }), 201);

    // A change to the common part on a copy is refused: it belongs to the parent.
    refused(await change(d.id, 'amend_task', 'task', copyD.id, { title: 'Changed here', reason: 'x' }), 409, COMMON_PART_ON_PARENT);

    t.clock.advanceSeconds(60);
    const amended = ok(
      await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Submit the final self-assessment', description: '', dueOn: '2026-12-08', reason: 'Panel moved' }),
      201,
    );
    assert.equal(amended.request.status, 'authorised');
    assert.equal(amended.request.requiredApprovals, 1);
    assert.deepEqual(await fanOut(), { applied: 4, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });

    const now = async (sub: string) => (await copyIn(sub, item))[0];
    assert.deepEqual([(await now(f.a.id)).title, (await now(f.a.id)).status], ['Submit the self-assessment report', 'completed']);
    assert.deepEqual([(await now(f.b.id)).title, (await now(f.b.id)).status], ['Submit the self-assessment report', 'cancelled']);
    // Own dates keep their date; the wording still follows the parent.
    assert.deepEqual([(await now(c.id)).title, (await now(c.id)).description, (await now(c.id)).dueOn], ['Submit the final self-assessment', null, '2026-12-20']);
    assert.deepEqual([(await now(d.id)).title, (await now(d.id)).description, (await now(d.id)).dueOn], ['Submit the final self-assessment', null, '2026-12-08']);

    const changedD = (await historyOf(copyD.id)).filter((h) => h.kind === 'shared_changed');
    assert.equal(changedD.length, 1);
    // Which fields the parent changed, and the dates; never the wording or the parent's reason.
    assert.equal(changedD[0].note, 'Changed by the parent project: title, description, due date');
    assert.deepEqual(changedD[0].detail?.fields, ['title', 'description', 'dueOn']);
    assert.deepEqual(changedD[0].detail?.dueOn, { from: '2026-12-01', to: '2026-12-08' });
    assert.equal(changedD[0].detail?.title, undefined);
    assert.ok(!JSON.stringify(changedD[0]).includes('final self-assessment') && !JSON.stringify(changedD[0]).includes('Panel moved'));
    assert.equal(changedD[0].detail?.requestId, amended.request.id);
    const changedC = (await historyOf(copyC.id)).filter((h) => h.kind === 'shared_changed');
    assert.equal(changedC.length, 1);
    assert.equal(changedC[0].detail?.dueOn, undefined);
    assert.deepEqual(changedC[0].detail?.fields, ['title', 'description']);
    for (const done of [copyA.id, copyB.id]) assert.equal((await historyOf(done)).filter((h) => h.kind === 'shared_changed').length, 0);
    // The task page shows the change in the copy's history.
    const page = ok(await f.pm.request('GET', `/records/tasks/${copyD.id}`));
    assert.ok((page.history as Array<{ kind: string }>).some((h) => h.kind === 'shared_changed'));
  });

  test('removing cancels copies not Completed, with the reason', async () => {
    const item = await share('Submit the self-assessment report');
    await fanOut();
    const [copyA] = await copyIn(f.a.id, item);
    const [copyB] = await copyIn(f.b.id, item);
    ok(await f.pm.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: f.a.memberId }));
    ok(await f.a.member.request('POST', `/records/tasks/${copyA.id}/complete`, { note: 'Sent' }));

    // Only the leadership proposes it, with a reason.
    assert.equal((await f.own.request('POST', `/projects/${f.parent.id}/changes`, { kind: 'remove_shared_item', targetKind: 'shared_item', targetId: item, terms: {}, approve: true })).status, 400);
    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'remove_shared_item', 'shared_item', item, { reason: 'The panel dropped this check' }), 201);
    assert.deepEqual(await fanOut(), { applied: 2, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });

    assert.equal((await copyIn(f.a.id, item))[0].status, 'completed');
    const b = (await copyIn(f.b.id, item))[0];
    assert.deepEqual([b.status, b.assigneeId], ['cancelled', null]);
    const cancelled = (await historyOf(copyB.id)).find((h) => h.kind === 'cancelled');
    assert.equal(cancelled?.note, 'The panel dropped this check');
    const view = (await items()).find((i) => i.id === item);
    assert.equal(view?.removed.reason, 'The panel dropped this check');
    // A removed item cannot be changed again, and leaves the common part a Member reads.
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Again', reason: 'x' }), 409, 'This shared item was removed; it cannot be changed.');
    assert.deepEqual(ok(await f.a.member.request('GET', `/projects/${f.parent.id}`)).project.sharedItems, []);
  });

  test('a sub-project missing an Owner is refused, named with its reason, and receives the item when the vacancy clears; no duplicate copy', async () => {
    // B loses its Owner (its copy of the parent's Owner ends), so B is Active without a required role.
    await t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE project_id = $1 AND role = 'owner'`, [f.b.id]);
    const item = await share('Submit the self-assessment report');
    assert.deepEqual(await fanOut(), { applied: 1, refused: 1, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    assert.equal((await copyIn(f.a.id, item)).length, 1);
    assert.deepEqual(await copyIn(f.b.id, item), []);

    // Applied to 1 of 2; B is named, with its reason, for the leadership only.
    const view = (await items()).find((i) => i.id === item);
    assert.deepEqual(view?.progress, {
      total: 2, applied: 1, pending: 0,
      refused: [{ subProjectId: f.b.id, name: f.b.name, reason: REFUSAL_WORDS.missing_accountability }],
      waiting: [], notApplied: [],
    });
    const seenByA = await items(f.a.member);
    assert.deepEqual(seenByA, [{ id: item, title: 'Submit the self-assessment report', description: null, plannedStart: null, dueOn: '2026-12-01', stage: null }]);
    assert.ok(!JSON.stringify(seenByA).includes(f.b.name));
    // Running again changes nothing while the vacancy lasts.
    assert.deepEqual(await fanOut(), { applied: 0, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });

    // The vacancy clears: a Sponsor appointed on the parent reaches B, which tries again and receives the item.
    const sponsor = await seedUser(t.pool, 'sponsor@example.org');
    ok(await f.admin.request('POST', `/projects/${f.parent.id}/members`, { userId: sponsor, role: 'sponsor', startsOn: '2026-11-09' }), 201);
    assert.equal((await t.pool.query(`SELECT state FROM shared_item_fanouts WHERE shared_item_id = $1 AND sub_project_id = $2`, [item, f.b.id])).rows[0].state, 'pending');
    assert.deepEqual(await fanOut(), { applied: 1, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    assert.equal((await copyIn(f.b.id, item)).length, 1);
    assert.deepEqual((await items()).find((i) => i.id === item)?.progress, { total: 2, applied: 2, pending: 0, refused: [], waiting: [], notApplied: [] });

    // A Deferred sub-project refuses a change and takes it when it resumes; never a second copy.
    t.clock.advanceSeconds(60);
    ok(await f.pm.request('POST', `/projects/${f.b.id}/transition`, { to: 'deferred', reason: 'Programme paused' }));
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Submit the final self-assessment', reason: 'Wording' }), 201);
    assert.deepEqual(await fanOut(), { applied: 1, refused: 1, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    assert.deepEqual((await items()).find((i) => i.id === item)?.progress.refused, [{ subProjectId: f.b.id, name: f.b.name, reason: REFUSAL_WORDS.deferred }]);
    t.clock.advanceSeconds(60);
    ok(await f.pm.request('POST', `/projects/${f.b.id}/transition`, { to: 'active', reason: 'Resumed', stage: 'Execution' }));
    assert.deepEqual(await fanOut(), { applied: 1, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    const copies = await copyIn(f.b.id, item);
    assert.equal(copies.length, 1);
    assert.equal(copies[0].title, 'Submit the final self-assessment');
  });

  test('the lead assigns the first assignee without approval; a second change needs amend_task', async () => {
    const item = await share('Submit the self-assessment report');
    await fanOut();
    const [copyA] = await copyIn(f.a.id, item);
    const [copyB] = await copyIn(f.b.id, item);
    // A local Deputy of A, marked as A's lead by the parent's PM.
    const deputyId = await seedUser(t.pool, 'lead-a@example.org');
    const membership = uuidv7();
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'deputy_pm', '2026-11-01')`, [membership, f.a.id, deputyId]);
    ok(await f.pm.request('POST', `/projects/${f.parent.id}/sub-projects/${f.a.id}/lead`, { membershipId: membership }));
    const lead = await t.signIn('lead-a@example.org');

    // A Member cannot; B's people cannot reach A's copy; an Owner is not the lead.
    refused(await f.a.member.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: f.a.memberId }), 403, ONLY_LEAD_ASSIGNS);
    assert.equal((await f.b.member.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: f.b.memberId })).status, 404);
    refused(await f.own.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: f.a.memberId }), 403, ONLY_LEAD_ASSIGNS);
    // Only a person with an Active role here.
    assert.equal((await lead.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: f.b.memberId })).status, 400);

    const given = ok(await lead.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: f.a.memberId }));
    assert.deepEqual(given.task, { id: copyA.id, assignee: { id: f.a.memberId } });
    assert.equal((await copyIn(f.a.id, item))[0].assigneeId, f.a.memberId);
    const assigned = (await historyOf(copyA.id)).find((h) => h.kind === 'assigned');
    assert.deepEqual(assigned?.detail, { assigneeId: { from: null, to: f.a.memberId } });
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM change_requests WHERE target_id = $1`, [copyA.id])).rows[0].n, 0);

    // A second assignment is a change needing approval.
    refused(await lead.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: deputyId }), 409, ALREADY_ASSIGNED);
    const proposed = ok(await lead.request('POST', `/projects/${f.a.id}/changes`, { kind: 'amend_task', targetKind: 'task', targetId: copyA.id, terms: { assigneeId: deputyId, reason: 'Rebalanced' } }), 201);
    assert.equal(proposed.request.status, 'pending');
    assert.equal((await copyIn(f.a.id, item))[0].assigneeId, f.a.memberId);
    ok(await f.own.request('POST', `/changes/${proposed.request.id}/approve`, { version: 1 }));
    assert.equal((await copyIn(f.a.id, item))[0].assigneeId, deputyId);

    // Without a marked lead, the parent's Project Manager leads B and assigns there.
    ok(await f.pm.request('POST', `/records/tasks/${copyB.id}/assign`, { assigneeId: f.b.memberId }));
    assert.equal((await copyIn(f.b.id, item))[0].assigneeId, f.b.memberId);
  });

  test('an unassigned copy cannot be started (409 NOT_ASSIGNED) and shows "Not assigned" in the records list, My tasks, task page, digest and CSV export without error', async () => {
    const item = await share('Submit the self-assessment report', { dueOn: '2026-11-12' });
    await fanOut();
    const [copy] = await copyIn(f.a.id, item);

    refused(await f.a.member.request('POST', `/records/tasks/${copy.id}/start`, {}), 409, NOT_ASSIGNED);
    refused(await f.pm.request('POST', `/records/tasks/${copy.id}/start`, {}), 409, NOT_ASSIGNED);
    refused(await f.pm.request('POST', `/records/tasks/${copy.id}/complete`, { note: 'x' }), 409, NOT_ASSIGNED);

    // Records list: "Not assigned" where the name would be; nothing to do on it but assign, for those who may.
    type View = { id: string; assignee: { id: string | null; displayName: string }; notAssigned: boolean; mayAct: string[]; mayAssign: boolean; awaitingMembership: boolean; sharedItemId: string };
    const listed = (who: Client) => who.request('GET', `/projects/${f.a.id}/records`).then((r) => (ok(r).tasks as View[]).find((x) => x.id === copy.id) as View);
    const byMember = await listed(f.a.member);
    assert.deepEqual(byMember.assignee, { id: null, displayName: 'Not assigned', outside: false, outsideDomain: null });
    assert.deepEqual([byMember.notAssigned, byMember.mayAct, byMember.mayAssign, byMember.awaitingMembership, byMember.sharedItemId], [true, [], false, false, item]);
    assert.equal((await listed(f.pm)).mayAssign, true);

    // Task page.
    const page = ok(await f.a.member.request('GET', `/records/tasks/${copy.id}`));
    assert.equal(page.task.assignee.displayName, 'Not assigned');

    // My tasks and the whole personal dashboard, for the Member and for the leadership.
    for (const who of [f.a.member, f.pm, f.own]) {
      const me = ok(await who.request('GET', '/dashboard/me?showCompleted=1'));
      const mine = Object.values(me.myTasks as Record<string, Array<{ id: string }>>).flat();
      assert.ok(!mine.some((x) => x.id === copy.id));
    }

    // Digest and status-report facts.
    const digest = await buildDigest(t.pool, f.a.id, f.a.memberId, t.clock.now(), 'https://kainow.example.org');
    assert.match(digest.body, /Not assigned\n- Submit the self-assessment report\n {2}Assignee: Not assigned/);
    const facts = await loadReportRecords(t.pool, f.a.id);
    assert.equal(facts.tasks.find((x) => x.id === copy.id)?.assignee, 'Not assigned');

    // CSV export (exports on).
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = true`);
    const csv = await f.pm.raw('GET', `/projects/${f.a.id}/export?kind=tasks`);
    assert.equal(csv.status, 200, csv.text);
    assert.ok(csv.text.includes('Submit the self-assessment report') && csv.text.includes('Not assigned'), csv.text);

    // Reminders and escalations skip it, without failing: the sweep runs past its due date and says nothing about it.
    t.clock.ms = Date.UTC(2026, 10, 13, 1, 0);
    const warnings: string[] = [];
    await new Sweep({ pool: t.appPool, clock: t.clock.now, appUrl: 'https://kainow.example.org', nudge: { nudge: async () => undefined }, log: { warn: (m) => warnings.push(m) } }).run();
    assert.deepEqual(warnings, []);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM notification_triggers WHERE record_id = $1`, [copy.id])).rows[0].n, 0);
  });

  test('own dates survive a parent date change and are listed for review', async () => {
    // Projects may set their own approval count: A needs two, the parent one (the org's).
    await t.pool.query(`UPDATE approval_policy SET projects_may_override = true`);
    await t.pool.query(`UPDATE projects SET required_approvals = 2 WHERE id = $1`, [f.a.id]);
    const sponsor = await seedUser(t.pool, 'sponsor@example.org');
    ok(await f.admin.request('POST', `/projects/${f.parent.id}/members`, { userId: sponsor, role: 'sponsor', startsOn: '2026-11-09' }), 201);
    const sponsorClient = await t.signIn('sponsor@example.org');

    const item = await share('Submit the self-assessment report', { dueOn: '2026-12-01' });
    await fanOut();
    const [copyA] = await copyIn(f.a.id, item);

    // Only a copy has own dates.
    const ordinary = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, authorised_by, authorised_at) VALUES ($1, $2, 0, 'Local work', $3, '2026-12-01', $4, now())`,
      [ordinary, f.a.id, f.a.memberId, f.ids.own],
    );
    refused(await change(f.a.id, 'set_own_dates', 'task', ordinary, { dueOn: '2026-12-15', reason: 'x' }, f.pm), 409, NOT_A_COPY);

    // A's own date follows A's approval policy: two approvals from the shared Owner and Sponsor.
    const asked = ok(await f.pm.request('POST', `/projects/${f.a.id}/changes`, { kind: 'set_own_dates', targetKind: 'task', targetId: copyA.id, terms: { dueOn: '2026-12-15', reason: 'Our panel sits later' } }), 201);
    assert.equal(asked.request.requiredApprovals, 2);
    ok(await f.own.request('POST', `/changes/${asked.request.id}/approve`, { version: 1 }));
    assert.equal((await copyIn(f.a.id, item))[0].ownDates, false);
    ok(await sponsorClient.request('POST', `/changes/${asked.request.id}/approve`, { version: 1 }));
    assert.deepEqual([(await copyIn(f.a.id, item))[0].ownDates, (await copyIn(f.a.id, item))[0].dueOn], [true, '2026-12-15']);
    assert.deepEqual((await items()).find((i) => i.id === item)?.ownDatesReview, []);

    // The parent's date change follows the parent's policy (one approval), skips A's own date and is listed for review.
    t.clock.advanceSeconds(60);
    const moved = ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-12-08', reason: 'Panel moved' }), 201);
    assert.equal(moved.request.requiredApprovals, 1);
    await fanOut();
    assert.equal((await copyIn(f.a.id, item))[0].dueOn, '2026-12-15');
    assert.equal((await copyIn(f.b.id, item))[0].dueOn, '2026-12-08');
    assert.deepEqual((await items()).find((i) => i.id === item)?.ownDatesReview, [
      { subProjectId: f.a.id, name: f.a.name, taskId: copyA.id, plannedStart: null, dueOn: '2026-12-15', parentPlannedStart: null, parentDueOn: '2026-12-08' },
    ]);
    // A child member never reads that list or any sub-project's name.
    const seenByB = JSON.stringify(await items(f.b.member));
    assert.ok(!seenByB.includes(f.a.name) && !seenByB.includes('ownDatesReview'));
  });

  test("a date approved by a deadline review on a copy is the sub-project's own: a later change on the parent keeps it", async () => {
    const item = await share('Submit the self-assessment report', { dueOn: '2026-12-01' });
    await fanOut();
    const [copyA] = await copyIn(f.a.id, item);
    ok(await f.pm.request('POST', `/records/tasks/${copyA.id}/assign`, { assigneeId: f.a.memberId }));

    // A is deferred: its copy waits for a deadline review, which A's Project Manager prepares and the Owner approves.
    t.clock.advanceSeconds(60);
    ok(await f.pm.request('POST', `/projects/${f.a.id}/transition`, { to: 'deferred', reason: 'Programme paused' }));
    assert.equal((await t.pool.query(`SELECT deadline_review_required AS r FROM tasks WHERE id = $1`, [copyA.id])).rows[0].r, true);
    const asked = ok(await f.pm.request('POST', `/projects/${f.a.id}/deadline-review`, { tasks: [{ taskId: copyA.id, dueOn: '2026-12-20' }] }), 201);
    const requestId = (asked.requests as Array<{ taskId: string; requestId: string }>).find((r) => r.taskId === copyA.id)!.requestId;
    t.clock.advanceSeconds(60);
    ok(await f.own.request('POST', `/changes/${requestId}/approve`, { version: 1 }));
    assert.deepEqual([(await copyIn(f.a.id, item))[0].dueOn, (await copyIn(f.a.id, item))[0].ownDates], ['2026-12-20', true]);
    const reviewed = (await historyOf(copyA.id)).find((h) => h.kind === 'deadline_reviewed');
    assert.deepEqual(reviewed?.detail, { dueOn: { from: '2026-12-01', to: '2026-12-20' }, ownDates: { from: false, to: true }, parentDueOn: '2026-12-01', parentPlannedStart: null });
    t.clock.advanceSeconds(60);
    ok(await f.pm.request('POST', `/projects/${f.a.id}/transition`, { to: 'active', reason: 'Resumed', stage: 'Execution' }));

    // The parent changes the wording only: A takes the new title and keeps its approved date; B follows the parent.
    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { title: 'Submit the final self-assessment', reason: 'Wording' }), 201);
    await fanOut();
    const a = (await copyIn(f.a.id, item))[0];
    assert.deepEqual([a.title, a.dueOn], ['Submit the final self-assessment', '2026-12-20']);
    const changed = (await historyOf(copyA.id)).filter((h) => h.kind === 'shared_changed');
    assert.deepEqual(changed.at(-1)?.detail?.fields, ['title']);
    assert.deepEqual((await items()).find((i) => i.id === item)?.ownDatesReview, []);
    // A later change of the parent's date leaves A's date as it is, and is listed for review.
    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-12-08', reason: 'Panel moved' }), 201);
    await fanOut();
    assert.equal((await copyIn(f.a.id, item))[0].dueOn, '2026-12-20');
    assert.equal((await copyIn(f.b.id, item))[0].dueOn, '2026-12-08');
    assert.deepEqual((await items()).find((i) => i.id === item)?.ownDatesReview, [
      { subProjectId: f.a.id, name: f.a.name, taskId: copyA.id, plannedStart: null, dueOn: '2026-12-20', parentPlannedStart: null, parentDueOn: '2026-12-08' },
    ]);
  });

  test('a sub-project refused for a required role that starts later receives the item once that role becomes Active by date', async () => {
    // B's Owner ends; a Sponsor is appointed on the parent from tomorrow, which reaches B: the appointment retries B's
    // refused row at once, and it is refused again, the Sponsor not yet Active.
    await t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE project_id = $1 AND role = 'owner'`, [f.b.id]);
    const item = await share('Submit the self-assessment report');
    assert.deepEqual(await fanOut(), { applied: 1, refused: 1, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    const sponsor = await seedUser(t.pool, 'sponsor@example.org');
    ok(await f.admin.request('POST', `/projects/${f.parent.id}/members`, { userId: sponsor, role: 'sponsor', startsOn: '2026-11-10' }), 201);
    assert.deepEqual(await fanOut(), { applied: 0, refused: 1, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    // The tick's retry by date does nothing while the start date has not come.
    assert.equal(await retryRefusedByDate(t.pool, t.clock.now()), 0);
    assert.deepEqual(await copyIn(f.b.id, item), []);

    // The next day the Sponsor is Active: the tick retries the refused row once, and the copy arrives.
    t.clock.ms = Date.UTC(2026, 10, 10, 1, 0);
    assert.equal(await retryRefusedByDate(t.pool, t.clock.now()), 1);
    assert.equal(await retryRefusedByDate(t.pool, t.clock.now()), 0, 'once, not every minute');
    assert.deepEqual(await fanOut(), { applied: 1, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    assert.equal((await copyIn(f.b.id, item)).length, 1);
    const states = (await t.pool.query(`SELECT state FROM shared_item_fanouts WHERE shared_item_id = $1`, [item])).rows.map((r) => r.state);
    assert.deepEqual(states, ['applied', 'applied']);
  });

  test('the worker tick retries a refused row by date before it sends the outbox', async () => {
    await t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE project_id = $1 AND role = 'owner'`, [f.b.id]);
    const item = await share('Submit the self-assessment report');
    await fanOut();
    const sponsor = await seedUser(t.pool, 'sponsor@example.org');
    ok(await f.admin.request('POST', `/projects/${f.parent.id}/members`, { userId: sponsor, role: 'sponsor', startsOn: '2026-11-10' }), 201);
    await fanOut();
    t.clock.ms = Date.UTC(2026, 10, 10, 1, 0);
    // The tick's handler, as registered: it retries by date, then sends the row as a job.
    const handlers = new Map<string, (jobs: unknown[]) => Promise<void>>();
    const sent: Array<{ name: string; data: unknown }> = [];
    const boss = {
      schedule: async () => undefined,
      work: async (name: string, _o: unknown, h: (jobs: unknown[]) => Promise<void>) => void handlers.set(name, h),
      send: async (name: string, data: unknown) => void sent.push({ name, data }),
    };
    await registerFanOutWorker(boss as never, { pool: t.pool, clock: t.clock.now, secret: FAN_OUT_SECRET, log: () => undefined });
    await handlers.get(QUEUES.sharedItemsOutbox)!([]);
    assert.deepEqual(sent, [{ name: QUEUES.sharedItems, data: { sharedItemId: item } }]);
    assert.equal((await t.pool.query(`SELECT state FROM shared_item_fanouts WHERE shared_item_id = $1 AND sub_project_id = $2`, [item, f.b.id])).rows[0].state, 'pending');
  });

  test('the 501st live shared item is refused (409 TOO_MANY_SHARED_ITEMS)', async () => {
    await t.pool.query(
      `INSERT INTO shared_items (id, parent_id, title, due_on, authorised_by, authorised_at)
       SELECT gen_random_uuid(), $1, 'Item ' || n, '2026-12-01', $2, now() FROM generate_series(1, $3::int) AS n`,
      [f.parent.id, f.ids.own, MAX_SHARED_ITEMS],
    );
    const p = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'One more' }), 201);
    refused(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-12-01' }), 409, TOO_MANY_SHARED_ITEMS);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM shared_items WHERE parent_id = $1`, [f.parent.id])).rows[0].n, MAX_SHARED_ITEMS);
    // A removed item does not count.
    await t.pool.query(`UPDATE shared_items SET removed_at = now(), removed_reason = 'Dropped' WHERE id = (SELECT id FROM shared_items WHERE parent_id = $1 LIMIT 1)`, [f.parent.id]);
    ok(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-12-01' }), 201);
  });

  test('a parent has no tasks of its own: its action becomes a shared item, and every other way to make a task there is refused', async () => {
    const p = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Collect the module outlines' }), 201);
    refused(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-12-01', assigneeId: f.ids.pm }), 400, SHARED_ITEM_NO_ASSIGNEE);
    refused(
      await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-12-01', subtasks: [{ title: 'Part', assigneeId: f.ids.pm, dueOn: '2026-12-01' }] }),
      400,
      SHARED_ITEM_NO_SUBTASKS,
    );
    assert.equal((await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, {})).status, 400);
    refused(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-12-01', stageId: uuidv7() }), 400, "Choose one of the parent project's stages, or none.");
    const stage = (await t.pool.query(`SELECT id FROM project_stages WHERE project_id = $1 AND status = 'active' ORDER BY position LIMIT 1`, [f.parent.id])).rows[0].id;
    const made = ok(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-12-01', stageId: stage }), 201);
    assert.equal(made.record.kind, 'shared_item');
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks WHERE project_id = $1`, [f.parent.id])).rows[0].n, 0);
    assert.equal((await items()).find((i) => i.id === made.record.id)?.stage.id, stage);
    // Authorising again answers with the shared item made (a repeated click).
    const again = ok(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-12-01' }));
    assert.deepEqual(again.record, { kind: 'shared_item', id: made.record.id });

    // A task that somehow sits on the parent gets no subtask.
    const old = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, authorised_by, authorised_at) VALUES ($1, $2, 0, 'Old task', $3, '2026-12-01', $3, now())`,
      [old, f.parent.id, f.ids.pm],
    );
    refused(await change(f.parent.id, 'amend_task', 'task', old, { addSubtask: { title: 'Part', assigneeId: f.ids.pm, dueOn: '2026-12-01' }, reason: 'Split' }), 409, NO_TASKS_ON_PARENT);

    // An AI proposal of an action is not made into a task on a parent either: it becomes a shared item (D144, spec §10),
    // which takes no assignee.
    const records = t.app.get(RecordsService);
    const ctx = await t.app.get(ProjectAccess).load(f.parent.id, { id: f.ids.own, email: 'own@example.org', displayName: 'own', role: 'member', outside: false });
    assert.ok(ctx);
    const c = await t.pool.connect();
    try {
      await c.query('BEGIN');
      await assert.rejects(
        records.createFrom(c, ctx, { itemId: uuidv7() }, { kind: 'action', text: 'From the notes', owner: null }, { dueOn: '2026-12-01', assigneeId: f.ids.pm }, { id: f.ids.own } as never, t.clock.now()),
        (e: { status?: number; message?: string }) => e.status === 400 && e.message === SHARED_ITEM_NO_ASSIGNEE,
      );
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });

  // -------------------------------------------------------------------------------------------------------------
  // The planned start is part of the common part (11a.4, spec §4; plan calls 3 and 4).
  // -------------------------------------------------------------------------------------------------------------

  test('a shared item authorised with a planned start reaches every copy', async () => {
    // The authoriser's planned start stands.
    const item = await share('Submit the self-assessment report', { dueOn: '2026-12-01', plannedStart: '2026-11-20' });
    assert.equal((await t.pool.query(`SELECT to_char(planned_start, 'YYYY-MM-DD') AS s FROM shared_items WHERE id = $1`, [item])).rows[0].s, '2026-11-20');
    await fanOut();
    for (const sub of [f.a.id, f.b.id]) {
      const [copy] = await copyIn(sub, item);
      assert.deepEqual([copy.plannedStart, copy.dueOn], ['2026-11-20', '2026-12-01']);
    }
    assert.equal((await items()).find((i) => i.id === item)?.plannedStart, '2026-11-20');
    // The grid's CSV shows it right before the due date.
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = true`);
    const csv = await f.pm.raw('GET', `/projects/${f.parent.id}/export?kind=grid`);
    assert.equal(csv.status, 200, csv.text);
    assert.ok(csv.text.split('\r\n').includes(`${item},Submit the self-assessment report,,2026-11-20,2026-12-01,${f.a.name},Not started,,0`), csv.text);

    // When the authoriser gives none, the proposer's is used.
    const p = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Book the panel room', plannedStart: '2026-11-18' }), 201);
    // A start after the due date is refused.
    refused(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-11-17' }), 400, START_AFTER_DUE);
    const made = ok(await f.own.request('POST', `/proposals/${p.proposal.id}/authorise`, { dueOn: '2026-11-30' }), 201);
    await fanOut();
    assert.equal((await copyIn(f.a.id, made.record.id))[0].plannedStart, '2026-11-18');

    // A shared item has no "starts after" links on the parent: there are no tasks there to start after.
    const q = ok(await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Collect the module outlines' }), 201);
    refused(await f.own.request('POST', `/proposals/${q.proposal.id}/authorise`, { dueOn: '2026-12-01', startsAfter: [uuidv7()] }), 400, START_LINKS_ON_PARENT);
    // None given is fine, and so is no start.
    const plain = ok(await f.own.request('POST', `/proposals/${q.proposal.id}/authorise`, { dueOn: '2026-12-01', startsAfter: [] }), 201);
    await fanOut();
    assert.equal((await copyIn(f.a.id, plain.record.id))[0].plannedStart, null);
  });

  test("moving the parent's start and due date reaches copies without own dates and skips own-dates copies; no CHECK failure", async () => {
    const item = await share('Submit the self-assessment report', { dueOn: '2026-12-01', plannedStart: '2026-11-20' });
    await fanOut();
    const [copyA] = await copyIn(f.a.id, item);
    const [copyB] = await copyIn(f.b.id, item);
    // A has its own due date; it keeps the start it had, which is not after it.
    ok(await change(f.a.id, 'set_own_dates', 'task', copyA.id, { dueOn: '2026-11-25', reason: 'Our panel sits earlier' }), 201);
    assert.deepEqual([(await copyIn(f.a.id, item))[0].plannedStart, (await copyIn(f.a.id, item))[0].dueOn], ['2026-11-20', '2026-11-25']);

    // The parent's start may not go after its due date, nor its due date before its start, unless both move.
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { plannedStart: '2026-12-05', reason: 'Later' }), 400, START_AFTER_DUE);
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { dueOn: '2026-11-19', reason: 'Earlier' }), 400, START_AFTER_DUE);
    // Giving the same start is no change.
    refused(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { plannedStart: '2026-11-20', reason: 'Same' }), 409, NOTHING_CHANGED_SHARED);
    assert.match(NOTHING_CHANGED_SHARED, /the planned start/);

    // Both move past the old due date at once: the start is after the copy's old due date, so the copy takes both in
    // one statement or the CHECK would fail.
    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { plannedStart: '2026-12-05', dueOn: '2026-12-10', reason: 'Panel moved' }), 201);
    assert.deepEqual(await fanOut(), { applied: 2, refused: 0, waiting: 0, not_applied: 0, skipped: 0, failed: 0 });
    assert.deepEqual([(await copyIn(f.b.id, item))[0].plannedStart, (await copyIn(f.b.id, item))[0].dueOn], ['2026-12-05', '2026-12-10']);
    // Own dates keep both.
    assert.deepEqual([(await copyIn(f.a.id, item))[0].plannedStart, (await copyIn(f.a.id, item))[0].dueOn], ['2026-11-20', '2026-11-25']);

    // B's history names the planned start with its from and to, as the due date.
    const changedB = (await historyOf(copyB.id)).filter((h) => h.kind === 'shared_changed');
    assert.equal(changedB.at(-1)?.note, 'Changed by the parent project: planned start, due date');
    assert.deepEqual(changedB.at(-1)?.detail?.fields, ['plannedStart', 'dueOn']);
    assert.deepEqual(changedB.at(-1)?.detail?.plannedStart, { from: '2026-11-20', to: '2026-12-05' });
    assert.deepEqual(changedB.at(-1)?.detail?.dueOn, { from: '2026-12-01', to: '2026-12-10' });
    assert.equal((await historyOf(copyA.id)).filter((h) => h.kind === 'shared_changed').length, 0);

    // The parent lists A for review, its start next to the parent's.
    const listed = (await items()).find((i) => i.id === item);
    assert.equal(listed?.plannedStart, '2026-12-05');
    assert.deepEqual(listed?.ownDatesReview, [
      { subProjectId: f.a.id, name: f.a.name, taskId: copyA.id, plannedStart: '2026-11-20', dueOn: '2026-11-25', parentPlannedStart: '2026-12-05', parentDueOn: '2026-12-10' },
    ]);

    // A change of the parent's start alone also reaches B.
    t.clock.advanceSeconds(60);
    ok(await change(f.parent.id, 'amend_shared_item', 'shared_item', item, { plannedStart: null, reason: 'No fixed start' }), 201);
    await fanOut();
    assert.equal((await copyIn(f.b.id, item))[0].plannedStart, null);
    assert.equal((await historyOf(copyB.id)).filter((h) => h.kind === 'shared_changed').at(-1)?.note, 'Changed by the parent project: planned start');
  });

  test("set_own_dates with an earlier due than the copy's start clears the start and records it", async () => {
    const item = await share('Submit the self-assessment report', { dueOn: '2026-12-01', plannedStart: '2026-11-20' });
    await fanOut();
    const [copyA] = await copyIn(f.a.id, item);
    const [copyB] = await copyIn(f.b.id, item);

    // Only the due date, earlier than the start: the start is cleared (plan call 4), and the history says so.
    ok(await change(f.a.id, 'set_own_dates', 'task', copyA.id, { dueOn: '2026-11-15', reason: 'Our panel sits earlier' }), 201);
    const a = (await copyIn(f.a.id, item))[0];
    assert.deepEqual([a.plannedStart, a.dueOn, a.ownDates], [null, '2026-11-15', true]);
    const set = (await historyOf(copyA.id)).filter((h) => h.kind === 'amended').at(-1);
    assert.deepEqual(set?.detail, {
      dueOn: { from: '2026-12-01', to: '2026-11-15' },
      plannedStart: { from: '2026-11-20', to: null },
      ownDates: { from: false, to: true },
      parentDueOn: '2026-12-01',
      parentPlannedStart: '2026-11-20',
    });
    // Not changed by the parent since: nothing to review.
    assert.deepEqual((await items()).find((i) => i.id === item)?.ownDatesReview, []);

    // A start and a due date together; a start after the due date is refused.
    refused(await change(f.b.id, 'set_own_dates', 'task', copyB.id, { dueOn: '2026-12-15', plannedStart: '2026-12-16', reason: 'Later' }), 400, START_AFTER_DUE);
    ok(await change(f.b.id, 'set_own_dates', 'task', copyB.id, { dueOn: '2026-12-15', plannedStart: '2026-12-08', reason: 'Our panel sits later' }), 201);
    const b = (await copyIn(f.b.id, item))[0];
    assert.deepEqual([b.plannedStart, b.dueOn, b.ownDates], ['2026-12-08', '2026-12-15', true]);
    const setB = (await historyOf(copyB.id)).filter((h) => h.kind === 'amended').at(-1);
    assert.deepEqual(setB?.detail?.plannedStart, { from: '2026-11-20', to: '2026-12-08' });
    // Only the start changes: the same due date is fine then.
    ok(await change(f.b.id, 'set_own_dates', 'task', copyB.id, { dueOn: '2026-12-15', plannedStart: '2026-12-01', reason: 'Start sooner' }), 201);
    assert.equal((await copyIn(f.b.id, item))[0].plannedStart, '2026-12-01');
    // Neither changes: refused as before.
    assert.equal((await change(f.b.id, 'set_own_dates', 'task', copyB.id, { dueOn: '2026-12-15', reason: 'Same' })).status, 409);
  });

  test('a sub-project Member reads the planned start in the common part', async () => {
    const item = await share('Submit the self-assessment report', { dueOn: '2026-12-01', plannedStart: '2026-11-20' });
    const seen = (await items(f.b.member)).find((i) => i.id === item);
    assert.deepEqual(seen, { id: item, title: 'Submit the self-assessment report', description: null, plannedStart: '2026-11-20', dueOn: '2026-12-01', stage: null });
    const parent = ok(await f.b.member.request('GET', `/projects/${f.parent.id}`));
    assert.equal((parent.project.sharedItems as Array<Record<string, unknown>>).find((i) => i.id === item)?.plannedStart, '2026-11-20');
  });
});
