import 'reflect-metadata';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SECURITY_HEADERS, createApp } from './bootstrap';
import { loadConfig } from './config';
import { SKIP_NO_DB, testDatabaseUrl } from './testing/db';
import { NO_FAN_OUT_NUDGE, testEnv } from './testing/fakes';

test('the web app is served without sign-in, with strict headers, and the API still needs sign-in', { skip: SKIP_NO_DB }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kainow-web-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Kainow</title>');
  const app = await createApp(loadConfig(testEnv(testDatabaseUrl() as string)), { logger: false, fanOutNudge: NO_FAN_OUT_NUDGE, webDir: dir, extractionQueue: { enqueue: async () => undefined } });
  await app.listen(0);
  try {
    const base = await app.getUrl();
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Kainow/);
    const csp = page.headers.get('content-security-policy') ?? '';
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.match(page.headers.get('permissions-policy') ?? '', /camera=\(\)/);
    assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin');
    // A refusal by the body parser itself carries every header too (hardening).
    const malformed = await fetch(`${base}/auth/request-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":' });
    assert.equal(malformed.status, 400);
    for (const [name, value] of SECURITY_HEADERS) assert.equal(malformed.headers.get(name), value, name);
    assert.equal((await fetch(`${base}/projects`)).status, 401);
    assert.equal((await fetch(`${base}/ai/spend`)).status, 401);
    // The sign-in buttons and the providers' redirect addresses use /api/auth/oidc: the same routes answer there.
    // A test sign-in without a signed-in Administrator is refused (403) before the provider settings are read, so the
    // answer does not depend on whether Microsoft is set up in this database; a missing route would answer 404.
    const direct = await fetch(`${base}/auth/oidc/microsoft/start?purpose=test`, { redirect: 'manual' });
    const prefixed = await fetch(`${base}/api/auth/oidc/microsoft/start?purpose=test`, { redirect: 'manual' });
    assert.equal(direct.status, 403);
    assert.equal(prefixed.status, 403);
    assert.equal((await fetch(`${base}/api/projects`)).status, 404, 'only the sign-in routes answer under /api');
  } finally {
    await app.close();
  }
});
