import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { findMaterial } from '../assist/material';
import { uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { buildDigest } from '../digests/digest';
import { Sweep } from '../notifications/sweep';
import { SKIP_NO_DB } from '../testing/db';
import { testEnv } from '../testing/fakes';
import { type TestApp, startTestApp, uploadFile } from '../testing/http';
import { seedProject, seedUser } from '../testing/projects';
import { type Sibling, type SiblingFamily, markParent, seedSiblings, seedSubProjects } from '../testing/sub-projects';
import { runFanOuts } from '../shared-items/fan-out';
import { CHILD_MEMBER_ACTIONS, ProjectAccess, canReadContent } from './access.service';

/**
 * The walls between sub-projects (D144, spec §5 and §9). A Member of Programme A never meets Programme B: not its
 * work, not its name, not that it exists. A Member reaches the parent only through a narrow context: its name.
 *
 * The sibling-wall suite is one table of surfaces. Each surface first shows B's marker to B's own Member (so absence
 * means something), then A's Member reads the same surface and must never meet the marker or B's name. Later tasks add
 * their surfaces (shared items, evidence, announcements, the grid) to SURFACES.
 */

const APP_URL = 'https://kainow.example.org';
/** In B's work only: a task title, a deletion reason. */
const MARK = 'zelkovaquill';
/** In B's name only. */
const B_NAME = 'Programme ravelinmoss';
const B_WORD = 'ravelinmoss';

/**
 * One read on a surface, as lower-case text (status code included). `shows` is what B's own Member must find in this
 * very read before A's Member's matching read counts: B's work (the marker) or B's name.
 */
interface Part {
  label: string;
  shows: 'work' | 'name';
  text: string;
}
type Reader = (f: SiblingFamily, viewer: Sibling, world: World) => Promise<Part[]>;
interface Surface {
  name: string;
  read: Reader;
}
/** B's items, which every surface tries to reach. */
interface World {
  task: string;
  /** Each sub-project's copy of the parent's shared item (D144), by sub-project; B's carries the marker in its local part. */
  copies: Record<string, string>;
  sharedItem: string;
  /** The parent's announcement (D144, spec §10), and B's Member's reply to it, which names the marker. */
  announcement: string;
  bReply: string;
}
/** The common part of the shared item: the same in every sub-project, so never a marker. */
const SHARED_TITLE = 'Submit the self-assessment report';

const text = (x: unknown) => JSON.stringify(x).toLowerCase();
const reply = async (p: Promise<{ status: number; body: unknown }>) => {
  const r = await p;
  return `status:${r.status} ${text(r.body)}`;
};
const part = async (label: string, shows: Part['shows'], read: Promise<string> | string): Promise<Part> => ({ label, shows, text: (await read).toLowerCase() });
/** The Needs you kinds the Reviews page lists (web ui/attention.ts, group "review"). */
const REVIEW_KINDS = ['approval', 'minutes', 'question', 'deadline_review', 'proposal'];

describe('walls between sub-projects (D144)', { skip: SKIP_NO_DB }, () => {
  let t: TestApp;
  let f: SiblingFamily;
  let world: World;

  const sweep = () => new Sweep({ pool: t.appPool, clock: t.clock.now, appUrl: APP_URL, nudge: { nudge: async () => undefined }, log: { warn: () => undefined } });
  const ctxOf = async (projectId: string, userId: string) =>
    t.app.get(ProjectAccess).load(projectId, { id: userId, email: 'x@example.org', displayName: 'x', role: 'member', outside: false });

  beforeEach(async () => {
    t = await startTestApp();
    f = await seedSiblings(t, { b: B_NAME });
    // Exports are on, and Members may export, so B's Member can show the export holds B's task.
    await t.pool.query(`UPDATE access_settings SET project_exports_allowed = true`);
    for (const p of [f.a.id, f.b.id]) {
      await t.pool.query(
        `INSERT INTO project_output_settings (project_id, export_roles, updated_by, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (project_id) DO UPDATE SET export_roles = EXCLUDED.export_roles`,
        [p, ['pm', 'deputy', 'owner', 'sponsor', 'member'], f.ids.pm],
      );
    }
    // B's work: an overdue task for B's Member, and a finished task deleted with a reason naming the marker.
    const task = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
       VALUES ($1, $2, 0, $3, $4, '2026-11-05', 'in_progress', $5, now())`,
      [task, f.b.id, `Prepare the ${MARK} evidence pack`, f.b.memberId, f.ids.own],
    );
    // A task due on Monday 16 Nov, authorised now by the test clock, so the sweep sends B's Member a reminder about it.
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
       VALUES ($1, $2, 0, $3, $4, '2026-11-16', 'not_started', $5, $6)`,
      [uuidv7(), f.b.id, `Order the ${MARK} binders`, f.b.memberId, f.ids.own, t.clock.now()],
    );
    const done = uuidv7();
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, completed_at, authorised_by, authorised_at)
       VALUES ($1, $2, 0, 'Book the panel room', $3, '2026-11-05', 'completed', now(), $4, now())`,
      [done, f.b.id, f.b.memberId, f.ids.own],
    );
    const deleted = await f.own.request('POST', `/records/task/${done}/delete`, { reason: `Duplicate of the ${MARK} booking` });
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
    // An answered question B's Member asked, waiting for their review (Needs you, Reviews).
    const proposal = uuidv7();
    await t.pool.query(`INSERT INTO human_proposals (id, project_id, kind, text, proposed_by, proposed_at) VALUES ($1, $2, 'question', 'Q', $3, now())`, [proposal, f.b.id, f.b.memberId]);
    await t.pool.query(
      `INSERT INTO questions (id, project_id, text, requester_id, status, origin_proposal_id, authorised_by, authorised_at)
       VALUES ($1, $2, $3, $4, 'answered', $5, $6, now())`,
      [uuidv7(), f.b.id, `Which ${MARK} template applies?`, f.b.memberId, proposal, f.ids.own],
    );
    // A's own work, so A's surfaces are not empty.
    await t.pool.query(
      `INSERT INTO tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at)
       VALUES ($1, $2, 0, 'Collect the module outlines', $3, '2026-11-05', 'in_progress', $4, now())`,
      [uuidv7(), f.a.id, f.a.memberId, f.ids.own],
    );
    // A shared item from the parent reaches A and B as copies (D144). B's copy's local part carries the marker: it is
    // given to B's Member, who blocks it with a note naming it.
    const proposed = await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: SHARED_TITLE });
    const authorised = await f.own.request('POST', `/proposals/${proposed.body.proposal.id}/authorise`, { dueOn: '2026-12-01' });
    assert.equal(authorised.status, 201, JSON.stringify(authorised.body));
    await runFanOuts({ pool: t.pool, clock: t.clock.now, secret: testEnv('').AUTH_SECRET as string });
    const copies: Record<string, string> = {};
    for (const s of [f.a, f.b]) {
      copies[s.id] = (await t.pool.query(`SELECT id FROM tasks WHERE project_id = $1 AND shared_item_id = $2`, [s.id, authorised.body.record.id])).rows[0].id;
    }
    assert.equal((await f.pm.request('POST', `/records/tasks/${copies[f.b.id]}/assign`, { assigneeId: f.b.memberId })).status, 200);
    const blocked = await f.b.member.request('POST', `/records/tasks/${copies[f.b.id]}/block`, { note: `Waiting for the ${MARK} signatures` });
    assert.equal(blocked.status, 200, JSON.stringify(blocked.body));
    // Evidence (D144, spec §7): B's Member uploads a file naming the marker to B's task and to B's copy.
    for (const target of [task, copies[f.b.id]]) {
      const up = await uploadFile(f.b.member, `/records/tasks/${target}/evidence/upload`, `${MARK}-site-visit.txt`, Buffer.from(`The ${MARK} site visit was held.`));
      assert.equal(up.status, 201, JSON.stringify(up.body));
    }
    // The parent's announcements space (D144, spec §10): the leadership posts, and B's Member replies naming the marker.
    const started = await f.pm.request('POST', `/projects/${f.parent.id}/threads`, { kind: 'discussion', title: 'Accreditation visit' });
    assert.equal(started.status, 201, JSON.stringify(started.body));
    assert.equal((await f.pm.request('POST', `/threads/${started.body.id}/messages`, { body: 'The panel visits on 3 December.' })).status, 201);
    const bReply = await f.b.member.request('POST', `/threads/${started.body.id}/messages`, { body: `The ${MARK} hall is booked for the panel.` });
    assert.equal(bReply.status, 201, JSON.stringify(bReply.body));
    world = { task, copies, sharedItem: authorised.body.record.id, announcement: started.body.id, bReply: bReply.body.id };
  });
  afterEach(async () => {
    await t?.close();
  });

  /**
   * Every read path a sub-project's Member has. Each reads the viewer's own sub-project and B's addresses, so for B's
   * Member it shows B's work, and for A's Member it is the same surface pointed at B. Each read is a Part, checked on its own.
   */
  const SURFACES: Surface[] = [
    { name: 'GET /projects', read: async (_f, v) => [await part('list', 'name', reply(v.member.request('GET', '/projects')))] },
    {
      name: 'GET /projects/:id (own sub-project, the sibling)',
      read: async (f, v) => [
        await part('own', 'name', reply(v.member.request('GET', `/projects/${v.id}`))),
        await part('sibling', 'name', reply(v.member.request('GET', `/projects/${f.b.id}`))),
      ],
    },
    {
      name: 'search',
      read: async (f, v) => [
        await part('the marker', 'work', reply(v.member.request('GET', `/search?q=${MARK}`))),
        await part("B's name", 'name', reply(v.member.request('GET', `/search?q=${B_WORD}`))),
        await part('scoped to B', 'work', reply(v.member.request('GET', `/search?q=${MARK}&project=${f.b.id}`))),
      ],
    },
    {
      name: '/dashboard/me (Home, My tasks, Needs you, Reviews, the menu list)',
      read: async (_f, v) => {
        const parts: Part[] = [];
        for (const q of ['', '?showCompleted=1&includeArchived=1']) {
          const r = await v.member.request('GET', `/dashboard/me${q}`);
          assert.equal(r.status, 200, JSON.stringify(r.body));
          const needsYou = r.body.needsYou as Array<{ kind: string }>;
          parts.push(
            await part(`My tasks ${q}`, 'work', text(r.body.myTasks)),
            await part(`Needs you ${q}`, 'work', text(needsYou.filter((i) => !REVIEW_KINDS.includes(i.kind)))),
            await part(`Reviews ${q}`, 'work', text(needsYou.filter((i) => REVIEW_KINDS.includes(i.kind)))),
            await part(`projects and menu ${q}`, 'name', text(r.body.projects)),
            await part(`everything ${q}`, 'work', text(r.body)),
          );
        }
        return parts;
      },
    },
    {
      name: 'the records list',
      read: async (f, v) => [
        await part('own', 'work', reply(v.member.request('GET', `/projects/${v.id}/records`))),
        await part('sibling', 'work', reply(v.member.request('GET', `/projects/${f.b.id}/records`))),
      ],
    },
    { name: 'the task page', read: async (_f, v, w) => [await part('task', 'work', reply(v.member.request('GET', `/records/tasks/${w.task}`)))] },
    {
      // D144: each sub-project's copy of a shared item has its own local part (assignee, status, notes, history).
      name: 'shared-item copies',
      read: async (f, v, w) => [
        await part('own copy, its page', 'work', reply(v.member.request('GET', `/records/tasks/${w.copies[v.id]}`))),
        await part("B's copy, its page", 'work', reply(v.member.request('GET', `/records/tasks/${w.copies[f.b.id]}`))),
      ],
    },
    {
      // D144 spec §7: evidence lines (named only for those who may open them) and the count beside each task.
      name: 'evidence',
      read: async (f, v, w) => {
        const lines = async (taskId: string) => {
          const r = await v.member.request('GET', `/records/tasks/${taskId}`);
          return `status:${r.status} ${text(r.body?.evidence ?? null)}`;
        };
        const counts = async (projectId: string) => {
          const r = await v.member.request('GET', `/projects/${projectId}/records`);
          const tasks = (r.body?.tasks ?? []) as Array<{ title: string; evidenceCount: number }>;
          return `status:${r.status} ${tasks.filter((x) => x.evidenceCount > 0).map((x) => `${x.title}: ${x.evidenceCount}`).join('; ')}`;
        };
        return [
          await part('own copy, its evidence', 'work', lines(w.copies[v.id])),
          await part("B's copy, its evidence", 'work', lines(w.copies[f.b.id])),
          await part("B's task, its evidence", 'work', lines(w.task)),
          await part('own evidence counts', 'work', counts(v.id)),
          await part("B's evidence counts", 'work', counts(f.b.id)),
          await part('own notes list', 'work', reply(v.member.request('GET', `/projects/${v.id}/notes`))),
        ];
      },
    },
    {
      // D144 spec §10: a Member's reply is read by the leadership and the replier's own sub-project only.
      name: 'announcements on the parent',
      read: async (f, v, w) => [
        await part('the thread', 'work', reply(v.member.request('GET', `/threads/${w.announcement}`))),
        await part("B's reply, its versions", 'work', reply(v.member.request('GET', `/messages/${w.bReply}/versions`))),
      ],
    },
    {
      name: 'history',
      read: async (f, v) => [
        await part('own', 'work', reply(v.member.request('GET', `/projects/${v.id}/history/deletions`))),
        await part('sibling', 'work', reply(v.member.request('GET', `/projects/${f.b.id}/history/deletions`))),
      ],
    },
    {
      name: 'digest content (built directly)',
      read: async (_f, v) => [await part('digest', 'work', (await buildDigest(t.pool, v.id, v.memberId, t.clock.now(), APP_URL)).body)],
    },
    {
      name: 'CSV export',
      read: async (f, v) => {
        const own = await v.member.raw('GET', `/projects/${v.id}/export?kind=tasks`);
        const other = await v.member.raw('GET', `/projects/${f.b.id}/export?kind=tasks`);
        return [await part('own', 'work', `status:${own.status} ${own.text}`), await part('sibling', 'work', `status:${other.status} ${other.text}`)];
      },
    },
    {
      name: 'AI material',
      read: async (f, v) => {
        const material = async (p: string) => {
          const ctx = await ctxOf(p, v.memberId);
          return ctx ? text((await findMaterial(t.pool, { kind: 'personal', ctx }, [MARK, B_WORD])).map((m) => m.text)) : '';
        };
        return [await part('own', 'work', material(v.id)), await part('sibling', 'work', material(f.b.id))];
      },
    },
    {
      // Spec §13: reminders and escalations about B's work reach B's people only, in the app and by email.
      name: 'notifications',
      read: async (_f, v) => {
        // Friday 13 Nov, 09:00 UTC+8: the reminder for B's task due on Monday is due (as in the history leak tests).
        t.clock.ms = Date.UTC(2026, 10, 13, 1, 0);
        await sweep().run();
        // Four days on, the earlier session has ended: sign in again.
        const mail = (await t.outbox(v.email)).map((m) => `${m.subject}\n${m.text_body}`).join('\n');
        return [await part('in the app', 'work', reply((await t.signIn(v.email)).request('GET', '/notifications'))), await part('email', 'work', mail)];
      },
    },
  ];

  for (const s of SURFACES) {
    test(`sibling wall: ${s.name}`, async () => {
      const seenByB = await s.read(f, f.b, world);
      for (const p of seenByB) {
        const shown = p.text.includes(p.shows === 'work' ? MARK : B_WORD);
        assert.ok(shown, `B's Member sees B's ${p.shows} in "${p.label}" first: ${p.text.slice(0, 400)}`);
      }
      const seenByA = await s.read(f, f.a, world);
      assert.deepEqual(seenByA.map((p) => p.label), seenByB.map((p) => p.label));
      for (const p of seenByA) {
        assert.ok(!p.text.includes(MARK), `A's Member met B's work in "${p.label}": ${p.text.slice(0, 400)}`);
        assert.ok(!p.text.includes(B_WORD), `A's Member met B's name in "${p.label}": ${p.text.slice(0, 400)}`);
      }
    });
  }

  test("the parent's combined views, exports, status report, digest and grouping never reach a sub-project's Member (spec §8, §11)", async () => {
    // The grid, the sub-projects table, the overview and their exports are the leadership's: 404 for every Member.
    const views = ['grid', 'sub-projects', 'overview', 'export?kind=grid', 'export?kind=sub-projects', 'export?kind=status'];
    for (const p of views) {
      const lead = await f.pm.raw('GET', `/projects/${f.parent.id}/${p}`);
      assert.equal(lead.status, 200, `${p}: ${lead.text.slice(0, 300)}`);
      // The leadership sees B by name, and never B's local part: its block note, its evidence names, its own items' titles.
      assert.ok(lead.text.toLowerCase().includes(B_WORD), `the leadership's ${p} names B`);
      assert.ok(!lead.text.toLowerCase().includes(MARK), `the leadership's ${p} holds B's local part`);
      for (const viewer of [f.a, f.b]) {
        const r = await viewer.member.raw('GET', `/projects/${f.parent.id}/${p}`);
        assert.equal(r.status, 404, `${viewer.name}: ${p}`);
        assert.ok(!r.text.toLowerCase().includes(B_WORD) && !r.text.toLowerCase().includes(MARK), `${viewer.name}: ${p}`);
      }
    }
    // Digests: the leadership gets one for the parent covering B; A's Member gets A's only, with nothing of B.
    await t.pool.query(`UPDATE notification_settings SET projects_may_change_digest = true`);
    for (const p of [f.parent.id, f.a.id, f.b.id]) {
      await t.pool.query(
        `INSERT INTO project_notification_settings (project_id, digest_enabled, digest_frequency, digest_time) VALUES ($1, true, 'daily', '09:00')
         ON CONFLICT (project_id) DO UPDATE SET digest_enabled = true, digest_frequency = 'daily', digest_time = '09:00'`,
        [p],
      );
    }
    t.clock.ms = Date.UTC(2026, 10, 10, 1, 1);
    await sweep().run();
    const digests = async (email: string) =>
      (await t.pool.query(`SELECT subject, text_body AS body FROM email_outbox WHERE kind = 'digest' AND to_address = $1`, [email])).rows as Array<{ subject: string; body: string }>;
    const lead = await digests('pm@example.org');
    assert.deepEqual(lead.map((d) => d.subject), [`Action items: ${f.parent.name}`]);
    assert.ok(lead[0].body.toLowerCase().includes(B_WORD));
    const a = await digests('mem-a@example.org');
    assert.deepEqual(a.map((d) => d.subject), [`Action items: ${f.a.name}`]);
    assert.ok(!text(a).includes(MARK) && !text(a).includes(B_WORD), JSON.stringify(a));
    // Reviews and Needs you: the leadership's items in B are grouped under the parent; A's Member's never carry a parent or B.
    const signedIn = await t.signIn('pm@example.org');
    const pmItems = (await signedIn.request('GET', '/dashboard/me')).body.needsYou as Array<{ projectId: string; parent?: { id: string } }>;
    assert.ok(pmItems.some((i) => i.projectId === f.b.id && i.parent?.id === f.parent.id), JSON.stringify(pmItems));
    const aItems = (await (await t.signIn(f.a.email)).request('GET', '/dashboard/me')).body.needsYou as Array<Record<string, unknown>>;
    assert.ok(aItems.every((i) => !('parent' in i)) && !text(aItems).includes(MARK) && !text(aItems).includes(B_WORD), JSON.stringify(aItems));
  });

  test("A's Member gets 404 at every address of B", async () => {
    const paths = [
      `/projects/${f.b.id}`,
      `/projects/${f.b.id}/records`,
      `/records/tasks/${world.task}`,
      `/projects/${f.b.id}/history/deletions`,
      `/projects/${f.b.id}/dashboard`,
      `/projects/${f.b.id}/timeline`,
      `/projects/${f.b.id}/notes`,
      `/projects/${f.b.id}/discussion`,
    ];
    for (const p of paths) {
      assert.equal((await f.b.member.request('GET', p)).status, 200, `B's own Member reads ${p}`);
      assert.equal((await f.a.member.request('GET', p)).status, 404, p);
    }
    assert.equal((await f.a.member.raw('GET', `/projects/${f.b.id}/export?kind=tasks`)).status, 404);
  });

  test("a child member reads the parent's name and nothing else of it (no members, no settings, no sub-project names)", async () => {
    const r = await f.a.member.request('GET', `/projects/${f.parent.id}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // With the common part of the parent's shared items (D144), and nothing of any copy.
    const sharedItems = [{ id: world.sharedItem, title: SHARED_TITLE, description: null, plannedStart: null, dueOn: '2026-12-01', stage: null }];
    assert.deepEqual(r.body, { project: { id: f.parent.id, name: f.parent.name, isParent: true, status: 'active', sharedItems } });
    assert.ok(!text(r.body).includes(B_WORD) && !text(r.body).includes('aster'));

    // Nothing else of the parent: content, settings, people, history, exports.
    for (const p of [
      'records',
      'dashboard',
      'timeline',
      'notes',
      'history/deletions',
      'output-settings',
      'notification-settings',
      'holidays',
      'escalation-flags',
      'owning-department',
      'proposals',
    ]) {
      // The route exists: the parent's Project Manager is not told the project is not found.
      assert.notEqual((await f.pm.request('GET', `/projects/${f.parent.id}/${p}`)).status, 404, `the leadership reaches ${p}`);
      assert.equal((await f.a.member.request('GET', `/projects/${f.parent.id}/${p}`)).status, 404, p);
    }
    assert.equal((await f.a.member.raw('GET', `/projects/${f.parent.id}/export?kind=tasks`)).status, 404);
    // No change: a child member edits nothing on the parent.
    assert.equal((await f.a.member.request('POST', `/projects/${f.parent.id}/edit`, { name: 'Renamed' })).status, 404);
    assert.equal((await f.a.member.request('POST', `/projects/${f.parent.id}/sub-projects`, { name: 'Programme Cedar' })).status, 404);

    // The context: no role, no content, reached through A only.
    const ctx = await ctxOf(f.parent.id, f.a.memberId);
    assert.ok(ctx);
    assert.deepEqual(ctx.roles, []);
    assert.deepEqual(ctx.childMemberOf, [f.a.id]);
    assert.equal(canReadContent(ctx), false);
    const access = t.app.get(ProjectAccess);
    const user = { id: f.a.memberId, email: 'mem-a@example.org', displayName: 'mem-a', role: 'member' as const, outside: false };
    assert.deepEqual(CHILD_MEMBER_ACTIONS, ['parent.view', 'announcement.read', 'announcement.reply']);
    for (const a of CHILD_MEMBER_ACTIONS) assert.ok(await access.authorize(user, a, f.parent.id), a);
    for (const a of ['project.view', 'note.view', 'discussion.post', 'proposal.submit', 'assist.ask', 'resource.view'] as const) {
      await assert.rejects(access.authorize(user, a, f.parent.id), (e: { status?: number }) => e.status === 404, a);
    }
    // The sibling is not reached through the parent: B's context for A's Member is empty.
    const sibling = await ctxOf(f.b.id, f.a.memberId);
    assert.deepEqual([sibling?.roles, sibling?.childMemberOf], [[], []]);
    await assert.rejects(access.authorize(user, 'parent.view', f.b.id), (e: { status?: number }) => e.status === 404);

    // The projects list shows A (with its parent's name), never the parent or B.
    const list = (await f.a.member.request('GET', '/projects')).body.projects as Array<{ id: string; parent: { id: string; name: string } | null }>;
    assert.deepEqual(list.map((p) => p.id), [f.a.id]);
    assert.deepEqual(list[0].parent, { id: f.parent.id, name: f.parent.name });

    // The shared leadership sees all of the parent, with its sub-project count.
    const lead = await f.pm.request('GET', `/projects/${f.parent.id}`);
    assert.equal(lead.body.project.subProjectCount, 2);
    assert.ok(Array.isArray(lead.body.project.memberships));

    // A Member who left A, and an outsider, see nothing of the parent.
    await t.pool.query(`UPDATE memberships SET revoked_at = now(), revoked_by = $2 WHERE project_id = $1 AND user_id = $3`, [f.a.id, f.ids.pm, f.a.memberId]);
    assert.equal((await f.a.member.request('GET', `/projects/${f.parent.id}`)).status, 404);
    assert.equal((await f.outsider.request('GET', `/projects/${f.parent.id}`)).status, 404);
    await assert.rejects(access.authorize(user, 'parent.view', f.parent.id), (e: { status?: number }) => e.status === 404);
  });

  test("the header's AI meter on the parent: none for a child member (no 404 on the pages they may open), still 404 for an outsider", async () => {
    const mine = await f.a.member.request('GET', `/ai/spend?projectId=${f.parent.id}`);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.deepEqual(mine.body, { configured: true, settings: null, projectId: f.parent.id, meter: null, project: null, projectDay: null, projectMine: null });
    assert.equal((await f.outsider.request('GET', `/ai/spend?projectId=${f.parent.id}`)).status, 404);
    // The leadership's meter on the parent is unchanged: a reply of the usual shape.
    const lead = await f.pm.request('GET', `/ai/spend?projectId=${f.parent.id}`);
    assert.equal(lead.status, 200, JSON.stringify(lead.body));
    assert.ok('projectMine' in lead.body && lead.body.projectId === f.parent.id);
  });

  test("a child member reads the shared items' common part on the parent, never a sub-project's name, progress or copy", async () => {
    // B refuses the next item (its Owner is gone), so the leadership's list names B.
    await t.pool.query(`UPDATE memberships SET revoked_at = now() WHERE project_id = $1 AND role = 'owner'`, [f.b.id]);
    const proposed = await f.pm.request('POST', `/projects/${f.parent.id}/proposals`, { kind: 'action', text: 'Book the panel room' });
    assert.equal((await f.own.request('POST', `/proposals/${proposed.body.proposal.id}/authorise`, { dueOn: '2026-12-02' })).status, 201);
    await runFanOuts({ pool: t.pool, clock: t.clock.now, secret: testEnv('').AUTH_SECRET as string });
    const lead = await f.pm.request('GET', `/projects/${f.parent.id}/shared-items`);
    assert.equal(lead.status, 200, JSON.stringify(lead.body));
    assert.ok(text(lead.body).includes(B_WORD), 'the leadership sees which sub-project refused');
    for (const viewer of [f.a, f.b]) {
      const list = await viewer.member.request('GET', `/projects/${f.parent.id}/shared-items`);
      assert.equal(list.status, 200, JSON.stringify(list.body));
      assert.deepEqual(Object.keys(list.body.sharedItems[0]).sort(), ['description', 'dueOn', 'id', 'plannedStart', 'stage', 'title']);
      const seen = text(list.body) + text((await viewer.member.request('GET', `/projects/${f.parent.id}`)).body);
      for (const word of [B_WORD, 'aster', MARK, 'progress', 'refused', world.copies[f.a.id], world.copies[f.b.id]]) {
        assert.ok(!seen.includes(word.toLowerCase()), `${viewer.name} met ${word} on the parent`);
      }
    }
    assert.equal((await f.outsider.request('GET', `/projects/${f.parent.id}/shared-items`)).status, 404);
  });

  test("a closing project's risk cannot be handed over to a parent its Project Manager reaches only as a sub-project's Member", async () => {
    // A's Member is the Project Manager of an ordinary project being closed; its Owner delegates the closure to them.
    const closing = await seedProject(t.pool, {
      status: 'active',
      name: 'Library move',
      departmentId: f.dept,
      members: [
        { userId: f.a.memberId, role: 'pm' },
        { userId: f.ids.own, role: 'owner' },
      ],
    });
    const proposal = uuidv7();
    const risk = uuidv7();
    await t.pool.query(`INSERT INTO human_proposals (id, project_id, kind, text, proposed_by, proposed_at) VALUES ($1, $2, 'risk', 'R', $3, now())`, [proposal, closing, f.ids.own]);
    await t.pool.query(
      `INSERT INTO risks (id, project_id, description, severity, status, responsible_id, origin_proposal_id, authorised_by, authorised_at)
       VALUES ($1, $2, 'Shelving may arrive late', 'high', 'open', $3, $4, $3, now())`,
      [risk, closing, f.ids.own, proposal],
    );
    const delegated = await f.own.request('POST', `/projects/${closing}/closure/delegation`, { reason: 'The Project Manager knows the risks' });
    assert.equal(delegated.status, 201, JSON.stringify(delegated.body));
    const handOver = (to: string) =>
      f.a.member.request('POST', `/projects/${closing}/closure/dispositions`, { recordKind: 'risk', recordId: risk, disposition: 'handover', reason: 'They will own it', handoverProjectId: to });

    // To a project where they hold a role (their own sub-project), the hand-over is offered.
    const offered = await handOver(f.a.id);
    assert.equal(offered.status, 201, JSON.stringify(offered.body));
    // To the parent, reached only by name, it is answered as if the parent did not exist; the offer to A stays.
    t.clock.advanceSeconds(60);
    const refused = await handOver(f.parent.id);
    assert.equal(refused.status, 404, JSON.stringify(refused.body));
    const offers = (await t.pool.query(`SELECT project_id AS "projectId", status FROM change_requests WHERE kind = 'risk_handover' ORDER BY submitted_at, id`)).rows;
    assert.deepEqual(offers, [{ projectId: f.a.id, status: 'pending' }]);
  });

  test('GET /projects for a leader of a parent with 50 sub-projects runs a bounded number of queries', async () => {
    // So /dashboard/me and search are bounded too (Review Focus 5).
    const count = async (path: string) => {
      let n = 0;
      const pool = t.app.get(PG_POOL);
      const original = pool.query;
      pool.query = function (...args: unknown[]) {
        n += 1;
        return original.apply(pool, args);
      };
      try {
        const r = await f.pm.request('GET', path);
        assert.equal(r.status, 200, JSON.stringify(r.body));
      } finally {
        pool.query = original;
      }
      return n;
    };
    const paths = ['/projects', '/dashboard/me', '/search?q=module'];
    // Warm up, then count with the two seeded sub-projects.
    for (const p of paths) await f.pm.request('GET', p);
    const few = new Map<string, number>();
    for (const p of paths) few.set(p, await count(p));
    await seedSubProjects(t.pool, f.parent.id, 48);
    assert.equal(((await f.pm.request('GET', '/projects')).body.projects as unknown[]).length, 51);
    for (const p of paths) assert.equal(await count(p), few.get(p), `${p}: ${few.get(p)} queries for 2 sub-projects, more for 50`);
  });

  test('analytics project counts do not count a parent', async () => {
    const ordinary = await seedProject(t.pool, { status: 'active', name: 'Ordinary project', departmentId: f.dept, members: [{ userId: f.ids.pm, role: 'pm' }] });
    const r = await f.admin.request('GET', '/admin/analytics?panel=progress');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ids = (r.body.data.projects as Array<{ id: string }>).map((p) => p.id).sort();
    assert.deepEqual(ids, [f.a.id, f.b.id, ordinary].sort(), 'the sub-projects are the units of work; the parent is a grouping');
    const dept = (r.body.data.departments as Array<{ id: string; projects: number }>).find((d) => d.id === f.dept);
    assert.equal(dept?.projects, 3);

    // Leadership: a grant naming the parent covers its sub-projects; the parent is not a card of its own.
    const leaderId = await seedUser(t.pool, 'leader@example.org');
    const leader = await t.signIn('leader@example.org');
    const grant = (scope: Record<string, unknown>) => f.admin.request('POST', '/admin/leadership-grants', { userId: leaderId, scope, startsOn: '2026-11-09', reason: 'Oversight' });
    assert.equal((await grant({ kind: 'projects', projectIds: [f.parent.id] })).status, 201);
    const cards = async () => ((await leader.request('GET', '/dashboard/leadership')).body.cards as Array<{ id: string }>).map((c) => c.id).sort();
    assert.deepEqual(await cards(), [f.a.id, f.b.id].sort());
    assert.equal((await grant({ kind: 'organisation' })).status, 201);
    assert.deepEqual(await cards(), [f.a.id, f.b.id, ordinary].sort());

    // A second parent with no sub-projects is counted nowhere.
    const empty = await seedProject(t.pool, { status: 'active', name: 'Empty roll-out', departmentId: f.dept, members: [{ userId: f.ids.pm, role: 'pm' }] });
    await markParent(t.pool, empty);
    const again = await f.admin.request('GET', '/admin/analytics?panel=progress');
    assert.ok(!(again.body.data.projects as Array<{ id: string }>).some((p) => p.id === empty || p.id === f.parent.id));
    assert.deepEqual(await cards(), [f.a.id, f.b.id, ordinary].sort());
  });
});

