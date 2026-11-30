import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { AnalysisRunner } from '../analysis/analysis-runner';
import { insertRun } from '../analysis/runs';
import { NOTHING_NEW } from '../analysis/analysis.service';
import { loadThreadFacts } from '../analysis/facts';
import { AssistRunner } from '../assist/assist-runner';
import { SOME_CANNOT_READ } from '../assist/questions.service';
import { findMaterial, readableMaterial } from '../assist/material';
import { uuidv7 } from '../common/uuid7';
import type { JsonSchemaModel, ModelClient, ModelRequest, ModelResult } from '../extraction/model';
import { ExtractionRunner } from '../extraction/runner';
import { ProjectAccess } from '../projects/access.service';
import { runFanOuts } from '../shared-items/fan-out';
import { MVP_SPEND_SETTINGS } from '../spend/mvp-settings';
import { SpendService } from '../spend/spend.service';
import { SpendSettingsService } from '../spend/spend.settings';
import { aiDeps, aiReady, byAttempt } from '../testing/ai-runners';
import { SKIP_NO_DB } from '../testing/db';
import { testEnv } from '../testing/fakes';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedUser } from '../testing/projects';
import { type SiblingFamily, seedSiblings } from '../testing/sub-projects';

/**
 * The announcements space on a parent (D144, spec §10). Everyone reads the leadership's posts: the shared leadership and
 * every active Member of every open sub-project. Only the leadership starts threads. A Member's reply is seen by the
 * leadership and by the Members of the replier's own sub-project only: no other sub-project meets it, its author, or
 * that it exists, on any read path (thread, counts, search, AI material).
 */

/** In A's reply only. */
const A_MARK = 'quillonbrae';
/** In B's reply only. */
const B_MARK = 'tamarisknook';
const POST = 'The accreditation panel visits on 3 December.';

const text = (x: unknown) => JSON.stringify(x).toLowerCase();

interface Message {
  id: string;
  no: number;
  text: string | null;
  author: { id: string; displayName: string };
  subProject: { id: string; name: string } | null;
}
interface ListItem {
  id: string;
  kind: string;
  messageCount: number | null;
  lastActivityAt: string;
}

/** Proposes one action from the announcement, and keeps what it was sent. */
class ExtractModel implements ModelClient {
  calls: ModelRequest[] = [];
  async extract(req: ModelRequest): Promise<ModelResult> {
    this.calls.push(req);
    return {
      meetingDate: null,
      items: [{ kind: 'action', text: 'Submit the self-assessment report', owner: null, due: '2026-12-01', due_event: null, alternatives: [], source_quote: 'The accreditation panel visits' }],
      usage: { inputTokens: 2_000, cachedInputTokens: 0, outputTokens: 300 },
    };
  }
}

/** Answers citing one marker. */
class AnswerModel implements JsonSchemaModel {
  constructor(private readonly marker: string) {}
  async callJson(): Promise<{ content: unknown; usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number } }> {
    return {
      content: JSON.stringify({ answer_markdown: `The room is booked [${this.marker}].`, not_found: false, cited: [this.marker] }),
      usage: { inputTokens: 2_000, cachedInputTokens: 0, outputTokens: 300 },
    };
  }
}

interface SearchHit {
  kind: string;
  id: string;
  snippet: string;
  href: string;
}
/** Every hit of a search, from every project. */
const hitsOf = (body: { projects: Array<{ results: SearchHit[] }> }): SearchHit[] => body.projects.flatMap((p) => p.results);

describe('announcements space on a parent (D144)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let f: SiblingFamily;
  let thread: string;
  let leadPost: string;

  const start = (c: Client, body: Record<string, unknown> = { kind: 'discussion', title: 'Accreditation visit' }) =>
    c.request('POST', `/projects/${f.parent.id}/threads`, body);
  const reply = async (c: Client, body: string, replyToId?: string) => {
    t.clock.advanceSeconds(30);
    const r = await c.request('POST', `/threads/${thread}/messages`, { body, replyToId });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body as Message;
  };
  const view = async (c: Client) => {
    const r = await c.request('GET', `/threads/${thread}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as { messages: Message[]; canPost: boolean; audience: { mode: string } };
  };
  const listed = async (c: Client) => {
    const r = await c.request('GET', `/projects/${f.parent.id}/discussion`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (r.body.items as ListItem[]).find((i) => i.id === thread) as ListItem;
  };
  const ctxOf = async (projectId: string, userId: string) =>
    (await t.app.get(ProjectAccess).load(projectId, { id: userId, email: 'x@example.org', displayName: 'x', role: 'member', outside: false }))!;
  const material = async (projectId: string, userId: string, words: string[]) =>
    text((await findMaterial(t.pool, { kind: 'personal', ctx: await ctxOf(projectId, userId) }, words)).map((m) => m.text));

  beforeEach(async () => {
    t = await startTestApp(undefined, { assistQueue: { enqueue: async () => undefined } });
    f = await seedSiblings(t);
    const started = await start(f.pm);
    assert.equal(started.status, 201, JSON.stringify(started.body));
    thread = started.body.id;
    leadPost = (await reply(f.pm, POST)).id;
  });
  afterEach(async () => {
    await t?.close();
  });

  test("a Member of A reads the leadership's post and replies", async () => {
    const item = await listed(f.a.member);
    assert.ok(item, 'the announcement is listed for a Member of A');
    const before = await view(f.a.member);
    assert.equal(before.audience.mode, 'parent_wide');
    assert.deepEqual(before.messages.map((m) => m.text), [POST]);
    assert.equal(before.canPost, true);

    const mine = await reply(f.a.member, 'We will be ready.', leadPost);
    assert.equal(mine.text, 'We will be ready.');
    assert.equal(mine.subProject, null, 'no label for anyone but the leadership');
    const stored = (await t.pool.query(`SELECT reply_scope_project_id AS scope FROM discussion_messages WHERE id = $1`, [mine.id])).rows[0];
    assert.equal(stored.scope, f.a.id, "the reply stays within the replier's sub-project");
    assert.deepEqual((await view(f.a.member)).messages.map((m) => m.text), [POST, 'We will be ready.']);
    // A Member edits their own reply as anywhere else.
    const edited = await f.a.member.request('PUT', `/messages/${mine.id}`, { body: 'We will be ready on the day.', basedOnVersion: 1 });
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
  });

  test("a Member of B never sees A's reply, its author or its existence (thread reply count included)", async () => {
    const bBefore = await listed(f.b.member);
    const a = await reply(f.a.member, `The ${A_MARK} room is booked.`, leadPost);
    // The leadership answers A's reply: the answer stays within A as well.
    const answer = await reply(f.pm, 'Thank you, noted.', a.id);
    assert.equal((await t.pool.query(`SELECT reply_scope_project_id AS s FROM discussion_messages WHERE id = $1`, [answer.id])).rows[0].s, f.a.id);

    const seen = await view(f.b.member);
    assert.deepEqual(seen.messages.map((m) => m.id), [leadPost]);
    const all = text(seen);
    for (const word of [A_MARK, 'mem-a', 'thank you', 'aster', f.a.id, a.id, answer.id]) assert.ok(!all.includes(word.toLowerCase()), `B's Member met ${word}`);
    // The list: the same count and last activity as before A replied.
    const bAfter = await listed(f.b.member);
    assert.deepEqual([bAfter.messageCount, bAfter.lastActivityAt], [1, bBefore.lastActivityAt]);
    assert.equal((await listed(f.pm)).messageCount, 3);
    assert.equal((await listed(f.a.member)).messageCount, 3);
    // Paging past the last message B may see shows nothing more.
    assert.deepEqual((await f.b.member.request('GET', `/threads/${thread}?afterNo=1`)).body.messages, []);

    // Every address of A's reply is not found for B's Member, the same as a message that does not exist.
    const missing = uuidv7();
    for (const id of [a.id, missing]) {
      assert.equal((await f.b.member.request('GET', `/messages/${id}/versions`)).status, 404);
      assert.equal((await f.b.member.request('PUT', `/messages/${id}`, { body: 'x', basedOnVersion: 1 })).status, 404);
      assert.equal((await f.b.member.request('POST', `/messages/${id}/delete`, { reason: 'x' })).status, 404);
    }
    const toA = await f.b.member.request('POST', `/threads/${thread}/messages`, { body: 'Me too.', replyToId: a.id });
    const toNothing = await f.b.member.request('POST', `/threads/${thread}/messages`, { body: 'Me too.', replyToId: missing });
    assert.deepEqual([toA.status, toA.body.message], [toNothing.status, toNothing.body.message]);
    assert.equal(toA.status, 400);
  });

  test('the leadership sees every reply, labelled with the sub-project', async () => {
    const a = await reply(f.a.member, `The ${A_MARK} room is booked.`, leadPost);
    const b = await reply(f.b.member, `The ${B_MARK} hall is booked.`, leadPost);
    for (const lead of [f.pm, f.own]) {
      const seen = await view(lead);
      assert.deepEqual(
        seen.messages.map((m) => [m.id, m.subProject]),
        [
          [leadPost, null],
          [a.id, { id: f.a.id, name: f.a.name }],
          [b.id, { id: f.b.id, name: f.b.name }],
        ],
      );
      assert.equal((await listed(lead)).messageCount, 3);
    }
    // Each Member sees their own sub-project's reply, unlabelled, and never the other's.
    const forA = await view(f.a.member);
    assert.deepEqual(forA.messages.map((m) => [m.id, m.subProject]), [[leadPost, null], [a.id, null]]);
    assert.ok(!text(forA).includes(B_MARK) && !text(forA).includes('birch'));
    const forB = await view(f.b.member);
    assert.deepEqual(forB.messages.map((m) => m.id), [leadPost, b.id]);
  });

  test('a child member cannot start a thread (403)', async () => {
    const r = await start(f.a.member);
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(r.body.message, 'Only the Project Manager, a Deputy, the Owner or a Sponsor of the parent project can start an announcement, and not while it is Deferred or Closed.');
    assert.equal((await start(f.outsider)).status, 404);
    // The leadership starts announcements, never a meeting, on a parent.
    assert.equal((await start(f.own, { kind: 'discussion', title: 'Panel members' })).status, 201);
    assert.equal((await start(f.pm, { kind: 'meeting', title: 'Weekly check-in' })).status, 400);
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM discussion_threads WHERE project_id = $1`, [f.parent.id])).rows[0].n, 2);
  });

  test("search and AI answers on B never return A's reply", async () => {
    // The parent's own notes are never a sub-project Member's to find, in search or AI material.
    const noteR = await f.pm.request('POST', `/projects/${f.parent.id}/notes`, { title: 'Panel logistics', text: 'The booked rooms list is kept by the registry.' });
    assert.equal(noteR.status, 201, JSON.stringify(noteR.body));
    const a = await reply(f.a.member, `The ${A_MARK} room is booked.`, leadPost);
    await reply(f.b.member, `The ${B_MARK} hall is booked.`, leadPost);
    // The leadership finds both (so absence below means something).
    const lead = text((await f.pm.request('GET', `/search?q=booked`)).body);
    assert.ok(lead.includes(A_MARK) && lead.includes(B_MARK), lead);
    const leadAi = await material(f.parent.id, f.ids.pm, [A_MARK, B_MARK]);
    assert.ok(leadAi.includes(A_MARK) && leadAi.includes(B_MARK), leadAi);

    // A's Member reaches the space through search: the leadership's post and A's own reply, never B's, nothing else of the parent.
    const forA = hitsOf((await f.a.member.request('GET', `/search?q=booked`)).body);
    assert.ok(forA.some((h) => h.id === a.id), JSON.stringify(forA));
    assert.ok(!text(forA).includes(B_MARK) && !text(forA).includes('registry'), JSON.stringify(forA));
    assert.ok(hitsOf((await f.a.member.request('GET', `/search?q=panel`)).body).some((h) => h.id === leadPost), 'A finds the post');
    // B's Member finds the leadership's post, B's own reply, and never A's; every hit on the parent is a message.
    for (const q of [A_MARK, 'booked', 'panel', 'accreditation', `${A_MARK}&project=${f.parent.id}`]) {
      const r = await f.b.member.request('GET', `/search?q=${q}`);
      assert.equal(r.status, 200);
      assert.ok(!text(r.body).includes(A_MARK) && !text(r.body).includes('registry'), `${q}: ${text(r.body)}`);
      const parent = (r.body.projects as Array<{ id: string; results: SearchHit[] }>).find((p) => p.id === f.parent.id);
      assert.ok(!parent || parent.results.every((h) => h.kind === 'message'), `${q}: ${JSON.stringify(parent)}`);
    }
    assert.ok(hitsOf((await f.b.member.request('GET', `/search?q=panel`)).body).some((h) => h.id === leadPost), 'B finds the post');
    assert.ok(text((await f.b.member.request('GET', `/search?q=booked`)).body).includes(B_MARK), "B finds B's own reply");

    // AI material on the parent: the same walls, so the filter is reached.
    const aiA = await material(f.parent.id, f.a.memberId, [A_MARK, B_MARK, 'panel', 'booked']);
    assert.ok(aiA.includes(A_MARK) && aiA.includes('accreditation panel') && !aiA.includes(B_MARK) && !aiA.includes('registry'), aiA);
    const aiB = await material(f.parent.id, f.b.memberId, [A_MARK, B_MARK, 'panel', 'booked']);
    assert.ok(aiB.includes(B_MARK) && aiB.includes('accreditation panel') && !aiB.includes(A_MARK) && !aiB.includes('registry'), aiB);
    assert.ok(!(await material(f.b.id, f.b.memberId, [A_MARK, 'booked'])).includes(A_MARK));
    // The recheck of what a request used follows the same walls.
    const used = await findMaterial(t.pool, { kind: 'personal', ctx: await ctxOf(f.parent.id, f.ids.pm) }, [A_MARK]);
    const fromA = used.filter((m) => m.text.toLowerCase().includes(A_MARK));
    assert.ok(fromA.length > 0);
    assert.deepEqual(await readableMaterial(t.pool, { kind: 'personal', ctx: await ctxOf(f.parent.id, f.a.memberId) }, fromA), fromA.map(() => true));
    assert.deepEqual(await readableMaterial(t.pool, { kind: 'personal', ctx: await ctxOf(f.parent.id, f.b.memberId) }, fromA), fromA.map(() => false));
    // An AI answer shared into the thread is read by its whole audience: no reply is material for it.
    const audienceId = (await t.pool.query(`SELECT audience_id FROM discussion_threads WHERE id = $1`, [thread])).rows[0].audience_id;
    const threadScope = await findMaterial(t.pool, { kind: 'thread', ctx: await ctxOf(f.parent.id, f.ids.pm), threadAudienceId: audienceId }, [A_MARK, B_MARK, 'accreditation']);
    assert.ok(text(threadScope.map((m) => m.text)).includes('accreditation'), 'the post itself is material');
    assert.ok(!text(threadScope.map((m) => m.text)).includes(A_MARK) && !text(threadScope.map((m) => m.text)).includes(B_MARK));
  });

  test('each reader sees the messages numbered with no gap, in the thread, its paging, links and AI locations', async () => {
    const a = await reply(f.a.member, `The ${A_MARK} room is booked.`, leadPost); // 2 overall
    const b = await reply(f.b.member, `The ${B_MARK} hall is booked.`, leadPost); // 3
    const answer = await reply(f.pm, 'Thank you, noted.', a.id); // 4, stays within A
    const later = await reply(f.pm, 'The panel arrives at nine.'); // 5
    const nos = async (c: Client) => (await view(c)).messages.map((m) => [m.id, m.no]);
    assert.deepEqual(await nos(f.pm), [[leadPost, 1], [a.id, 2], [b.id, 3], [answer.id, 4], [later.id, 5]]);
    assert.deepEqual(await nos(f.a.member), [[leadPost, 1], [a.id, 2], [answer.id, 3], [later.id, 4]]);
    assert.deepEqual(await nos(f.b.member), [[leadPost, 1], [b.id, 2], [later.id, 3]]);
    // The quote of a reply carries the reader's number; the message just posted, too.
    const forA = (await view(f.a.member)).messages.find((m) => m.id === answer.id) as Message & { replyTo: { no: number } };
    assert.equal(forA.replyTo.no, 2);
    const mine = await reply(f.b.member, 'We will be there.');
    assert.equal(mine.no, 4, "B's next message follows B's own numbering");
    // Paging by the reader's own numbers.
    const page = await f.b.member.request('GET', `/threads/${thread}?afterNo=2`);
    assert.deepEqual((page.body.messages as Message[]).map((m) => [m.id, m.no]), [[later.id, 3], [mine.id, 4]]);
    // Search links point at the reader's number.
    const hit = hitsOf((await f.b.member.request('GET', `/search?q=nine`)).body).find((h) => h.id === later.id);
    assert.ok(hit?.href.endsWith('?m=3'), JSON.stringify(hit));
    assert.ok(hitsOf((await f.pm.request('GET', `/search?q=nine`)).body).find((h) => h.id === later.id)?.href.endsWith('?m=5'));
    // AI material names no message number in the space, and its links carry the reader's number.
    const items = await findMaterial(t.pool, { kind: 'personal', ctx: await ctxOf(f.parent.id, f.b.memberId) }, ['nine']);
    assert.ok(items.length > 0 && items.every((m) => !m.location.includes('#')), JSON.stringify(items));
    assert.ok(items.some((m) => m.href.endsWith('?m=3')), JSON.stringify(items));
  });

  test("a leadership answer citing A's reply is not shared into the space, and B's Member never meets it", async () => {
    await aiReady(t.pool, f.parent.id);
    await new SpendSettingsService(t.pool, t.clock.now).apply(MVP_SPEND_SETTINGS, f.ids.admin);
    await reply(f.a.member, `The ${A_MARK} room is booked.`, leadPost);
    const asked = await f.pm.request('POST', `/projects/${f.parent.id}/questions`, { question: `Which ${A_MARK} room is booked?` });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    const cited = (asked.body.sources as Array<{ marker: string; location: string | null }>)[0];
    assert.ok(cited, JSON.stringify(asked.body));
    const runner = byAttempt(t.pool, 'ai_requests', new AssistRunner({ pool: t.pool, spend: new SpendService(t.pool, t.clock.now), ...aiDeps(new AnswerModel(cited.marker)), clock: t.clock.now }));
    assert.equal(await runner.process(asked.body.id, 1, false), 'succeeded');
    const shared = await f.pm.request('POST', `/questions/${asked.body.id}/share`, { threadId: thread });
    assert.deepEqual([shared.status, shared.body.message], [409, SOME_CANNOT_READ]);
    // Even shared by hand, B's Member never meets it: the answer is not shown to them.
    await t.pool.query(`UPDATE ai_answers SET visibility = 'shared', shared_thread_id = $2, shared_by = $3, shared_at = now() WHERE request_id = $1`, [asked.body.id, thread, f.ids.pm]);
    const seen = await view(f.b.member);
    assert.ok(!text(seen).includes(A_MARK), text(seen));
    assert.equal((await f.b.member.request('GET', `/questions/${asked.body.id}`)).status, 404);
    // The leadership still reads it in the thread.
    assert.ok(text(await view(f.pm)).includes(A_MARK));
  });

  test("a parent grant holder who is a Member of A sees A's replies through A only; the grant does not widen them", async () => {
    const auditorId = await seedUser(t.pool, 'auditor@example.org');
    await t.pool.query(
      `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision, decided_by, decided_at)
       VALUES ($1, $2, $3, 'audit', 'Annual audit', 'Everything', '2026-11-01', '2026-11-30', $4, now(), 'approved', $5, now())`,
      [uuidv7(), f.parent.id, auditorId, f.ids.own, f.ids.admin],
    );
    const auditor = await t.signIn('auditor@example.org');
    const a = await reply(f.a.member, `The ${A_MARK} room is booked.`, leadPost);
    const b = await reply(f.b.member, `The ${B_MARK} hall is booked.`, leadPost);

    // With the grant alone: the leadership's post, no reply.
    const grantOnly = await view(auditor);
    assert.deepEqual(grantOnly.messages.map((m) => m.id), [leadPost]);
    assert.equal((await listed(auditor)).messageCount, 1);

    // Also a Member of A: A's replies, never B's, and no label.
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), f.a.id, auditorId]);
    const both = await view(auditor);
    assert.deepEqual(both.messages.map((m) => [m.id, m.subProject]), [[leadPost, null], [a.id, null]]);
    assert.ok(!text(both).includes(B_MARK) && !text(both).includes(b.id));
    assert.equal((await listed(auditor)).messageCount, 2);
    const found = text((await auditor.request('GET', `/search?q=booked`)).body);
    assert.ok(found.includes(A_MARK) && !found.includes(B_MARK), found);
    const ai = await material(f.parent.id, auditorId, [A_MARK, B_MARK]);
    assert.ok(ai.includes(A_MARK) && !ai.includes(B_MARK), ai);
    assert.equal((await auditor.request('GET', `/messages/${b.id}/versions`)).status, 404);
  });

  test("a Deferred or Closed sub-project's Members stop reading the space; the leadership keeps their earlier replies", async () => {
    const a = await reply(f.a.member, `The ${A_MARK} room is booked.`, leadPost);
    for (const status of ['deferred', 'closed']) {
      await t.pool.query(`UPDATE projects SET status = $2, closure_outcome = CASE WHEN $2 = 'closed' THEN 'delivered' END WHERE id = $1`, [f.a.id, status]);
      assert.equal((await f.a.member.request('GET', `/threads/${thread}`)).status, 404, status);
      assert.equal((await f.a.member.request('POST', `/threads/${thread}/messages`, { body: 'Still here?' })).status, 404, status);
      const items = (await f.a.member.request('GET', `/projects/${f.parent.id}/discussion`)).body.items as ListItem[] | undefined;
      assert.ok(!items?.some((i) => i.id === thread), status);
      assert.ok((await view(f.pm)).messages.some((m) => m.id === a.id), `the leadership still reads A's reply (${status})`);
    }
  });

  test("AI analysis of the parent's space proposes shared items, never sub-project tasks", async () => {
    await aiReady(t.pool, f.parent.id);
    await new SpendSettingsService(t.pool, t.clock.now).apply(MVP_SPEND_SETTINGS, f.ids.admin);
    await reply(f.a.member, `The ${A_MARK} room is booked.`, leadPost);
    const run = await insertRun(t.pool, { threadId: thread, kind: 'proposals', trigger: 'button', requestedBy: f.ids.pm, coversFromNo: 1, coversThroughNo: null, at: t.clock.now() });
    const model = new ExtractModel();
    const extraction = new ExtractionRunner({ pool: t.pool, spend: new SpendService(t.pool, t.clock.now), ...aiDeps(model), clock: t.clock.now });
    assert.equal(await byAttempt(t.pool, 'analysis_runs', new AnalysisRunner({ pool: t.pool, clock: t.clock.now, extraction })).process(run, 1, false), 'succeeded');
    // The space's source is what all its readers read: the leadership's post, never a sub-project's reply.
    assert.equal(model.calls.length, 1);
    assert.ok(model.calls[0].user.includes('accreditation panel'), model.calls[0].user);
    assert.ok(!model.calls[0].user.includes(A_MARK), 'a reply is never sent with the space');

    // The cursor passes A's reply, which was never sent: it waits for no analysis, and the Analyse button offers none.
    assert.equal((await t.pool.query(`SELECT covers_through_no AS n FROM analysis_runs WHERE id = $1`, [run])).rows[0].n, 2);
    await reply(f.b.member, `The ${B_MARK} hall is booked.`, leadPost);
    const [facts] = await loadThreadFacts(t.pool, t.clock.now(), thread);
    assert.equal(facts.facts.unanalysedCount, 0, 'a reply that stays within a sub-project never starts an analysis');
    t.clock.advanceMinutes(30);
    assert.equal((await loadThreadFacts(t.pool, t.clock.now())).some((x) => x.threadId === thread), false, 'no automatic run is due');
    const button = await f.pm.request('POST', `/threads/${thread}/analyse`, {});
    assert.deepEqual([button.status, button.body.message], [409, NOTHING_NEW]);

    const runId = (await t.pool.query(`SELECT extraction_run_id AS id FROM analysis_runs WHERE id = $1`, [run])).rows[0].id as string;
    const row = (await t.pool.query(`SELECT id, source_version_id AS "versionId" FROM extraction_items WHERE run_id = $1`, [runId])).rows[0];
    const item = row.id as string;
    const terms = { sourceVersionId: row.versionId, dueOn: '2026-12-01' };
    const done = await f.own.request('POST', `/extractions/${runId}/items/${item}/authorise`, terms);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.equal(done.body.record.kind, 'shared_item');
    const shared = (await t.pool.query(`SELECT parent_id AS "parentId", origin_item_id AS "itemId", title FROM shared_items WHERE id = $1`, [done.body.record.id])).rows[0];
    assert.deepEqual(shared, { parentId: f.parent.id, itemId: item, title: 'Submit the self-assessment report' });
    // Authorising again answers with the same item.
    const again = await f.own.request('POST', `/extractions/${runId}/items/${item}/authorise`, terms);
    assert.deepEqual([again.status, again.body.record], [200, done.body.record]);
    const review = await f.pm.request('GET', `/extractions/${runId}`);
    assert.deepEqual(review.body.items[0].record, done.body.record);

    // No task anywhere made from the proposal; each sub-project gets the shared item's copy through the fan-out.
    assert.equal((await t.pool.query(`SELECT count(*)::int AS n FROM tasks WHERE origin_item_id = $1 OR project_id = $2`, [item, f.parent.id])).rows[0].n, 0);
    await runFanOuts({ pool: t.pool, clock: t.clock.now, secret: testEnv('').AUTH_SECRET as string });
    const copies = (await t.pool.query(`SELECT project_id AS p FROM tasks WHERE shared_item_id = $1 ORDER BY project_id`, [done.body.record.id])).rows.map((r) => r.p);
    assert.deepEqual(copies, [f.a.id, f.b.id].sort());
  });
});
