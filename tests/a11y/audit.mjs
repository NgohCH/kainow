// Automated accessibility pass (axe-core in headless Chrome) over every screen. See README.md.
// It signs in with a code read from the API log, so the API must run with LOG_SIGN_IN_CODES=true on a scratch database.
import puppeteer from 'puppeteer-core';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const pg = createRequire(join(here, '..', '..', 'app', 'package.json'))('pg');
import { randomUUID } from 'node:crypto';
import { contractUploadWalk, ganttWalk, homeDashboardWalk, outsideWalk, subProjectsWalk, walkthrough } from './walkthrough.mjs';

const base = process.env.KAINOW_URL ?? 'http://localhost:3066';
const EMAIL = process.env.KAINOW_EMAIL ?? 'a11y@example.org';
const API_LOG = process.env.KAINOW_API_LOG ?? '/tmp/a11y/api.log';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const SETUP_LOG = process.env.KAINOW_SETUP_LOG ?? '/tmp/a11y/setup.log';
const WORKER_LOG = process.env.KAINOW_WORKER_LOG ?? '/tmp/a11y/worker.log';
const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const results = [];

/**
 * Everything the browser says is wrong on a page counts as a failure: console errors, page errors, and any 4xx or 5xx
 * reply. Excused: what `expected` lists for that page ([status, path]), and the refusals the walk asks for, once each.
 */
const faults = [];
let lastState = 'start';
const SIGNED_OUT = [[401, /^\/auth\/me$/]]; // signed out, the session check answers 401 by design
/** Box and column edges against what is beside them (11a.2, D143): recorded, and an edge below 3:1 is a violation. */
const edgeNotes = [];
const refusals = [];
function expectRefusal(page, status, path) {
  refusals.push({ page, status, path });
}
function watch(page, expected = []) {
  page.on('response', (r) => {
    if (r.status() < 400) return;
    const path = new URL(r.url()).pathname;
    if (expected.some(([s, p]) => s === r.status() && p.test(path))) return;
    const asked = refusals.findIndex((e) => e.page === page && e.status === r.status() && e.path.test(path));
    if (asked >= 0) return void refusals.splice(asked, 1);
    faults.push(`${r.status()} ${r.request().method()} ${path} (after "${lastState}")`);
  });
  page.on('console', (m) => {
    // The browser logs every 4xx and 5xx reply as "Failed to load resource": those are judged above, by their status.
    if (m.type() === 'error' && !/^Failed to load resource: the server responded with a status/.test(m.text())) faults.push(`console: ${m.text()} (after "${lastState}")`);
  });
  page.on('pageerror', (e) => faults.push(`page error: ${e.message} (after "${lastState}")`));
  page.on('requestfailed', (r) => {
    if (r.failure()?.errorText !== 'net::ERR_ABORTED') faults.push(`request failed: ${r.failure()?.errorText} ${r.url()} (after "${lastState}")`);
  });
  return page;
}
let shotCount = 0;
async function check(name, page) {
  lastState = name;
  const seen = await page.evaluate(() => ({ h: [...document.querySelectorAll('h1,h2')].map((e) => e.textContent.trim()).slice(0, 3), buttons: document.querySelectorAll('button').length, inputs: document.querySelectorAll('input,textarea,select').length, len: document.body.innerText.length }));
  console.log('RENDERED', name, JSON.stringify(seen));
  // KAINOW_SHOTS=<folder>: also save a full-page screenshot of every audited state (design reviews, before and after).
  if (process.env.KAINOW_SHOTS) {
    shotCount += 1;
    const file = `${String(shotCount).padStart(3, '0')}-${name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90)}.jpg`;
    const shot = { path: join(process.env.KAINOW_SHOTS, file), type: 'jpeg', quality: 70 };
    // Chrome refuses a picture of a very tall page (500 rows at 375 px): then only the part in the window.
    await page.screenshot({ ...shot, fullPage: true }).catch(() => page.screenshot(shot));
    // What each kind of element actually looks like on this state: the design audit counts the differences.
    const styles = await page.evaluate(() => {
      const kinds = { h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', p: 'main p', label: 'main label', th: 'th', td: 'td', button: 'main button', link: 'main a', meta: '.meta', hint: '.hint', status: '.status-label', boxTitle: '.box-title', empty: '.empty-line' };
      const out = {};
      for (const [k, sel] of Object.entries(kinds)) {
        const seen = {};
        for (const e of document.querySelectorAll(sel)) {
          if (!e.offsetParent && getComputedStyle(e).position !== 'fixed') continue;
          const c = getComputedStyle(e);
          const key = [c.fontFamily.split(',')[0].replace(/["']/g, ''), c.fontSize, c.fontWeight, c.color, k === 'button' ? `${c.paddingTop} ${c.paddingLeft} r${c.borderRadius} bg ${c.backgroundColor}` : k === 'th' || k === 'td' ? `${c.paddingTop} ${c.paddingLeft} bg ${c.backgroundColor}` : ''].join(' | ');
          const cls = (typeof e.className === 'string' ? e.className : '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
          seen[key] ??= { n: 0, cls: {} };
          seen[key].n += 1;
          seen[key].cls[cls] = (seen[key].cls[cls] ?? 0) + 1;
        }
        out[k] = seen;
      }
      return { theme: document.documentElement.dataset.theme, accent: document.documentElement.dataset.accent, width: innerWidth, hash: location.hash, out };
    });
    appendFileSync(join(process.env.KAINOW_SHOTS, 'styles.jsonl'), JSON.stringify({ name, file, ...styles }) + String.fromCharCode(10));
  }
  await page.evaluate(axe);
  const r = await page.evaluate(() => axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } }));
  const violations = r.violations.map((x) => ({ id: x.id, impact: x.impact, help: x.help, nodes: x.nodes.map((n) => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\n').slice(1, 3).join(' ')) }));
  // No state may scroll the page sideways, at 375 px or at 1200 px (spec 10, Review Focus 3); this is counted as a violation too.
  const width = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: document.documentElement.clientWidth }));
  if (width.scroll > width.inner) {
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll('body *')]
        .filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5)
        .slice(-4)
        .map((e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).join('.') : '')),
    );
    violations.push({ id: 'page-scrolls-sideways', impact: 'serious', help: `the page is ${width.scroll} px wide in a ${width.inner} px window`, nodes: wide });
  }
  results.push({ name, violations });
  // Said at once as well as in the report, so a long run shows its problems while it runs.
  if (violations.length) console.log('VIOLATIONS', name, violations.map((x) => `${x.id} (${x.nodes.slice(0, 2).join(' / ')})`).join(', '));
}
function report() {
  let total = 0;
  for (const r of results) {
    total += r.violations.length;
    console.log(`
## ${r.name}: ${r.violations.length} violation(s)`);
    for (const x of r.violations) { console.log(`- [${x.impact}] ${x.id}: ${x.help}`); for (const n of x.nodes.slice(0, 4)) console.log(`    ${n}`); }
  }
  for (const e of refusals) faults.push(`the refusal ${e.status} ${e.path} the walk asks for did not come`);
  console.log(`
## Browser: ${faults.length} console error(s), page error(s) and unexpected 4xx or 5xx replies`);
  for (const f of faults) console.log(`- ${f}`);
  if (edgeNotes.length) console.log(`
## Board edges (non-text contrast; an edge below 3:1 is counted as a violation above)
${edgeNotes.map((n) => `- ${n}`).join('\n')}`);
  console.log(`
TOTAL violations: ${total}, browser faults: ${faults.length}, screen states: ${results.length}`);
  process.exitCode = total + faults.length > 0 ? 1 : 0;
}
/** Click the first button in `scope` whose visible text (hidden words aside) is `text`; false when there is none. */
async function clickButton(page, text, scope = 'main') {
  for (const b of await page.$$(`${scope} button`)) {
    const label = await b.evaluate((e) => [...e.childNodes].filter((n) => !(n.classList && n.classList.contains('visually-hidden'))).map((n) => n.textContent).join('').trim());
    if (label === text) {
      await b.click();
      return true;
    }
  }
  return false;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const must = (label, r) => {
  if (r.statusCode) throw new Error(`${label}: ${JSON.stringify(r)}`);
  return r;
};
const log = readFileSync(API_LOG, 'utf8');
const code = [...log.matchAll(new RegExp(EMAIL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': (\\d{6})', 'g'))].pop()[1];
const v = await fetch(`${base}/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, code }) });
const cookie = v.headers.get('set-cookie').split(';')[0];
const csrf = (await v.json()).csrfToken;
const api = (m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: b && JSON.stringify(b) }).then((r) => r.json());

// Onboarding comes first: nothing else opens until the organisation is set up.
const setupToken = [...readFileSync(SETUP_LOG, 'utf8').matchAll(/#\/setup\/([A-Za-z0-9_-]+)/g)].pop()[1];
const assets = join(here, '..', '..', 'app', 'assets', 'branding');
const uploadLogo = (shape) =>
  fetch(`${base}/organisation/logos/${shape}`, { method: 'PUT', headers: { 'content-type': 'image/png', cookie, 'x-csrf-token': csrf }, body: readFileSync(join(assets, `kainow-${shape}.png`)) });
const removeLogo = (shape) => api('POST', `/organisation/logos/${shape}/remove`, {});
const [cookieName, ...cookieValue] = cookie.split('=');
const signedInPage = async (width) => {
  const page = watch(await browser.newPage());
  await page.setViewport({ width, height: 800 });
  await page.setCookie({ name: cookieName, value: cookieValue.join('='), domain: 'localhost', path: '/' });
  return page;
};
const signedOutCheck = async (theme, width, label, hash) => {
  const ctx = await browser.createBrowserContext();
  const page = watch(await ctx.newPage(), SIGNED_OUT);
  await page.setViewport({ width, height: 800 });
  await page.goto(`${base}/${hash}`, { waitUntil: 'networkidle0' });
  await wait(300);
  await check(`${theme}: ${label}`, page);
  await ctx.close();
};
for (const [theme, width] of [['wide', 1200], ['narrow', 375]]) {
  await signedOutCheck(theme, width, 'setup link page (already used), Kainow defaults', `#/setup/${setupToken}`);
  await signedOutCheck(theme, width, 'sign-in before setup, Kainow defaults', '');
  const page = await signedInPage(width);
  await page.goto(`${base}/#/`, { waitUntil: 'networkidle0' });
  await wait(300);
  await check(`${theme}: onboarding, empty`, page);
  await page.close();
}
await api('POST', '/organisation/name', { name: 'Example Organisation' });
await api('POST', '/domains', { domain: 'example.org' });
const department = (await api('POST', '/departments', { name: 'Access Check Department' })).department;
for (const shape of ['wide', 'square']) if ((await uploadLogo(shape)).status !== 200) throw new Error('logo upload failed');
for (const [theme, width] of [['wide', 1200], ['narrow', 375]]) {
  const page = await signedInPage(width);
  await page.goto(`${base}/#/`, { waitUntil: 'networkidle0' });
  await wait(300);
  await check(`${theme}: onboarding, filled with both logos`, page);
  await page.close();
}
if (!(await api('POST', '/organisation/finish', {})).registered) throw new Error('setup did not finish');

// One project the administrator also works in.
const projectId = (await api('POST', '/projects', { name: 'Access check project', purpose: 'Check every screen with axe.', owningDepartmentId: department.id })).project.id;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const user = (await db.query("select id from users where email=$1", [EMAIL])).rows[0].id;
// The administrator also holds Project Manager and Owner here, with a separate Member, so every project screen has content.
const memberId = randomUUID();
await db.query("insert into users (id, email, display_name, role) values ($1, 'member.a11y@example.org', 'Member', 'member')", [memberId]);
for (const [who, role] of [[user, 'pm'], [user, 'owner'], [memberId, 'member']]) {
  await db.query("insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, $4, (now() at time zone 'Asia/Kuala_Lumpur')::date)", [randomUUID(), projectId, who, role]);
}
await db.query("update projects set status = 'active' where id = $1", [projectId]);
const invited = await api('POST', `/projects/${projectId}/invitations`, { email: 'sponsor.a11y@example.org', role: 'sponsor', startsOn: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10) });
if (!invited.invitation) throw new Error('invitation not created: ' + JSON.stringify(invited));

const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const disabled = await fetch(base + `/users/${memberId}/disable`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrf } });
const enabled = await fetch(base + `/users/${memberId}/enable`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrf } });
if (disabled.status !== 204 || enabled.status !== 204) throw new Error('could not hold the member');
const grant = await api('POST', `/projects/${projectId}/grants`, { userId: memberId, kind: 'audit', purpose: 'Access check', scope: 'Everything', startsOn: today });
if (!grant.grant) throw new Error('grant not recorded: ' + JSON.stringify(grant));
const handover = await api('POST', `/projects/${projectId}/handover`, { email: 'next.a11y@example.org', outgoingRole: 'member' });
if (!handover.invitation) throw new Error('handover not issued: ' + JSON.stringify(handover));
const closedId = (await api('POST', '/projects', { name: 'Closed access check', purpose: 'A Closed project for the archive panel.', owningDepartmentId: department.id })).project.id;

const text = 'We agreed to ship on Friday.\nWe agreed to ship on Friday.\nSam will send the budget to Priya by 12 December.\nRisk: the venue may not be free.';
const created = await api('POST', `/projects/${projectId}/notes`, { title: 'Access check note', text });
const sourceId = created.source?.id ?? created.id;
const versionId = created.version.id;
const runId = randomUUID();
await db.query("insert into extraction_runs (id, source_version_id, requested_by, status, model_id, attempts, item_count, unlocated_count, created_at, finished_at) values ($1,$2,$3,'succeeded','gpt-6.1-sol',1,4,1,now(),now())", [runId, versionId, user]);
const items = [
  ['decision', 'Ship on Friday', null, 'Friday', 'We agreed to ship on Friday.', 0, 28, 2],
  ['action', 'Send the budget to Priya', 'Sam', '12 December', 'Sam will send the budget to Priya by 12 December.', 58, 108, 1],
  ['risk', 'The venue may not be free', null, null, 'Risk: the venue may not be free.', 109, 140, 1],
  ['question', 'Who books the room?', null, null, 'This sentence is not in the notes.', null, null, 0],
];
const itemIds = items.map(() => randomUUID());
for (const [i, it] of items.entries()) {
  await db.query('insert into extraction_items (id, run_id, source_version_id, position, kind, text, owner, due, quote, quote_start, quote_end, quote_matches, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())', [itemIds[i], runId, versionId, i, it[0], it[1], it[2], it[3], it[4], it[5], it[6], it[7]]);
}
// The administrator is also a designated security reviewer, so the Settings hub shows all 19 settings.
await db.query('update users set security_reviewer = true where id = $1', [user]);
await db.query("insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, 'owner', (now() at time zone 'Asia/Kuala_Lumpur')::date)", [randomUUID(), closedId, user]);
await db.query("update projects set status = 'closed', closure_outcome = 'delivered' where id = $1", [closedId]);
const recordsId = (await api('POST', '/projects', { name: 'Records access check', purpose: 'Tasks, questions, decisions and risks.', owningDepartmentId: department.id })).project.id;
// The creator is already its Project Manager; add the Owner role and a Member.
for (const [who, role] of [[user, 'owner'], [memberId, 'member']]) {
  await db.query("insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, $4, (now() at time zone 'Asia/Kuala_Lumpur')::date)", [randomUUID(), recordsId, who, role]);
}
await db.query("update projects set status = 'active' where id = $1", [recordsId]);
const origin = async (kind, inProject = recordsId) => {
  const id = randomUUID();
  await db.query("insert into human_proposals (id, project_id, kind, text, proposed_by, proposed_at, review_status, reviewed_by, reviewed_at) values ($1, $2, $3, 'x', $4, now(), 'approved', $4, now())", [id, inProject, kind, user]);
  return id;
};
const parentTask = randomUUID();
await db.query("insert into tasks (id, project_id, depth, title, assignee_id, owner_as_written, due_on, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, 0, 'Export the catalogue records', $3, 'Ann and Ben', (now() at time zone 'Asia/Kuala_Lumpur')::date - 1, $4, $3, now())", [parentTask, recordsId, user, await origin('action')]);
await db.query("insert into tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, authorised_by, authorised_at) values ($1, $2, $3, 1, 'Export the finance records', $4, (now() at time zone 'Asia/Kuala_Lumpur')::date + 5, $4, now())", [randomUUID(), recordsId, parentTask, memberId]);
const questionId = randomUUID();
await db.query("insert into questions (id, project_id, text, requester_id, status, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, 'Keep the old barcode?', $3, 'answered', $4, $3, now())", [questionId, recordsId, user, await origin('question')]);
await db.query("insert into question_answers (id, question_id, answer, author_id, at) values ($1, $2, 'Until March', $3, now())", [randomUUID(), questionId, user]);
await db.query("insert into decisions (id, project_id, statement, rationale, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, 'Move to the new system', 'Cheaper', $3, $4, now())", [randomUUID(), recordsId, await origin('decision'), user]);
await db.query("insert into risks (id, project_id, description, severity, responsible_id, review_on, status, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, 'The vendor may be late', 'high', $3, (now() at time zone 'Asia/Kuala_Lumpur')::date + 20, 'mitigating', $4, $3, now())", [randomUUID(), recordsId, user, await origin('risk')]);

// Sub-project 11a.1: the walk, while one approval is enough (the count is set to 2 below).
const signInAs = async (email) => {
  const before = readFileSync(API_LOG, 'utf8').length;
  await fetch(`${base}/auth/request-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
  await wait(800);
  const theirs = [...readFileSync(API_LOG, 'utf8').slice(before).matchAll(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': (\\d{6})', 'g'))].pop()[1];
  const verified = await fetch(`${base}/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code: theirs }) });
  return ownWindow(verified.headers.get('set-cookie').split(';')[0], 1200);
};
/** A page in a window of its own, signed in with `theirCookie` or (without one) signed out; watched like every page. */
async function newWindow(width, theirCookie) {
  const ctx = await browser.createBrowserContext();
  const page = watch(await ctx.newPage(), theirCookie ? [] : SIGNED_OUT);
  await page.setViewport({ width, height: 800 });
  if (theirCookie) {
    const [name, ...value] = theirCookie.split('=');
    await page.setCookie({ name, value: value.join('='), domain: 'localhost', path: '/' });
  }
  return { page, close: () => ctx.close() };
}
/** The API log and the worker log together (sign-in codes, invitation links). */
const readLog = () => [API_LOG, WORKER_LOG].map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')).join(String.fromCharCode(10));
/** A signed-in page in a window of its own: two pages of one window hide each other, and a hidden page does not react. */
async function ownWindow(theirCookie, width) {
  const [name, ...value] = theirCookie.split('=');
  const ctx = await browser.createBrowserContext();
  const page = watch(await ctx.newPage());
  await page.setViewport({ width, height: 800 });
  await page.setCookie({ name, value: value.join('='), domain: 'localhost', path: '/' });
  return { page, close: () => ctx.close() };
}
{
  const [wide, narrow] = [await ownWindow(cookie, 1200), await ownWindow(cookie, 375)];
  // KAINOW_SUB_PROJECTS_ONLY=1: only the sub-projects walk; KAINOW_GANTT_ONLY=1: only the Gantt walk; KAINOW_HOME_ONLY=1: only
  // the Home dashboard walk; KAINOW_OUTSIDE_ONLY=1: only the external-partners walk;
  // KAINOW_CONTRACTS_ONLY=1: only the contract upload walk (quick checks while working on their screens).
  const only = process.env.KAINOW_SUB_PROJECTS_ONLY ? 'sub-projects' : process.env.KAINOW_GANTT_ONLY ? 'gantt' : process.env.KAINOW_HOME_ONLY ? 'home' : process.env.KAINOW_OUTSIDE_ONLY ? 'outside' : process.env.KAINOW_CONTRACTS_ONLY ? 'contracts' : null;
  if (!only) await walkthrough({ base, db, api, must, check, wide: wide.page, narrow: narrow.page, signInAs, expectRefusal, user, memberId, department });
  // Sub-project 11a.3 (D144): a parent, its sub-projects, shared items and announcements, while one approval is enough.
  if (!only || only === 'sub-projects') await subProjectsWalk({ base, db, api, must, check, wide: wide.page, narrow: narrow.page, signInAs, user, department });
  // Sub-project 11a.4 (D145): the Gantt chart, forecasts, Reschedule and the parent's Gantt, while one approval is enough.
  if (!only || only === 'gantt') await ganttWalk({ base, db, api, must, check, wide: wide.page, narrow: narrow.page, user, memberId, department });
  // Sub-project 11a.5 (D146): Home as a dashboard for a team member, a lead and the Administrator, arranging (by keyboard
  // too) and the lists its numbers open.
  if (!only || only === 'home') await homeDashboardWalk({ base, db, api, must, check, wide: wide.page, narrow: narrow.page, signInAs, user, department });
  // Uploading contracts, and the Review date (D185, D186). It turns the contract register On.
  if (!only || only === 'contracts') await contractUploadWalk({ base, db, api, must, check, wide: wide.page, narrow: narrow.page, signInAs, expectRefusal });
  // External partners and sign-in with Microsoft or Google (D147 to D151), through the fake OpenID provider. From here on the
  // sign-in page offers Microsoft and Google first.
  if (!only || only === 'outside') await outsideWalk({ base, db, api, must, check, wide: wide.page, narrow: narrow.page, newWindow, user, memberId, readLog });
  await wide.close();
  await narrow.close();
}
// KAINOW_WALK_ONLY=1: stop after the walks (a quick check while working on their screens; the full run is the one that counts).
if (process.env.KAINOW_WALK_ONLY || process.env.KAINOW_SUB_PROJECTS_ONLY || process.env.KAINOW_GANTT_ONLY || process.env.KAINOW_HOME_ONLY || process.env.KAINOW_OUTSIDE_ONLY || process.env.KAINOW_CONTRACTS_ONLY) {
  await db.end();
  await browser.close();
  report();
  process.exit();
}

// Sub-project 2b: an approval count of 2, requests waiting and applied, review flags, closing and the deadline review.
if (!must('policy', await api('POST', '/approval-policy', { required: 2, projectsMayOverride: true, reason: 'Access check', pending: 'keep' }))) throw new Error('no policy');
const second = 'sponsor2.a11y@example.org';
const secondId = randomUUID();
await db.query("insert into users (id, email, display_name, role) values ($1, $2, 'Second Sponsor', 'member')", [secondId, second]);
const addDays = (n) => new Date(Date.now() + 8 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const addMember = (projectId, who, role) => db.query("insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, $4, (now() at time zone 'Asia/Kuala_Lumpur')::date)", [randomUUID(), projectId, who, role]);
await addMember(recordsId, secondId, 'sponsor');
const mkTask = async (projectId, title, due, status = 'not_started') => {
  const id = randomUUID();
  await db.query("insert into tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) values ($1, $2, 0, $3, $4, $5, $6, $4, now())", [id, projectId, title, user, due, status]);
  return id;
};
const mkQuestion = async (projectId, text) => {
  const id = randomUUID();
  await db.query("insert into questions (id, project_id, text, requester_id, status, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, $3, $4, 'open', $5, $4, now())", [id, projectId, text, user, await origin('question', projectId)]);
  return id;
};
const mkRisk = async (projectId, description) => {
  const id = randomUUID();
  await db.query("insert into risks (id, project_id, description, severity, responsible_id, review_on, status, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, $3, 'medium', $4, $5, 'open', $6, $4, now())", [id, projectId, description, user, addDays(30), await origin('risk', projectId)]);
  return id;
};
const mkDecision = async (projectId, statement) => {
  const id = randomUUID();
  await db.query("insert into decisions (id, project_id, statement, rationale, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, $3, 'Cheaper', $4, $5, now())", [id, projectId, statement, await origin('decision', projectId), user]);
  return id;
};
// Work tab: tasks and decisions with requests waiting (0 of 2 and 1 of 2), and one replacement applied with review flags raised.
const amendTask = await mkTask(recordsId, 'Order the scanners', addDays(10));
const cancelTask = await mkTask(recordsId, 'Book the training room', addDays(12));
const flaggedTask = await mkTask(recordsId, 'Migrate the catalogue', addDays(15));
const flaggedQuestion = await mkQuestion(recordsId, 'Which supplier hosts the archive?');
const flaggedRisk = await mkRisk(recordsId, 'The archive host may raise its price');
const waitingDecision = await mkDecision(recordsId, 'Use the red labels');
const replacedDecision = await mkDecision(recordsId, 'Use supplier Alpha');
// Closing: one project not ready, one ready (with the Project Manager allowed to close), and a Deferred one for the deadline review.
const projectWith = async (name) => {
  const id = must(name, await api('POST', '/projects', { name, purpose: 'Check the closing screens.', owningDepartmentId: department.id })).project.id;
  await addMember(id, user, 'owner');
  await db.query("update projects set status = 'active' where id = $1", [id]);
  return id;
};
const closeA = await projectWith('Closing not ready');
await mkTask(closeA, 'Finish the handbook', addDays(20), 'in_progress');
await mkQuestion(closeA, 'Who owns the handbook?');
await mkRisk(closeA, 'The printer may be unavailable');
const closeB = await projectWith('Closing ready');
const keptTask = await mkTask(closeB, 'Print the posters', addDays(20));
const leftQuestion = await mkQuestion(closeB, 'Is the hall free in May?');
const acceptedRisk = await mkRisk(closeB, 'Rain on the day');
const reviewProject = await projectWith('Deadline review check');
await mkTask(reviewProject, 'Paint the hall', addDays(5), 'in_progress');
await mkTask(reviewProject, 'Hang the banners', addDays(6));
const reviewedTask = await mkTask(reviewProject, 'Collect the keys', addDays(7));
// Timeline bars (D132): a closed stage that began before the window, the current stage, three tasks due on one day, a risk review and the planned end.
const barsProject = await projectWith('Timeline bars check');
await db.query("update project_stage_periods set started_at = now() - interval '120 days', ended_at = now() - interval '30 days' where project_id = $1", [barsProject]);
await db.query("insert into project_stage_periods (id, project_id, stage, substage, started_at, started_by) values ($1, $2, 'Planning', 'Define Scope', now() - interval '30 days', $3)", [randomUUID(), barsProject, user]);
await db.query('update projects set planned_end = $2 where id = $1', [barsProject, addDays(120)]);
for (const title of ['Draft the brief', 'Book the venue', 'Order the badges']) await mkTask(barsProject, title, addDays(14));
await mkTask(barsProject, 'Send the invitations', addDays(40));
// Close dates: two that need a second and third lane, then eleven neighbouring days drawn as one total.
for (const d of [16, 18]) await mkTask(barsProject, `Check the stock ${d}`, addDays(d));
for (let d = 60; d <= 70; d++) await mkTask(barsProject, `Rehearse part ${d}`, addDays(d));
await mkRisk(barsProject, 'The venue may be double-booked');
// Sub-project 11a.2: a task completed today (the folded Completed column), one Blocked with its reason (shown on its box),
// and one task per width that the keyboard-only check starts from the side panel.
const doneTask = await mkTask(recordsId, 'Label the shelves', addDays(-1), 'completed');
await db.query('update tasks set completed_at = now() where id = $1', [doneTask]);
const blockedTask = await mkTask(recordsId, 'Move the reading room', addDays(9), 'blocked');
await db.query("insert into task_events (id, task_id, kind, from_status, to_status, actor_id, note, at) values ($1, $2, 'blocked', 'in_progress', 'blocked', $3, 'The shelves have not arrived', now())", [randomUUID(), blockedTask, user]);
// A parent In progress with an overdue subtask and a Blocked one (with a reason), shown inside the parent's box.
const nestParent = await mkTask(recordsId, 'Shelve the archive', addDays(10), 'in_progress');
for (const [title, due, status] of [['Box the old files', addDays(-2), 'not_started'], ['Label the boxes', addDays(6), 'blocked']]) {
  const id = randomUUID();
  await db.query("insert into tasks (id, project_id, parent_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) values ($1, $2, $3, 1, $4, $5, $6, $7, $5, now())", [id, recordsId, nestParent, title, user, due, status]);
  if (status === 'blocked') await db.query("insert into task_events (id, task_id, kind, from_status, to_status, actor_id, note, at) values ($1, $2, 'blocked', 'in_progress', 'blocked', $3, 'The labels are out of stock', now())", [randomUUID(), id, user]);
}
const keyboardTasks = { wide: await mkTask(recordsId, 'Keyboard check, wide', addDays(8)), narrow: await mkTask(recordsId, 'Keyboard check, narrow', addDays(8)) };
// A 120-character project name, for the overflow check at 375 px (the project header and the tables).
await db.query('update projects set name = $2 where id = $1', [closeB, 'Closing ready: a deliberately long dummy project name that keeps going to check the header wraps on a phone screen, okay']);
await db.end();

const amended = must('amend', await api('POST', `/projects/${recordsId}/changes`, { kind: 'amend_task', targetKind: 'task', targetId: amendTask, terms: { dueOn: addDays(20), reason: 'Waiting on a supplier' }, approve: true }));
must('cancel', await api('POST', `/projects/${recordsId}/changes`, { kind: 'cancel_task', targetKind: 'task', targetId: cancelTask, terms: { reason: 'The room is no longer needed', subtasks: {} } }));
must('replace waiting', await api('POST', `/projects/${recordsId}/changes`, { kind: 'supersede_decision', targetKind: 'decision', targetId: waitingDecision, terms: { statement: 'Use the blue labels', rationale: 'They scan better', reason: 'A test found the red ones unreadable', affected: [] } }));
const replacement = must('replace', await api('POST', `/projects/${recordsId}/changes`, {
  kind: 'supersede_decision', targetKind: 'decision', targetId: replacedDecision,
  terms: { statement: 'Use supplier Beta', rationale: 'Alpha withdrew', reason: 'Alpha withdrew their offer', affected: [{ kind: 'task', id: flaggedTask }, { kind: 'question', id: flaggedQuestion }, { kind: 'risk', id: flaggedRisk }] },
  approve: true,
}));
{
  await new Promise((r) => setTimeout(r, 300));
  const before = readFileSync(API_LOG, 'utf8').length;
  await fetch(`${base}/auth/request-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: second }) });
  await new Promise((r) => setTimeout(r, 500));
  const code2 = [...readFileSync(API_LOG, 'utf8').slice(before).matchAll(new RegExp(second.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ': (\\d{6})', 'g'))].pop()[1];
  const v2 = await fetch(`${base}/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: second, code: code2 }) });
  const cookie2 = v2.headers.get('set-cookie').split(';')[0];
  const csrf2 = (await v2.json()).csrfToken;
  const done = await fetch(`${base}/changes/${replacement.request.id}/approve`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookie2, 'x-csrf-token': csrf2 }, body: JSON.stringify({ version: replacement.request.version ?? 1 }) }).then((r) => r.json());
  must('second approval', done);
  if (done.request?.status !== 'authorised') throw new Error('replacement not applied: ' + JSON.stringify(done));
}
// Closing not ready: nothing chosen. Closing ready: every item has a disposition, and the Project Manager may close.
const dispose = (projectId, recordKind, recordId, disposition, reason, extra = {}) => api('POST', `/projects/${projectId}/closure/dispositions`, { recordKind, recordId, disposition, reason, ...extra }).then((r) => must("disposition", r));
await dispose(closeB, 'task', keptTask, 'keep', 'Operations will finish it');
await dispose(closeB, 'question', leftQuestion, 'unresolved', 'Nobody can answer it yet', { affectsDelivery: false });
await dispose(closeB, 'risk', acceptedRisk, 'final_accept', 'The exposure is acceptable');
must('delegation', await api('POST', `/projects/${closeB}/closure/delegation`, { reason: 'The Project Manager knows the work' }));
// Deadline review: defer, then send one new date for authorisation so a request is waiting beside the form.
must('defer', await api('POST', `/projects/${reviewProject}/transition`, { to: 'deferred', reason: 'Funding paused' }));
must('deadline review', await api('POST', `/projects/${reviewProject}/deadline-review`, { tasks: [{ taskId: reviewedTask, dueOn: addDays(30) }] }));
const waiting = await api('POST', `/projects/${recordsId}/proposals`, { kind: 'action', text: 'Book the launch room', owner: 'Ann and Ben', due: 'by 30 November 2026' });
if (!waiting.proposal) throw new Error('proposal not recorded: ' + JSON.stringify(waiting));
// Sub-project 11a: one AI proposal corrected (type changed, with a reason), so the review shows its Change history.
must('correction', await api('POST', `/extractions/${runId}/items/${itemIds[0]}/edit`, { sourceVersionId: versionId, text: 'Ship on Friday', owner: 'Sam', due: 'Friday', kind: 'action', reason: 'This is work for Sam, not a decision' }));
must('stage added', await api('POST', `/projects/${projectId}/stages`, { name: 'Accessibility check', position: 1, reason: 'The audit needs a recorded change' }));
// The invitation link is written to the API log (LOG_SIGN_IN_CODES); read it after the invitation was sent.
// Project invitations go out through the email outbox, so the worker writes them to its own log (KAINOW_WORKER_LOG).
const inviteTokenFor = async (address) => {
  const pattern = new RegExp(address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':[\\s\\S]*?#\\/invitations\\/([A-Za-z0-9_-]+)', 'g');
  for (let i = 0; i < 120; i++) {
    const found = [...[API_LOG, WORKER_LOG].filter(Boolean).map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')).join('\n').matchAll(pattern)].pop();
    if (found) return found[1];
    await wait(500);
  }
  throw new Error(`no invitation link for ${address} in the API or worker log`);
};
const inviteToken = await inviteTokenFor('sponsor.a11y@example.org');
const handoverToken = await inviteTokenFor('next.a11y@example.org');
/** The review's Change history is on screen, with the reason of the correction made above. */
const mustSeeChangeHistory = async (page) => {
  const seen = await page.evaluate(() => {
    const heading = [...document.querySelectorAll('main h3')].find((h) => h.textContent.trim() === 'Change history');
    return heading && heading.getClientRects().length > 0 ? heading.parentElement.textContent : null;
  });
  if (!seen?.includes('This is work for Sam, not a decision')) throw new Error('the review does not show the Change history with its reason');
};
// The Settings hub's pages (spec 7.8): every setting, at its own address.
const SETTING_PAGES = [
  ['organisation (name, logos, colour)', '#/organisation'],
  ['administrators', '#/people'],
  ['departments', '#/departments'],
  ['email domains', '#/domains'],
  ['leadership access', '#/leadership-grants'],
  ['approvals settings (organisation count, override, history)', '#/approvals'],
  ['reminders and email', '#/notifications-settings'],
  ['access and records', '#/access-settings'],
  ['sign-in (Microsoft, Google, everyday emailed codes)', '#/settings/sign-in'],
  ['resources and finance', '#/resources-admin'],
  ['report types', '#/report-types'],
  ['stage templates', '#/stage-templates'],
  ['AI (models, limits and policy, usage)', '#/ai'],
  ['email delivery', '#/deliveries'],
  ['storage', '#/storage'],
  ['operations', '#/admin/operations'],
  ['go-live checklist', '#/go-live'],
  ['escalated feedback', '#/escalated-feedback'],
  ['security review', '#/security/cases'],
];
const goFresh = async (page, hash) => {
  await page.goto(`${base}/${hash}`, { waitUntil: 'networkidle0' });
  await page.reload({ waitUntil: 'networkidle0' });
  await wait(300);
};

// --- Sub-project 11a.2 (D142, D143): the boards, the side panel and the calmer look ----------------------------------------
const prefsWith = (extra) => api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false, ...extra });
const workHash = `#/projects/${recordsId}/work`;
async function recordEdges(name, page) {
  const seen = await page.evaluate(() => {
    const rgb = (s) => (s.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);
    const lum = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
    const behind = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (rgb(c)[3] !== 0) return c; } return 'rgb(255, 255, 255)'; };
    const box = document.querySelector('main .task-box');
    const col = document.querySelector('main .board-col.edge-top, main .board-col.board-plain');
    if (!box || !col) return null;
    const s = getComputedStyle(box);
    const c = getComputedStyle(col);
    const page = behind(col.parentElement);
    return {
      boxEdgeOnWell: ratio(s.borderTopColor, behind(box.parentElement)),
      boxEdgeOnBox: ratio(s.borderTopColor, s.backgroundColor),
      columnEdgeOnPage: ratio(c.borderLeftColor, page),
      columnEdgeOnWell: ratio(c.borderLeftColor, c.backgroundColor),
      columnTopEdgeOnPage: ratio(c.borderTopColor, page),
    };
  });
  if (!seen) return;
  edgeNotes.push(`${name}: ${Object.entries(seen).map(([k, v]) => `${k} ${v}:1`).join(', ')}`);
  // Edges reach 3:1 (D143 ruling 5): a lower one is a violation.
  const low = Object.entries(seen).filter(([, v]) => v < 3);
  if (low.length) results.push({ name: `${name}: board edges`, violations: [{ id: 'board-edge-contrast', impact: 'serious', help: 'a board edge is below 3:1', nodes: low.map(([k, v]) => `${k} ${v}:1`) }] });
}
/** On a board below 700 px one column shows at a time: choose the one with this key in its Column list. */
async function pickColumn(page, key) {
  const picker = await page.$('main .board-picker select');
  if (picker && (await picker.evaluate((e) => e.getClientRects().length > 0))) {
    await picker.select(key);
    await wait(200);
  }
}
/** Waits until the side panel shows the task (not "Loading"). */
async function panelLoaded(page) {
  await page.waitForFunction(() => { const p = document.querySelector('main .task-panel'); return p && !p.querySelector('.loading') && p.querySelector('h4'); }, { timeout: 8000 });
  await wait(300);
}
const focusText = (page) => page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName.toLowerCase()}${a.id ? '#' + a.id : ''} "${a.textContent.trim().slice(0, 60)}"` : 'nothing'; });

async function boardsAndLook(page, theme, width) {
  for (const mode of ['light', 'dark']) {
    const at = `${theme}: ${mode === 'dark' ? 'Dark, ' : ''}`;
    must('board preferences', await prefsWith({ theme: mode }));
    // The Work tab's board by status: Completed is folded at first, and unfolds in place.
    await goFresh(page, workHash);
    if (!(await page.$('main .board .task-box'))) throw new Error('the Work tab does not open on its board');
    if (!(await page.$eval('main .board', (e) => e.textContent)).includes('The shelves have not arrived')) throw new Error("a Blocked box does not show its reason");
    // Subtasks inside their parent's box show what their list rows show: Overdue, and a blocked one's reason.
    const nested = await page.$eval(`[id="item-${nestParent}"] .task-box-subtasks`, (e) => e.textContent);
    if (!nested.includes('Overdue') || !nested.includes('Blocked: The labels are out of stock') || !nested.includes('Due ')) throw new Error(`a subtask inside its parent's box lost its labels: ${nested}`);
    await check(`${at}work board by status, Completed folded`, page);
    await recordEdges(`${at}work board`, page);
    await pickColumn(page, 'completed');
    const fold = await page.$('main [data-column="completed"] .board-fold');
    if (!fold || (await fold.evaluate((e) => e.getAttribute('aria-expanded'))) !== 'false') throw new Error('Completed does not start folded');
    await fold.click();
    await wait(300);
    if (!(await page.$eval('main [data-column="completed"] .board-body', (e) => !e.hidden && e.textContent.includes('Label the shelves')))) throw new Error('Completed does not unfold to its boxes');
    await check(`${at}work board, Completed unfolded`, page);
    // A box opened in the side panel, then a form open in the panel.
    await goFresh(page, workHash);
    await page.click('main .task-box-title button');
    await panelLoaded(page);
    await check(`${at}work board with the side panel open`, page);
    if (!(await clickButton(page, 'Propose a change', 'main .task-panel'))) throw new Error('no Propose a change in the side panel');
    await wait(300);
    await check(`${at}side panel with a form open`, page);
    // The other columns and the list.
    must('by assignee', await prefsWith({ theme: mode, views: { workBy: 'assignee' } }));
    await goFresh(page, workHash);
    if ((await page.$eval('main .board', (e) => e.getAttribute('aria-label'))) !== 'Tasks by assignee') throw new Error('the board is not by assignee');
    await check(`${at}work board by assignee`, page);
    must('list', await prefsWith({ theme: mode, views: { work: 'list' } }));
    await goFresh(page, workHash);
    if (await page.$('main .board')) throw new Error('the list view still shows the board');
    await check(`${at}work tab as a list`, page);
    // My tasks and Needs you in each of their views.
    for (const [label, views, hash] of [
      ['my tasks as a board', { myTasks: 'board' }, '#/my-tasks'],
      ['my tasks by project', { myTasks: 'project' }, '#/my-tasks'],
      ['my tasks by due date', { myTasks: 'due' }, '#/my-tasks'],
      ['needs you page as a board', { needsYou: 'board' }, '#/needs-you'],
      ['needs you page by project', { needsYou: 'project' }, '#/needs-you'],
    ]) {
      must(label, await prefsWith({ theme: mode, views }));
      await goFresh(page, hash);
      await check(`${at}${label}`, page);
      if (label.includes('as a board')) await recordEdges(`${at}${label}`, page);
    }
  }
  // The board's edges in another scheme (Teal), Light and Dark.
  for (const mode of ['light', 'dark']) {
    must('teal', await prefsWith({ theme: mode, accent: 'teal', accentChosen: true }));
    await goFresh(page, workHash);
    await check(`${theme}: Teal${mode === 'dark' ? ', Dark' : ''}, work board`, page);
    await recordEdges(`${theme}: Teal${mode === 'dark' ? ', Dark' : ''}, work board`, page);
  }
  // The dark side menu, and compact spacing, in Light; then both together in Dark.
  for (const [label, prefs] of [
    ['dark side menu', { menu: 'dark' }],
    ['compact spacing', { density: 'compact' }],
    ['Dark, dark side menu and compact spacing', { theme: 'dark', menu: 'dark', density: 'compact' }],
  ]) {
    must(label, await prefsWith(prefs));
    for (const [where, hash] of [['home', '#/'], ['work board', workHash], ['my tasks', '#/my-tasks']]) {
      await goFresh(page, hash);
      if (width < 900 && where === 'home') {
        await page.click('#menu-toggle');
        await wait(200);
      }
      await check(`${theme}: ${label}, ${where}${width < 900 && where === 'home' ? ' (side menu opened)' : ''}`, page);
    }
    await goFresh(page, workHash);
    await page.click('main .task-box-title button');
    await panelLoaded(page);
    await check(`${theme}: ${label}, side panel open`, page);
  }
  must('reset preferences', await prefsWith({}));
  // Keyboard only: Tab to a box, Enter opens it in the panel, Start is pressed there, Escape closes it, and focus is back on
  // the box (now in the In progress column).
  const taskId = keyboardTasks[theme];
  const title = theme === 'wide' ? 'Keyboard check, wide' : 'Keyboard check, narrow';
  await goFresh(page, workHash);
  await pickColumn(page, 'not_started');
  await page.evaluate(() => document.activeElement?.blur());
  let found = false;
  for (let i = 0; i < 400 && !found; i++) {
    await page.keyboard.press('Tab');
    found = await page.evaluate((t) => document.activeElement?.closest('.task-box-title') && document.activeElement.textContent.trim() === t, title);
  }
  if (!found) throw new Error(`keyboard: Tab never reached the box "${title}"`);
  await page.keyboard.press('Enter');
  await panelLoaded(page);
  if (!(await page.evaluate(() => document.activeElement?.matches('.task-panel h3')))) throw new Error(`keyboard: opening the box did not put focus on the panel's heading (${await focusText(page)})`);
  found = false;
  for (let i = 0; i < 80 && !found; i++) {
    await page.keyboard.press('Tab');
    found = await page.evaluate(() => document.activeElement?.closest('.task-panel') && document.activeElement.tagName === 'BUTTON' && document.activeElement.textContent.trim() === 'Start');
  }
  if (!found) throw new Error('keyboard: Tab never reached Start in the side panel');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('main .task-panel')?.innerText.includes('Task started.'), { timeout: 8000 });
  await wait(400);
  await check(`${theme}: keyboard only, a task started in the side panel`, page);
  await page.keyboard.press('Escape');
  await wait(800);
  if (await page.$('main .task-panel')) throw new Error('keyboard: Escape did not close the side panel');
  const back = await page.evaluate((id) => document.activeElement === document.querySelector(`[id="item-${id}"] .task-box-title button`) && document.activeElement.closest('[data-column]')?.getAttribute('data-column'), taskId);
  if (back !== 'in_progress') throw new Error(`keyboard: after closing, focus is not on the box in In progress (${await focusText(page)})`);
  await check(`${theme}: keyboard only, panel closed, focus back on the box`, page);
}

for (const [theme, width] of [['wide', 1200], ['narrow', 375]]) {
  const open = async (ctx, expected) => {
    const page = watch(await ctx.newPage(), expected);
    await page.setViewport({ width, height: 800 });
    return page;
  };
  // Signed out, in a private context so the cookie above is not shared
  const ctx = await browser.createBrowserContext();
  // The wrong code is refused on purpose.
  let page = await open(ctx, [...SIGNED_OUT, [401, /^\/auth\/verify$/]]);
  await page.goto(base + '/', { waitUntil: 'networkidle0' });
  await check(`${theme}: sign-in`, page);
  // Since the external-partners walk the page offers Microsoft and Google first; the emailed code is the third choice.
  if (await clickButton(page, 'Sign in with an emailed code')) {
    await wait(300);
    await check(`${theme}: sign-in, emailed code chosen`, page);
  }
  await page.type('input[type=email]', EMAIL);
  await page.click('form button');
  await wait(500);
  await check(`${theme}: sign-in, code step`, page);
  await page.type('input[inputmode="numeric"], input[autocomplete="one-time-code"], form input', '000000').catch(() => {});
  await page.click('form button').catch(() => {});
  await wait(600);
  await check(`${theme}: sign-in, wrong code error shown`, page);
  await page.goto(`${base}/#/invitations/${inviteToken}`, { waitUntil: 'networkidle0' });
  await wait(300);
  await check(`${theme}: invitation, signed out`, page);
  await page.goto(`${base}/#/invitations/${handoverToken}`, { waitUntil: 'networkidle0' });
  await wait(300);
  await check(`${theme}: handover invitation, signed out`, page);
  await ctx.close();
  // Signed in
  page = await open(browser.defaultBrowserContext());
  const [n, ...val] = cookie.split('=');
  await page.setCookie({ name: n, value: val.join('='), domain: 'localhost', path: '/' });
  const screens = [
    ['home, Red scheme (side menu collapsed below 900 px)', '#/'],
    ['my tasks', '#/my-tasks'],
    ['reviews', '#/reviews'],
    ['projects', '#/projects'],
    ['settings hub', '#/settings'],
    ...SETTING_PAGES.map(([label, hash]) => [`setting page: ${label}`, hash]),
    ['work tab (its task board by status, questions, decisions, risks)', `#/projects/${recordsId}/work`],
    ['proposals tab with proposals from people', `#/projects/${recordsId}/proposals`],
    ['closed project overview (archive panel)', `#/projects/${closedId}`],
    ['project overview (header and binder tabs)', `#/projects/${projectId}`],
    ['project people', `#/projects/${projectId}/people`],
    ['project discussion tab', `#/projects/${projectId}/discussion`],
    ['project notes tab', `#/projects/${projectId}/notes`],
    ['project proposals tab (an AI run waiting)', `#/projects/${projectId}/proposals`],
    ['project settings tab (Stages box)', `#/projects/${projectId}/settings`],
    ['note', `#/notes/${sourceId}`],
    ['review (inside the project, with a Change history)', `#/runs/${runId}`],
    ['closing, not ready', `#/projects/${closeA}/closing`],
    ['closing, ready (the Project Manager allowed to close)', `#/projects/${closeB}/closing`],
    ['deadline review (waiting request and new due dates)', `#/projects/${reviewProject}/deadline-review`],
    ['deferred project overview (deadline review link)', `#/projects/${reviewProject}`],
    ['timeline with bars (a stage from before the window, the current stage and markers)', `#/projects/${barsProject}/timeline`],
    ['overview with closing and delegation in its facts panel (a 120-character name)', `#/projects/${closeB}`],
    // Approvals, Owning department and Record deletion moved from the Overview to the project's Settings (spec 7.2).
    ['project settings with project approvals, department and record deletion (a 120-character name)', `#/projects/${closeB}/settings`],
    ['project history tab', `#/projects/${closeB}/history`],
  ];
  // The timeline screen below is the Bars view (D132); since D145 a person's Timeline opens on the Gantt unless they chose Bars.
  must('bars view', await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false, views: { timeline: 'bars' } }));
  for (const [label, hash] of screens) {
    await goFresh(page, hash);
    if (label.includes('with a Change history')) await mustSeeChangeHistory(page);
    await check(`${theme}: ${label}`, page);
  }
  // The person menu open, and (below 900 px) the side menu opened by its Menu button.
  await goFresh(page, '#/');
  await page.click('#person-menu-button');
  await wait(200);
  await check(`${theme}: person menu open`, page);
  if (width < 900) {
    await goFresh(page, '#/');
    await page.click('#menu-toggle');
    await wait(200);
    await check(`${theme}: side menu opened`, page);
  }
  // Home in the Teal scheme and in the Dark theme (Red), then back to the default.
  for (const [label, prefs] of [['home, Teal scheme', { theme: 'light', accent: 'teal', accentChosen: true }], ['home, Dark theme', { theme: 'dark', accent: 'red', accentChosen: true }]]) {
    must(label, await api('PUT', '/me/preferences', prefs));
    await goFresh(page, '#/');
    await check(`${theme}: ${label}`, page);
  }
  must('reset preferences', await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false }));
  await boardsAndLook(page, theme, width);
  // The review's correction panel open (on the proposal that has not been corrected yet).
  await goFresh(page, `#/runs/${runId}`);
  if (!(await clickButton(page, 'Correct…'))) throw new Error('no Correct… button on the review');
  await wait(300);
  await check(`${theme}: review, correction panel open`, page);
  // The organisation colour form with a colour Kainow refuses (it cannot carry white text).
  await goFresh(page, '#/organisation');
  await page.click('main button[data-opener="colour"]');
  await wait(200);
  for (const f of await page.$$('main input')) {
    if ((await f.evaluate((e) => e.placeholder)) === '#b0182e') {
      await f.type('#ffee58');
      break;
    }
  }
  await wait(300);
  if (!(await page.$('#colour-problem'))) throw new Error('the refused colour shows no problem');
  await check(`${theme}: organisation colour form with a refused colour`, page);
  // Before any AI limit is saved, only the spending box may save the first ones: the others say so.
  await goFresh(page, '#/ai');
  await page.click('main button[data-opener="places"]');
  await wait(200);
  if (!(await page.$eval('#setting-form-places', (e) => e.textContent)).includes('Save the spending limits first')) throw new Error('an AI limits box can be saved before the spending limits');
  await check(`${theme}: AI limits box before the spending limits are saved`, page);
  // Stage templates with one template's form open.
  await goFresh(page, '#/stage-templates');
  const opener = await page.$('main button[data-opener^="t-"]');
  if (!opener) throw new Error('no stage template to open');
  await opener.click();
  await wait(300);
  await check(`${theme}: stage templates, a template open`, page);
  // Forms that open in place: a new project (with its type of project chosen), and a lifecycle change.
  await goFresh(page, '#/projects');
  if (!(await clickButton(page, 'New project'))) throw new Error('no New project button');
  await wait(400);
  // Another Type of project than the one it starts with must be chosen. With the contract register On (the contract upload
  // walk turns it On), Contract management is a list on this form too.
  let template = null;
  for (const list of await page.$$('main section[aria-label="New project"] select')) {
    if (await list.evaluate((e) => (e.closest('label')?.textContent ?? '').includes('Type of project'))) template = list;
  }
  const types = template ? await template.evaluate((e) => ({ now: e.value, all: [...e.options].map((o) => o.value) })) : null;
  if (!types) throw new Error('the new project form has no Type of project list');
  const other = types.all.find((v) => v !== types.now);
  if (!other) throw new Error('Type of project offers nothing else to choose');
  await template.select(other);
  await wait(200);
  if ((await template.evaluate((e) => e.value)) !== other) throw new Error('the type of project was not chosen');
  await check(`${theme}: new project form open (type of project chosen)`, page);
  // The Stages box open: the list, Add a stage, and the Change history with one change.
  await goFresh(page, `#/projects/${projectId}/settings`);
  await page.click('main button[data-opener="stages"]');
  await wait(400);
  if (!(await page.$eval('#setting-form-stages', (e) => e.textContent)).includes('Added Accessibility check at place')) throw new Error('the Stages box does not show its Change history');
  await check(`${theme}: Stages box open with its Change history`, page);
  await page.goto(`${base}/#/projects/${projectId}`, { waitUntil: 'networkidle0' });
  await page.reload({ waitUntil: 'networkidle0' });
  for (const b of await page.$$('main button')) {
    if ((await b.evaluate((e) => e.textContent)) === 'Defer') { await b.click(); break; }
  }
  await wait(300);
  // Defer is under "Manage this project" in the facts panel; its form opens at the top of the main column (spec 7.2).
  if (!(await page.$('main .detail-main form[aria-label="Defer"]'))) throw new Error('Defer in the facts panel does not open its form in the main column');
  await check(`${theme}: defer form open (from the facts panel)`, page);
  // Forms on the People tab: handover, grant request; and the boxes moved to the project's Settings. The task forms open on the
  // rows of the Work tab's list (the board's side panel is checked above).
  must('list view', await prefsWith({ views: { work: 'list' } }));
  for (const [label, hash, button] of [
    ['handover form open', `#/projects/${projectId}/people`, 'Hand over the project'],
    ['grant request form open', `#/projects/${projectId}/people`, 'Record a request'],
    ['finding form open', `#/projects/${projectId}/people`, 'Record finding'],
    // The boxes moved to the project's Settings: each one's Change form (spec 7.2).
    ['project approvals form open', `#/projects/${closeB}/settings`, 'main button[data-opener="approvals"]'],
    ['department move form open', `#/projects/${projectId}/settings`, 'main button[data-opener="department"]'],
    ['record deletion form open', `#/projects/${projectId}/settings`, 'main button[data-opener="record-deletion"]'],
    ['propose form open', `#/projects/${recordsId}/proposals`, 'Propose something'],
    ['authorise form open (split into subtasks)', `#/projects/${recordsId}/proposals`, 'Authorise'],
    ['task complete form open', `#/projects/${recordsId}/work`, 'Complete'],
    ['risk accept form open', `#/projects/${recordsId}/work`, 'Accept exposure'],
    ['task history open', `#/projects/${recordsId}/work`, 'History'],
    ['amend task form open', `#/projects/${recordsId}/work`, 'Propose a change'],
    ['cancel task form open', `#/projects/${recordsId}/work`, 'Propose cancellation'],
    ['decision replacement form open', `#/projects/${recordsId}/work`, 'Propose a replacement'],
    ['review flag clear form open', `#/projects/${recordsId}/work`, 'Clear'],
    ['request reject form open', `#/projects/${recordsId}/work`, 'Reject'],
    ['closing disposition form open', `#/projects/${closeA}/closing`, 'Choose a disposition'],
    ['deadline review, finished-during-the-pause form open', `#/projects/${reviewProject}/deadline-review`, 'This work was finished during the pause'],
  ]) {
    await page.goto(`${base}/${hash}`, { waitUntil: 'networkidle0' });
    await page.reload({ waitUntil: 'networkidle0' });
    // A button named by a selector (a settings box's opener), else by its words.
    const pressed = button.startsWith('main ') ? await page.$(button).then((b) => b && b.click().then(() => true)) : await clickButton(page, button);
    if (!pressed) throw new Error(`no "${button}" button for ${label}`);
    await wait(400);
    await check(`${theme}: ${label}`, page);
  }
  must('reset preferences', await prefsWith({}));
  await page.close();
}
// The organisation's branding after setup, then with only one logo of each shape.
for (const [theme, width] of [['wide', 1200], ['narrow', 375]]) {
  await signedOutCheck(theme, width, 'sign-in after setup, both logos', '');
}
await removeLogo('square');
for (const [theme, width] of [['wide', 1200], ['narrow', 375]]) {
  const page = await signedInPage(width);
  await page.goto(`${base}/#/`, { waitUntil: 'networkidle0' });
  await wait(300);
  await check(`${theme}: header with the wide logo only`, page);
  await page.close();
}
await uploadLogo('square');
await removeLogo('wide');
for (const [theme, width] of [['wide', 1200], ['narrow', 375]]) {
  await signedOutCheck(theme, width, 'sign-in with the square logo only', '');
}
await uploadLogo('wide');
await browser.close();
report();
