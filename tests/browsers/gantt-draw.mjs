// How long the browser takes to draw the Gantt of the load test's 500-task, 1,000-link project (11a.4, D145, spec §11:
// "drawn within 2 s"): from the start of navigation to the Timeline address until every task's bar is visible. Signs in
// as KAINOW_EMAIL with a code read from the API log (LOG_SIGN_IN_CODES=true), on a scratch database seeded with
// `npm run load-test -- --seed` and `-- --seed-gantt`. See docs/operations/load-test.md.
//   KAINOW_URL=http://localhost:3417 KAINOW_API_LOG=api.log [DATABASE_URL=…] node gantt-draw.mjs
// With DATABASE_URL, every other try first raises the project's schedule version, so that try's reply is worked out
// afresh on the server ("cold"); the others are served from the forecast cache ("warm").
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const base = (process.env.KAINOW_URL ?? 'http://localhost:3312').replace(/\/$/, '');
const EMAIL = process.env.KAINOW_EMAIL ?? 'load-001@example.org';
const API_LOG = process.env.KAINOW_API_LOG ?? join(here, 'api.log');
const PROJECT = process.env.KAINOW_PROJECT ?? 'Load Gantt Project';
const TRIES = Number(process.env.KAINOW_TRIES ?? 6);
const AIM_MS = 2000;
const WIDTH = Number(process.env.KAINOW_WIDTH ?? 1280);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const codes = () => [...readFileSync(API_LOG, 'utf8').matchAll(new RegExp(EMAIL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': (\\d{6})', 'g'))].map((m) => m[1]);

async function signIn() {
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = codes().length;
    const r = await fetch(`${base}/auth/request-code`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL }) });
    if (r.status !== 202) throw new Error(`request-code answered ${r.status}`);
    for (let i = 0; i < 40 && codes().length <= before; i++) await wait(250);
    if (codes().length > before) {
      const code = codes().at(-1);
      const v = await fetch(`${base}/auth/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, code }) });
      if (v.status !== 200) throw new Error(`verify answered ${v.status}`);
      const [name, value] = (v.headers.getSetCookie()[0] ?? '').split(';')[0].split('=');
      return { name, value, csrf: (await v.json()).csrfToken };
    }
    await wait(61_000); // a code asked for in the last minute silences the next one
  }
  throw new Error(`no sign-in code for ${EMAIL} appeared in ${API_LOG}`);
}

async function raiseVersion(projectId) {
  if (!process.env.DATABASE_URL) return false;
  const pg = createRequire(join(here, '..', '..', 'app', 'package.json'))('pg');
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query('UPDATE projects SET schedule_version = schedule_version + 1 WHERE id = $1', [projectId]);
  } finally {
    await db.end();
  }
  return true;
}

const session = await signIn();
const projects = await (await fetch(`${base}/projects`, { headers: { Cookie: `${session.name}=${session.value}` } })).json();
const project = (projects.projects ?? projects).find((p) => p.name === PROJECT);
if (!project) throw new Error(`"${PROJECT}" is not in GET /projects for ${EMAIL}: seed it with --seed-gantt`);
const schedule = await (await fetch(`${base}/projects/${project.id}/schedule`, { headers: { Cookie: `${session.name}=${session.value}` } })).json();
const rows = schedule.rows.length;

const browser = await chromium.launch({ channel: process.env.KAINOW_CHANNEL ?? 'chrome' });
const context = await browser.newContext({ viewport: { width: WIDTH, height: 900 } });
await context.addCookies([{ name: session.name, value: session.value, url: base }]);
const results = [];
/** In the page: until every bar is in the page and two frames have been painted after it; the page's own clock. */
const painted = (n) =>
  new Promise((done) => {
    const tick = () => (document.querySelectorAll('.gantt-bar').length >= n ? requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now()))) : requestAnimationFrame(tick));
    tick();
  });
for (let i = 0; i < TRIES; i++) {
  const cold = i % 2 === 0 && (await raiseVersion(project.id));
  const page = await context.newPage();
  // 1. A full load of the Timeline address in a new tab, timed from the start of navigation (the app itself loads too).
  await page.goto(`${base}/#/projects/${project.id}/timeline`, { waitUntil: 'commit' });
  const loadMs = Math.round(await page.evaluate(`(${painted})(${rows})`));
  const reply = await page.evaluate(() => {
    const e = performance.getEntriesByType('resource').find((r) => new URL(r.name).pathname.endsWith('/schedule'));
    return e ? [Math.round(e.requestStart), Math.round(e.responseEnd)] : [-1, -1];
  });
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  // 2. From the project's Overview, a click on the Timeline tab (the app already loaded), timed from the click.
  await page.evaluate((id) => { location.hash = `#/projects/${id}`; }, project.id);
  await page.locator('nav.binder-tabs').waitFor();
  await page.waitForLoadState('networkidle');
  if (cold) await raiseVersion(project.id);
  const tabMs = Math.round(
    await page.evaluate(`(async () => { const t0 = performance.now(); document.querySelector('nav.binder-tabs a[href$="/timeline"]').click(); return (await (${painted})(${rows})) - t0; })()`),
  );
  results.push({ cold, loadMs, tabMs, sideways });
  console.log(`try ${i + 1}${cold ? ' (cold)' : ' (warm)'}: full load ${loadMs} ms (the schedule asked at ${reply[0]} ms, in at ${reply[1]} ms); Timeline tab clicked ${tabMs} ms${sideways ? '; PAGE SCROLLS SIDEWAYS' : ''}`);
  await page.close();
}
await browser.close();
const verdict = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const max = sorted.at(-1);
  return { median, max, text: `median ${median} ms, slowest ${max} ms (aim ${AIM_MS} ms: ${max <= AIM_MS ? 'met' : median <= AIM_MS ? 'median met, slowest missed' : 'MISSED'})` };
};
const load = verdict(results.map((r) => r.loadMs));
const tab = verdict(results.map((r) => r.tabMs));
console.log(`${rows} rows at ${WIDTH} px. Full load of the Timeline address: ${load.text}. Timeline tab clicked: ${tab.text}.`);
process.exit(load.max <= AIM_MS && tab.max <= AIM_MS && !results.some((r) => r.sideways) ? 0 : 1);
