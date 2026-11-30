// Fills a scratch Kainow database with the user guide's demo: Example Organisation, six dummy people and the
// project "Library refurbishment". Works like tests/a11y/audit.mjs: real API calls as signed-in people, and direct
// inserts only for what needs an AI provider (a finished AI run) or an emailed invitation (memberships), and for
// records with dates in the past.
//
// Needs: the API running with LOG_SIGN_IN_CODES=true and its log in KAINOW_API_LOG; `npm run setup-invite --
// ada.admin@example.org "Ada Admin"` already run against the same database. See README.md.
// Env: DATABASE_URL (its database must be kainow_guide), KAINOW_URL (default http://localhost:3471), KAINOW_API_LOG.
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const base = process.env.KAINOW_URL ?? 'http://localhost:3471';
const API_LOG = process.env.KAINOW_API_LOG;
const dbUrl = process.env.DATABASE_URL ?? '';

export const PEOPLE = {
  admin: { email: 'ada.admin@example.org', name: 'Ada Admin' },
  pm: { email: 'priya.manager@example.org', name: 'Priya Manager' },
  owner: { email: 'omar.owner@example.org', name: 'Omar Owner' },
  sponsor: { email: 'sam.sponsor@example.org', name: 'Sam Sponsor' },
  mei: { email: 'mei.member@example.org', name: 'Mei Member' },
  tom: { email: 'tom.member@example.org', name: 'Tom Member' },
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Signs in through the emailed-code flow, reading the code from the API log. Returns { cookie, csrf, api }. */
export async function signIn(email, retried = false) {
  if (!API_LOG) throw new Error('Set KAINOW_API_LOG to the API log file.');
  const before = readFileSync(API_LOG, 'utf8').length;
  await fetch(`${base}/auth/request-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
  let code;
  for (let i = 0; i < 20 && !code; i++) {
    await wait(300);
    code = [...readFileSync(API_LOG, 'utf8').slice(before).matchAll(new RegExp(escape(email) + ': (\\d{6})', 'g'))].pop()?.[1];
  }
  if (!code && !retried) {
    // Kainow sends at most one code a minute to an account: wait for the minute to pass, then ask again.
    await wait(61_000);
    return signIn(email, true);
  }
  if (!code) throw new Error(`no sign-in code for ${email} in the API log`);
  const v = await fetch(`${base}/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, code }) });
  if (v.status !== 200 && v.status !== 201) throw new Error(`sign-in failed for ${email}: ${v.status}`);
  const cookie = v.headers.get('set-cookie').split(';')[0];
  const csrf = (await v.json()).csrfToken;
  const api = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrf }, body: body && JSON.stringify(body) });
    const text = await r.text();
    const json = text ? JSON.parse(text) : {};
    if (r.status >= 400) throw new Error(`${method} ${path}: ${r.status} ${text}`);
    return json;
  };
  return { cookie, csrf, api };
}

async function main() {
  if (!dbUrl || new URL(dbUrl).pathname !== '/kainow_guide') throw new Error('Refusing to run: DATABASE_URL must name the kainow_guide database.');
  const db = new pg.Client({ connectionString: dbUrl });
  await db.connect();
  const today = `(now() at time zone 'Asia/Kuala_Lumpur')::date`;

  // --- The organisation, set up by its first Enterprise Administrator ---
  const ada = await signIn(PEOPLE.admin.email);
  await ada.api('POST', '/organisation/name', { name: 'Example Organisation' });
  await ada.api('POST', '/domains', { domain: 'example.org' });
  const facilities = (await ada.api('POST', '/departments', { name: 'Facilities' })).department;
  const learning = (await ada.api('POST', '/departments', { name: 'Learning Services' })).department;
  const registered = await ada.api('POST', '/organisation/finish', {});
  if (!registered.registered) throw new Error('setup did not finish: ' + JSON.stringify(registered));

  // --- People (added directly, as an emailed invitation would) ---
  const ids = { admin: (await db.query('select id from users where email = $1', [PEOPLE.admin.email])).rows[0].id };
  for (const key of ['pm', 'owner', 'sponsor', 'mei', 'tom']) {
    ids[key] = randomUUID();
    await db.query("insert into users (id, email, display_name, role) values ($1, $2, $3, 'member')", [ids[key], PEOPLE[key].email, PEOPLE[key].name]);
    await db.query('update users set department_id = $1 where id = $2', [facilities.id, ids[key]]);
  }

  // An Enterprise Administrator creates the organisation's first project; after that, anyone eligible may.
  await ada.api('POST', '/projects', {
    name: 'Staff induction programme',
    purpose: 'A welcome programme for new library staff.',
    owningDepartmentId: learning.id,
  });

  // --- The project, created by Priya, who becomes its Project Manager ---
  const priya = await signIn(PEOPLE.pm.email);
  const project = (await priya.api('POST', '/projects', {
    name: 'Library refurbishment',
    purpose: 'Refurbish the main library: new shelving, carpet and lighting, while the library stays open.',
    owningDepartmentId: facilities.id,
  })).project;
  const addMember = (who, role) =>
    db.query(`insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, $4, ${today} - 30)`, [randomUUID(), project.id, ids[who], role]);
  await addMember('owner', 'owner');
  await addMember('sponsor', 'sponsor');
  await addMember('mei', 'member');
  await addMember('tom', 'member');
  await db.query(`update memberships set starts_on = ${today} - 30 where project_id = $1`, [project.id]);
  await db.query(`update projects set created_at = now() - interval '30 days' where id = $1`, [project.id]);
  await priya.api('POST', `/projects/${project.id}/transition`, { to: 'active', reason: 'Everyone has accepted; the works start this month.' });

  // --- Authorised records, with dates spread around today ---
  const origin = async (kind) => {
    const id = randomUUID();
    await db.query("insert into human_proposals (id, project_id, kind, text, proposed_by, proposed_at, review_status, reviewed_by, reviewed_at) values ($1, $2, $3, 'From the planning meeting', $4, now() - interval '20 days', 'approved', $5, now() - interval '20 days')", [id, project.id, kind, ids.pm, ids.owner]);
    return id;
  };
  const task = async ({ title, who, due, status, parent = null, start = null }) => {
    const id = randomUUID();
    await db.query(
      `insert into tasks (id, project_id, parent_id, depth, title, assignee_id, planned_start, due_on, status, origin_proposal_id, authorised_by, authorised_at, completed_at)
       values ($1, $2, $3, $4, $5, $6, ${start === null ? 'null' : `${today} + ${start}`}, ${today} + ${due}, $7, $8, $9, now() - interval '20 days', ${status === 'completed' ? "now() - interval '2 days'" : 'null'})`,
      [id, project.id, parent, parent ? 1 : 0, title, ids[who], status, parent ? null : await origin('action'), ids.owner],
    );
    return id;
  };
  await task({ title: 'Measure the reading room', who: 'mei', due: -6, status: 'completed', start: -14 });
  await task({ title: 'Return the borrowed display cases', who: 'tom', due: -1, status: 'completed', start: -8 });
  await task({ title: 'Order the new shelving', who: 'pm', due: 12, status: 'in_progress', start: -5 });
  const blocked = await task({ title: 'Move the reference collection', who: 'tom', due: 5, status: 'blocked', start: 0 });
  await db.query("insert into task_events (id, task_id, kind, from_status, to_status, actor_id, note, at) values ($1, $2, 'blocked', 'in_progress', 'blocked', $3, 'The temporary shelving has not arrived yet.', now() - interval '1 day')", [randomUUID(), blocked, ids.tom]);
  await task({ title: 'Confirm the paint colours', who: 'mei', due: -2, status: 'not_started', start: -9 });
  await task({ title: 'Book the electricians', who: 'tom', due: 3, status: 'not_started' });
  await task({ title: 'Update the library floor plan', who: 'mei', due: 20, status: 'in_progress', start: 2 });
  const reopening = await task({ title: 'Plan the reopening day', who: 'pm', due: 40, status: 'not_started', start: 25 });
  await task({ title: 'Draft the invitation list', who: 'mei', due: 30, status: 'not_started', parent: reopening });
  await task({ title: "Book the children's storyteller", who: 'tom', due: 35, status: 'in_progress', parent: reopening });

  await db.query("insert into decisions (id, project_id, statement, rationale, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, 'Keep the library open during the works', 'Students need the study rooms through the exam period.', $3, $4, now() - interval '20 days')", [randomUUID(), project.id, await origin('decision'), ids.owner]);
  await db.query("insert into questions (id, project_id, text, requester_id, status, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, 'Can the study rooms stay bookable while the painters are in?', $3, 'open', $4, $5, now() - interval '20 days')", [randomUUID(), project.id, ids.mei, await origin('question'), ids.owner]);
  await db.query(`insert into risks (id, project_id, description, severity, responsible_id, review_on, status, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, 'The shelving supplier may deliver up to four weeks late', 'high', $3, ${today} + 7, 'mitigating', $4, $5, now() - interval '20 days')`, [randomUUID(), project.id, ids.pm, await origin('risk'), ids.owner]);

  // --- Kick-off minutes, and the AI run on them (written as Kainow writes a finished run) ---
  const text = [
    'Kick-off meeting for the library refurbishment.',
    'Present: Priya, Omar, Sam, Mei and Tom.',
    'Mei will get three quotes for the new carpet by 12 December.',
    'We agreed to keep the side entrance open during the works.',
    'Tom will put up signs at the side entrance before the works start.',
    'Question: can the study rooms stay bookable while the painters are in?',
    'Risk: the lighting contractor has not confirmed a start date.',
    'Sam asked for a short weekly update by email.',
  ].join('\n');
  const note = await priya.api('POST', `/projects/${project.id}/notes`, { title: 'Kick-off meeting minutes', text });
  const versionId = note.version.id;
  // The meeting date lets Kainow turn "by 12 December" into a due date (the reviewer gives it, as on screen).
  const meetingDate = new Date(Date.now() + 8 * 3600e3 - 6 * 86400e3).toISOString().slice(0, 10);
  await priya.api('POST', `/notes/${note.source?.id ?? note.id}/versions/1/meeting-date`, { meetingDate });
  const runId = randomUUID();
  const items = [
    ['action', 'Get three quotes for the new carpet', 'Mei', '12 December', 'Mei will get three quotes for the new carpet by 12 December.'],
    ['decision', 'Keep the side entrance open during the works', null, null, 'We agreed to keep the side entrance open during the works.'],
    ['action', 'Put up signs at the side entrance', 'Tom', null, 'Tom will put up signs at the side entrance before the works start.'],
    ['question', 'Can the study rooms stay bookable while the painters are in?', null, null, 'Question: can the study rooms stay bookable while the painters are in?'],
    ['risk', 'The lighting contractor has not confirmed a start date', null, null, 'Risk: the lighting contractor has not confirmed a start date.'],
  ];
  await db.query("insert into extraction_runs (id, source_version_id, requested_by, status, model_id, attempts, item_count, unlocated_count, created_at, finished_at) values ($1, $2, $3, 'succeeded', 'gpt-6.1-sol', 1, $4, 0, now(), now())", [runId, versionId, ids.pm, items.length]);
  const itemIds = [];
  for (const [i, [kind, itemText, owner, due, quote]] of items.entries()) {
    const start = text.indexOf(quote);
    if (start < 0) throw new Error('quote not in the note: ' + quote);
    const id = randomUUID();
    itemIds.push(id);
    await db.query('insert into extraction_items (id, run_id, source_version_id, position, kind, text, owner, due, quote, quote_start, quote_end, quote_matches, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,1, now())', [id, runId, versionId, i, kind, itemText, owner, due, quote, start, start + quote.length]);
  }
  // A person corrects one proposal's wording, so the review screen shows "Changed by a person".
  const omar = await signIn(PEOPLE.owner.email);
  await omar.api('POST', `/extractions/${runId}/items/${itemIds[2]}/edit`, {
    sourceVersionId: versionId, kind: 'action', text: 'Put up signs at the side entrance before the works start', owner: 'Tom', due: '', reason: 'Added when the signs are needed',
  });

  const out = { projectId: project.id, runId, itemIds, people: ids };
  writeFileSync(join(here, '.seed.json'), JSON.stringify(out, null, 2));
  console.log('Seeded:', JSON.stringify(out));
  await db.end();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
