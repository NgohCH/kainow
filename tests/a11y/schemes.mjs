// Design review screenshots (not an access check): a few key screens in every colour scheme, Light and Dark, at 1200 px
// and 375 px, on the database the access check has filled. Run after `node audit.mjs` with the same settings, and
// KAINOW_SHOTS=<folder> for where the pictures go. KAINOW_ORG_COLOUR sets a (deliberately dark) organisation colour first.
import puppeteer from 'puppeteer-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const pg = createRequire(join(here, '..', '..', 'app', 'package.json'))('pg');

const base = process.env.KAINOW_URL ?? 'http://localhost:3066';
const EMAIL = process.env.KAINOW_EMAIL ?? 'a11y@example.org';
const API_LOG = process.env.KAINOW_API_LOG ?? '/tmp/a11y/api.log';
const OUT = process.env.KAINOW_SHOTS ?? join(here, 'schemes');
const ORG_COLOUR = process.env.KAINOW_ORG_COLOUR ?? '#1b1f3b';
mkdirSync(OUT, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const before = readFileSync(API_LOG, 'utf8').length;
await fetch(`${base}/auth/request-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL }) });
let code;
for (let i = 0; i < 90 && !code; i += 1) {
  await wait(1000);
  code = [...readFileSync(API_LOG, 'utf8').slice(before).matchAll(new RegExp(EMAIL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': (\\d{6})', 'g'))].pop()?.[1];
  // The API sends one code a minute per person: ask again once the minute is up.
  if (!code && i === 61) await fetch(`${base}/auth/request-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL }) });
}
if (!code) throw new Error('no sign-in code in the API log');
const v = await fetch(`${base}/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, code }) });
const cookie = v.headers.get('set-cookie').split(';')[0];
const csrf = (await v.json()).csrfToken;
const api = (m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: b && JSON.stringify(b) }).then((r) => r.json());

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const project = async (name) => (await db.query('select id from projects where name = $1', [name])).rows[0]?.id;
const alpha = await project('Alpha rollout 2026');
const parent = await project('Example accreditation');
const gantt = await project('Gantt access check');
const task = (await db.query('select id from tasks where project_id = $1 and parent_id is null order by title limit 1', [alpha])).rows[0]?.id;
await db.end();

const colour = await api('PUT', '/organisation/colour', { colour: ORG_COLOUR, reason: 'Design review: a very dark organisation colour' });
if (colour.statusCode) console.log('organisation colour not set:', JSON.stringify(colour));

const screens = [
  ['home', '#/'],
  ['projects', '#/projects'],
  ['overview', `#/projects/${alpha}`],
  ['work-board', `#/projects/${alpha}/work`],
  ['task', `#/projects/${alpha}/tasks/${task}`],
  ['parent-grid', `#/projects/${parent}/grid`],
  ['gantt', `#/projects/${gantt}/timeline`],
  ['settings', '#/settings'],
];
const schemes = (process.env.KAINOW_SCHEMES ?? 'red,teal,blue,plum,slate,organisation').split(',');
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
const [name, ...value] = cookie.split('=');
await page.setCookie({ name, value: value.join('='), domain: 'localhost', path: '/' });
let n = 0;
for (const scheme of schemes) {
  for (const theme of ['light', 'dark']) {
    const r = await api('PUT', '/me/preferences', { theme, accent: scheme, accentChosen: true, menu: 'light', density: 'comfortable', tabStyle: 'boxes' });
    if (r.statusCode) throw new Error(`preferences: ${JSON.stringify(r)}`);
    for (const width of [1200, 375]) {
      await page.setViewport({ width, height: 800 });
      for (const [label, hash] of screens) {
        await page.goto(`${base}/${hash}`, { waitUntil: 'networkidle0' });
        await page.reload({ waitUntil: 'networkidle0' }); // a new hash alone does not reload the app, so new preferences are read
        await wait(400);
        n += 1;
        await page.screenshot({ path: join(OUT, `${scheme}-${theme}-${width}-${label}.jpg`), fullPage: true, type: 'jpeg', quality: 70 });
      }
    }
  }
}
// The dark side menu once per scheme (the selected item on the menu colour is the known weak spot with a dark organisation colour).
for (const scheme of schemes) {
  for (const theme of ['light', 'dark']) {
    await api('PUT', '/me/preferences', { theme, accent: scheme, accentChosen: true, menu: 'dark', density: 'comfortable', tabStyle: 'boxes' });
    await page.setViewport({ width: 1200, height: 800 });
    await page.goto(`${base}/#/projects/${alpha}`, { waitUntil: 'networkidle0' });
    await page.reload({ waitUntil: 'networkidle0' });
    await wait(400);
    n += 1;
    await page.screenshot({ path: join(OUT, `${scheme}-${theme}-1200-dark-menu.jpg`), type: 'jpeg', quality: 70 });
  }
}
await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false, menu: 'light', density: 'comfortable', tabStyle: 'boxes' });
await browser.close();
console.log(`${n} screenshots in ${OUT}`);
