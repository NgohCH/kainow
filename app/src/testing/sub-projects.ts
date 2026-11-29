import assert from 'node:assert/strict';
import type { Pool } from 'pg';
import { uuidv7 } from '../common/uuid7';
import type { Client, TestApp } from './http';
import { seedDepartment, seedProject, seedUser } from './projects';

/**
 * Test fixtures for parent projects and sub-projects (D144). `seedSiblings` builds the family the sibling-wall suite
 * uses; `seedSubProjects` makes many sub-projects quickly, straight in the database, for query-count tests.
 */

/** One sub-project of the family: its id, its name and the Member who belongs to it only. */
export interface Sibling {
  id: string;
  name: string;
  memberId: string;
  email: string;
  member: Client;
}

export interface SiblingFamily {
  dept: string;
  parent: { id: string; name: string };
  a: Sibling;
  b: Sibling;
  /** The shared leadership: Project Manager and Owner of the parent, and through their copies of every sub-project. */
  ids: { admin: string; pm: string; own: string; outsider: string };
  pm: Client;
  own: Client;
  admin: Client;
  outsider: Client;
}

/** Makes `example.org` an eligible domain (needed to create projects through the API). */
export async function allowExampleDomain(pool: Pool, adminId: string): Promise<void> {
  await pool.query(
    `INSERT INTO eligible_domains (id, domain, added_by, added_at) SELECT $1, 'example.org', $2, now()
      WHERE NOT EXISTS (SELECT 1 FROM eligible_domains WHERE domain = 'example.org' AND removed_at IS NULL)`,
    [uuidv7(), adminId],
  );
}

/** Marks a seeded project as a parent of sub-projects. */
export async function markParent(pool: Pool, projectId: string): Promise<void> {
  await pool.query(`UPDATE projects SET is_parent = true WHERE id = $1`, [projectId]);
}

/**
 * An Active parent ("Full accreditation") led by a Project Manager and an Owner, with two Active sub-projects made
 * through the API (so each holds the leadership's copies), and a Member in each sub-project only. Names are given so a
 * test can make a sibling's name a marker word.
 */
export async function seedSiblings(t: TestApp, names: { parent?: string; a?: string; b?: string } = {}): Promise<SiblingFamily> {
  const admin = await seedUser(t.pool, 'admin@example.org', 'enterprise_administrator');
  const pm = await seedUser(t.pool, 'pm@example.org');
  const own = await seedUser(t.pool, 'own@example.org');
  const memA = await seedUser(t.pool, 'mem-a@example.org');
  const memB = await seedUser(t.pool, 'mem-b@example.org');
  const outsider = await seedUser(t.pool, 'outsider@example.org');
  await allowExampleDomain(t.pool, admin);
  const dept = await seedDepartment(t.pool, 'Registry');
  const parentName = names.parent ?? 'Full accreditation';
  const parent = await seedProject(t.pool, {
    status: 'active',
    name: parentName,
    departmentId: dept,
    members: [
      { userId: pm, role: 'pm' },
      { userId: own, role: 'owner' },
    ],
  });
  await markParent(t.pool, parent);
  const pmClient = await t.signIn('pm@example.org');
  const sub = async (name: string, memberId: string, email: string): Promise<Sibling> => {
    const r = await pmClient.request('POST', `/projects/${parent}/sub-projects`, { name });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const id = r.body.id as string;
    await t.pool.query(`UPDATE projects SET status = 'active' WHERE id = $1`, [id]);
    await t.pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on) VALUES ($1, $2, $3, 'member', '2026-11-01')`, [uuidv7(), id, memberId]);
    return { id, name, memberId, email, member: await t.signIn(email) };
  };
  const a = await sub(names.a ?? 'Programme Aster', memA, 'mem-a@example.org');
  const b = await sub(names.b ?? 'Programme Birch', memB, 'mem-b@example.org');
  return {
    dept,
    parent: { id: parent, name: parentName },
    a,
    b,
    ids: { admin, pm, own, outsider },
    pm: pmClient,
    own: await t.signIn('own@example.org'),
    admin: await t.signIn('admin@example.org'),
    outsider: await t.signIn('outsider@example.org'),
  };
}

/**
 * `count` Active sub-projects of `parentId`, written straight to the database (no settings copied): each holds a copy of
 * every parent membership not revoked, as the shared leadership would. For tests that need many sub-projects quickly.
 */
export async function seedSubProjects(pool: Pool, parentId: string, count: number, namePrefix = 'Branch'): Promise<string[]> {
  const parent = (await pool.query(`SELECT owning_department_id AS dept FROM projects WHERE id = $1`, [parentId])).rows[0];
  const leadership = (await pool.query(`SELECT id, user_id AS "userId", role FROM memberships WHERE project_id = $1 AND revoked_at IS NULL ORDER BY id`, [parentId])).rows;
  const made: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = await seedProject(pool, { status: 'active', name: `${namePrefix} ${String(i + 1).padStart(3, '0')}`, departmentId: parent.dept, members: [] });
    await pool.query(`UPDATE projects SET parent_id = $2 WHERE id = $1`, [id, parentId]);
    for (const m of leadership) {
      await pool.query(`INSERT INTO memberships (id, project_id, user_id, role, starts_on, from_parent) VALUES ($1, $2, $3, $4, '2026-11-01', $5)`, [uuidv7(), id, m.userId, m.role, m.id]);
    }
    made.push(id);
  }
  return made;
}
