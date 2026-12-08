import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from '../common/uuid7';
import { stillRelevant } from '../email/relevance';
import { mailDue } from '../notifications/mailing';
import { SKIP_NO_DB } from '../testing/db';
import { type Client, type TestApp, startTestApp } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { type SiblingFamily, seedSiblings } from '../testing/sub-projects';

const tok = (name: string, id: string) => `@[${name}](person:${id})`;
const CANT_SEE = (name: string) => `${name} can't see this thread. Add them to its audience first, or remove the mention.`;

describe('@mentions (D164)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  const ids: Record<string, string> = {};
  let project: string;
  let pm: Client;
  let ada: Client;
  let ben: Client;
  let jane: Client;

  const start = async (c: Client, body: Record<string, unknown> = { kind: 'discussion', title: 'Site access' }) => {
    const r = await c.request('POST', `/projects/${project}/threads`, body);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const post = (c: Client, threadId: string, body: string) => c.request('POST', `/threads/${threadId}/messages`, { body });
  const mentionsOf = async (userId: string) =>
    (await t.pool.query(`SELECT summary, link FROM notifications WHERE user_id = $1 AND kind = 'mentioned' ORDER BY created_at, id`, [userId])).rows as Array<{ summary: string; link: string }>;

  beforeEach(async () => {
    t = await startTestApp();
    ids.admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
    for (const k of ['pm', 'ada', 'ben', 'cy', 'auditor', 'stranger']) ids[k] = await seedUser(t.pool, `${k}@example.org`);
    ids.jane = await seedUser(t.pool, 'jane@partnerco.example');
    project = await seedProject(t.pool, {
      name: 'Alpha Project',
      status: 'active',
      members: [
        { userId: ids.pm, role: 'pm' },
        { userId: ids.pm, role: 'owner' },
        { userId: ids.ada, role: 'member' },
        { userId: ids.ben, role: 'member' },
        { userId: ids.cy, role: 'member' },
        { userId: ids.jane, role: 'member' },
      ],
    });
    await t.pool.query(
      `INSERT INTO access_grants (id, project_id, user_id, kind, purpose, scope, starts_on, expires_on, requested_by, requested_at, decision, decided_by, decided_at)
       VALUES ($1, $2, $3, 'audit', 'Annual audit', 'Everything', '2026-11-01', '2026-11-30', $4, now(), 'approved', $5, now())`,
      [uuidv7(), project, ids.auditor, ids.pm, ids.admin],
    );
    [pm, ada, ben] = [await t.signIn('pm@example.org'), await t.signIn('ada@example.org'), await t.signIn('ben@example.org')];
    jane = await t.signIn('jane@partnerco.example'); // signed in first: an external partner's account gets no emailed code
    await t.pool.query(`UPDATE users SET outside = true, display_name = 'Jane Tan' WHERE id = $1`, [ids.jane]);
  });
  afterEach(async () => {
    await t.close();
  });

  test('the person mentioned is told, with a link to the message; the author mentioning themself is not', async () => {
    const thread = await start(ada);
    await post(ada, thread.id, 'First.');
    const r = await post(ada, thread.id, `${tok('ben', ids.ben)} can you check the gate? cc ${tok('ada', ids.ada)}`);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.mentions.map((p: { id: string }) => p.id), [ids.ben, ids.ada]);
    assert.deepEqual(await mentionsOf(ids.ben), [{ summary: "ada mentioned you in 'Site access'", link: `#/projects/${project}/threads/${thread.id}?m=2` }]);
    assert.deepEqual(await mentionsOf(ids.ada), []);
    // A plain @word is just text.
    assert.equal((await post(ada, thread.id, '@ben plain text')).status, 201);
    assert.equal((await mentionsOf(ids.ben)).length, 1);
  });

  test('a mention of someone who cannot read the thread is refused, and nothing is stored', async () => {
    const closed = await start(pm, { kind: 'meeting', title: 'Closed door', audience: { mode: 'restricted', namedUserIds: [ids.ada] } });
    const before = Number((await t.pool.query(`SELECT count(*) AS n FROM discussion_messages`)).rows[0].n);
    const r = await post(ada, closed.id, `Hello ${tok('Ben Member', ids.ben)}`);
    assert.equal(r.status, 400);
    assert.equal(r.body.message, CANT_SEE('Ben Member'));
    assert.equal(Number((await t.pool.query(`SELECT count(*) AS n FROM discussion_messages`)).rows[0].n), before);
    assert.deepEqual(await mentionsOf(ids.ben), []);
    // Ben still can't read the thread.
    assert.equal((await ben.request('GET', `/threads/${closed.id}`)).status, 404);
    // The PM reads every Restricted meeting through their role, so they may be mentioned.
    assert.equal((await post(ada, closed.id, `Over to ${tok('pm', ids.pm)}`)).status, 201);
    assert.equal((await mentionsOf(ids.pm)).length, 1);
  });

  test('grant holders, people outside the project and unknown ids are refused', async () => {
    const thread = await start(ada);
    for (const [name, id] of [['auditor', ids.auditor], ['stranger', ids.stranger], ['Nobody', uuidv7()]]) {
      const r = await post(ada, thread.id, `Hi ${tok(name, id)}`);
      assert.equal(r.status, 400, name);
      assert.equal(r.body.message, CANT_SEE(name));
    }
    await t.pool.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [ids.cy]);
    assert.equal((await post(ada, thread.id, `Hi ${tok('cy', ids.cy)}`)).status, 400, 'a disabled account');
  });

  test('an external partner is mentioned, told, and carries their label', async () => {
    const thread = await start(ada);
    const r = await post(ada, thread.id, `Thanks ${tok('Jane Tan', ids.jane)}`);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.mentions, [{ id: ids.jane, displayName: 'Jane Tan', outside: true, outsideDomain: 'partnerco.example' }]);
    assert.equal((await mentionsOf(ids.jane)).length, 1);
    // And an external partner's own mention names them with their label.
    assert.equal((await post(jane, thread.id, `Noted ${tok('ben', ids.ben)}`)).status, 201);
    assert.equal((await mentionsOf(ids.ben))[0].summary, "Jane Tan · External Partner · partnerco.example mentioned you in 'Site access'");
  });

  test('an edit notifies only the people newly mentioned', async () => {
    const thread = await start(ada);
    const m = (await post(ada, thread.id, `Hi ${tok('ben', ids.ben)}`)).body;
    const v2 = await ada.request('PUT', `/messages/${m.id}`, { body: `Hi ${tok('ben', ids.ben)} and ${tok('cy', ids.cy)}`, basedOnVersion: 1 });
    assert.equal(v2.status, 200, JSON.stringify(v2.body));
    assert.equal((await mentionsOf(ids.ben)).length, 1);
    assert.equal((await mentionsOf(ids.cy)).length, 1);
    // Removing Ben and mentioning him again later tells him nothing more.
    assert.equal((await ada.request('PUT', `/messages/${m.id}`, { body: 'Hi all', basedOnVersion: 2 })).status, 200);
    assert.equal((await ada.request('PUT', `/messages/${m.id}`, { body: `Hi ${tok('ben', ids.ben)}`, basedOnVersion: 3 })).status, 200);
    assert.equal((await mentionsOf(ids.ben)).length, 1);
    // An edit mentioning someone who can't read the thread is refused like a post.
    const bad = await ada.request('PUT', `/messages/${m.id}`, { body: `Hi ${tok('stranger', ids.stranger)}`, basedOnVersion: 4 });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.message, CANT_SEE('stranger'));
  });

  test('at most 20 people, and a person mentioned twice is told once', async () => {
    const thread = await start(ada);
    const many = await Promise.all(Array.from({ length: 21 }, async (_, i) => {
      const id = await seedUser(t.pool, `p${i}@example.org`);
      await t.pool.query(
        `INSERT INTO memberships (id, project_id, user_id, role, starts_on)
         SELECT $1, $2, $3, 'member', starts_on FROM memberships WHERE project_id = $2 AND user_id = $4 LIMIT 1`,
        [uuidv7(), project, id, ids.ben],
      );
      return id;
    }));
    const tooMany = await post(ada, thread.id, many.map((id, i) => tok(`p${i}`, id)).join(' '));
    assert.equal(tooMany.status, 400);
    assert.equal(tooMany.body.message, 'A message can mention at most 20 people.');
    assert.equal((await post(ada, thread.id, `${tok('ben', ids.ben)} ${tok('Ben', ids.ben)}`)).status, 201);
    assert.equal((await mentionsOf(ids.ben)).length, 1);
  });

  test('the Mentions filter, and whom the list offers', async () => {
    const thread = await start(ada);
    await post(ada, thread.id, `Hi ${tok('ben', ids.ben)}`);
    await t.pool.query(
      `INSERT INTO notifications (id, user_id, project_id, kind, summary, created_at) VALUES ($1, $2, $3, 'other_kind', 'Something else', now())`,
      [uuidv7(), ids.ben, project],
    );
    const all = await ben.request('GET', '/notifications');
    assert.equal(all.body.items.length, 2);
    const only = await ben.request('GET', '/notifications?kind=mentioned');
    assert.deepEqual(only.body.items.map((n: { kind: string }) => n.kind), ['mentioned']);
    assert.equal((await ben.request('GET', '/notifications?kind=overdue')).status, 400);

    const offered = await ada.request('GET', `/threads/${thread.id}/mentionable`);
    assert.equal(offered.status, 200);
    const names = offered.body.people.map((p: { displayName: string }) => p.displayName);
    assert.deepEqual(names, ['ada', 'ben', 'cy', 'Jane Tan', 'pm'].sort((a, b) => a.localeCompare(b)));
    assert.ok(!names.includes('auditor') && !names.includes('stranger'));
    const closed = await start(pm, { kind: 'meeting', title: 'Closed door', audience: { mode: 'restricted', namedUserIds: [ids.ada] } });
    const narrow = await ada.request('GET', `/threads/${closed.id}/mentionable`);
    assert.deepEqual(narrow.body.people.map((p: { displayName: string }) => p.displayName).sort(), ['ada', 'pm']);
    // Someone outside the audience finds nothing.
    assert.equal((await ben.request('GET', `/threads/${closed.id}/mentionable`)).status, 404);
  });

  test('the action-item email line, and nothing more once the message is hidden', async () => {
    await t.pool.query(`INSERT INTO email_preferences (user_id, project_id, choice, updated_at) VALUES ($1, $2, 'immediate', now())`, [ids.ben, project]);
    const thread = await start(ada);
    const m = (await post(ada, thread.id, `Hi ${tok('ben', ids.ben)}`)).body;
    t.clock.advanceMinutes(1);
    assert.equal(await mailDue(t.pool, t.clock.now(), 'https://kainow.test'), 1);
    const mail = (await t.outbox('ben@example.org')).at(-1);
    assert.ok(mail, 'an email to Ben');
    assert.ok(
      mail.text_body.includes(`ada mentioned you in 'Site access' — https://kainow.test/#/projects/${project}/threads/${thread.id}?m=1`),
      mail.text_body,
    );
    const check = { kind: 'message' as const, messageId: m.id, userId: ids.ben };
    assert.equal(await stillRelevant(t.pool, check, t.clock.now()), true);
    assert.equal((await pm.request('POST', `/messages/${m.id}/hide`, { reason: 'Off topic' })).status, 200);
    assert.equal(await stillRelevant(t.pool, check, t.clock.now()), false, 'a hidden message sends nothing more');
  });

  test('the mention notice goes once the message is hidden, or the person leaves the audience', async () => {
    const listed = async (c: Client) => {
      const list = await c.request('GET', '/notifications?kind=mentioned');
      assert.equal(list.status, 200, JSON.stringify(list.body));
      return { items: list.body.items.length, unread: (await c.request('GET', '/notifications/unread-count')).body.count as number };
    };
    const thread = await start(ada);
    const m = (await post(ada, thread.id, `Hi ${tok('ben', ids.ben)}`)).body;
    assert.deepEqual(await listed(ben), { items: 1, unread: 1 });
    assert.equal((await pm.request('POST', `/messages/${m.id}/hide`, { reason: 'Off topic' })).status, 200);
    assert.deepEqual(await listed(ben), { items: 0, unread: 0 }, 'a hidden message leaves no notice');

    const meeting = await start(pm, { kind: 'meeting', title: 'Weekly', audience: { mode: 'restricted', namedUserIds: [ids.ada, ids.ben] } });
    await post(ada, meeting.id, `Hi ${tok('ben', ids.ben)}`);
    assert.deepEqual(await listed(ben), { items: 1, unread: 1 });
    await t.pool.query(`DELETE FROM audience_members WHERE user_id = $1`, [ids.ben]);
    assert.deepEqual(await listed(ben), { items: 0, unread: 0 }, "no notice of a thread they can't read any more");
  });

  test('a queued email is not sent once the person can no longer read the thread', async () => {
    const meeting = await start(pm, { kind: 'meeting', title: 'Weekly', audience: { mode: 'restricted', namedUserIds: [ids.ada, ids.ben] } });
    const m = (await post(ada, meeting.id, `Hi ${tok('ben', ids.ben)}`)).body;
    const check = { kind: 'message' as const, messageId: m.id, userId: ids.ben };
    assert.equal(await stillRelevant(t.pool, check, t.clock.now()), true);
    await t.pool.query(`DELETE FROM audience_members WHERE user_id = $1`, [ids.ben]);
    assert.equal(await stillRelevant(t.pool, check, t.clock.now()), false);
  });
});

describe("@mentions in a parent's announcements space (D164, D144)", { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let f: SiblingFamily;
  let thread: string;

  beforeEach(async () => {
    t = await startTestApp();
    f = await seedSiblings(t);
    const r = await f.pm.request('POST', `/projects/${f.parent.id}/threads`, { kind: 'discussion', title: 'Panel visit' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    thread = r.body.id;
  });
  afterEach(async () => {
    await t.close();
  });

  test("a reply in one sub-project can't mention another sub-project's Member", async () => {
    // The leadership's post is read by everyone: it may mention a Member of either sub-project.
    const lead = await f.pm.request('POST', `/threads/${thread}/messages`, { body: `Please prepare, ${tok('A', f.a.memberId)} and ${tok('B', f.b.memberId)}` });
    assert.equal(lead.status, 201, JSON.stringify(lead.body));
    const told = (await t.pool.query(`SELECT user_id, link FROM notifications WHERE kind = 'mentioned' ORDER BY user_id`)).rows;
    assert.equal(told.length, 2);
    assert.ok(told.every((n) => n.link === `#/projects/${f.parent.id}/threads/${thread}`), 'no message number: each reader numbers them their own way');

    // A's reply is read by the leadership and A's people only.
    const refused = await f.a.member.request('POST', `/threads/${thread}/messages`, { body: `Over to ${tok('B member', f.b.memberId)}`, replyToId: lead.body.id });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.message, CANT_SEE('B member'));
    assert.equal((await f.a.member.request('POST', `/threads/${thread}/messages`, { body: `Over to ${tok('pm', f.ids.pm)}`, replyToId: lead.body.id })).status, 201);

    const offered = await f.a.member.request('GET', `/threads/${thread}/mentionable?replyTo=${lead.body.id}`);
    assert.equal(offered.status, 200);
    const ids = offered.body.people.map((p: { id: string }) => p.id);
    assert.ok(ids.includes(f.a.memberId) && ids.includes(f.ids.pm));
    assert.ok(!ids.includes(f.b.memberId), "B's Member is not offered for A's reply");
  });
});
