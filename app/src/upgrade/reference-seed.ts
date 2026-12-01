import type { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { LOAD_DOMAIN, LOAD_ORGANISATION, startInProcess } from '../loadtest/seed';
import { seedProject } from '../testing/projects';

/**
 * The small organisation of the upgrade reference (D153), seeded into an empty migrated database:
 *
 * - "Example Organisation" (example.org), registered, with 2 departments.
 * - 6 people: the Administrator admin@example.org and five Members with dummy names.
 * - 3 Active projects. The Administrator is Owner of each, so all three are listed for them; each has its own Project
 *   Manager and two Members. Each project has 2 tasks and 1 decision, proposed by the PM and authorised by the Owner.
 * - The first project also has a note with an extraction run of 2 proposals waiting for review, a person's proposal
 *   waiting, and a discussion of 2 messages.
 * - The go-live checklist ticked and closed.
 *
 * Notes, proposals, records and the discussion are written through the real HTTP routes of an in-process app, so the side
 * tables are as the app makes them. All names are dummy.
 */
export const REFERENCE_ADMIN = `admin@${LOAD_DOMAIN}`;

const PEOPLE: Array<{ local: string; name: string }> = [
  { local: 'ada', name: 'Ada Example' },
  { local: 'ben', name: 'Ben Example' },
  { local: 'cleo', name: 'Cleo Example' },
  { local: 'dan', name: 'Dan Example' },
  { local: 'eve', name: 'Eve Example' },
];
const DEPARTMENTS = ['Operations', 'Finance'];
const PROJECTS = ['Office move', 'Annual survey', 'Supplier review'];

export interface ReferenceSummary {
  users: number;
  departments: number;
  projects: number;
  tasks: number;
  decisions: number;
  pendingProposals: number;
  notes: number;
  threads: number;
  checklistClosed: boolean;
}

type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;

function must(r: { status: number; body: any }, what: string): any {
  if (r.status >= 300) throw new Error(`Seeding ${what} answered ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
  return r.body;
}

/** Refuses anything but an empty migrated database. */
async function assertEmpty(pool: Pool): Promise<void> {
  const org = (await pool.query(`SELECT count(*)::int AS n FROM organisation`)).rows[0].n;
  const users = (await pool.query(`SELECT count(*)::int AS n FROM users`)).rows[0].n;
  if (org > 0 || users > 0) throw new Error('The upgrade reference needs an empty migrated database; this one already has an organisation or people in it.');
}

export async function seedReference(pool: Pool, databaseUrl: string): Promise<ReferenceSummary> {
  await assertEmpty(pool);
  const adminId = uuidv7();
  await pool.query(`INSERT INTO users (id, email, display_name, role) VALUES ($1, $2, 'Avery Admin', 'enterprise_administrator')`, [adminId, REFERENCE_ADMIN]);
  const ids = new Map<string, string>();
  for (const p of PEOPLE) {
    const id = uuidv7();
    await pool.query(`INSERT INTO users (id, email, display_name, role) VALUES ($1, $2, $3, 'member')`, [id, `${p.local}@${LOAD_DOMAIN}`, p.name]);
    ids.set(p.local, id);
  }
  await pool.query(`INSERT INTO eligible_domains (id, domain, added_by, added_at) VALUES ($1, $2, $3, now())`, [uuidv7(), LOAD_DOMAIN, adminId]);
  await pool.query(
    `INSERT INTO organisation (id, name, registered_by, registered_at, updated_by, updated_at) VALUES (1, $1, $2, now(), $2, now())`,
    [LOAD_ORGANISATION, adminId],
  );
  const departments: string[] = [];
  for (const name of DEPARTMENTS) {
    const id = uuidv7();
    await pool.query(`INSERT INTO departments (id, name, created_by, created_at) VALUES ($1, $2, $3, now())`, [id, name, adminId]);
    departments.push(id);
  }
  // Project p: PM ada/ben/cleo, Members dan and eve, the Administrator as Owner.
  const pms = ['ada', 'ben', 'cleo'];
  const projects: string[] = [];
  for (const [i, name] of PROJECTS.entries()) {
    projects.push(
      await seedProject(pool, {
        name,
        status: 'active',
        departmentId: departments[i % departments.length],
        members: [
          { userId: ids.get(pms[i]) as string, role: 'pm' },
          { userId: adminId, role: 'owner' },
          { userId: ids.get('dan') as string, role: 'member' },
          { userId: ids.get('eve') as string, role: 'member' },
        ],
      }),
    );
  }

  const app = await startInProcess(databaseUrl);
  try {
    const admin: Call = await app.signIn(REFERENCE_ADMIN);
    for (const [i, projectId] of projects.entries()) {
      const pm: Call = await app.signIn(`${pms[i]}@${LOAD_DOMAIN}`);
      for (const [k, text] of [`Book the rooms for ${PROJECTS[i]}`, `Write the plan for ${PROJECTS[i]}`].entries()) {
        const proposal = must(await pm('POST', `/projects/${projectId}/proposals`, { kind: 'action', text }), 'a task proposal').proposal.id;
        must(await admin('POST', `/proposals/${proposal}/authorise`, { assigneeId: ids.get(k === 0 ? 'dan' : 'eve'), dueOn: '2027-01-29' }), 'a task');
      }
      const decision = must(await pm('POST', `/projects/${projectId}/proposals`, { kind: 'decision', text: `Run ${PROJECTS[i]} in two phases` }), 'a decision proposal').proposal.id;
      must(await admin('POST', `/proposals/${decision}/authorise`, { rationale: 'Agreed at the project meeting' }), 'a decision');
      if (i !== 0) continue;

      // A note with proposals waiting for review: an extraction run written as the worker writes a finished one.
      const note = must(
        await pm('POST', `/projects/${projectId}/notes`, { title: 'Kick-off meeting', text: 'The team agreed to move in March.\nRisk: the lift may be out of service.' }),
        'a note',
      );
      const versionId = note.version.id as string;
      const runId = uuidv7();
      await pool.query(
        `INSERT INTO extraction_runs (id, source_version_id, requested_by, status, item_count, unlocated_count, created_at, finished_at)
         VALUES ($1, $2, $3, 'succeeded', 2, 0, now(), now())`,
        [runId, versionId, ids.get(pms[i])],
      );
      const items: Array<[string, string, string]> = [
        ['decision', 'Move in March', 'The team agreed to move in March.'],
        ['risk', 'The lift may be out of service', 'Risk: the lift may be out of service.'],
      ];
      let start = 0;
      for (const [position, [kind, text, quote]] of items.entries()) {
        await pool.query(
          `INSERT INTO extraction_items (id, run_id, source_version_id, position, kind, text, quote, quote_start, quote_end, quote_matches, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, now())`,
          [uuidv7(), runId, versionId, position, kind, text, quote, start, start + quote.length],
        );
        start += quote.length + 1;
      }
      must(await pm('POST', `/projects/${projectId}/proposals`, { kind: 'question', text: 'Who signs off the move?' }), 'a waiting proposal');

      const thread = must(await pm('POST', `/projects/${projectId}/threads`, { kind: 'discussion', title: 'Moving day' }), 'a discussion');
      must(await pm('POST', `/threads/${thread.id}/messages`, { body: 'Shall we move on a Saturday?' }), 'a message');
      must(await admin('POST', `/threads/${thread.id}/messages`, { body: 'Saturday works for the building team.' }), 'a message');
    }
  } finally {
    await app.app.close();
  }

  // The go-live checklist ticked and closed, as refreshChecklist closes it.
  await pool.query(`UPDATE golive_steps SET ticked_at = now(), ticked_by = $1 WHERE ticked_at IS NULL`, [adminId]);
  await pool.query(`UPDATE golive_checklist SET closed_at = now() WHERE id = 1`);
  await pool.query(`UPDATE notification_settings SET notices_from = now() WHERE id = 1`);
  await pool.query(`INSERT INTO golive_events (id, step_key, action, actor_id, note, at) VALUES ($1, NULL, 'closed', NULL, NULL, now())`, [uuidv7()]);

  const count = async (sql: string) => (await pool.query(sql)).rows[0].n as number;
  return {
    users: await count(`SELECT count(*)::int AS n FROM users`),
    departments: await count(`SELECT count(*)::int AS n FROM departments`),
    projects: await count(`SELECT count(*)::int AS n FROM projects`),
    tasks: await count(`SELECT count(*)::int AS n FROM tasks`),
    decisions: await count(`SELECT count(*)::int AS n FROM decisions`),
    pendingProposals:
      (await count(`SELECT count(*)::int AS n FROM human_proposals WHERE review_status = 'pending'`)) +
      (await count(`SELECT count(*)::int AS n FROM extraction_items`)),
    notes: await count(`SELECT count(*)::int AS n FROM sources WHERE kind = 'notes'`),
    threads: await count(`SELECT count(*)::int AS n FROM discussion_threads`),
    checklistClosed: (await pool.query(`SELECT closed_at IS NOT NULL AS c FROM golive_checklist WHERE id = 1`)).rows[0].c as boolean,
  };
}
