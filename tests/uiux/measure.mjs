// UI/UX measurement walk (usability engineering, December 2026).
//
// Signs in as one person per role on a load-test-seeded installation ("Example Organisation"; see
// docs/operations/load-test.md), opens each main screen as that person would, and records what a person meets:
// how long the screen takes to settle, how many API requests it makes (and how many are repeats), how tall it is,
// how many controls it offers, its page heading, and a screenshot. It also times a few common journeys in clicks.
//
// It never points at a real installation: it refuses a database whose organisation is not "Example Organisation".
//
// Settings: KAINOW_URL (default http://localhost:3520), KAINOW_API_LOG (the API's output, for the emailed codes),
// DATABASE_URL (the same scratch database), KAINOW_OUT (folder for the screenshots and results.json),
// KAINOW_LABEL (before / after), KAINOW_SIZES (comma list of laptop, desktop, tablet, phone; default all).
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(new URL('../../app/package.json', import.meta.url));
const { Client } = require('pg');
const AXE_SOURCE = process.env.KAINOW_AXE === '1' ? readFileSync(new URL('./node_modules/axe-core/axe.min.js', import.meta.url), 'utf8') : '';

const base = process.env.KAINOW_URL ?? 'http://localhost:3520';
const API_LOG = process.env.KAINOW_API_LOG;
const OUT = process.env.KAINOW_OUT ?? 'out';
const LABEL = process.env.KAINOW_LABEL ?? 'before';
const SIZES = {
  laptop: { width: 1366, height: 768 },
  desktop: { width: 1920, height: 1080 },
  tablet: { width: 820, height: 1180 },
  phone: { width: 375, height: 812 },
};
const WANTED_SIZES = (process.env.KAINOW_SIZES ?? 'laptop,desktop,tablet,phone').split(',');
if (!API_LOG || !process.env.DATABASE_URL) throw new Error('Set KAINOW_API_LOG and DATABASE_URL.');

const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const org = (await db.query('SELECT name FROM organisation LIMIT 1').catch(() => ({ rows: [] }))).rows[0];
if (org && org.name !== 'Example Organisation') throw new Error('Refusing: this is not the seeded test organisation.');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const codes = (email) => [...readFileSync(API_LOG, 'utf8').matchAll(new RegExp(esc(email) + ': (\\d{6})', 'g'))].map((m) => m[1]);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const userId = async (email) => (await one('SELECT id FROM users WHERE email = $1', [email])).id;

/** Signs a browser context in through the API, as the sign-in page does, and returns a JSON caller with its CSRF token. */
async function signIn(context, email) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await wait(61_000);
    const before = codes(email).length;
    await context.request.post(`${base}/auth/request-code`, { data: { email } });
    for (let i = 0; i < 40 && codes(email).length <= before; i++) await wait(250);
    if (codes(email).length > before) {
      const code = codes(email).at(-1);
      const v = await context.request.post(`${base}/auth/verify`, { data: { email, code } });
      if (!v.ok()) throw new Error(`verify ${email}: ${v.status()}`);
      const { csrfToken } = await v.json();
      return async (method, path, data) => {
        const r = await context.request.fetch(base + path, { method, data, headers: { 'x-csrf-token': csrfToken } });
        const body = await r.json().catch(() => ({}));
        if (!r.ok()) throw new Error(`${method} ${path}: ${r.status()} ${JSON.stringify(body)}`);
        return body;
      };
    }
  }
  throw new Error(`no sign-in code for ${email} in ${API_LOG}`);
}

// ---- The people ------------------------------------------------------------------------------------------------------

const P01 = (await one("SELECT id FROM projects WHERE name = 'Load Project 01'")).id;
const taskIn = async (projectId, email) =>
  (await one(
    `SELECT t.id FROM tasks t JOIN users u ON u.id = t.assignee_id WHERE t.project_id = $1 AND ($2::text IS NULL OR u.email = $2)
       AND t.status IN ('not_started','in_progress','blocked') ORDER BY t.due_on LIMIT 1`,
    [projectId, email],
  ))?.id;
const projectOf = async (email, role) =>
  (await one(
    `SELECT m.project_id AS id FROM memberships m JOIN users u ON u.id = m.user_id JOIN projects p ON p.id = m.project_id
      WHERE u.email = $1 AND m.role = $2 ORDER BY p.name LIMIT 1`,
    [email, role],
  ))?.id;

const ONLY = process.env.KAINOW_ROLES?.split(',');
const ALL_PEOPLE = [
  { role: 'member', email: 'load-117@example.org', label: 'Project member' },
  { role: 'pm', email: 'load-002@example.org', label: 'Project manager' },
  { role: 'owner', email: 'load-006@example.org', label: 'Project owner' },
  { role: 'sponsor', email: 'load-011@example.org', label: 'Project sponsor' },
  { role: 'leadership', email: 'load-150@example.org', label: 'Senior management (leadership grant)' },
  { role: 'audit', email: 'load-160@example.org', label: 'Audit (time-limited grant)' },
  { role: 'admin', email: 'load-001@example.org', label: 'Enterprise Administrator' },
];
const PEOPLE = ALL_PEOPLE.filter((p) => !ONLY || ONLY.includes(p.role));

/** Gives the leadership and audit people their grants through the API, once (the same calls an Administrator makes). */
async function grants(adminCall) {
  const leader = await userId('load-150@example.org');
  const has = await one('SELECT 1 AS x FROM leadership_grants WHERE user_id = $1 AND revoked_at IS NULL', [leader]);
  if (!has) {
    await adminCall('POST', '/admin/leadership-grants', {
      userId: leader, scope: { kind: 'organisation' }, startsOn: new Date().toISOString().slice(0, 10), reason: 'UI/UX measurement: senior management view',
    });
  }
  const auditor = await userId('load-160@example.org');
  const audit = await one("SELECT id, decision FROM access_grants WHERE user_id = $1 AND project_id = $2 AND kind = 'audit'", [auditor, P01]);
  if (!audit) {
    const today = new Date().toISOString().slice(0, 10);
    const g = await adminCall('POST', `/projects/${P01}/grants`, {
      userId: auditor, kind: 'audit', purpose: 'UI/UX measurement: audit view', scope: 'Whole project, read only', startsOn: today,
      expiresOn: new Date(Date.now() + 20 * 86400e3).toISOString().slice(0, 10),
    });
    return g.id ?? g.grant?.id ?? (await one("SELECT id FROM access_grants WHERE user_id = $1 AND project_id = $2 AND kind = 'audit'", [auditor, P01])).id;
  }
  return audit.decision ? null : audit.id;
}

// ---- Measuring one screen ---------------------------------------------------------------------------------------------

/** Waits until the screen has settled: no request in flight for 400 ms and no "Loading" status shown. */
async function settle(page, inflight) {
  const start = Date.now();
  let quietSince = Date.now();
  while (Date.now() - start < 20_000) {
    if (inflight.size > 0) quietSince = Date.now();
    const loading = await page.locator('.loading, [role=status]:text-is("Loading")').count().catch(() => 0);
    if (loading > 0) quietSince = Date.now();
    if (Date.now() - quietSince > 400) return Date.now() - start - 400;
    await wait(50);
  }
  return null;
}

async function measure(page, net, name, hash, shots, opts = {}) {
  net.log.length = 0;
  const t0 = Date.now();
  if (opts.reload) await page.goto(`${base}/${hash}`);
  else await page.evaluate((h) => { location.hash = h; }, hash);
  const settledMs = await settle(page, net.inflight);
  const facts = await page.evaluate(() => {
    const vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    const main = document.querySelector('#main') ?? document.body;
    const q = (s) => [...main.querySelectorAll(s)].filter(vis);
    return {
      h1: [...document.querySelectorAll('h1')].filter(vis).map((h) => h.textContent.trim()).join(' | '),
      breadcrumb: !!document.querySelector('nav[aria-label*="readcrumb" i]'),
      height: document.documentElement.scrollHeight,
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      buttons: q('button').length,
      links: q('a[href]').length,
      inputs: q('input:not([type=hidden]), select, textarea').length,
      headings: q('h2, h3').length,
      tables: q('table').length,
      words: (main.innerText || '').split(/\s+/).filter(Boolean).length,
      emptyLines: q('.empty, .ui-empty, [data-empty]').length,
    };
  });
  const gets = net.log.filter((r) => r.method === 'GET').map((r) => r.url);
  const dup = gets.length - new Set(gets).size;
  const file = `${shots.prefix}-${name}.jpg`;
  await page.screenshot({ path: join(shots.dir, file), type: 'jpeg', quality: 70, fullPage: opts.fullPage ?? false });
  // With KAINOW_AXE=1: the same WCAG A/AA rules as tests/a11y/audit.mjs, on this screen with the seeded data.
  let axe;
  if (process.env.KAINOW_AXE === '1') {
    // Evaluated through the browser's debugging channel: Kainow's Content Security Policy refuses inline scripts.
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(AXE_SOURCE);
    axe = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return r.violations.map((v) => `${v.id} (${v.nodes.length})`);
    });
  }
  return { name, hash, settledMs, totalMs: Date.now() - t0, requests: net.log.length, duplicateGets: dup, failed: net.failed.splice(0), ...facts, shot: file, ...(axe ? { axe } : {}) };
}

// ---- The walk ---------------------------------------------------------------------------------------------------------

const browser = await chromium.launch({ channel: 'chrome' });
const results = { label: LABEL, at: new Date().toISOString(), base, people: [] };
mkdirSync(OUT, { recursive: true });

let adminCall;
{
  const ctx = await browser.newContext();
  adminCall = await signIn(ctx, 'load-001@example.org');
  const pending = await grants(adminCall);
  if (pending) {
    // The Owner (or a Sponsor) of the project approves the audit request.
    const ctx2 = await browser.newContext();
    const sponsor = await signIn(ctx2, 'load-011@example.org');
    await sponsor('POST', `/grants/${pending}/approve`, {});
    await ctx2.close();
  }
  await ctx.close();
}

for (const person of PEOPLE) {
  const project =
    person.role === 'member' ? await projectOf(person.email, 'member')
    : person.role === 'pm' ? await projectOf(person.email, 'pm')
    : person.role === 'owner' ? await projectOf(person.email, 'owner')
    : person.role === 'sponsor' ? await projectOf(person.email, 'sponsor')
    : person.role === 'audit' ? P01
    : person.role === 'admin' ? P01 : null;
  const task = project ? await taskIn(project, person.role === 'member' ? person.email : null) : null;

  const screens = [
    ['home', '#/'],
    ['my-tasks', '#/my-tasks'],
    ['needs-you', '#/needs-you'],
    ['reviews', '#/reviews'],
    ['projects', '#/projects'],
    ['notifications', '#/notifications'],
    ['search', '#/search?q=budget'],
    ...(person.role === 'leadership' ? [['leadership', '#/leadership']] : []),
    ...(person.role === 'admin' ? [['settings', '#/settings'], ['analytics', '#/admin/analytics'], ['operations', '#/admin/operations']] : []),
    ...(project
      ? [
          ['project-overview', `#/projects/${project}`],
          ['project-work', `#/projects/${project}/work`],
          ['project-timeline', `#/projects/${project}/timeline`],
          ['project-proposals', `#/projects/${project}/proposals`],
          ['project-people', `#/projects/${project}/people`],
          ['project-settings', `#/projects/${project}/settings`],
        ]
      : []),
    ...(task && project ? [['task', `#/projects/${project}/tasks/${task}`]] : []),
  ];

  const entry = { ...person, project, task, sizes: {} };
  // One sign-in per person (Kainow silences a second code within a minute); each size reuses its session cookie.
  const first = await browser.newContext();
  await signIn(first, person.email);
  const storageState = await first.storageState();
  await first.close();
  for (const size of WANTED_SIZES) {
    const context = await browser.newContext({ viewport: SIZES[size], storageState });
    const page = await context.newPage();
    const net = { inflight: new Set(), log: [], failed: [] };
    page.on('request', (r) => { if (!r.url().includes('/assets/') && r.resourceType() === 'fetch') { net.inflight.add(r); net.log.push({ method: r.method(), url: r.url() }); } });
    page.on('requestfinished', (r) => net.inflight.delete(r));
    page.on('requestfailed', (r) => { net.inflight.delete(r); net.failed.push(r.url()); });
    page.on('response', (r) => { if (r.status() >= 400 && r.request().resourceType() === 'fetch') net.failed.push(`${r.status()} ${r.url()}`); });
    const dir = join(OUT, size);
    mkdirSync(dir, { recursive: true });
    const shots = { dir, prefix: person.role };
    const rows = [];
    // The first screen is a full load (the bundle, the session check and the shell's own reads).
    rows.push(await measure(page, net, 'first-load', '#/', shots, { reload: true }));
    for (const [name, hash] of screens) {
      // Phones and tablets: only the everyday screens.
      if ((size === 'phone' || size === 'tablet') && !['home', 'my-tasks', 'projects', 'project-overview', 'project-work', 'task', 'leadership', 'needs-you'].includes(name)) continue;
      if (size === 'desktop' && !['home', 'my-tasks', 'project-overview', 'project-work', 'project-timeline', 'task', 'leadership', 'projects'].includes(name)) continue;
      try {
        rows.push(await measure(page, net, name, hash, shots, { fullPage: size === 'laptop' }));
      } catch (e) {
        rows.push({ name, hash, error: String(e).slice(0, 300) });
      }
    }
    entry.sizes[size] = rows;
    await context.close();
    console.log(`${person.label} at ${size}: ${rows.length} screens`);
  }
  results.people.push(entry);
}

writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
await browser.close();
await db.end();
console.log(`Written ${join(OUT, 'results.json')}`);
