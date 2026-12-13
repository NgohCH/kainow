import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, NOTICE_HEADER, RESTART_MESSAGE, RESTART_RETRY_MS, api, isRestarting, onRestarting, onSessionEnded, replyLost, resetServerClockForTests, serverNow, resetRestartForTests, setCsrfToken, setRestartEnv } from './api.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  resetRestartForTests();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** /health as the restart watch sees it: down (network error), Kainow ok, a proxy's error page, the notice page. */
type Health = 'down' | 'ok' | 'proxy502' | 'proxy504' | 'notice';

/** A scripted restart: timers run when the test says, /health answers as the test says. */
function restartEnv(healthAnswers: Health[]) {
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const env = {
    timers,
    healthCalls: [] as string[],
    reloaded: 0,
    fetch: async (url: string) => {
      env.healthCalls.push(url);
      const a = healthAnswers.shift() ?? 'down';
      if (a === 'down') throw new TypeError('Failed to fetch');
      const headers = new Headers(a === 'notice' ? { [NOTICE_HEADER]: '1' } : {});
      return { ok: a === 'ok', headers };
    },
    setTimeout: (fn: () => void, ms: number) => {
      timers.push({ fn, ms });
    },
    reload: () => {
      env.reloaded++;
    },
  };
  return env;
}

async function runNextTimer(env: ReturnType<typeof restartEnv>) {
  const next = env.timers.shift();
  assert.ok(next, 'a retry is scheduled');
  next.fn();
  await new Promise((r) => setTimeout(r, 0));
}

test('a network failure while the last banner was update maintenance shows the restart message and retries every 15 s', async () => {
  assert.equal(RESTART_MESSAGE, 'Kainow is restarting after an update…');
  const env = restartEnv(['down', 'proxy502', 'proxy504', 'notice']);
  setRestartEnv(env);
  const seen: boolean[] = [];
  onRestarting((on) => seen.push(on));

  globalThis.fetch = (async () => json({ protective: true, reason: 'update', text: 'Kainow is being updated.' })) as typeof fetch;
  await api.get('/operations/banner');

  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  await assert.rejects(api.get('/projects'), (e: unknown) => e instanceof ApiError && e.message === RESTART_MESSAGE && e.code === 'restarting');
  assert.equal(isRestarting(), true);
  assert.deepEqual(seen, [true]);

  // Every 15 seconds /health is asked. A network error or a proxy's 502/504 page keeps waiting (final review #38); the
  // notice page (503 with its mark, for ever after a failed update) reloads, so people see the notice.
  assert.deepEqual(env.timers.map((x) => x.ms), [RESTART_RETRY_MS]);
  assert.equal(RESTART_RETRY_MS, 15_000);
  await runNextTimer(env); // down
  assert.deepEqual(env.timers.map((x) => x.ms), [15_000]);
  await runNextTimer(env); // a proxy's 502
  await runNextTimer(env); // a proxy's 504
  assert.equal(env.reloaded, 0);
  assert.equal(isRestarting(), true);
  await runNextTimer(env); // the notice page
  assert.equal(env.reloaded, 1);
  assert.deepEqual(env.healthCalls, ['/health', '/health', '/health', '/health']);
  assert.equal(env.timers.length, 0, 'no more retries after the reload');

  // A second failure while restarting starts no second watch.
  await assert.rejects(api.get('/projects'));
});

test('behind a proxy: a 502 page while update maintenance was on starts the watch, which reloads when /health is ok', async () => {
  const env = restartEnv(['proxy502', 'ok']);
  setRestartEnv(env);
  globalThis.fetch = (async () => json({ protective: true, reason: 'update' })) as typeof fetch;
  await api.get('/operations/banner');
  globalThis.fetch = (async () => new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })) as typeof fetch;
  await assert.rejects(api.get('/projects'), (e: unknown) => e instanceof ApiError && e.message === RESTART_MESSAGE && e.code === 'restarting');
  assert.equal(isRestarting(), true);
  await runNextTimer(env); // the proxy still answers 502
  assert.equal(env.reloaded, 0);
  await runNextTimer(env); // Kainow is back
  assert.equal(env.reloaded, 1);
});

test('without update maintenance a proxy 502 is an ordinary error; the notice page always starts the watch', async () => {
  const env = restartEnv([]);
  setRestartEnv(env);
  globalThis.fetch = (async () => new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })) as typeof fetch;
  await assert.rejects(api.get('/projects'), (e: unknown) => e instanceof ApiError && e.status === 502);
  assert.equal(isRestarting(), false);
  globalThis.fetch = (async () => new Response('<html>notice</html>', { status: 503, headers: { 'Content-Type': 'text/html', [NOTICE_HEADER]: '1' } })) as typeof fetch;
  await assert.rejects(api.get('/projects'), (e: unknown) => e instanceof ApiError && e.message === RESTART_MESSAGE);
  assert.equal(isRestarting(), true);
});

test('an update refusal (503 update_in_progress) also counts as update maintenance', async () => {
  const env = restartEnv([]);
  setRestartEnv(env);
  globalThis.fetch = (async () =>
    json({ code: 'update_in_progress', message: 'Kainow is being updated. Nothing you have saved is affected; try again in a few minutes.' }, 503)) as typeof fetch;
  await assert.rejects(api.post('/projects', {}), (e: unknown) => e instanceof ApiError && e.code === 'update_in_progress');
  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  await assert.rejects(api.get('/projects'), (e: unknown) => e instanceof ApiError && e.message === RESTART_MESSAGE);
  assert.equal(env.timers.length, 1);
});

test('without update maintenance a network failure is the usual message and nothing retries', async () => {
  const env = restartEnv([]);
  setRestartEnv(env);
  globalThis.fetch = (async () => json({ protective: true })) as typeof fetch;
  await api.get('/operations/banner'); // low-space protection, not an update
  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  await assert.rejects(api.get('/projects'), (e: unknown) => e instanceof ApiError && e.message.startsWith('Cannot reach the Kainow server'));
  assert.equal(isRestarting(), false);
  assert.equal(env.timers.length, 0);

  // Update maintenance that has ended is forgotten.
  globalThis.fetch = (async () => json({ protective: true, reason: 'update' })) as typeof fetch;
  await api.get('/operations/banner');
  globalThis.fetch = (async () => json({ protective: false })) as typeof fetch;
  await api.get('/operations/banner');
  globalThis.fetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  await assert.rejects(api.get('/projects'), (e: unknown) => e instanceof ApiError && e.message.startsWith('Cannot reach'));
});

test('two reads of the same address at once share one request, each with its own copy; a later read asks again (D144)', async () => {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return json({ projects: [{ id: 'p1' }] });
  }) as typeof fetch;
  const [a, b] = await Promise.all([api.get<{ projects: Array<{ id: string }> }>('/dashboard/me?x=1'), api.get<{ projects: Array<{ id: string }> }>('/dashboard/me?x=1')]);
  assert.equal(asked.length, 1);
  assert.deepEqual(a, b);
  a.projects.push({ id: 'changed' });
  assert.equal(b.projects.length, 1, 'one caller changing its reply does not change the other');
  await api.get('/dashboard/me?x=1');
  await api.get('/dashboard/me?x=2');
  assert.equal(asked.length, 3);
});

/** A fetch whose replies the test releases one by one, recording each request's method and address. */
function heldFetch() {
  const asked: string[] = [];
  const waiting: Array<() => void> = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? 'GET'} ${url}`);
    return new Promise<Response>((resolve) => waiting.push(() => resolve(json({ asked: asked.length }))));
  }) as typeof fetch;
  return { asked, releaseAll: () => waiting.splice(0).forEach((r) => r()) };
}

test('a read of /dashboard/me issued after a write sends a request of its own, even while an earlier read is on its way (D144)', async () => {
  const f = heldFetch();
  const before = api.get('/dashboard/me?x=1');
  const write = api.post('/me/preferences', { theme: 'dark' });
  const after = api.get('/dashboard/me?x=1');
  assert.deepEqual(f.asked.map((a) => a.split(' ')[0]), ['GET', 'POST', 'GET']);
  f.releaseAll();
  await Promise.all([before, write, after]);
});

test('after sign-out the next read of /dashboard/me sends a request of its own, even while the earlier one is pending (D144)', async () => {
  const f = heldFetch();
  const earlier = api.get('/dashboard/me?x=1');
  const logout = api.post('/auth/logout');
  const next = api.get('/dashboard/me?x=1');
  assert.equal(f.asked.filter((a) => a.startsWith('GET')).length, 2);
  // Signing in (a new session's token) forgets it too.
  const another = api.get('/dashboard/me?x=1');
  assert.equal(f.asked.filter((a) => a.startsWith('GET')).length, 2, 'shared while nothing changed');
  setCsrfToken('a-new-session');
  const signedIn = api.get('/dashboard/me?x=1');
  assert.equal(f.asked.filter((a) => a.startsWith('GET')).length, 3);
  f.releaseAll();
  await Promise.all([earlier, logout, next, another, signedIn]);
  setCsrfToken(null);
});

test('the figures, closure, deadline review, proposals and pending changes of a project read at once share one request (U11)', async () => {
  const f = heldFetch();
  const paths = ['/projects/p1/dashboard', '/projects/p1/closure', '/projects/p1/deadline-review', '/projects/p1/proposals', '/projects/p1/changes?status=pending', '/notifications/unread-count'];
  const reads = [...paths, ...paths].map((p) => api.get(p));
  assert.equal(f.asked.length, 6);
  // Another project, or another query, is another read.
  reads.push(api.get('/projects/p2/dashboard'), api.get('/projects/p1/changes?status=all'));
  assert.equal(f.asked.length, 8);
  f.releaseAll();
  await Promise.all(reads);
});

test('reads of any other address are never shared (D144)', async () => {
  const f = heldFetch();
  const reads = [api.get('/projects'), api.get('/projects'), api.get('/dashboard/mine'), api.get('/dashboard/mine'), api.get('/projects/p1/tasks'), api.get('/projects/p1/tasks'), api.get('/projects/p1/proposals/x'), api.get('/projects/p1/proposals/x')];
  assert.equal(f.asked.length, 8);
  f.releaseAll();
  await Promise.all(reads);
});

test('a 401 from a page of the app tells the session-ended listeners; a 401 from /auth/* does not', async () => {
  let ended = 0;
  const off = onSessionEnded(() => ended++);
  globalThis.fetch = (async () => json({ message: 'Sign in first.' }, 401)) as typeof fetch;
  await assert.rejects(api.get('/projects'), (e: unknown) => e instanceof ApiError && e.status === 401);
  assert.equal(ended, 1);
  await assert.rejects(api.post('/auth/verify', { email: 'a@example.org', code: '000000' }), (e: unknown) => e instanceof ApiError && e.status === 401);
  await assert.rejects(api.get('/auth/session'), (e: unknown) => e instanceof ApiError && e.status === 401);
  assert.equal(ended, 1);
  off();
  await assert.rejects(api.get('/projects'));
  assert.equal(ended, 1);
});

test("a file asked for with a POST comes back as it is; a refusal is thrown in the server's words", async () => {
  setCsrfToken('a-token');
  let sent: RequestInit | undefined;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    sent = init;
    return new Response('{"not": "read"');
  }) as typeof fetch;
  const form = new FormData();
  assert.equal(await (await api.postForFile('/contracts/uploads/fixes', form)).text(), '{"not": "read"');
  assert.equal(sent?.method, 'POST');
  assert.equal(sent?.body, form);
  assert.equal((sent?.headers as Record<string, string>)['X-CSRF-Token'], 'a-token');
  globalThis.fetch = (async () => json({ message: 'The file is larger than 2 MB.' }, 400)) as typeof fetch;
  await assert.rejects(api.postForFile('/contracts/uploads/fixes', form), (e: unknown) => e instanceof ApiError && e.status === 400 && e.message === 'The file is larger than 2 MB.');
  setCsrfToken(null);
});

test('a reply is lost when the server may have done the work all the same', () => {
  assert.equal(replyLost(new ApiError('Cannot reach the Kainow server.', 0)), true);
  assert.equal(replyLost(new TypeError('the body was cut off')), true);
  assert.equal(replyLost(new ApiError('The server answered 500.', 500)), true);
  assert.equal(replyLost(new ApiError('The server answered 502.', 502)), true);
  assert.equal(replyLost(new ApiError('Kainow is read-only.', 503, { code: 'protective_read_only' })), false, 'refused before anything was done');
  assert.equal(replyLost(new ApiError('Changed.', 409)), false);
});

test('the server clock is read from the Date header, so a wrong browser clock does not matter', async () => {
  resetServerClockForTests();
  const ahead = new Date(Date.now() + 3_600_000).toUTCString();
  globalThis.fetch = (async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json', Date: ahead } })) as typeof fetch;
  await api.get('/projects');
  const diff = serverNow() - Date.now();
  assert.ok(diff > 3_590_000 && diff < 3_610_000, `offset ${diff}`);
  resetServerClockForTests();
  assert.ok(Math.abs(serverNow() - Date.now()) < 50);
});
