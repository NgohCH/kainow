import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { Pool } from 'pg';
import { AnalysisTick } from '../analysis/tick';
import { loadConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { EmailDispatcher } from '../email/dispatcher';
import type { MailTransport } from '../email/transport';
import { Sweep } from '../notifications/sweep';
import { runOpsSweep } from '../ops/sweep-ops';
import { SpendService } from '../spend/spend.service';
import { SKIP_NO_DB, resetPublicSchema, testDatabaseUrl } from '../testing/db';
import { testEnv } from '../testing/fakes';
import { startTestApp } from '../testing/http';
import { REFERENCE_FILE, referenceSql, restoreReference } from './reference';

/**
 * D154: from v0.1.0 on, every version upgrades a v0.1 database in place. The reference (tests/upgrade/README.md) is
 * restored, the current migrations are applied to it, and the app and one worker tick must still work on that data.
 */
const SKIP_NO_REFERENCE = existsSync(REFERENCE_FILE) ? false : `the upgrade reference ${REFERENCE_FILE} is missing (npm run make-upgrade-reference, tests/upgrade/README.md)`;

test('the reference dump is read as SQL without psql meta-commands', () => {
  const dump = ['\\restrict abc', 'SET client_encoding = \'UTF8\';', 'CREATE TABLE public.t (a int);', '\\unrestrict abc', ''].join('\r\n');
  assert.equal(referenceSql(gzipSync(Buffer.from(dump))), "SET client_encoding = 'UTF8';\nCREATE TABLE public.t (a int);\n");
  // Only \restrict and \unrestrict go: a line of a multi-line text value may start with a backslash.
  const text = ['\\restrict abc', "INSERT INTO public.t VALUES ('first line", "\\second line');", '\\unrestrict abc'].join('\n');
  assert.equal(referenceSql(gzipSync(Buffer.from(text))), "INSERT INTO public.t VALUES ('first line\n\\second line');");
});

test('the reference database upgrades to the current migrations and still works', { skip: SKIP_NO_DB || SKIP_NO_REFERENCE }, async () => {
  const url = testDatabaseUrl() as string;
  const config = loadConfig(testEnv(url));
  const pool = new Pool({ connectionString: url });
  try {
    await resetPublicSchema(pool);
    await restoreReference(url, referenceSql(readFileSync(REFERENCE_FILE)));
    const before = (await pool.query(`SELECT count(*)::int AS n FROM schema_migrations`)).rows[0].n as number;
    assert.ok(before > 0, 'the reference holds its applied migrations');
    // Throws when a migration the reference has applied was changed since (D154 forbids it) or is missing.
    const result = await runMigrations(pool, config.migrationsDir);
    assert.equal(result.skipped.length, before);
  } finally {
    await pool.end();
  }

  // A clock a day after now: nothing in the reference lies in the future, and its last sign-in codes are not too recent.
  const t = await startTestApp(Date.now() + 24 * 60 * 60 * 1000, { existingDatabase: true });
  try {
    const admin = await t.signIn('admin@example.org');
    const projects = await admin.request('GET', '/projects');
    assert.equal(projects.status, 200, JSON.stringify(projects.body));
    assert.equal(projects.body.projects.length, 3);
    for (const p of projects.body.projects as Array<{ id: string }>) {
      const detail = await admin.request('GET', `/projects/${p.id}`);
      assert.equal(detail.status, 200, JSON.stringify(detail.body));
    }
    const golive = await admin.request('GET', '/go-live/summary');
    assert.equal(golive.status, 200, JSON.stringify(golive.body));
    assert.equal(golive.body.open, false, 'the go-live checklist stays closed');

    // One worker tick, as the worker's schedules run it (worker/main.ts): the sweep, the email dispatch, the analysis
    // decision and the operations checks.
    const warnings: string[] = [];
    const log = { warn: (m: string) => { warnings.push(m); } };
    const sent: string[] = [];
    const transport: MailTransport = { send: async (m) => { sent.push(m.to); return { messageId: null }; } };
    await new Sweep({ pool: t.appPool, clock: t.clock.now, appUrl: 'https://kainow.example.org', nudge: { nudge: async () => undefined }, log }).run();
    await new EmailDispatcher({ pool: t.pool, transport, from: 'Kainow <noreply@example.org>', clock: t.clock.now, log }).dispatchDue();
    await new AnalysisTick({ pool: t.pool, clock: t.clock.now, queue: { enqueue: async () => undefined }, spend: new SpendService(t.pool, t.clock.now), key: null }).run();
    await runOpsSweep(t.pool, t.clock.now());
    assert.deepEqual(warnings, []);
  } finally {
    await t.close();
  }
});
