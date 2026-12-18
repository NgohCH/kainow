import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { Pool } from 'pg';
import { loadDatabaseConfig } from '../config';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { runMigrations } from './migrate';

const migrationsDir = loadDatabaseConfig({ DATABASE_URL: 'x' }).migrationsDir;

/** Migration 0067 (docs/performance/2026-12-review.md, finding 3): two lookups that used to read the whole table. */
describe('migration 0067 (lookup indexes)', { skip: SKIP_NO_DB }, () => {
  let pool: Pool;

  before(async () => {
    pool = new Pool({ connectionString: testDatabaseUrl() });
    await resetPublicSchema(pool);
    await runMigrations(pool, migrationsDir);
  });
  after(async () => {
    await pool.end();
  });

  async function indexDef(name: string): Promise<string | undefined> {
    return (await pool.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = $1`, [name])).rows[0]?.indexdef;
  }

  /** The plan PostgreSQL would use with sequential scans priced out: shows the index can serve the lookup. */
  async function planWithoutSeqScan(sql: string): Promise<string> {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL enable_seqscan = off');
      const rows = (await c.query<{ 'QUERY PLAN': string }>(`EXPLAIN ${sql}`)).rows;
      await c.query('ROLLBACK');
      return rows.map((r) => r['QUERY PLAN']).join('\n');
    } finally {
      c.release();
    }
  }

  test('the follow-up of a task is found by index (the Work tab\'s "followed by")', async () => {
    assert.match((await indexDef('tasks_follows_idx')) ?? '', /ON public\.tasks USING btree \(follows_task_id\) WHERE \(follows_task_id IS NOT NULL\)/);
    const plan = await planWithoutSeqScan(
      `SELECT n.id FROM tasks n WHERE n.follows_task_id = '00000000-0000-7000-8000-000000000001'::uuid ORDER BY n.authorised_at, n.id LIMIT 1`,
    );
    assert.match(plan, /tasks_follows_idx/);
  });

  test("a project's decisions are found by index", async () => {
    assert.match((await indexDef('decisions_project_idx')) ?? '', /ON public\.decisions USING btree \(project_id\)/);
    const plan = await planWithoutSeqScan(`SELECT d.id FROM decisions d WHERE d.project_id = '00000000-0000-7000-8000-000000000001'::uuid`);
    assert.match(plan, /decisions_project_idx/);
  });
});
