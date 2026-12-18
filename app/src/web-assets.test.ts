import 'reflect-metadata';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { describe, test } from 'node:test';
import { createApp } from './bootstrap';
import { loadConfig } from './config';
import { SKIP_NO_DB, testDatabaseUrl } from './testing/db';
import { NO_FAN_OUT_NUDGE, testEnv } from './testing/fakes';
import { IMMUTABLE, REVALIDATE, acceptedEncodings } from './web-assets';

describe('Accept-Encoding', () => {
  test('lists brotli and gzip when accepted, and leaves out one refused with q=0', () => {
    assert.deepEqual([...acceptedEncodings('gzip, deflate, br, zstd')].sort(), ['br', 'gzip']);
    assert.deepEqual([...acceptedEncodings('gzip;q=1.0, br;q=0')], ['gzip']);
    assert.deepEqual([...acceptedEncodings('BR;q=0.5')], ['br']);
    assert.deepEqual([...acceptedEncodings(undefined)], []);
    assert.deepEqual([...acceptedEncodings('identity')], []);
  });
});

/** A raw GET (fetch would decompress the body and hide what was sent). */
function get(url: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    request(url, { headers }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
      res.on('error', reject);
    })
      .on('error', reject)
      .end();
  });
}

test('hashed assets are kept for a year and sent compressed when accepted; index.html is always checked again', { skip: SKIP_NO_DB }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kainow-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Kainow</title>');
  const script = Buffer.from(`export const words = ${JSON.stringify('Kainow '.repeat(500))};\n`);
  writeFileSync(join(dir, 'assets', 'app-Ab12.js'), script);
  writeFileSync(join(dir, 'assets', 'app-Ab12.js.br'), brotliCompressSync(script));
  writeFileSync(join(dir, 'assets', 'app-Ab12.js.gz'), gzipSync(script));
  writeFileSync(join(dir, 'assets', 'plain-Cd34.css'), 'body { margin: 0 }');
  writeFileSync(join(dir, 'assets', 'font-Ef56.woff2'), Buffer.from([0x77, 0x4f, 0x46, 0x32]));
  const app = await createApp(loadConfig(testEnv(testDatabaseUrl() as string)), { logger: false, fanOutNudge: NO_FAN_OUT_NUDGE, webDir: dir, extractionQueue: { enqueue: async () => undefined } });
  await app.listen(0);
  try {
    const base = (await app.getUrl()).replace('[::1]', '127.0.0.1');

    const page = await get(`${base}/`);
    assert.equal(page.status, 200);
    assert.equal(page.headers['cache-control'], REVALIDATE);

    const br = await get(`${base}/assets/app-Ab12.js`, { 'Accept-Encoding': 'gzip, deflate, br' });
    assert.equal(br.status, 200);
    assert.equal(br.headers['content-encoding'], 'br');
    assert.match(String(br.headers['content-type']), /^text\/javascript/);
    assert.equal(br.headers['cache-control'], IMMUTABLE);
    assert.match(String(br.headers.vary), /Accept-Encoding/);
    assert.deepEqual(brotliDecompressSync(br.body), script);
    // The security headers are on these answers too.
    assert.equal(br.headers['x-content-type-options'], 'nosniff');

    const gz = await get(`${base}/assets/app-Ab12.js`, { 'Accept-Encoding': 'gzip' });
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.deepEqual(gunzipSync(gz.body), script);

    const raw = await get(`${base}/assets/app-Ab12.js`, { 'Accept-Encoding': 'identity' });
    assert.equal(raw.headers['content-encoding'], undefined);
    assert.equal(raw.headers['cache-control'], IMMUTABLE);
    assert.deepEqual(raw.body, script);

    // No compressed copy: the file as it is, still kept for a year.
    const css = await get(`${base}/assets/plain-Cd34.css`, { 'Accept-Encoding': 'br' });
    assert.equal(css.headers['content-encoding'], undefined);
    assert.equal(css.headers['cache-control'], IMMUTABLE);
    const font = await get(`${base}/assets/font-Ef56.woff2`, { 'Accept-Encoding': 'br' });
    assert.equal(font.headers['content-encoding'], undefined);
    assert.equal(font.headers['cache-control'], IMMUTABLE);

    // Only a file name directly under /assets/; a compressed copy is never asked for by name to get it unlabelled.
    assert.equal((await get(`${base}/assets/..%2Findex.html`, { 'Accept-Encoding': 'br' })).headers['content-encoding'], undefined);
    assert.equal((await get(`${base}/assets/missing-Zz99.js`, { 'Accept-Encoding': 'br' })).status, 404);
  } finally {
    await app.close();
  }
});
