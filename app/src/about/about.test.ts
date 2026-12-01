import 'reflect-metadata';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../bootstrap';
import { DEFAULT_RELEASE_API, loadConfig } from '../config';
import { SKIP_NO_DB, testDatabaseUrl } from '../testing/db';
import { NO_FAN_OUT_NUDGE, testEnv } from '../testing/fakes';
import { aboutInfo, DEFAULT_SOURCE_URL, sourceUrlFor } from './about';

const github = { repo: 'NgohCH/sawitclean', api: DEFAULT_RELEASE_API };

test('the source code link names the running release on the repository the release check reads', () => {
  assert.equal(sourceUrlFor({}, github, '1.2.3'), 'https://github.com/NgohCH/sawitclean/tree/v1.2.3');
  assert.equal(sourceUrlFor({}, { ...github, repo: 'someone/kainow-fork' }, '1.0.0'), 'https://github.com/someone/kainow-fork/tree/v1.0.0');
  // An unreleased build has no tag to point at: the repository itself.
  assert.equal(sourceUrlFor({}, github, '0.0.0'), 'https://github.com/NgohCH/sawitclean');
  assert.equal(sourceUrlFor({}, github, 'unknown'), 'https://github.com/NgohCH/sawitclean');
});

test('KAINOW_SOURCE_URL overrides the source code link, and must be a web address', () => {
  assert.equal(sourceUrlFor({ KAINOW_SOURCE_URL: ' https://git.example.test/kainow ' }, github, '1.2.3'), 'https://git.example.test/kainow');
  assert.throws(() => sourceUrlFor({ KAINOW_SOURCE_URL: 'javascript:alert(1)' }, github, '1.2.3'), /KAINOW_SOURCE_URL/);
});

test('a release source that is not GitHub, or a malformed repository, falls back to the public repository', () => {
  assert.equal(sourceUrlFor({}, { repo: 'NgohCH/sawitclean', api: 'http://127.0.0.1:9999' }, '1.2.3'), DEFAULT_SOURCE_URL);
  assert.equal(sourceUrlFor({}, { ...github, repo: 'not a repo' }, '1.2.3'), DEFAULT_SOURCE_URL);
});

test('the about information lists only the notice files this installation has', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kainow-about-'));
  writeFileSync(join(dir, 'LICENSE'), 'licence');
  const info = aboutInfo('1.0.0', DEFAULT_SOURCE_URL, dir);
  assert.deepEqual(info, {
    name: 'Kainow',
    version: '1.0.0',
    licence: 'AGPL-3.0-only',
    sourceUrl: DEFAULT_SOURCE_URL,
    notices: { licence: '/LICENSE.txt', notice: null, thirdParty: null },
  });
});

test('the about information and the notice files are served without sign-in, as plain text', { skip: SKIP_NO_DB }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kainow-notices-'));
  writeFileSync(join(dir, 'LICENSE'), 'GNU AFFERO GENERAL PUBLIC LICENSE\n');
  writeFileSync(join(dir, 'NOTICE'), 'Kainow\nCopyright notice\n');
  writeFileSync(join(dir, 'THIRD-PARTY-NOTICES.txt'), 'Third-party components in Kainow\n');
  const app = await createApp(loadConfig(testEnv(testDatabaseUrl() as string)), {
    logger: false,
    fanOutNudge: NO_FAN_OUT_NUDGE,
    noticesDir: dir,
    extractionQueue: { enqueue: async () => undefined },
  });
  await app.listen(0);
  try {
    const base = await app.getUrl();
    for (const [path, text] of [
      ['/LICENSE.txt', /GNU AFFERO GENERAL PUBLIC LICENSE/],
      ['/NOTICE.txt', /Copyright notice/],
      ['/THIRD-PARTY-NOTICES.txt', /Third-party components in Kainow/],
    ] as const) {
      const r = await fetch(`${base}${path}`);
      assert.equal(r.status, 200, path);
      assert.match(r.headers.get('content-type') ?? '', /^text\/plain; charset=utf-8/, path);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', path);
      assert.match(await r.text(), text, path);
    }
    const about = await fetch(`${base}/about`);
    assert.equal(about.status, 200);
    const body = (await about.json()) as { licence: string; sourceUrl: string; version: string; notices: Record<string, string | null> };
    assert.equal(body.licence, 'AGPL-3.0-only');
    assert.match(body.sourceUrl, /^https:\/\/github\.com\/NgohCH\/sawitclean/);
    assert.ok(body.version.length > 0);
    assert.deepEqual(body.notices, { licence: '/LICENSE.txt', notice: '/NOTICE.txt', thirdParty: '/THIRD-PARTY-NOTICES.txt' });
    // Only reading is answered here; the API itself still needs sign-in.
    assert.notEqual((await fetch(`${base}/about`, { method: 'POST' })).status, 200);
    assert.equal((await fetch(`${base}/projects`)).status, 401);
  } finally {
    await app.close();
  }
});

test('a notice file this installation lacks is not found', { skip: SKIP_NO_DB }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kainow-notices-'));
  const app = await createApp(loadConfig(testEnv(testDatabaseUrl() as string)), {
    logger: false,
    fanOutNudge: NO_FAN_OUT_NUDGE,
    noticesDir: dir,
    extractionQueue: { enqueue: async () => undefined },
  });
  await app.listen(0);
  try {
    assert.equal((await fetch(`${await app.getUrl()}/THIRD-PARTY-NOTICES.txt`)).status, 404);
  } finally {
    await app.close();
  }
});
