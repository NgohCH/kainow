import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Pool } from 'pg';
import type { OidcIssuers } from '../auth/oidc/providers';
import { createApp } from '../bootstrap';
import type { AutomaticAnalysis } from '../discussion/automatic-analysis';
import type { AnalysisQueue } from '../analysis/queue';
import type { AssistQueue } from '../assist/queue';
import { NO_MEETING_END_HOOK, type MeetingEndHook } from '../discussion/meetings.service';
import type { StorageConnectorFactory } from '../storage/connector-factory';
import { loadConfig } from '../config';
import { runMigrations } from '../db/migrate';
import { TEST_APP_PASSWORD, asAppRole, resetPublicSchema, testDatabaseUrl } from './db';
import { ensureAppRole } from '../db/app-role';
import { CaptureSender, FakeClock, testEnv } from './fakes';
import { seedOrganisation } from './projects';

export interface Reply {
  status: number;
  body: any;
}

/** A signed-in person: every request carries their session cookie and anti-forgery token. */
export interface Client {
  userId: string;
  request(method: string, path: string, body?: unknown): Promise<Reply>;
  /** Sends raw bytes (a file upload) with the given type. */
  upload(method: string, path: string, body: Buffer, contentType: string): Promise<Reply>;
  /** A request answered with a file: status, headers and its bytes. A body is sent as given, with its type. */
  download(method: string, path: string, body?: { bytes: Buffer; contentType: string }): Promise<{ status: number; headers: Headers; bytes: Buffer }>;
  /** A request whose answer is read as sent (a download, a redirect, or headers to check): status, headers and the text. A body is sent as JSON. */
  raw(method: string, path: string, body?: unknown): Promise<{ status: number; headers: Headers; text: string }>;
  /** Like raw, but sends the given text as the JSON body exactly as written (for malformed bodies). */
  rawText(method: string, path: string, text: string): Promise<{ status: number; headers: Headers; text: string }>;
}

/** A queued email as the tests see it. */
export interface OutboxRow {
  id: string;
  to_address: string;
  subject: string;
  text_body: string;
  kind: string;
  project_id: string | null;
  status: string;
}

export interface TestApp {
  app: INestApplication;
  /** The owning superuser: for setting up and checking data. */
  pool: Pool;
  /** kainow_app, the limited account the app itself uses (D170). */
  appPool: Pool;
  base: string;
  clock: FakeClock;
  sender: CaptureSender;
  /** Emails written to the outbox (to one address, or all), oldest first. */
  outbox(email?: string): Promise<OutboxRow[]>;
  /** The invitation link in the latest invitation email queued for this address; throws when there is none. */
  lastInvitationLink(email: string): Promise<string>;
  /** Signs in an existing account by its emailed code. */
  signIn(email: string): Promise<Client>;
  /** A request with no session. */
  anonymous(method: string, path: string, body?: unknown): Promise<Reply>;
  close(): Promise<void>;
}

/** A multipart body holding one file (and an optional title), as a browser sends it. */
export async function multipart(filename: string, bytes: Buffer, title?: string): Promise<{ bytes: Buffer; contentType: string }> {
  const form = new FormData();
  if (title !== undefined) form.set('title', title);
  form.set('file', new Blob([new Uint8Array(bytes)]), filename);
  const req = new Request('http://localhost/', { method: 'POST', body: form });
  return { bytes: Buffer.from(await req.arrayBuffer()), contentType: req.headers.get('content-type') as string };
}

/** A multipart upload of one file (and an optional title) by a signed-in person. */
export async function uploadFile(client: Client, path: string, filename: string, bytes: Buffer, title?: string): Promise<Reply> {
  const body = await multipart(filename, bytes, title);
  return client.upload('POST', path, body.bytes, body.contentType);
}

async function send(base: string, method: string, path: string, body: unknown, headers: Record<string, string>): Promise<Reply> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

/**
 * Starts the whole application on an empty migrated database, with a fake clock and a code-capturing sender.
 * The organisation is already set up unless `organisation: false` (for onboarding tests).
 * `existingDatabase: true` starts it on the test database as it is: no reset, no migrations, no organisation seeded
 * (the upgrade test restores a reference database and migrates it first).
 */
/** Ending a meeting does nothing unless a test gives a hook, or an analysis queue (then the real hook requests the final draft). */
export async function startTestApp(startAt = Date.UTC(2026, 10, 9, 2, 0, 0), opts: { organisation?: boolean; emailNudge?: { nudge(): Promise<void> }; meetingEndHook?: MeetingEndHook; automaticAnalysis?: AutomaticAnalysis; analysisQueue?: AnalysisQueue; assistQueue?: AssistQueue; protectedKeyFile?: string; storageConnectors?: StorageConnectorFactory; fanOutNudge?: { nudge(): Promise<void> }; oidcIssuers?: OidcIssuers; trustProxy?: number; idleMinutes?: number; existingDatabase?: boolean } = {}): Promise<TestApp> {
  const sender = new CaptureSender();
  const clock = new FakeClock(startAt);
  const config = loadConfig({ ...testEnv(testDatabaseUrl() as string), ...(opts.protectedKeyFile ? { KAINOW_PROTECTED_KEY_FILE: opts.protectedKeyFile } : {}), ...(opts.trustProxy ? { TRUST_PROXY: String(opts.trustProxy) } : {}) });
  // Most suites move the clock by hours; only the idle tests turn the idle limit on.
  config.auth.idleMinutes = opts.idleMinutes ?? 0;
  const pool = new Pool({ connectionString: config.databaseUrl });
  if (!opts.existingDatabase) {
    await resetPublicSchema(pool);
    await runMigrations(pool, config.migrationsDir);
    if (opts.organisation !== false) await seedOrganisation(pool);
  }
  // D170: the app under test logs in as kainow_app, as api does in production, so every HTTP test also proves the app
  // needs no more than that account's rights. `pool` stays the owning superuser, for setting up and checking data.
  await ensureAppRole(pool, TEST_APP_PASSWORD);
  config.databaseUrl = asAppRole(config.databaseUrl);
  const appPool = new Pool({ connectionString: config.databaseUrl });
  const app = await createApp(config, { codeSender: sender, clock: clock.now, logger: false, extractionQueue: { enqueue: async () => undefined }, emailNudge: opts.emailNudge ?? { nudge: async () => undefined }, meetingEndHook: opts.meetingEndHook ?? (opts.analysisQueue ? undefined : NO_MEETING_END_HOOK), automaticAnalysis: opts.automaticAnalysis, analysisQueue: opts.analysisQueue ?? { enqueue: async () => undefined }, assistQueue: opts.assistQueue ?? { enqueue: async () => undefined }, storageConnectors: opts.storageConnectors, fanOutNudge: opts.fanOutNudge ?? { nudge: async () => undefined }, oidcIssuers: opts.oidcIssuers });
  await app.listen(0);
  const base = await app.getUrl();

  async function signIn(email: string): Promise<Client> {
    await send(base, 'POST', '/auth/request-code', { email }, {});
    const res = await fetch(`${base}/auth/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code: sender.lastCode(email) }),
    });
    if (res.status !== 200) throw new Error(`Sign-in failed for ${email}: ${res.status}`);
    const cookie = (res.headers.getSetCookie()[0] ?? '').split(';')[0];
    const { csrfToken, user } = (await res.json()) as { csrfToken: string; user: { id: string } };
    // A fresh code may be requested at once by the next sign-in of the same person.
    clock.advanceSeconds(61);
    return {
      userId: user.id,
      request: (method, path, body) => send(base, method, path, body, { Cookie: cookie, 'X-CSRF-Token': csrfToken }),
      upload: async (method, path, body, contentType) => {
        const res = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken, 'Content-Type': contentType }, body: new Uint8Array(body) });
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : undefined };
      },
      download: async (method, path, body) => {
        const res = await fetch(`${base}${path}`, {
          method,
          headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken, ...(body ? { 'Content-Type': body.contentType } : {}) },
          body: body ? new Uint8Array(body.bytes) : undefined,
        });
        return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
      },
      raw: async (method, path, body) => {
        const res = await fetch(`${base}${path}`, {
          method,
          headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          // A redirect is the answer under test, not something to follow.
          redirect: 'manual',
        });
        return { status: res.status, headers: res.headers, text: await res.text() };
      },
      rawText: async (method, path, text) => {
        const res = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' }, body: text });
        return { status: res.status, headers: res.headers, text: await res.text() };
      },
    };
  }

  async function outbox(email?: string): Promise<OutboxRow[]> {
    const { rows } = await pool.query(
      `SELECT id, to_address, subject, text_body, kind, project_id, status FROM email_outbox
        WHERE ($1::text IS NULL OR to_address = $1) ORDER BY created_at, id`,
      [email ?? null],
    );
    return rows as OutboxRow[];
  }

  async function lastInvitationLink(email: string): Promise<string> {
    const found = (await outbox(email)).filter((r) => r.kind === 'invitation').pop();
    const link = found?.text_body.match(/https?:\/\/\S+#\/invitations\/\S+/)?.[0];
    if (!link) throw new Error(`no invitation was queued for ${email}`);
    return link;
  }

  return {
    app,
    pool,
    appPool,
    base,
    clock,
    sender,
    outbox,
    lastInvitationLink,
    signIn,
    anonymous: (method, path, body) => send(base, method, path, body, {}),
    close: async () => {
      await app.close();
      await appPool.end();
      await pool.end();
    },
  };
}
