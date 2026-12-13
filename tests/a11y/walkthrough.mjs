// The 11a.1 walk (D133 to D141) of audit.mjs: it does on real projects what a person would do, on screen and with real
// replies, checks what the screens then say, and audits each state at both widths. See README.md.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const addDays = (n) => new Date(Date.now() + 8 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const TODAY = "(now() at time zone 'Asia/Kuala_Lumpur')::date";
/** Looks like a credential to Kainow (an API key), and is not one. */
const FAKE_KEY = 'sk-' + 'example'.repeat(4);

/** The walk's helpers, shared by the 11a.1 walk and the sub-projects walk (D144). */
function helpers({ base, db, check, wide, narrow }) {
  const say = (ok, what) => {
    if (!ok) throw new Error(`walkthrough: ${what}`);
  };
  const open = async (page, hash) => {
    await page.goto(`${base}/${hash}`, { waitUntil: 'networkidle0' });
    await page.reload({ waitUntil: 'networkidle0' });
    await wait(300);
  };
  /** Until nothing says it is loading, and what came has been drawn. */
  const settle = async (page) => {
    await wait(400);
    await page.waitForFunction(() => !document.querySelector('main .loading, .loading'), { timeout: 8000 });
    await wait(400);
  };
  const text = (page, scope = 'main') => page.$eval(scope, (e) => e.innerText.replace(/\s+/g, ' '));
  const hashOf = (page) => page.evaluate(() => location.hash);
  /**
   * How the Needs you page (`#/needs-you`, 11a.5) draws the queue: 'project' (project groups, no board) or 'board' (a
   * board, no project groups), else what it holds.
   */
  const needsYouView = (page) =>
    page.evaluate(() => {
      const box = location.hash.startsWith('#/needs-you') ? document.querySelector('main') : null;
      if (!box) return 'not the Needs you page';
      const groups = box.querySelectorAll('.project-group').length;
      const board = box.querySelectorAll('.board, .task-box').length;
      return groups > 0 && board === 0 ? 'project' : board > 0 && groups === 0 ? 'board' : `${groups} project groups and ${board} board parts`;
    });
  const focused = (page) => page.evaluate(() => document.activeElement?.id ?? '');
  /** What one box or table says, by its heading or caption; '' when it is not there. */
  const partText = (page, name) =>
    page.evaluate((n) => {
      const at = [...document.querySelectorAll('main h1, main h2, main h3, main caption')].find((e) => e.textContent.trim() === n);
      return at ? at.closest('table, section, .box').innerText.replace(/\s+/g, ' ') : '';
    }, name);
  const sees = async (page, wanted, scope) => {
    const until = Date.now() + 8000;
    let now = '';
    do {
      now = await text(page, scope);
      if (now.includes(wanted)) return;
      await wait(150);
    } while (Date.now() < until);
    throw new Error(`walkthrough: "${wanted}" is not on ${await hashOf(page)}:\n${now.slice(0, 1500)}`);
  };
  /** Presses the button or link with exactly this text (hidden words aside), or one matching a pattern, inside `scope`. */
  const press = async (page, label, scope = 'main') => {
    const until = Date.now() + 8000;
    do {
      for (const b of await page.$$(`${scope} button, ${scope} a`)) {
        const words = await b.evaluate((e) => {
          const t = [...e.childNodes].filter((n) => !n.classList?.contains('visually-hidden')).map((n) => n.textContent).join('').trim();
          return e.getClientRects().length > 0 && !e.disabled ? t : null;
        });
        if (words !== null && (label instanceof RegExp ? label.test(words) : words === label)) {
          await b.evaluate((e) => e.scrollIntoView({ block: 'center' }));
          await b.click();
          await wait(350);
          return words;
        }
      }
      await wait(150);
    } while (Date.now() < until);
    throw new Error(`walkthrough: nothing to press called "${label}" in ${scope} on ${await hashOf(page)}:\n${(await text(page)).slice(0, 1500)}`);
  };
  /** Sets the field whose label starts with `label`, as typing or choosing does (the page hears input and change). */
  const fill = async (page, label, value, scope = 'main') => {
    const done = await page.evaluate(
      (start, v, within) => {
        for (const l of document.querySelectorAll(`${within} label`)) {
          if (!l.textContent.trim().startsWith(start)) continue;
          const el = l.querySelector('input, textarea, select') ?? document.getElementById(l.htmlFor);
          if (!el || el.disabled) continue;
          if (el.type === 'checkbox' || el.type === 'radio') {
            if (el.checked !== v) el.click();
            return true;
          }
          const proto = el.tagName === 'SELECT' ? HTMLSelectElement : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
          const set = el.tagName === 'SELECT' ? [...el.options].find((o) => o.value === v || o.textContent.trim().startsWith(v))?.value : v;
          if (set === undefined) return false;
          Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, set);
          el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
          return true;
        }
        return false;
      },
      label,
      value,
      scope,
    );
    say(done, `no field "${label}" in ${scope} on ${await hashOf(page)}`);
    await wait(150);
  };
  /** Audits one address at both widths; `prepare` first puts each page in the state to audit. */
  const both = async (label, hash, prepare) => {
    for (const [name, page] of [['narrow', narrow], ['wide', wide]]) {
      await open(page, hash);
      if (prepare) await prepare(page);
      await check(`${name}: ${label}`, page);
    }
  };
  /** Follows a link by a click (not by its address); returns where it went. */
  const follow = async (page, selector) => {
    await page.waitForSelector(selector, { timeout: 8000 }).catch(async () => {
      throw new Error(`walkthrough: no link ${selector} on ${await hashOf(page)}:\n${(await text(page)).slice(0, 2500)}`);
    });
    const href = await page.$eval(selector, (e) => {
      e.scrollIntoView({ block: 'center' });
      return e.getAttribute('href');
    });
    await page.click(selector);
    await page.waitForFunction((h) => location.hash === h, { timeout: 8000 }, href);
    await settle(page);
    return href;
  };
  const member = (projectId, who, role, from = 0, until = null) =>
    db.query(`insert into memberships (id, project_id, user_id, role, starts_on, expires_on) values ($1, $2, $3, $4, ${TODAY} - $5::int, $6)`, [randomUUID(), projectId, who, role, from, until]);
  return { say, open, settle, text, hashOf, needsYouView, focused, partText, sees, press, fill, both, follow, member };
}

/**
 * `wide` and `narrow`: two signed-in pages of the administrator. `check(name, page)` audits a page. `signInAs(email)` gives
 * another person's page. `expectRefusal(page, status, path)` allows one refusal the walk asks for; the audit fails when it
 * does not come.
 */
export async function walkthrough({ base, db, api, must, check, wide, narrow, signInAs, expectRefusal, user, memberId, department }) {
  const { say, open, settle, text, hashOf, needsYouView, focused, partText, sees, press, fill, both, follow, member } = helpers({ base, db, check, wide, narrow });

  // --- The project the walk works in: created, staffed and started ---------------------------------------------------------
  const project = async (name) => {
    const id = must(name, await api('POST', '/projects', { name, purpose: `Check the changes from the demo walkthrough: ${name}.`, owningDepartmentId: department.id, plannedEnd: addDays(90) })).project.id;
    await member(id, user, 'owner', 30);
    await member(id, memberId, 'member', 30);
    for (const to of ['planned', 'active']) must(to, await api('POST', `/projects/${id}/transition`, { to }));
    return id;
  };
  const walkId = await project('Alpha rollout 2026');
  const authorised = async (title, due, extra = {}) => {
    const p = must('propose', await api('POST', `/projects/${walkId}/proposals`, { kind: 'action', text: title, description: `How to do it for Alpha: ${title}.` })).proposal;
    const r = must('authorise', await api('POST', `/proposals/${p.id}/authorise`, { assigneeId: user, dueOn: due, subtasks: [], ...extra }));
    return { proposalId: p.id, taskId: r.record.id };
  };
  const kiosks = await authorised('Install the Alpha kiosks', addDays(2), { subtasks: [{ title: 'Test the kiosk in the lobby', assigneeId: user, dueOn: addDays(2) }] });
  const labels = await authorised('Print the Alpha labels', addDays(5));
  const guide = await authorised('Translate the Alpha guide', addDays(6));
  await authorised('Return the old kiosks', addDays(-2));
  for (let i = 1; i <= 5; i++) await authorised(`Check room ${i}`, addDays(20 + i));
  const risk = must('risk', await api('POST', `/projects/${walkId}/proposals`, { kind: 'risk', text: 'The Alpha supplier may be late' })).proposal;
  must('risk record', await api('POST', `/proposals/${risk.id}/authorise`, { severity: 'high', responsibleId: user }));

  // --- D133: the task page in every status, moved on by the person it is assigned to ----------------------------------------
  const taskHash = (id) => `#/projects/${walkId}/tasks/${id}`;
  await both('task page, not started (a subtask, its own proposal)', taskHash(kiosks.taskId));
  for (const words of ['Not started: nobody has begun the work yet.', 'How to do it for Alpha: Install the Alpha kiosks.', 'Test the kiosk in the lobby', 'Due soon']) await sees(wide, words);
  await press(wide, 'Start');
  await sees(wide, 'Task started.');
  await both('task page, in progress', taskHash(kiosks.taskId));
  await sees(wide, 'In progress: the work is under way.');
  await both('task page, block form open', taskHash(kiosks.taskId), (page) => press(page, 'Block'));
  await fill(wide, 'Why is it blocked?', 'The floor is not ready');
  await press(wide, 'Block', '.task-page form');
  await sees(wide, 'Task marked blocked.');
  await both('task page, blocked (reason, who and when)', taskHash(kiosks.taskId));
  await sees(wide, 'Blocked: the work cannot continue. The due date has not moved.');
  await sees(wide, 'Reason: The floor is not ready. Blocked by');
  await press(wide, 'Unblock');
  await fill(wide, 'How was it resolved?', 'The floor is ready');
  await press(wide, 'Unblock', '.task-page form');
  await sees(wide, 'Task unblocked: back in progress.');
  await sees(wide, 'In progress: the work is under way.');
  say(!(await text(wide)).includes('the work cannot continue'), 'an unblocked task still reads as blocked');
  await open(wide, taskHash(labels.taskId));
  await press(wide, 'Start');
  await sees(wide, 'Task started.');
  await press(wide, 'Complete');
  await fill(wide, 'Completion note', 'Printed and checked');
  await press(wide, 'Complete', '.task-page form');
  await sees(wide, 'Task completed.');
  await both('task page, completed', taskHash(labels.taskId));
  await sees(wide, 'Completed: the work is finished.');
  must('cancel', await api('POST', `/projects/${walkId}/changes`, { kind: 'cancel_task', targetKind: 'task', targetId: guide.taskId, terms: { reason: 'English only', subtasks: {} }, approve: true }));
  await both('task page, cancelled', taskHash(guide.taskId));
  await sees(wide, 'Cancelled: the work will not be done.');
  await both('task page, Propose a change open', taskHash(kiosks.taskId), (page) => press(page, 'Propose a change'));
  // The old address still opens the Work tab at the task's row.
  await open(wide, `#/projects/${walkId}/work/${kiosks.taskId}`);
  say((await focused(wide)) === `item-${kiosks.taskId}`, `#/projects/…/work/<task> does not open at its row (focus on "${await focused(wide)}")`);

  // --- D136: a person's own proposal and its record, both ways ---------------------------------------------------------------
  await open(wide, taskHash(kiosks.taskId));
  await follow(wide, `main a[href="#/projects/${walkId}/proposals/${kiosks.proposalId}"]`);
  say((await focused(wide)) === `item-${kiosks.proposalId}`, 'the task does not open its proposal');
  // Proposals from people are a table (spec 7.4); the record's link is in the row's "⋯" list (More for <proposal>).
  const moreFor = (page, id) => page.click(`[id="item-${id}"] .row-more > button`);
  await both('proposals from people as a table, a row’s ⋯ list open', `#/projects/${walkId}/proposals/${kiosks.proposalId}`, (page) => moreFor(page, kiosks.proposalId));
  await follow(wide, `[id="item-${kiosks.proposalId}"] a[href="${taskHash(kiosks.taskId)}"]`);
  await sees(wide, 'In progress: the work is under way.');

  // A finished AI run on a note, and one on a discussion; each proposal is authorised on the review screen.
  const me = (await db.query('select display_name from users where id = $1', [user])).rows[0].display_name;
  const addRun = async (versionId, body, items) => {
    const runId = randomUUID();
    await db.query("insert into extraction_runs (id, source_version_id, requested_by, status, model_id, attempts, item_count, unlocated_count, created_at, finished_at) values ($1, $2, $3, 'succeeded', 'gpt-6.1-sol', 1, $4, 0, now(), now())", [runId, versionId, user, items.length]);
    const ids = [];
    for (const [i, [kind, words, quote]] of items.entries()) {
      ids.push(randomUUID());
      const at = body.indexOf(quote);
      await db.query('insert into extraction_items (id, run_id, source_version_id, position, kind, text, owner, due, quote, quote_start, quote_end, quote_matches, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 1, now())', [ids[i], runId, versionId, i, kind, words, kind === 'action' ? 'Priya' : null, kind === 'action' ? `by ${addDays(4)}` : null, quote, at, at + quote.length]);
    }
    return { runId, ids, hash: (n) => `#/runs/${runId}/${ids[n]}` };
  };
  /** Authorises a proposal on the review screen and follows its link to the record; returns the record's address. */
  const authorise = async (run, n, fields = []) => {
    await open(wide, run.hash(n));
    const card = `[id="item-${run.ids[n]}"]`;
    await press(wide, 'Authorise', card);
    for (const [label, value] of fields) await fill(wide, label, value, 'form[aria-label="Authorise this proposal"]');
    await press(wide, 'Authorise', 'form[aria-label="Authorise this proposal"]');
    return follow(wide, `${card} .decision a[href^="#/projects/"]`);
  };
  const idIn = (hash) => hash.split('/').pop();

  const noteText = 'The team met.\nPriya will order the Alpha cables by Friday.\nThe go-live date was agreed.';
  const note = must('note', await api('POST', `/projects/${walkId}/notes`, { title: 'Alpha kick-off', text: noteText }));
  const sourceId = note.source?.id ?? note.id;
  const noteRun = await addRun(note.version.id, noteText, [['action', 'Order the Alpha cables', 'Priya will order the Alpha cables by Friday.'], ['decision', 'Agree the go-live date', 'The go-live date was agreed.']]);
  // The task: its page quotes the note, opens its proposal, and the proposal opens the very passage.
  const cables = await authorise(noteRun, 0, [['Accountable person', me], ['Due date', addDays(4)]]);
  say(cables === taskHash(idIn(cables)), `an authorised action links to ${cables}, not to its task page`);
  await both('task page, from a note (its quote and source)', cables);
  await sees(wide, 'Priya will order the Alpha cables by Friday.');
  await follow(wide, `main a[href="${noteRun.hash(0)}"]`);
  const passage = await follow(wide, `[id="item-${noteRun.ids[0]}"] a[href^="#/notes/"]`);
  say(/^#\/notes\/[0-9a-f-]{36}\/v\/1\?at=\d+-\d+$/.test(passage), `the review does not link to the passage: ${passage}`);
  say((await wide.$eval('main mark[id^="item-place-"]', (e) => e.textContent)) === 'Priya will order the Alpha cables by Friday.', 'the note does not mark the passage');
  say((await focused(wide)).startsWith('item-place-'), 'the passage does not have the focus');
  await both("note opened at a proposal's passage", passage);
  await both('review opened at one proposal, linked to its task', noteRun.hash(0));
  await both('proposals tab, with sources, records and people’s proposals', `#/projects/${walkId}/proposals`);
  await follow(wide, `main a[href="#/notes/${sourceId}/v/1"]`);
  await sees(wide, 'The go-live date was agreed.');
  // A decision: its row in Work, and back.
  const decision = await authorise(noteRun, 1);
  say(decision === `#/projects/${walkId}/work/${idIn(decision)}`, `an authorised decision links to ${decision}, not to its row in Work`);
  say((await focused(wide)) === `item-${idIn(decision)}`, "the decision's row does not have the focus");
  await follow(wide, `[id="item-${idIn(decision)}"] a[href="${noteRun.hash(1)}"]`);

  // The discussion's transcript, its places and its run are written as the analysis writes them.
  const thread = must('thread', await api('POST', `/projects/${walkId}/threads`, { kind: 'discussion', title: 'Alpha cabling' }));
  const threadId = thread.thread?.id ?? thread.id;
  const said = 'We will use the blue cables in every room.';
  must('message', await api('POST', `/threads/${threadId}/messages`, { body: said }));
  const message = (await db.query('select m.message_no, m.author_id, v.id as version_id from discussion_messages m join message_versions v on v.message_id = m.id where m.thread_id = $1 order by m.message_no limit 1', [threadId])).rows[0];
  const [talkSource, talkVersion, header] = [randomUUID(), randomUUID(), '[1] Access Check\n'];
  const transcript = header + said;
  await db.query("insert into sources (id, title, created_by, created_at, project_id, kind, audience_id, thread_id) select $1, 'Discussion: Alpha cabling', $2, now(), $3, 'discussion', audience_id, id from discussion_threads where id = $4", [talkSource, user, walkId, threadId]);
  await db.query("insert into source_versions (id, source_id, version_no, origin, text_content, text_sha256, char_count, created_by, created_at) values ($1, $2, 1, 'discussion', $3, 'h', $4, $5, now())", [talkVersion, talkSource, transcript, transcript.length, user]);
  await db.query('insert into transcript_spans (source_version_id, message_no, message_version_id, author_id, header_start, body_start, body_end) values ($1, $2, $3, $4, 0, $5, $6)', [talkVersion, message.message_no, message.version_id, message.author_id, header.length, transcript.length]);
  const talkRun = await addRun(talkVersion, transcript, [['decision', 'Use the blue cables', said], ['action', 'Order the blue cables', said]]);
  const blue = await authorise(talkRun, 0);
  await follow(wide, `[id="item-${idIn(blue)}"] a[href="${talkRun.hash(0)}"]`);
  const toMessage = await follow(wide, `[id="item-${talkRun.ids[0]}"] a[href*="/threads/${threadId}"]`);
  say(toMessage.endsWith(`?m=${message.message_no}`), `the review does not link to the message: ${toMessage}`);
  await sees(wide, said);
  const order = await authorise(talkRun, 1, [['Accountable person', me], ['Due date', addDays(30)]]);
  await both('task page, from a discussion (its message)', order);
  await follow(wide, `main a[href="${toMessage}"]`);
  await open(wide, order);
  await follow(wide, `main a[href="${talkRun.hash(1)}"]`);
  await both('review of a discussion (message links)', talkRun.hash(0));
  await open(wide, `#/projects/${walkId}/proposals`);
  await follow(wide, `main td a[href*="/threads/${threadId}"], main table a[href*="/threads/${threadId}"]`);

  // --- The first resource catalogue item, its new category in the same form --------------------------------------------------
  const firstItem = async (page) => {
    await press(page, '+ Add item');
    await fill(page, 'Reference', 'P-01', '.item-form');
    await fill(page, 'Name', 'Portable projector', '.item-form');
    await fill(page, 'Category', 'New category', '.item-form');
    await fill(page, 'New category name', 'Presentation equipment', '.item-form');
  };
  await both('resource catalogue, empty', '#/resource-catalogue');
  await both("resource catalogue, the first item's form with a new category", '#/resource-catalogue', firstItem);
  await press(wide, 'Add item', '.item-form');
  await sees(wide, 'Category Presentation equipment added. Item added.');
  await both('resource catalogue, with its first item and category', '#/resource-catalogue');
  say((await partText(wide, 'Items')).includes('Portable projector'), 'the first item is not in the catalogue');
  say((await partText(wide, 'Categories')).includes('Presentation equipment'), 'the new category is not in the catalogue');
  const item = must('catalogue', await api('GET', '/resources/catalogue')).items[0];
  must('line', await api('POST', `/projects/${walkId}/resources/lines`, { itemId: item.id }));

  // --- D137: a stage renamed ---------------------------------------------------------------------------------------------------
  const renameForm = 'form[aria-label="Rename Planning"]';
  const startRename = async (page, name) => {
    await page.click('main button[data-opener="stages"]');
    await wait(400);
    await fill(page, 'Reason for the change', 'The sponsor calls it drafting');
    await page.$eval('main button[aria-label="Rename Planning"]', (e) => e.click());
    await wait(200);
    await fill(page, 'New name', name, renameForm);
  };
  await both('stage rename form, a name already used refused', `#/projects/${walkId}/settings`, async (page) => {
    await startRename(page, 'Execution');
    await press(page, 'Save name', renameForm);
    say(await page.$(`${renameForm} [role="alert"]`), 'a stage name already used is not refused');
  });
  await open(wide, `#/projects/${walkId}/settings`);
  await startRename(wide, 'Drafting');
  await press(wide, 'Save name', renameForm);
  await sees(wide, 'Planning renamed to Drafting.');
  await sees(wide, 'Renamed Planning to Drafting.');
  await open(wide, `#/projects/${walkId}`);
  await sees(wide, 'Drafting');

  // --- D138: a real project deferred, resumed, deferred, closed, reopened and closed while Active --------------------------------
  const lifeId = await project('Lifecycle walk');
  await db.query("update project_stage_periods set started_at = now() - interval '40 days' where project_id = $1", [lifeId]);
  const overview = `#/projects/${lifeId}`;
  /** Presses a lifecycle button on the Overview, gives the reason and sends it. */
  const change = async (label, reason) => {
    await open(wide, overview);
    await press(wide, label);
    await fill(wide, 'Reason', reason, `form[aria-label="${label}"]`);
    await press(wide, label, `form[aria-label="${label}"]`);
    await sees(wide, `${label}: done.`);
  };
  const close = async (outcome, reason) => {
    const form = 'form[aria-label="Close the project"]';
    // Close… is the danger link at the end of "Manage this project" on the Overview (spec 7.2); it opens the Closing page.
    await open(wide, overview);
    await press(wide, /^Close…$/, 'main aside');
    await wide.waitForFunction((h) => location.hash === h, { timeout: 8000 }, `#/projects/${lifeId}/closing`);
    await settle(wide);
    // Lessons learned (D165) come first: with none recorded, the Close form shows after "Continue without lessons".
    await wide.waitForFunction((f) => document.querySelector(f) || [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Continue without lessons'), { timeout: 8000 }, form);
    if (!(await wide.$(form))) await press(wide, 'Continue without lessons');
    await fill(wide, outcome, true, form);
    await fill(wide, 'Reason', reason, form);
    await press(wide, 'Close', form);
    await wide.waitForFunction((h) => location.hash === h, { timeout: 8000 }, overview);
    await settle(wide);
  };
  /**
   * What the Overview (header, stage flow, History), the Timeline's bars and Projects say. `stopped`: what stopped the last
   * stage, null while it runs. `stops`: how many stages each kind of stop ended. `table`: its place in Projects and what that row says.
   */
  const looks = async (state, { stopped, deferred, closed, table, says }) => {
    const words = stopped && `Stopped when ${stopped}`;
    await both(`overview, ${state}`, overview);
    for (const part of ['.facts-panel', '.stage-flow']) {
      const seen = await text(wide, `main ${part}`);
      say(words ? seen.includes(words) : !seen.includes('Stopped when'), `${state}: ${part} says "${seen}"`);
    }
    // The History tab (spec 7.2) holds what the Overview's History box held.
    await both(`history tab, ${state}`, `${overview}/history`);
    const past = await partText(wide, 'History');
    const times = (all, what) => all.split(what).length - 1;
    say(times(past, '(stopped when deferred)') === deferred && times(past, '(stopped when closed)') === closed, `${state}: the History tab is wrong: ${past}`);
    say(times(past, '(current)') === (stopped ? 0 : 1), `${state}: the History tab names the wrong current stage: ${past}`);
    // The Bars view (D132): since D145 the Timeline opens on the Gantt, so the person's view is set to Bars first.
    const prefs = await api('GET', '/me/preferences');
    must('bars view', await api('PUT', '/me/preferences', { ...prefs, views: { ...(prefs.views ?? {}), timeline: 'bars' } }));
    await both(`timeline, ${state}`, `#/projects/${lifeId}/timeline`);
    const bars = await partText(wide, 'Bars');
    say(times(bars, 'Stopped when deferred') === deferred && times(bars, 'Stopped when closed') === closed, `${state}: the bars are wrong: ${bars}`);
    say(bars.includes('● Current') === !stopped, `${state}: the bars' current stage is wrong: ${bars}`);
    await both(`projects and their History, ${state}`, '#/projects');
    for (const caption of ['Current projects', 'Deferred', 'Closed']) {
      const seen = await partText(wide, caption);
      say(seen.includes('Lifecycle walk') === (caption === table), `${state}: ${caption} says "${seen}"`);
      if (caption === table && says) say(seen.includes(says) && (caption === 'Current projects' || seen.includes(String(new Date().getUTCFullYear()))), `${state}: ${caption} does not say "${says}" and the day: ${seen}`);
    }
  };
  await looks('active', { stopped: null, deferred: 0, closed: 0, table: 'Current projects' });
  await change('Defer', 'Funding paused until March');
  await looks('deferred', { stopped: 'deferred', deferred: 1, closed: 0, table: 'Deferred', says: 'Funding paused until March' });
  await both('home, with a link to History', '#/');
  await sees(wide, 'in History');
  say(!(await text(wide)).includes('Lifecycle walk'), 'Home lists a Deferred project');
  await follow(wide, 'main a[href="#/projects/history"]');
  say((await wide.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'History', "Home's link does not go to History");
  await change('Resume', 'Funding is back');
  await looks('resumed', { stopped: null, deferred: 1, closed: 0, table: 'Current projects' });
  await change('Defer', 'The site is closed');
  await looks('deferred a second time', { stopped: 'deferred', deferred: 2, closed: 0, table: 'Deferred', says: 'The site is closed' });
  await close('Partially Delivered', 'Enough was delivered');
  await looks('closed after a deferral', { stopped: 'deferred', deferred: 2, closed: 0, table: 'Closed', says: 'Partially Delivered' });
  await change('Reopen', 'More was asked for');
  await looks('reopened', { stopped: null, deferred: 2, closed: 0, table: 'Current projects' });
  await close('Abandoned', 'The customer withdrew');
  await looks('closed while active', { stopped: 'closed', deferred: 2, closed: 1, table: 'Closed', says: 'Abandoned' });
  await both('project tab bar and Stages of a closed project', `#/projects/${lifeId}/settings`);

  // --- D141: Home and My tasks by project ---------------------------------------------------------------------------------------
  // Since 11a.5 the Needs you view is chosen on its own page; Home shows a compact list.
  await both('needs you page by project', '#/needs-you', (page) => fill(page, 'View', 'project'));
  say((await needsYouView(wide)) === 'project', `the Needs you page is not by project (${await needsYouView(wide)})`);
  await both('my tasks as a board', '#/my-tasks', (page) => fill(page, 'View', 'board'));
  await both('my tasks by project, every row of a box shown', '#/my-tasks', async (page) => { await fill(page, 'View', 'project'); await press(page, /^Show all \d+$/); });
  await both('my tasks by project, a box closed', '#/my-tasks', async (page) => { await fill(page, 'View', 'project'); await page.click('main .project-group-toggle'); });
  await both('my tasks by due date', '#/my-tasks', (page) => fill(page, 'View', 'due'));
  say(!(await wide.$('main .project-group')) && (await wide.$('main table')), 'My tasks by due date is still grouped');

  // --- D134: My profile, with a past role and a retired department -------------------------------------------------------------
  await member(lifeId, user, 'sponsor', 60, addDays(-10));
  const old = must('department', await api('POST', '/departments', { name: 'Old department' })).department;
  await open(wide, '#/');
  await wide.click('#person-menu-button');
  await wait(200);
  await press(wide, 'My profile', '#person-menu-panel');
  say((await hashOf(wide)) === '#/me', 'My profile in the person menu does not open #/me');
  await both('my profile, department form open', '#/me', (page) => page.click('main button[data-opener="department"]'));
  await fill(wide, 'Your department', 'Old department');
  await press(wide, 'Save department');
  await wait(500);
  must('retire', await api('POST', `/departments/${old.id}/retire`, { reason: 'Merged' }));
  await both('my profile, with a past role and a retired department', '#/me');
  await sees(wide, 'Old department (retired)');
  say((await partText(wide, 'Past roles')).includes('Lifecycle walk'), 'the past role is not listed');

  // --- D140: Duplicate, refused and created --------------------------------------------------------------------------------------
  const duplicate = `#/projects/${walkId}/duplicate`;
  await both('duplicate project, nothing changed yet', duplicate);
  say(await wide.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent === 'Create project').disabled), 'Create is on before anything was changed');
  /** The page warns before it is left with input: the walk leaves on purpose. */
  const leave = async (page) => {
    page.once('dialog', (d) => void d.accept());
    await page.goto('about:blank');
  };
  const rename = async (page, name, terms) => {
    await fill(page, 'Name', name);
    await fill(page, 'No planned end', true);
    await fill(page, 'Old terms to look for', terms);
    await wait(700);
  };
  const confirmAll = (page) =>
    page.evaluate(async () => {
      for (let i = 0; i < 100; i++) {
        const box = [...document.querySelectorAll('main .carried.open label.check input')].find((e) => /Still correct/.test(e.parentElement.textContent) && !e.checked);
        if (!box) return;
        box.click();
        await new Promise((r) => setTimeout(r, 60));
      }
    });
  for (const [name, page] of [['narrow', narrow], ['wide', wide]]) {
    await open(page, duplicate);
    await rename(page, 'Beta rollout 2027', 'Alpha\n2026');
    say((await page.$$('main .carried mark')).length > 3, 'the old terms are not marked');
    await check(`${name}: duplicate project, old terms marked`, page);
    await confirmAll(page);
    await fill(page, 'Purpose', `Roll out Beta with ${FAKE_KEY}`);
    await wait(700);
    await check(`${name}: duplicate project, every old term confirmed`, page);
    expectRefusal(page, 400, /\/duplicate$/);
    await press(page, 'Create project');
    await sees(page, 'The project was not created');
    await check(`${name}: duplicate project, refused (a text looks like a credential)`, page);
    if (page === narrow) await leave(page);
  }
  await fill(wide, 'Purpose', 'Roll out Beta');
  await wait(500);
  await press(wide, 'Create project');
  await wide.waitForFunction(() => /^#\/projects\/[0-9a-f-]{36}$/.test(location.hash), { timeout: 10_000 });
  await settle(wide);
  await sees(wide, 'Beta rollout 2027');
  await sees(wide, 'Copied from Alpha rollout 2026');
  const copyId = idIn(await hashOf(wide));
  await both("a copied project's overview (its origin)", `#/projects/${copyId}`);
  await sees(wide, 'Start the project to authorise proposals');
  await both("a copied project's proposals while it is a Draft (why none can be authorised)", `#/projects/${copyId}/proposals`);
  await sees(wide, 'Start the project to authorise proposals');
  await both("a copied project's resources", `#/projects/${copyId}/resources`);
  // A Sponsor of the copy who may not open the original sees neither its name nor a link.
  const sponsorId = randomUUID();
  await db.query("insert into users (id, email, display_name, role) values ($1, 'copy.a11y@example.org', 'Copy Sponsor', 'member')", [sponsorId]);
  await member(copyId, sponsorId, 'sponsor');
  await member(copyId, user, 'owner');
  await member(copyId, memberId, 'member');
  // Authorising starts once the copy is under way, as in any project.
  for (const to of ['planned', 'active']) must(to, await api('POST', `/projects/${copyId}/transition`, { to }));
  const sponsor = await signInAs('copy.a11y@example.org');
  await open(sponsor.page, `#/projects/${copyId}/proposals`);
  await sees(sponsor.page, 'Copied from another project');
  say(!(await sponsor.page.content()).includes('Alpha rollout 2026') && !(await sponsor.page.content()).includes(walkId), "the original's name or address reaches someone who may not open it");
  await check('wide: a copy’s proposals, to someone who may not open the original', sponsor.page);
  await sponsor.close();

  // Authorise several: what is missing is named, then every chosen action is authorised.
  const several = 'main section[aria-labelledby="several-heading"]';
  await both('authorise several, all chosen, with what is missing named', `#/projects/${copyId}/proposals`, async (page) => {
    await press(page, 'Authorise several');
    await press(page, 'Select all', several);
    await press(page, /^Authorise \d+ actions?$/, several);
    await sees(page, 'an assignee or a due date', several);
  });
  await wide.evaluate(
    (scope, userId, due) => {
      const set = (el, v, kind) => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, v);
        el.dispatchEvent(new Event(kind, { bubbles: true }));
      };
      for (const s of document.querySelectorAll(`${scope} select`)) set(s, userId, 'change');
      for (const d of document.querySelectorAll(`${scope} input[type="date"]`)) set(d, due, 'input');
    },
    several,
    user,
    addDays(20),
  );
  await wait(400);
  const pressed = await press(wide, /^Authorise \d+ actions?$/, several);
  const n = pressed.match(/\d+/)[0];
  await sees(wide, `${n} of ${n} accepted.`, several);
  await check('wide: authorise several, accepted', wide);
  await follow(wide, `${several} a[href*="/tasks/"]`);
  await sees(wide, 'Not started: nobody has begun the work yet.');

  // --- D140: Duplicate refused while a case is open, and the copied line on the case ----------------------------------------------
  await open(wide, duplicate);
  await rename(wide, 'Gamma rollout 2028', '');
  await confirmAll(wide);
  await wait(500);
  const reported = must('report', await api('POST', `/projects/${walkId}/secret-reports`, { kind: 'task', id: labels.taskId, marked: ['labels'], reason: 'It may hold a door code' }));
  expectRefusal(wide, 409, /\/duplicate$/);
  await press(wide, 'Create project');
  await sees(wide, 'under review');
  await check('wide: duplicate project, refused while a case is open (Load again)', wide);
  for (let n = 0; n < 2; n++) {
    await press(wide, 'Load again');
    await wide.waitForFunction(() => document.activeElement?.querySelector('.notice-text')?.textContent?.startsWith('Loaded again.'), { timeout: 10_000 });
    await wide.evaluate(() => document.activeElement.blur());
  }
  await leave(wide);
  await both('duplicate project, opened while a case is open', duplicate);
  await sees(wide, 'This project cannot be copied now');
  // Organisation settings list the cases in a table (spec 7.8); a case's known disclosures are in its row's Details.
  const caseDetails = (page) => page.$$eval('main details.case-details', (all) => all.forEach((d) => { d.open = true; }));
  await both('organisation, a quarantine case of a copied project (its Details open)', '#/organisation', caseDetails);
  await sees(wide, 'This project was copied to Beta rollout 2027. Check these projects too.');
  await both('security review, a quarantine case of a copied project', '#/security/cases', caseDetails);
  await sees(wide, 'This project was copied to');

  // --- D156: About this test release, from the person menu and the footer ------------------------------------------------------
  await open(wide, '#/');
  await wide.click('#person-menu-button');
  await wait(200);
  await press(wide, 'About this test release', '#person-menu-panel');
  say((await hashOf(wide)) === '#/test-release', 'About this test release in the person menu does not open #/test-release');
  await both('about this test release', '#/test-release');
  await sees(wide, 'Kainow sends no usage data or feedback anywhere by itself. It checks GitHub for new releases, and sends email and AI requests only as you set it up.');

  // --- D135: the three tab styles, Light and Dark, on a project whose tabs carry a count ---------------------------------------------
  await api('POST', `/projects/${walkId}/proposals`, { kind: 'question', text: 'Who keeps the spare cables?' });
  for (const tabStyle of ['grey', 'tinted', 'boxes']) {
    for (const theme of ['light', 'dark']) {
      must('preferences', await api('PUT', '/me/preferences', { theme, accent: 'red', accentChosen: true, tabStyle, views: { needsYou: 'project' } }));
      await both(`tab style ${tabStyle}, ${theme}`, `#/projects/${walkId}/work`);
      say((await wide.$eval('html', (e) => e.getAttribute('data-tabs'))) === tabStyle, `the tabs are not in the ${tabStyle} style`);
    }
  }
  for (const [label, hash] of [
    ['task page', taskHash(kiosks.taskId)],
    ['my profile', '#/me'],
    ['about this test release', '#/test-release'],
    ['projects with History', '#/projects'],
    ['home', '#/'],
    ['needs you page by project', '#/needs-you'],
    ['timeline of a closed project', `#/projects/${lifeId}/timeline`],
    ['duplicate project', `#/projects/${copyId}/duplicate`],
    ['proposals', `#/projects/${copyId}/proposals`],
  ]) {
    await both(`${label}, Dark`, hash);
    if (label === 'needs you page by project') say((await needsYouView(wide)) === 'project', `the Needs you page in Dark is not by project (${await needsYouView(wide)})`);
  }
  // Choosing a style on My profile changes the tabs at once, and it is kept.
  await open(wide, '#/me');
  await fill(wide, 'Grey dividers', true);
  await wait(600);
  say((await wide.$eval('html', (e) => e.getAttribute('data-tabs'))) === 'grey', 'choosing Grey dividers on My profile does not change the tabs');
  await wide.reload({ waitUntil: 'networkidle0' });
  say((await wide.$eval('html', (e) => e.getAttribute('data-tabs'))) === 'grey', 'the chosen tab style is not kept');
  must('preferences', await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false, tabStyle: 'boxes' }));

  // --- The design system and layouts (D174 to D176, spec §11): the states it added ------------------------------------------------
  // More, opened by keyboard: focus on it, Enter shows the list of the other tabs.
  await both('project tabs, More opened by keyboard', `#/projects/${walkId}`, async (page) => {
    await page.focus('nav.binder-tabs .tab-more-button');
    await page.keyboard.press('Enter');
    await wait(200);
    say((await page.$eval('nav.binder-tabs .tab-more-button', (e) => e.getAttribute('aria-expanded'))) === 'true', 'Enter on More does not open its list');
    say(await page.$eval('nav.binder-tabs .tab-more-list', (e) => !e.hidden && e.textContent.includes('History')), 'the More list is not shown, or has no History');
  });
  // A tab under More: its name shows on the button ("More: History").
  await open(wide, `#/projects/${walkId}/history`);
  say((await wide.$eval('nav.binder-tabs .tab-more-button', (e) => e.textContent)).includes('More: History'), 'More does not name the open tab under it');
  // Organisation settings: a quarantine grant request (by the walk's Member, so the Administrator may decide it), its reason
  // form open under the table.
  const grantId = randomUUID();
  await db.query("insert into quarantine_grants (id, requester_id, purpose, hours, requested_at) values ($1, $2, 'Check whether the door code is real', 24, now())", [grantId, memberId]);
  await db.query('insert into quarantine_grant_cases (grant_id, case_id) values ($1, $2)', [grantId, reported.caseId]);
  await both('organisation, a quarantine grant request with its Approve form open', '#/organisation', (page) => page.click(`main button[id="approve-${grantId}"]`));
  // The Dark side menu in every scheme (D176), with a very dark organisation colour for the organisation's own scheme.
  must('organisation colour', await api('PUT', '/organisation/colour', { colour: '#1b1f3b', reason: 'Access check: a very dark organisation colour' }));
  const menuNotes = [];
  for (const accent of ['red', 'teal', 'blue', 'plum', 'slate', 'organisation']) {
    must('preferences', await api('PUT', '/me/preferences', { theme: 'dark', accent, accentChosen: true, menu: 'dark', tabStyle: 'boxes' }));
    await open(wide, `#/projects/${walkId}`);
    // The preferences took effect, and the current item stands out from the menu by 3:1 (D176), its words by 4.5:1, measured
    // from the drawn colours as the board edges are.
    const menu = await wide.evaluate(() => {
      const rgb = (c) => (c.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);
      const lum = ([r, g, b]) => [r, g, b].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
      const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
      const h = document.documentElement;
      const side = document.querySelector('.side-menu');
      const current = side?.querySelector("a[aria-current='page']");
      if (!current) return null;
      const c = getComputedStyle(current);
      return { theme: h.dataset.theme, accent: h.dataset.accent, menu: h.dataset.menu, fill: ratio(c.backgroundColor, getComputedStyle(side).backgroundColor), words: ratio(c.color, c.backgroundColor) };
    });
    say(menu !== null, `dark side menu, ${accent}: no current item in the side menu`);
    say(menu.theme === 'dark' && menu.accent === accent && menu.menu === 'dark', `dark side menu, ${accent}: the page shows ${JSON.stringify(menu)}`);
    say(menu.fill >= 3, `dark side menu, ${accent}: the current item is ${menu.fill}:1 against the menu (D176 asks 3:1)`);
    say(menu.words >= 4.5, `dark side menu, ${accent}: the current item's words are ${menu.words}:1 on its fill`);
    menuNotes.push(`${accent}: current item ${menu.fill}:1 against the menu, its words ${menu.words}:1`);
    await check(`wide: dark side menu, ${accent} scheme`, wide);
  }
  console.log(`Dark side menu, current item (D176): ${menuNotes.join('; ')}`);
  must('organisation colour', await api('PUT', '/organisation/colour', { colour: null, reason: 'Access check: back to the default' }));
  must('preferences', await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false, menu: 'light', tabStyle: 'boxes' }));
}

/**
 * The sub-projects walk (11a.3, D144): a parent made and led through the API, its sub-projects and shared items made on
 * screen and through the API, then every new screen audited at both widths, in Light and in Dark: the parent's tabs, the
 * grid (two pages, sorted on screen, and one sub-project picked at 375 px), a sub-project's page with its parent's name,
 * a shared copy's task page ("Not assigned", Assign, evidence and its own dates), and the announcements with a reply that
 * only its own sub-project and the leadership read. A shared item is authorised on screen and must reach both started
 * sub-projects through the worker ("Applied to 2 of 2"). `signInAs(email)` gives another person's page (1200 px).
 */
export async function subProjectsWalk({ base, db, api, must, check, wide, narrow, signInAs, user, department }) {
  const { say, open, settle, text, sees, press, fill, both } = helpers({ base, db, check, wide, narrow });
  const person = async (email, name) => {
    const id = randomUUID();
    await db.query("insert into users (id, email, display_name, role) values ($1, $2, $3, 'member')", [id, email, name]);
    return id;
  };
  const role = async (projectId, who, r) => {
    const id = randomUUID();
    await db.query(`insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, $4, ${TODAY} - 1)`, [id, projectId, who, r]);
    return id;
  };

  // --- The parent and its leadership: the administrator is its Project Manager (as creator) and its Owner ------------------
  const parentName = 'Example accreditation';
  const parent = must('parent', await api('POST', '/projects', { name: parentName, purpose: 'Accredit every programme of Example Organisation.', owningDepartmentId: department.id, isParent: true })).project;
  say(parent.isParent === true, 'the new project is not a parent');
  await role(parent.id, user, 'owner');
  for (const to of ['planned', 'active']) must(`parent ${to}`, await api('POST', `/projects/${parent.id}/transition`, { to }));
  /** A shared item proposed by the Project Manager and authorised by the Owner (the administrator holds both). */
  const share = async (words, dueOn, description) => {
    const p = must('shared proposal', await api('POST', `/projects/${parent.id}/proposals`, { kind: 'action', text: words })).proposal;
    const r = must('shared item', await api('POST', `/proposals/${p.id}/authorise`, { dueOn, ...(description ? { description } : {}) }));
    say(r.record?.kind === 'shared_item', `an authorised parent proposal became ${r.record?.kind}`);
    return r.record.id;
  };
  const selfAssessment = await share('Submit the self-assessment report', addDays(-3), 'Use the 2026 template of Example Organisation.');
  await share('Collect the staff records', addDays(4));
  await share('Book the review visit', addDays(40));

  // --- Sub-projects: the first made on screen, the others through the API; two are started with their own people ----------
  const parentHash = (tab = '') => `#/projects/${parent.id}${tab ? `/${tab}` : ''}`;
  const newSub = 'section[aria-label="New sub-project"]';
  await both('parent, sub-projects tab, empty with the New sub-project form open', parentHash('sub-projects'), (page) => press(page, 'New sub-project'));
  await fill(wide, 'Name', 'Programme A', newSub);
  await press(wide, 'Create sub-project', newSub);
  await sees(wide, '"Programme A" was created as a Draft.');
  const a = (await db.query('select id from projects where parent_id = $1 and name = $2', [parent.id, 'Programme A'])).rows[0].id;
  const b = must('sub-project B', await api('POST', `/projects/${parent.id}/sub-projects`, { name: 'Programme B' })).id;
  // Ten more, left as Drafts, so the grid and the table have a second page.
  for (const letter of 'CDEFGHIJKL') must('sub-project', await api('POST', `/projects/${parent.id}/sub-projects`, { name: `Programme ${letter}` }));
  const asterEmail = 'aster.a11y@example.org';
  const aster = await person(asterEmail, 'Aster Member');
  const birch = await person('birch.a11y@example.org', 'Birch Member');
  const leadId = await person('lead.a11y@example.org', 'Lena Lead');
  await role(a, aster, 'member');
  await role(b, birch, 'member');
  const leadMembership = await role(a, leadId, 'deputy_pm');
  for (const sub of [a, b]) for (const to of ['planned', 'active']) must(`sub-project ${to}`, await api('POST', `/projects/${sub}/transition`, { to }));
  must('lead', await api('POST', `/projects/${parent.id}/sub-projects/${a}/lead`, { membershipId: leadMembership }));
  // The shared items reach a sub-project once it is Planned, through the worker's queue.
  const copyOf = async (sub, item) => (await db.query('select id from tasks where project_id = $1 and shared_item_id = $2', [sub, item])).rows[0]?.id;
  for (let i = 0; i < 240 && !((await copyOf(a, selfAssessment)) && (await copyOf(b, selfAssessment))); i++) await wait(500);
  const copyA = await copyOf(a, selfAssessment);
  say(copyA && (await copyOf(b, selfAssessment)), 'the shared items did not reach the started sub-projects (is the worker running?)');

  // --- A shared item proposed and authorised on screen, then applied to both started sub-projects --------------------------
  const proposeForm = 'section[aria-label="Propose a shared item"]';
  await open(wide, parentHash('shared-items'));
  await press(wide, 'Propose a shared item');
  await fill(wide, 'What is to be done', 'Upload the signed declaration', proposeForm);
  await check('wide: parent, shared items, the propose form filled', wide);
  await press(wide, 'Propose', proposeForm);
  await sees(wide, 'Proposed. The Owner or a Sponsor authorises it here.');
  await press(wide, 'Authorise');
  const authoriseForm = 'form[aria-label="Authorise the shared item Upload the signed declaration"]';
  await fill(wide, 'Due date', addDays(10), authoriseForm);
  await check('wide: parent, shared items, the authorise form open', wide);
  await press(wide, 'Authorise', authoriseForm);
  await sees(wide, 'Authorised. It is being shared with every Planned and Active sub-project.');
  const declaration = (await db.query("select id from shared_items where parent_id = $1 and title = 'Upload the signed declaration'", [parent.id])).rows[0].id;
  for (let i = 0; i < 240 && (await db.query("select count(*)::int as n from shared_item_fanouts where shared_item_id = $1 and state = 'applied'", [declaration])).rows[0].n < 2; i++) await wait(500);
  await open(wide, parentHash('shared-items'));
  await sees(wide, 'Applied to 2 of 2 sub-projects');
  await both('parent, shared items with their progress', parentHash('shared-items'));
  await both("parent, a shared item's Propose a change form", parentHash('shared-items'), (page) => press(page, /^Propose a change/));

  // --- The parent's tabs, the grid's pages, its sort and (at 375 px) its picker ---------------------------------------------
  const parentScreens = [
    ['parent overview (totals, the five most behind)', parentHash()],
    ['parent grid, page 1 (most overdue first)', parentHash('grid')],
    ['parent grid, page 2', `${parentHash('grid')}?page=2`],
    ['parent sub-projects table (lead, progress, page 1)', parentHash('sub-projects')],
    ['parent sub-projects table, page 2', `${parentHash('sub-projects')}?page=2`],
    ['parent announcements', parentHash('announcements')],
    ['parent timeline', parentHash('timeline')],
    ['parent settings (digests follow this setting)', parentHash('settings')],
    ['parent people (the leadership)', parentHash('people')],
    ['parent outputs (exports across the sub-projects)', parentHash('outputs')],
    ['sub-project page as the leadership (part of the parent, its lead)', `#/projects/${a}`],
    ['sub-project people (shared from the parent, the lead)', `#/projects/${a}/people`],
    ['projects list with a parent and its sub-projects', '#/projects'],
  ];
  const auditParent = async (scheme) => {
    for (const [label, hash] of parentScreens) await both(`${scheme}${label}`, hash);
    await sees(wide, 'Programme A');
    await both(`${scheme}parent grid, sorted by name on screen`, parentHash('grid'), async (page) => {
      await fill(page, 'Sort sub-projects by', 'name');
      await page.waitForFunction(() => location.hash.includes('sort=name'), { timeout: 8000 });
      await settle(page);
    });
    await both(`${scheme}projects list, a parent's sub-projects shown`, '#/projects', (page) => press(page, /^Show its sub-projects/));
    // At 375 px the grid shows one sub-project at a time, picked from a list.
    await open(narrow, parentHash('grid'));
    say(await narrow.$('main .grid-picker select'), 'the grid at 375 px has no sub-project picker');
    await fill(narrow, 'Sub-project', 'Programme B');
    await wait(300);
    say((await narrow.$$eval('main table.parent-grid thead th', (h) => h.length)) === 2, 'the grid at 375 px shows more than one sub-project');
    say((await text(narrow, 'main table.parent-grid thead')).includes('Programme B'), 'the picker did not show Programme B');
    await check(`narrow: ${scheme}parent grid, one sub-project picked`, narrow);
  };
  await auditParent('');

  // --- A shared copy's task page: Not assigned, then Assign, evidence and its own due date ---------------------------------
  const taskHash = `#/projects/${a}/tasks/${copyA}`;
  await both('copy task page, not assigned', taskHash);
  await sees(wide, 'Not assigned');
  await sees(wide, 'Shared from the parent project');
  const assignForm = 'form[aria-label="Assign Submit the self-assessment report"]';
  await both('copy task page, the Assign form open', taskHash, (page) => press(page, 'Assign'));
  await fill(wide, 'Assignee', 'Aster Member', assignForm);
  await press(wide, 'Assign', assignForm);
  await sees(wide, 'Assigned. The history records who gave it its assignee.');
  must('note', await api('POST', `/projects/${a}/notes`, { title: 'Programme A self-assessment', text: 'The programme team wrote the self-assessment in October.' }));
  const linkForm = 'form[aria-label="Add evidence: link a note or document"]';
  await both('copy task page, the link-a-note evidence form open', taskHash, (page) => press(page, 'Link a note or document'));
  await fill(wide, 'Note or document', 'Programme A self-assessment', linkForm);
  await wide.waitForFunction((f) => !document.querySelector(`${f} button.btn-main`)?.disabled, { timeout: 8000 }, linkForm);
  await press(wide, 'Link as evidence', linkForm);
  await sees(wide, 'The note was linked as evidence.');
  await both('copy task page, the own due date form open', taskHash, (page) => press(page, 'Propose its own due date'));
  must('own dates', await api('POST', `/projects/${a}/changes`, { kind: 'set_own_dates', targetKind: 'task', targetId: copyA, terms: { dueOn: addDays(12), reason: 'The programme starts later' }, approve: true }));
  await both('copy task page, assigned, with evidence and its own dates', taskHash);
  for (const words of ['Aster Member', 'Own dates', 'Programme A self-assessment']) await sees(wide, words);
  await both('sub-project work tab with shared copies', `#/projects/${a}/work`);

  // --- The announcements: the leadership posts, a member of Programme A replies, Programme B never sees the reply ----------
  const thread = must('announcement', await api('POST', `/projects/${parent.id}/threads`, { kind: 'discussion', title: 'The review visits' }));
  const threadId = thread.thread?.id ?? thread.id;
  must('announcement message', await api('POST', `/threads/${threadId}/messages`, { body: 'The reviewers visit every programme in March.' }));
  const threadHash = `#/projects/${parent.id}/threads/${threadId}`;
  const reply = 'Programme A would prefer the second week of March.';
  const member = await signInAs(asterEmail);
  for (const [label, hash] of [
    ['a member, their sub-project page (the parent named, its announcements)', `#/projects/${a}`],
    ['a member, the parent (announcements and shared items only)', parentHash()],
    ["a member, the parent's shared items (the common part)", parentHash('shared-items')],
    ['a member, the announcement before replying', threadHash],
  ]) {
    for (const [width, name] of [[375, 'narrow'], [1200, 'wide']]) {
      await member.page.setViewport({ width, height: 800 });
      await open(member.page, hash);
      if (hash === `#/projects/${a}`) await sees(member.page, `Part of ${parentName}`);
      await check(`${name}: ${label}`, member.page);
    }
  }
  say(!(await member.page.content()).includes('Programme B'), 'a member of Programme A meets Programme B');
  await fill(member.page, 'Write a message', reply);
  await press(member.page, 'Post');
  await sees(member.page, reply);
  await check('wide: a member, the announcement with their reply', member.page);
  await member.close();
  const other = await signInAs('birch.a11y@example.org');
  await open(other.page, threadHash);
  await sees(other.page, 'The reviewers visit every programme in March.');
  say(!(await text(other.page)).includes(reply), "a member of Programme B reads Programme A's reply");
  say(!(await other.page.content()).includes('Programme A'), 'a member of Programme B meets Programme A');
  await other.close();
  await both('the announcement as the leadership, with a reply for one sub-project', threadHash);
  await sees(wide, 'For Programme A');

  // --- The same screens in Dark -------------------------------------------------------------------------------------------
  must('dark', await api('PUT', '/me/preferences', { theme: 'dark', accent: 'red', accentChosen: true }));
  await auditParent('Dark, ');
  for (const [label, hash] of [
    ['parent shared items', parentHash('shared-items')],
    ['copy task page, with evidence and its own dates', taskHash],
    ['the announcement with a reply for one sub-project', threadHash],
  ]) await both(`Dark, ${label}`, hash);
  must('light', await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false }));
}

/**
 * The Gantt walk (11a.4, D145): a project with planned starts and "starts after" links (one task overdue, so the tasks
 * after it are forecast late, one starting before what it waits for, one after a Cancelled task, and a subtask), and a
 * small parent with two started sub-projects and one shared item. Audited at both widths, in Light and in Dark: the
 * Gantt at week, month and quarter, a bar opened in the side panel, the List view, the Overview's forecast, a task page
 * with its start, links, forecast and slack and its Propose a change form, the Reschedule form, a Reschedule sent and
 * waiting (on the Timeline and in Needs you), and the parent's Gantt collapsed and with a row expanded. The batch is then
 * approved on screen ("Approve all") and the screens audited again in Dark.
 */
export async function ganttWalk({ base, db, api, must, check, wide, narrow, user, memberId, department }) {
  const { say, open, settle, sees, press, fill, both } = helpers({ base, db, check, wide, narrow });
  const role = (projectId, who, r) =>
    db.query(`insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, $4, ${TODAY} - 1)`, [randomUUID(), projectId, who, r]);
  const prefs = (theme, timeline, needsYou = 'board') => api('PUT', '/me/preferences', { theme, accent: 'red', accentChosen: theme !== 'light', views: { timeline, needsYou } });

  // --- The project and its tasks --------------------------------------------------------------------------------------------
  const project = must('gantt project', await api('POST', '/projects', { name: 'Gantt access check', purpose: 'Check the Gantt chart with axe.', owningDepartmentId: department.id })).project;
  await role(project.id, user, 'owner');
  await role(project.id, memberId, 'member');
  for (const to of ['planned', 'active']) must(`gantt project ${to}`, await api('POST', `/projects/${project.id}/transition`, { to }));
  await db.query(`update projects set planned_end = ${TODAY} + 21 where id = $1`, [project.id]);
  const task = async (title, start, due, status = 'not_started', { who = user, parent = null } = {}) => {
    const id = randomUUID();
    await db.query(
      `insert into tasks (id, project_id, parent_id, depth, title, assignee_id, planned_start, due_on, status, authorised_by, authorised_at, completed_at)
       values ($1, $2, $3, $4, $5, $6, ${TODAY} + $7::int, ${TODAY} + $8::int, $9, $10, now() - interval '30 days', case when $9 = 'completed' then now() - interval '9 days' end)`,
      [id, project.id, parent, parent ? 1 : 0, title, who, start, due, status, user],
    );
    return id;
  };
  const outline = await task('Write the course outline', -20, -12, 'completed');
  const map = await task('Draft the curriculum map', -10, -2, 'in_progress', { who: memberId });
  const review = await task('Review the curriculum map', 0, 4);
  const panel = await task('Book the review panel', null, 9);
  const handbook = await task('Print the handbooks', 2, 8);
  await task('Proof-read the handbook', 2, 5, 'not_started', { parent: handbook });
  const venue = await task('Book the old venue', -5, 3, 'cancelled');
  for (const [t, after] of [[review, map], [panel, review], [panel, venue], [handbook, outline]]) {
    await db.query('insert into task_start_links (task_id, after_task_id, project_id, added_by, added_at) values ($1, $2, $3, $4, now())', [t, after, project.id, user]);
  }
  const schedule = must('schedule', await api('GET', `/projects/${project.id}/schedule`));
  say(schedule.rows?.length === 6, `the schedule has ${schedule.rows?.length} rows, not 6 (the Cancelled task is no row)`);
  say(schedule.rescheduleCount > 0, 'nothing to reschedule: the overdue task should push the tasks after it');

  // --- A small parent: two started sub-projects and one shared item ----------------------------------------------------------
  const parent = must('gantt parent', await api('POST', '/projects', { name: 'Example roll-out', purpose: 'Roll the course out to every branch of Example Organisation.', owningDepartmentId: department.id, isParent: true })).project;
  await role(parent.id, user, 'owner');
  for (const to of ['planned', 'active']) must(`gantt parent ${to}`, await api('POST', `/projects/${parent.id}/transition`, { to }));
  const p = must('shared proposal', await api('POST', `/projects/${parent.id}/proposals`, { kind: 'action', text: 'Run the first course session' })).proposal;
  const item = must('shared item', await api('POST', `/proposals/${p.id}/authorise`, { dueOn: addDays(-1) })).record.id;
  const subs = [];
  for (const name of ['Branch North', 'Branch South']) {
    const sub = must('gantt sub-project', await api('POST', `/projects/${parent.id}/sub-projects`, { name })).id;
    await role(sub, memberId, 'member');
    for (const to of ['planned', 'active']) must(`gantt sub-project ${to}`, await api('POST', `/projects/${sub}/transition`, { to }));
    subs.push(sub);
  }
  const copies = async () => (await db.query('select count(*)::int as n from tasks where shared_item_id = $1', [item])).rows[0].n;
  for (let i = 0; i < 240 && (await copies()) < 2; i++) await wait(500);
  say((await copies()) === 2, 'the shared item did not reach both sub-projects (is the worker running?)');
  await db.query(
    `insert into tasks (id, project_id, depth, title, assignee_id, planned_start, due_on, status, authorised_by, authorised_at) values ($1, $2, 0, 'Book the branch hall', $3, ${TODAY} - 3, ${TODAY} + 2, 'in_progress', $3, now())`,
    [randomUUID(), subs[0], user],
  );

  // --- Every screen ---------------------------------------------------------------------------------------------------------
  const timeline = `#/projects/${project.id}/timeline`;
  const parentTimeline = `#/projects/${parent.id}/timeline`;
  const zoom = (z) => async (page) => {
    await fill(page, 'Zoom', z);
    await settle(page);
  };
  const screens = async (scheme) => {
    const theme = scheme === 'Dark' ? 'dark' : 'light';
    must('gantt view', await prefs(theme, 'gantt'));
    for (const z of ['week', 'month', 'quarter']) await both(`${scheme}, Gantt at ${z} zoom (forecasts, links, critical path, Today)`, timeline, zoom(z));
    await both(`${scheme}, Gantt with a bar opened in the side panel`, timeline, async (page) => {
      await page.click('main .gantt-name');
      await page.waitForSelector('main .task-panel', { timeout: 8000 });
      await settle(page);
    });
    await both(`${scheme}, Overview with the forecast finish`, `#/projects/${project.id}`, (page) => sees(page, 'Forecast finish'));
    await both(`${scheme}, task page with planned start, starts after, forecast and slack`, `#/projects/${project.id}/tasks/${review}`, (page) => sees(page, 'Planned start'));
    await both(`${scheme}, task page with no start date and a cancelled link`, `#/projects/${project.id}/tasks/${panel}`);
    await both(`${scheme}, task page, Propose a change with planned start and the starts-after picker`, `#/projects/${project.id}/tasks/${review}`, (page) => press(page, 'Propose a change'));
    await both(`${scheme}, parent Gantt (one row per sub-project)`, parentTimeline);
    await both(`${scheme}, parent Gantt with a row expanded`, parentTimeline, async (page) => {
      // The chart's disclosure triangle (its words are for screen readers).
      await page.click('main button.gantt-expand[aria-expanded="false"]');
      await sees(page, 'Run the first course session');
    });
    must('list view', await prefs(theme, 'list'));
    await both(`${scheme}, Timeline List view (start, due, forecast, slack, status)`, timeline);
    await both(`${scheme}, parent List view`, parentTimeline);
    must('gantt view', await prefs(theme, 'gantt'));
  };
  const rescheduleForm = (scheme) =>
    both(`${scheme}, Gantt with the Reschedule form open`, timeline, async (page) => {
      await press(page, /^Reschedule \(\d+\)$/);
      await page.waitForSelector('main form[aria-labelledby="reschedule-heading"] tbody tr', { timeout: 8000 });
    });
  await screens('Light');
  await rescheduleForm('Light');
  must('dark', await prefs('dark', 'gantt'));
  await rescheduleForm('Dark');

  // --- A Reschedule sent, waiting in Needs you and on the Timeline, then approved on screen -------------------------------
  const preview = must('reschedule preview', await api('GET', `/projects/${project.id}/reschedule`));
  const lines = (preview.lines ?? []).map((l) => l.taskId).filter(Boolean);
  say(lines.length > 0, `the Reschedule preview has no lines: ${JSON.stringify(preview).slice(0, 300)}`);
  must('reschedule sent', await api('POST', `/projects/${project.id}/reschedule`, { taskIds: lines }));
  for (const scheme of ['Light', 'Dark']) {
    // Needs you by project, so every waiting line shows at 375 px too (the board shows one column at a time there).
    must(scheme, await prefs(scheme === 'Dark' ? 'dark' : 'light', 'gantt', 'project'));
    await both(`${scheme}, Needs you page with a Reschedule waiting (by project)`, '#/needs-you', async (page) => {
      await sees(page, 'Reschedule a task');
      // Its link opens the Timeline, where the whole batch is approved (ruling 7 of D145).
      say(await page.$(`main a[href="${timeline}"]`), 'Needs you does not link the Reschedule to the Timeline');
    });
    await both(`${scheme}, Timeline with the Reschedule waiting for approval`, timeline, (page) => sees(page, 'Reschedule waiting for approval'));
  }
  must('light', await prefs('light', 'gantt'));
  await open(wide, timeline);
  // Approve all names its count and asks first (D188).
  wide.once('dialog', (d) => void d.accept());
  await press(wide, /^Approve all \d+ /);
  await sees(wide, 'applied');
  await check('wide: Light, Timeline after Approve all', wide);
  await screens('Dark');
  must('light', await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false, views: { timeline: 'gantt' } }));
}

/**
 * External partners and sign-in with Microsoft or Google (D147 to D151), with the fake OpenID provider standing in for both
 * (KAINOW_DEV_OIDC_ISSUER; `tests/fake-oidc-serve.mjs`). Signed out, in Light (pages before sign-in have no Dark): the
 * sign-in page with its three choices, the emailed-code form, two refused sign-ins, an outside invitation and the
 * link-code form. Then, in Light and Dark, the Administrator's Sign-in settings (with a Google test result), Access
 * settings with the External partners box and its Off preview, Administrators and people with the External Partner mark and its
 * Change and Unlink panels, a project's People tab and invite form with the outside notice, the sharing notice and an
 * external partner's tasks; and the external partner's own Home with the first-sign-in notice, project, Work tab, Projects,
 * My profile and side menu. `newWindow(width, cookie?)` gives a watched page in a context of its own (signed out when no
 * cookie is given); `readLog()` the API and worker logs together.
 */
export async function outsideWalk({ base, db, api, must, check, wide, narrow, newWindow, user, memberId, readLog }) {
  const { say, settle, text, sees, press, fill, both } = helpers({ base, db, check, wide, narrow });
  const ORG = '11111111-2222-3333-4444-555555555555';
  const OTHER_TENANT = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const reason = 'Access check of sign-in and external partners';
  /** `<sub>|<email>|<tid>|<amr csv>|<email_verified>`: who the fake provider signs in. */
  const hint = (sub, email, tid = '', amr = '', verified = '') => [sub, email, tid, amr, verified].join('|');
  const ADMIN = 'a11y' + '@example.org';
  const JANE = 'jane.tan' + '@partnerco.example';
  const SAM = 'sam.lee' + '@gmail.example';
  const paced = { minute: -1, count: 0 };

  // --- Connections (dummy client IDs and secrets; the fake provider takes any) and the organisation switch ----------------
  must('microsoft', await api('PUT', '/admin/sign-in/microsoft', { tenantId: ORG, clientId: '66666666-7777-8888-9999-000000000000', acceptsOtherOrganisations: true, reason }));
  must('microsoft secret', await api('PUT', '/admin/sign-in/microsoft/secret', { clientSecret: 'dummy-microsoft-secret-for-the-access-check', reason }));
  must('google', await api('PUT', '/admin/sign-in/google', { clientId: '1234567890-access.apps.googleusercontent.com', reason }));
  must('google secret', await api('PUT', '/admin/sign-in/google/secret', { clientSecret: 'dummy-google-secret-for-the-access-check', reason }));
  must('external partners on', await api('PUT', '/admin/outside-members', { allowed: true, reason }));

  /** At the fake provider's form: approve as `login` and wait to be back in Kainow. */
  const approveAs = async (page, login) => {
    await page.waitForSelector('#login_hint', { timeout: 10000 }).catch(async () => {
      throw new Error(`walkthrough: the fake provider's form did not come; the page is ${page.url()}:\n${(await page.evaluate(() => document.body?.innerText ?? '')).slice(0, 800)}`);
    });
    await page.type('#login_hint', login);
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('#approve')]);
    await page.waitForFunction((o) => location.origin === o && !location.hash.startsWith('#/signed-in'), { timeout: 10000 }, new URL(base).origin);
    await settle(page);
  };
  /**
   * Kainow allows 10 provider redirects (start and callback) a minute from one address: a sign-in takes two, so before
   * each the walk waits for the next minute once four have been made in this one.
   */
  const pace = async () => {
    const minute = () => Math.floor(Date.now() / 60_000);
    if (paced.minute === minute() && paced.count >= 4) await wait(60_000 - (Date.now() % 60_000) + 1500);
    if (paced.minute !== minute()) Object.assign(paced, { minute: minute(), count: 0 });
    paced.count += 1;
  };
  /** On a page showing the sign-in choices: press one and approve as `login`. */
  const viaProvider = async (page, label, login) => {
    await pace();
    await press(page, label);
    await approveAs(page, login);
  };
  const signedOutBoth = async (label, hash, prepare) => {
    for (const [name, width] of [['narrow', 375], ['wide', 1200]]) {
      const w = await newWindow(width);
      await w.page.goto(`${base}/${hash}`, { waitUntil: 'networkidle0' });
      await settle(w.page);
      if (prepare) await prepare(w.page);
      await check(`${name}: Light, ${label}`, w.page);
      await w.close();
    }
  };

  // --- The project, and two outside invitations (Jane through Google, Sam through a personal Microsoft account) -----------
  const departmentId = (await db.query('select id from departments order by created_at limit 1')).rows[0].id;
  const project = must('outside project', await api('POST', '/projects', { name: 'Partner delivery', purpose: 'Deliver the catalogue with a partner team.', owningDepartmentId: departmentId })).project;
  for (const [who, role] of [[user, 'owner'], [memberId, 'member']]) {
    await db.query(`insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, $4, ${TODAY} - 1)`, [randomUUID(), project.id, who, role]);
  }
  for (const to of ['planned', 'active']) must(`outside project ${to}`, await api('POST', `/projects/${project.id}/transition`, { to }));
  for (const [email, displayName] of [[JANE, 'Jane Tan'], [SAM, 'Sam Lee']]) {
    must(`invite ${email}`, await api('POST', `/projects/${project.id}/invitations`, { email, displayName, role: 'member', startsOn: addDays(0) }));
  }
  const tokenFor = async (address) => {
    const pattern = new RegExp(address.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':[\\s\\S]*?#\\/invitations\\/([A-Za-z0-9_-]+)', 'g');
    for (let i = 0; i < 120; i++) {
      const found = [...readLog().matchAll(pattern)].pop();
      if (found) return found[1];
      await wait(500);
    }
    throw new Error(`walkthrough: no invitation link for ${address} in the API or worker log`);
  };
  const janeToken = await tokenFor(JANE);
  await tokenFor(SAM);

  // --- Signed out ---------------------------------------------------------------------------------------------------------
  await signedOutBoth('sign-in page with Microsoft, Google and emailed-code choices', '', async (page) => {
    for (const words of ['Sign in with Microsoft', 'Sign in with Google', 'Sign in with an emailed code']) await sees(page, words);
  });
  await signedOutBoth('sign-in, the emailed-code form chosen', '', async (page) => {
    await press(page, 'Sign in with an emailed code');
    await sees(page, 'Email me a sign-in code');
  });
  await signedOutBoth('sign-in refused (an account Kainow does not know)', '', async (page) => {
    await viaProvider(page, 'Sign in with Google', hint('nobody-google', 'nobody' + '@unknown.example', '', '', 'true'));
    await sees(page, 'Kainow could not sign you in with that account.');
  });
  await signedOutBoth('sign-in refused (staff chose Google)', '', async (page) => {
    await viaProvider(page, 'Sign in with Google', hint('a11y-google', ADMIN, '', '', 'true'));
    await sees(page, "Use your organisation's Microsoft account.");
  });
  await signedOutBoth('outside invitation, signed out (provider choices)', `#/invitations/${janeToken}`, (page) => sees(page, 'Sign in with Google'));
  await signedOutBoth('link-code form (a Microsoft account from another tenant proves the invited address once)', '', async (page) => {
    await viaProvider(page, 'Sign in with Microsoft', hint('sam-other-tenant', SAM, OTHER_TENANT));
    await sees(page, 'We emailed a 6-digit code');
    say(await page.$('main input[autocomplete="one-time-code"]'), 'the link-code form has no code field');
  });
  // The Administrator links their Microsoft account (the organisation's tenant), so People shows an Unlink for them too.
  {
    const w = await newWindow(1200);
    await w.page.goto(`${base}/`, { waitUntil: 'networkidle0' });
    await viaProvider(w.page, 'Sign in with Microsoft', hint('a11y-oid', ADMIN, ORG, 'pwd,mfa'));
    say(!(await w.page.$('main input[type=email]')), 'the Administrator was not signed in with Microsoft');
    await w.close();
  }

  // --- Jane accepts through Google, and sees only her project ----------------------------------------------------------------
  const accepting = await newWindow(1200);
  await accepting.page.goto(`${base}/#/invitations/${janeToken}`, { waitUntil: 'networkidle0' });
  await viaProvider(accepting.page, 'Sign in with Google', hint('jane-google', JANE, '', 'pwd', 'true'));
  await sees(accepting.page, 'Waiting for your answer');
  await check('wide: Light, outside invitation, signed in through Google (Accept)', accepting.page);
  await press(accepting.page, 'Accept');
  await accepting.page.waitForFunction((id) => location.hash === `#/projects/${id}`, { timeout: 8000 }, project.id);
  await settle(accepting.page);
  const janeCookie = (await accepting.page.cookies()).find((c) => c.name === 'kainow_session');
  say(janeCookie, 'no session after the external partner signed in');
  await accepting.close();
  const cookieJane = `kainow_session=${janeCookie.value}`;
  const meJane = await fetch(`${base}/auth/me`, { headers: { cookie: cookieJane } }).then((r) => r.json());
  say(meJane.user?.outside === true, `the accepted account is not marked outside: ${JSON.stringify(meJane.user)}`);
  const janeApi = (m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', cookie: cookieJane, 'x-csrf-token': meJane.csrfToken }, body: b && JSON.stringify(b) });
  const janeId = meJane.user.id;
  // The walls (spec 4.4): only her project, and an organisation-wide list is refused.
  const listed = await (await janeApi('GET', '/projects')).json();
  const names = (listed.projects ?? listed).map((p) => p.name);
  say(names.length === 1 && names[0] === 'Partner delivery', `the external partner sees projects ${JSON.stringify(names)}`);
  say((await janeApi('GET', '/departments')).status === 403, 'GET /departments is not refused to an external partner');
  // Her work, so the Work tab and Home have something, and the Administrator sees her mark on a task.
  for (const [title, due, status] of [['Translate the catalogue', 6, 'in_progress'], ['Check the partner glossary', 12, 'not_started']]) {
    await db.query(`insert into tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) values ($1, $2, 0, $3, $4, ${TODAY} + $5::int, $6, $7, now())`, [randomUUID(), project.id, title, janeId, due, status, user]);
  }
  await db.query(`insert into tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at) values ($1, $2, 0, 'Agree the delivery dates', $3, ${TODAY} + 4, 'not_started', $3, now())`, [randomUUID(), project.id, user]);

  // --- The Administrator's screens, in Light and Dark ------------------------------------------------------------------------
  const adminPrefs = (theme) => api('PUT', '/me/preferences', { theme, accent: 'red', accentChosen: theme !== 'light', views: { work: 'list' } });
  const opener = (key) => async (page) => {
    await page.click(`main button[data-opener="${key}"]`);
    await wait(300);
  };
  /** Presses the button whose words (the hidden ones included) contain `words`. */
  const pressNamed = async (page, words) => {
    const done = await page.evaluate((w) => {
      const b = [...document.querySelectorAll('main button')].find((e) => e.textContent.includes(w));
      if (!b) return false;
      b.scrollIntoView({ block: 'center' });
      b.click();
      return true;
    }, words);
    say(done, `no button "${words}"`);
    await wait(400);
  };
  for (const scheme of ['Light', 'Dark']) {
    must(scheme, await adminPrefs(scheme === 'Dark' ? 'dark' : 'light'));
    await both(`${scheme}, Sign-in settings with a Google test result`, '#/settings/sign-in', async (page) => {
      await pace();
      await press(page, 'Test Google sign-in');
      await approveAs(page, hint('admin-google-test', 'a11y.test' + '@gmail.example', '', '', 'true'));
      await sees(page, 'Google sign-in works');
    });
    await both(`${scheme}, Sign-in settings, Microsoft box open`, '#/settings/sign-in', opener('microsoft'));
    await both(`${scheme}, Sign-in settings, everyday emailed codes box open`, '#/settings/sign-in', opener('codes'));
    await both(`${scheme}, Access settings, External partners box open`, '#/access-settings', opener('outside'));
    await both(`${scheme}, Access settings, External partners turned Off (the preview)`, '#/access-settings', async (page) => {
      await opener('outside')(page);
      await fill(page, 'Allow external partners', false, 'main form[aria-label="External partners"]');
      await sees(page, 'What turning it Off does');
      await page.waitForFunction(() => !document.querySelector('main #outside-preview')?.parentElement.querySelector('.loading'), { timeout: 8000 });
    });
    await both(`${scheme}, Administrators and people with the External Partner mark`, '#/people', (page) => sees(page, 'External Partner · partnerco.example'));
    await both(`${scheme}, Administrators and people, Change panel (an external partner)`, '#/people', async (page) => {
      await pressNamed(page, 'whether Jane Tan is outside');
      await sees(page, 'Change Jane Tan to organisation member');
    });
    await both(`${scheme}, Administrators and people, Unlink panel`, '#/people', async (page) => {
      await pressNamed(page, 'the Google account of Jane Tan');
      await sees(page, 'Unlink the Google account of Jane Tan');
    });
    await both(`${scheme}, project People tab with the External Partner mark`, `#/projects/${project.id}/people`, (page) => sees(page, 'External Partner'));
    await both(`${scheme}, invite form showing the outside notice`, `#/projects/${project.id}/people`, async (page) => {
      await fill(page, 'Work email', 'lee.wong' + '@partnerco.example', 'main form[aria-label="Invite someone"]');
      await sees(page, 'This person is outside your organisation.');
    });
    await both(`${scheme}, new discussion thread with the sharing notice`, `#/projects/${project.id}/discussion`, async (page) => {
      await press(page, 'New thread');
      await sees(page, 'This project includes external partners.');
    });
    await both(`${scheme}, Work tab with an external partner's tasks`, `#/projects/${project.id}/work`, (page) => sees(page, 'Jane Tan'));
  }
  must('light', await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false }));

  // --- Jane's own screens, in Light and Dark ----------------------------------------------------------------------------------
  const [janeWide, janeNarrow] = [await newWindow(1200, cookieJane), await newWindow(375, cookieJane)];
  const j = helpers({ base, db, check, wide: janeWide.page, narrow: janeNarrow.page });
  const janePrefs = async (theme, seen) => {
    const r = await janeApi('PUT', '/me/preferences', { theme, accent: 'red', accentChosen: theme !== 'light', notices: { secondCheck: seen } });
    say(r.ok, `the external partner's preferences were not saved (${r.status})`);
  };
  const walls = async (page) => {
    const menu = await page.$eval('nav.side-menu', (e) => e.textContent);
    say(!/Organisation|Administration|Analytics|Settings|Leadership/.test(menu), `the external partner's side menu offers more than their work: ${menu}`);
    say(menu.includes('Partner delivery'), `the external partner's side menu does not list their project: ${menu}`);
  };
  for (const scheme of ['Light', 'Dark']) {
    const theme = scheme === 'Dark' ? 'dark' : 'light';
    await janePrefs(theme, false);
    await j.both(`${scheme}, external partner: Home with the first-sign-in notice`, '#/', (page) => j.sees(page, '2-step verification', 'body'));
    await janePrefs(theme, false);
    await j.both(`${scheme}, external partner: the notice dismissed (focus on the page heading)`, '#/', async (page) => {
      await j.press(page, 'Got it', 'body');
      await wait(300);
      say(!(await page.$('.second-check-notice')), 'the first-sign-in notice did not close');
      await janePrefs(theme, false);
    });
    await janePrefs(theme, true);
    await j.both(`${scheme}, external partner: Home`, '#/', walls);
    await j.both(`${scheme}, external partner: project page`, `#/projects/${project.id}`, (page) => j.sees(page, 'Partner delivery'));
    await j.both(`${scheme}, external partner: Work tab`, `#/projects/${project.id}/work`, (page) => j.sees(page, 'Check the partner glossary'));
    await j.both(`${scheme}, external partner: Projects (theirs only, no New project)`, '#/projects', async (page) => {
      await j.sees(page, 'Partner delivery');
      say(!(await text(page)).includes('New project'), 'an external partner is offered New project');
    });
    await j.both(`${scheme}, external partner: My profile (no department)`, '#/me');
    await j.open(janeNarrow.page, '#/');
    await janeNarrow.page.click('#menu-toggle');
    await wait(300);
    await walls(janeNarrow.page);
    await check(`narrow: ${scheme}, external partner: side menu opened`, janeNarrow.page);
  }
  await janePrefs('light', true);
  await janeWide.close();
  await janeNarrow.close();
}

/**
 * The Home dashboard walk (11a.5, D146): a project, "Home access check", led by the Administrator (Project Manager) and a
 * second lead ("home.lead.a11y", its Owner), with a team member ("home.team.a11y"), and tasks for each of them, some overdue, due
 * soon, blocked and finished. Audited at both widths, in Light and in Dark: Home for the team member, the lead and the
 * Administrator (each sees the starting page for their roles: tiles, charts and lists), Home arranging with the "Add to
 * your page" tray (opened from the person menu's "Arrange my Home page" at 1200 px), a chart shown as a table, and the
 * lists a number opens: `#/needs-you?kind=question`, `#/my-tasks?show=overdue` and `#/projects?has=overdue`.
 *
 * Keyboard only, at each width: Tab from "Arrange my page" reaches the first tile's handle; Space picks it up, ArrowRight
 * moves it and the live region says "moved to position 2"; Space drops it there (saved). A second pick-up, ArrowRight and
 * Escape put it back: the order is as before and focus is still on the handle. Then a tile's link ("My overdue tasks")
 * opens My tasks with "Showing: overdue" and as many rows as the tile's number. `signInAs(email)` gives another person's
 * page (1200 px; the walk also looks at it at 375 px).
 */
export async function homeDashboardWalk({ base, db, api, must, check, wide, narrow, signInAs, user, department }) {
  const { say, open, settle, hashOf, sees, press, both, focused } = helpers({ base, db, check, wide, narrow });
  const role = (projectId, who, r) =>
    db.query(`insert into memberships (id, project_id, user_id, role, starts_on) values ($1, $2, $3, $4, ${TODAY} - 1)`, [randomUUID(), projectId, who, r]);
  const person = async (email, name) => {
    const id = randomUUID();
    await db.query("insert into users (id, email, display_name, role) values ($1, $2, $3, 'member')", [id, email, name]);
    return id;
  };
  // Another person's display choices, written as Kainow stores them (only the theme here; the rest is the default).
  const theirTheme = (who, theme) =>
    db.query(
      'insert into user_preferences (user_id, prefs, updated_at) values ($1, $2, now()) on conflict (user_id) do update set prefs = excluded.prefs, updated_at = excluded.updated_at',
      [who, JSON.stringify({ theme })],
    );
  const VIEWS = { views: { myTasks: 'due', needsYou: 'board' } };
  const myPrefs = (theme) => api('PUT', '/me/preferences', { theme, accent: 'red', accentChosen: theme !== 'light', ...VIEWS });

  // --- The people, the project and their tasks ----------------------------------------------------------------------------
  const lead = await person('home.lead.a11y@example.org', 'Lena Lead');
  const team = await person('home.team.a11y@example.org', 'Tara Team');
  const project = must('home project', await api('POST', '/projects', { name: 'Home access check', purpose: 'Check the Home dashboard with axe.', owningDepartmentId: department.id })).project;
  await role(project.id, lead, 'owner');
  await role(project.id, team, 'member');
  for (const to of ['planned', 'active']) must(`home project ${to}`, await api('POST', `/projects/${project.id}/transition`, { to }));
  const task = (title, who, due, status = 'not_started') =>
    db.query(
      `insert into tasks (id, project_id, depth, title, assignee_id, due_on, status, authorised_by, authorised_at, completed_at)
       values ($1, $2, 0, $3, $4, ${TODAY} + $5::int, $6, $7, now() - interval '20 days', case when $6 = 'completed' then now() - interval '5 days' end)`,
      [randomUUID(), project.id, title, who, due, status, user],
    );
  await task('Check the Home figures', user, -3);
  await task('Agree the floor plan', lead, -2, 'in_progress');
  await task('Order the signs', lead, 2);
  await task('Hire the van', lead, 10, 'blocked');
  await task('Print the floor plan', team, -1);
  await task('Collect the keys', team, 3, 'in_progress');
  await task('Label the boxes', team, -6, 'completed');
  const proposal = randomUUID();
  await db.query("insert into human_proposals (id, project_id, kind, text, proposed_by, proposed_at, review_status, reviewed_by, reviewed_at) values ($1, $2, 'question', 'x', $3, now(), 'approved', $3, now())", [proposal, project.id, user]);
  await db.query("insert into questions (id, project_id, text, requester_id, status, origin_proposal_id, authorised_by, authorised_at) values ($1, $2, 'Which door do the visitors use?', $3, 'open', $4, $3, now())", [randomUUID(), project.id, lead, proposal]);

  /** Home drawn: its three bands, each with its items, and no "Loading" left. */
  const homeDrawn = async (page) => {
    await page.waitForSelector('main section[aria-labelledby="home-figures"] .stat-tile', { timeout: 10_000 });
    await page.waitForSelector('main section[aria-labelledby="home-charts"] .chart', { timeout: 10_000 });
    await page.waitForSelector('main section[aria-labelledby="home-lists"] .box', { timeout: 10_000 });
    await settle(page);
  };
  /** The labels of the tiles band, in order. */
  const tiles = (page) => page.$$eval('main section[aria-labelledby="home-figures"] .stat-label', (xs) => xs.map((x) => x.textContent.trim()));
  /** The keys of the tiles band while arranging, in order (from the handles' ids). */
  const tileKeys = (page) => page.$$eval('main section[aria-labelledby="home-figures"] .arrange-handle', (xs) => xs.map((x) => x.id.replace('arrange-handle-', '')));
  /** What the tiles band's polite live region says. */
  const said = (page) => page.$eval('main section[aria-labelledby="home-figures"] [aria-live="polite"]', (e) => e.textContent.trim());

  // --- Home for the team member and the lead, at both widths, Light and Dark -------------------------------------------------
  for (const [who, id, email, wants, never] of [
    ['team member', team, 'home.team.a11y@example.org', ['My overdue tasks', 'Due soon', 'My blocked tasks', 'Finished in 30 days'], ['Significant risks', 'Active projects']],
    // An Owner or Sponsor starts on the page for deciding (D178): reviews and questions first, then the projects' figures.
    ['lead (Owner)', lead, 'home.lead.a11y@example.org', ['Waiting for my review or decision', 'Questions for me', 'Significant risks', 'Overdue in my projects', 'Blocked in my projects', 'On time in my projects', 'My current projects'], ['Active projects', 'My overdue tasks']],
  ]) {
    const them = await signInAs(email);
    for (const theme of ['light', 'dark']) {
      await theirTheme(id, theme);
      for (const [name, width] of [['narrow', 375], ['wide', 1200]]) {
        await them.page.setViewport({ width, height: 800 });
        await open(them.page, '#/');
        await homeDrawn(them.page);
        say((await them.page.$eval('html', (e) => e.getAttribute('data-theme'))) === theme, `${who}'s Home is not in ${theme}`);
        const seen = await tiles(them.page);
        for (const w of wants) say(seen.includes(w), `${who}'s Home has no "${w}" tile: ${seen.join(', ')}`);
        for (const w of never) say(!seen.includes(w), `${who}'s Home shows "${w}": ${seen.join(', ')}`);
        await check(`${name}: ${theme === 'dark' ? 'Dark' : 'Light'}, Home for a ${who}`, them.page);
      }
    }
    await them.close();
  }

  // --- The Administrator: Home, arranging with the tray, a chart as a table and the filtered lists -------------------------
  for (const theme of ['light', 'dark']) {
    const scheme = theme === 'dark' ? 'Dark' : 'Light';
    must(theme, await myPrefs(theme));
    await both(`${scheme}, Home for the Administrator (organisation, project and own items)`, '#/', async (page) => {
      await homeDrawn(page);
      const seen = await tiles(page);
      for (const w of ['Active projects', 'Overdue across the organisation', 'My overdue tasks']) say(seen.includes(w), `the Administrator's Home has no "${w}" tile: ${seen.join(', ')}`);
    });
    await both(`${scheme}, Home arranging, with the "Add to your page" tray`, '#/', async (page) => {
      await homeDrawn(page);
      if (page === wide) {
        // The person menu's "Arrange my Home page" opens Home arranging, and the address goes back to #/.
        await page.click('#person-menu-button');
        await wait(200);
        await press(page, 'Arrange my Home page', '#person-menu-panel');
      } else await page.click('#home-arrange');
      await page.waitForSelector('main .arrange-tray', { timeout: 8000 });
      await page.waitForSelector('main section[aria-labelledby="home-figures"] .arrange-handle', { timeout: 8000 });
      say((await page.$eval('#home-arrange', (e) => e.getAttribute('aria-pressed'))) === 'true', '"Arrange my page" is not pressed while arranging');
      await sees(page, 'Add to your page');
      await sees(page, 'Always shown');
      say((await hashOf(page)) === '#/', `arranging left the address at ${await hashOf(page)}`);
    });
    await both(`${scheme}, Home with a chart shown as a table`, '#/', async (page) => {
      await homeDrawn(page);
      const toggle = await page.$('main .chart-toggle');
      say(toggle, 'no "Show as a table" on a chart');
      await toggle.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await toggle.click();
      await wait(200);
      say((await toggle.evaluate((e) => e.getAttribute('aria-pressed'))) === 'true', '"Show as a table" is not pressed');
      say(await page.$('main .chart table'), 'the chart is not shown as a table');
    });
    await both(`${scheme}, Needs you, only the questions to resolve`, '#/needs-you?kind=question', (page) => sees(page, 'Showing: questions to resolve'));
    await both(`${scheme}, My tasks, only the overdue ones`, '#/my-tasks?show=overdue', (page) => sees(page, 'Showing: overdue'));
    await both(`${scheme}, Projects, those with overdue tasks`, '#/projects?has=overdue', (page) => sees(page, 'Behind this number'));
  }
  must('light', await myPrefs('light'));

  // --- Keyboard only: pick up, move, drop; then pick up, move and Escape --------------------------------------------------------
  for (const [name, page] of [['narrow', narrow], ['wide', wide]]) {
    await open(page, '#/');
    await homeDrawn(page);
    await page.click('#home-arrange');
    await page.waitForSelector('main section[aria-labelledby="home-figures"] .arrange-handle', { timeout: 8000 });
    const before = await tileKeys(page);
    say(before.length >= 3, `only ${before.length} tiles to arrange`);
    await page.focus('#home-arrange');
    for (let n = 0; n < 12 && !(await focused(page)).startsWith('arrange-handle-'); n++) await page.keyboard.press('Tab');
    say((await focused(page)) === `arrange-handle-${before[0]}`, `Tab from "Arrange my page" reached "${await focused(page)}", not the first tile's handle`);
    await page.keyboard.press('Space');
    await wait(200);
    await page.keyboard.press('ArrowRight');
    await wait(300);
    say((await said(page)).includes('moved to position 2'), `after ArrowRight the live region says "${await said(page)}"`);
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('main .arrange-save')?.textContent.trim() === 'Saved', { timeout: 8000 });
    const moved = await tileKeys(page);
    say(moved[1] === before[0] && moved[0] === before[1], `the first tile did not move to position 2: ${moved.join(', ')}`);
    say((await focused(page)) === `arrange-handle-${before[0]}`, `focus left the moved tile's handle for "${await focused(page)}"`);
    await check(`${name}: Home arranging, a tile moved by keyboard`, page);
    await page.keyboard.press('Space');
    await wait(200);
    await page.keyboard.press('ArrowRight');
    await wait(300);
    say((await tileKeys(page))[2] === before[0], `the second pick-up did not move the tile: ${(await tileKeys(page)).join(', ')}`);
    await page.keyboard.press('Escape');
    await wait(300);
    say((await tileKeys(page)).join() === moved.join(), `Escape did not put the tile back: ${(await tileKeys(page)).join(', ')}`);
    say((await focused(page)) === `arrange-handle-${before[0]}`, `after Escape focus is on "${await focused(page)}", not the tile's handle`);
    say((await said(page)).includes('put back'), `after Escape the live region says "${await said(page)}"`);
    await press(page, 'Done');
    // The starting page again, for the next width and the rest of the audit.
    must('starting page', await myPrefs('light'));
  }

  // --- A tile's link opens the list behind its number ---------------------------------------------------------------------------
  await open(wide, '#/');
  await homeDrawn(wide);
  const overdue = await wide.$$eval('main section[aria-labelledby="home-figures"] a.stat-tile', (xs) =>
    xs.map((x) => ({ label: x.querySelector('.stat-label')?.textContent.trim(), value: x.querySelector('.stat-value')?.textContent.trim(), href: x.getAttribute('href') })).find((x) => x.label === 'My overdue tasks'),
  );
  say(overdue && /^\d+$/.test(overdue.value) && Number(overdue.value) > 0, `no "My overdue tasks" tile with a number: ${JSON.stringify(overdue)}`);
  await wide.evaluate((h) => document.querySelector(`main a.stat-tile[href="${h}"]`).scrollIntoView({ block: 'center' }), overdue.href);
  await wide.click(`main a.stat-tile[href="${overdue.href}"]`);
  await wide.waitForFunction((h) => location.hash === h, { timeout: 8000 }, '#/my-tasks?show=overdue');
  await settle(wide);
  await sees(wide, 'Showing: overdue');
  const rows = await wide.$$eval('main table tbody tr', (xs) => xs.filter((x) => !x.querySelector('td[colspan]')).length);
  say(rows === Number(overdue.value), `"My overdue tasks" says ${overdue.value}, and its list has ${rows} rows`);
  await check('wide: My tasks opened from the "My overdue tasks" tile', wide);
  must('reset preferences', await api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false }));
}

/**
 * Uploading contracts and the Review date (D185, D186), as a handler with their own sign-in. The whole walk runs once in
 * Light and once in Dark, each state at both widths; then the upload once more at each width by keyboard only. The files
 * are made from the template the page gives.
 */
export async function contractUploadWalk({ base, db, api, must, check, wide, narrow, signInAs, expectRefusal }) {
  const { say, open, settle, text, hashOf, sees, press, fill } = helpers({ base, db, check, wide, narrow });
  const ExcelJS = createRequire(new URL('../../app/package.json', import.meta.url))('exceljs');
  const folder = mkdtempSync(join(tmpdir(), 'kainow-contracts-'));

  // --- The register, its categories and the people ---------------------------------------------------------------------------
  const people = {};
  for (const [key, name] of [['handler', 'Hana Handler'], ['ada', 'Ada Owner']]) {
    people[key] = randomUUID();
    await db.query("insert into users (id, email, display_name, role) values ($1, $2, $3, 'member')", [people[key], `contracts.${key}.a11y@example.org`, name]);
  }
  must('register on', await api('PUT', '/admin/contracts/settings', { settings: { enabled: true }, reason: 'Access check' }));
  const group = must('group', await api('POST', '/admin/contracts/groups', { name: 'Contracts desk', reason: 'Access check' })).id;
  must('member', await api('POST', `/admin/contracts/groups/${group}/members`, { userId: people.handler, reason: 'Access check' }));
  for (const name of ['Walk software', 'Walk services']) {
    const categoryId = must('category', await api('POST', '/admin/contracts/categories', { name, financial: false, reason: 'Access check' })).id;
    must('right', await api('POST', `/admin/contracts/groups/${group}/rights`, { scope: 'category', categoryId, level: 'handle', reason: 'Access check' }));
  }
  const { page, close } = await signInAs('contracts.handler.a11y@example.org');
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder, browserContextId: page.browserContext().id });

  // --- What the walk does again and again ------------------------------------------------------------------------------------
  let scheme = 'Light';
  /** Audits the state the page is in at both widths, without opening it again. */
  const audit = async (label) => {
    for (const [name, width] of [['narrow', 375], ['wide', 1200]]) {
      await page.setViewport({ width, height: 800 });
      await wait(250);
      await check(`${name}: ${scheme}, ${label}`, page);
    }
  };
  /** A workbook the page gave, taken out of the folder so that the next one can have its name. */
  const downloaded = async (name) => {
    const path = join(folder, name);
    for (let i = 0; i < 60 && !existsSync(path); i += 1) await wait(200);
    say(existsSync(path), `${name} was not downloaded`);
    await wait(300);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path);
    rmSync(path);
    return wb;
  };
  let template = null;
  const day = (n) => new Date(`${addDays(n)}T00:00:00Z`);
  /** The template with these rows, saved under `name` (again, when it exists). */
  const makeFile = async (name, contracts, obligations = [], change = () => {}) => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(template);
    for (const [sheet, rows] of [['Contracts', contracts], ['Obligations', obligations]]) {
      const ws = wb.getWorksheet(sheet);
      const at = {};
      ws.getRow(1).eachCell((c, n) => (at[String(c.value).replace(/\*$/, '').trim()] = n));
      rows.forEach((r, i) => {
        for (const [heading, value] of Object.entries(r)) {
          say(at[heading], `the template has no ${heading} column on ${sheet}`);
          ws.getRow(i + 2).getCell(at[heading]).value = value;
        }
      });
    }
    change(wb);
    await wb.xlsx.writeFile(join(folder, name));
    return join(folder, name);
  };
  const contract = (Title, more) => ({ Title, Category: 'Walk software', Counterparty: 'Vendor A', 'Owner email': 'contracts.ada.a11y@example.org', ...more });
  const running = { 'Signed date': day(-40), 'End date': day(500) };
  /** Chooses a file as a person does: the box is pressed, and the browser's own window gives the file. */
  const choose = async (path) => {
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 8000 }), page.click('main input[type=file]')]);
    await chooser.accept([path]);
    await wait(200);
  };
  const checkFile = async () => {
    await press(page, 'Check the file');
    await page.waitForSelector('#upload-preview', { timeout: 30_000 });
    await wait(300);
  };
  const focusedWords = () => page.evaluate(() => (document.activeElement?.innerText ?? '').replace(/\s+/g, ' ').trim());
  /** The next reply to a POST on `path`: 'lost' never reaches the page (the server has done the work), 'held' waits for `releaseReply`. */
  const onReply = (path, what) =>
    page.evaluate(
      (p, w) => {
        const real = window.fetch;
        window.fetch = async (url, init) => {
          const reply = await real(url, init);
          if (init?.method !== 'POST' || !String(url).includes(p)) return reply;
          window.fetch = real;
          if (w === 'lost') throw new TypeError('Failed to fetch');
          await new Promise((go) => (window.releaseReply = go));
          return reply;
        };
      },
      path,
      what,
    );
  const addressOf = async (title) => {
    const { rows } = await db.query('select id from contracts where title = $1', [title]);
    say(rows.length === 1, `${rows.length} contracts called "${title}" in the register, not 1`);
    return `#/contracts/${rows[0].id}`;
  };
  /** Presses an action of the open Review made by Kainow. */
  const onReview = async (label) => {
    await page.evaluate(() => {
      for (const r of document.querySelectorAll('main tr')) r.toggleAttribute('data-walk-review', r.textContent.includes('(made by Kainow)') && r.textContent.includes('Mark done'));
    });
    say((await page.$$('main tr[data-walk-review]')).length === 1, `not one open Review made by Kainow on ${await hashOf(page)}`);
    await press(page, label, 'main tr[data-walk-review]');
  };
  /** The Review date, and the due dates of the open Reviews, as stored. */
  const reviews = async (title) => {
    const k = (await db.query('select id, review_on::text as on from contracts where title = $1', [title])).rows[0];
    const due = (await db.query("select due_on::text as d from contract_obligations where contract_id = $1 and type = 'review' and status = 'open'", [k.id])).rows.map((r) => r.d);
    return `${k.on}: ${due.join()}`;
  };

  for (const theme of ['light', 'dark']) {
    scheme = theme === 'dark' ? 'Dark' : 'Light';
    const name = (words) => `${words} (${scheme})`;
    const ref = (words) => `${words}-${scheme}`;
    await db.query(
      'insert into user_preferences (user_id, prefs, updated_at) values ($1, $2, now()) on conflict (user_id) do update set prefs = excluded.prefs, updated_at = excluded.updated_at',
      [people.handler, JSON.stringify({ theme })],
    );

    // --- The Contracts page, the empty upload page and the template ----------------------------------------------------------
    await open(page, '#/contracts');
    say((await page.$eval('html', (e) => e.getAttribute('data-theme'))) === theme, `the handler's pages are not in ${theme}`);
    await sees(page, 'Upload contracts');
    await audit('Contracts, for a handler');
    await press(page, 'Upload contracts');
    await sees(page, 'Your uploads in the last 7 days');
    await settle(page);
    await audit('Upload contracts, no file chosen');
    await press(page, 'Download the template');
    const given = await downloaded('contracts-template.xlsx');
    const sheets = given.worksheets.map((s) => s.name).join(', ');
    say(sheets === 'Contracts, Obligations, Lists, How to fill it in', `the template's sheets are ${sheets}`);
    template = await given.xlsx.writeBuffer();

    // --- A preview with ready, warning, faulty and stray rows ----------------------------------------------------------------
    const good = [
      contract(name('Accounting licence'), { 'Effective date': day(-3900), 'Signed date': day(-3920), 'Current term started': day(-100), 'End date': day(264), Renewal: 'Renews automatically', 'Notice period (days)': 60, Reference: ref('LIC') }),
      contract(name('Office cleaning'), { Category: 'Walk services', Counterparty: 'Partner B', 'Effective date': day(-700), Signed: 'Yes', 'Review date': day(60), 'Row label': ref('Cleaning') }),
      contract(name('Training days'), { 'Effective date': day(30) }),
      contract(name('Old lease'), { 'Effective date': day(-800), Signed: 'Yes', 'End date': day(-30) }),
      contract(name('Security patrols'), { 'Signed date': day(-300) }),
    ];
    const bad = [
      contract(name('Agreement with Partner B'), { Counterparty: 'Partner B', 'Owner email': 'nobody@example.org', 'Effective date': day(10), Signed: 'Maybe', Reference: ref('MOU') }),
      contract(name('Network support'), { 'Effective date': '03/04/2027', Category: 'No such category' }),
    ];
    const obligations = [
      { Contract: ref('LIC'), Type: 'Payment', 'Due date': day(40), Repeats: 'Every week' },
      { Contract: ref('LIC'), Type: 'Stamp duty', 'Due date': day(-5) },
      { Contract: ref('Cleaning'), Type: 'Deliverable', Title: 'Quarterly report', 'Due date': day(45) },
      { Contract: ref('MOU'), Type: 'Payment' },
    ];
    const strays = [{ Contract: 'LIC-9999', Type: 'Payment', 'Due date': day(50) }, { Type: 'Notice', 'Due date': day(50) }];
    await choose(
      await makeFile('mixed.xlsx', [...good, ...bad], [...obligations, ...strays], (wb) => {
        const ws = wb.getWorksheet('Contracts');
        ws.getCell(1, ws.actualColumnCount + 1).value = 'Colour';
      }),
    );
    await checkFile();
    say((await focusedWords()) === 'mixed.xlsx', `after the check focus is on "${await focusedWords()}"`);
    for (const words of [
      '5 contracts ready with 3 obligations. 2 contracts need fixing. 2 obligations name no contract in the file.',
      '1 obligation is already overdue',
      'Not used, column: "Colour".',
      'Nothing can be saved until every obligation names a contract in the file.',
      'Ready, with a warning',
      'Comes in as a Draft and sends no reminders. If it is signed, put Yes under Signed.',
      'Past its end date: comes in as Expired.',
      'No reminders will be sent: this contract has no end date, no Review date and no obligations.',
      'Owner email: not an active user from the organisation',
      'Effective date: write it as 2027-03-31, or use an Excel date',
      'Obligations row 5: Due date missing',
      'Filled in by Kainow: PIC: the owner',
      'Next renewal runs to',
    ]) await sees(page, words);
    say(await page.$$eval('main button', (xs) => xs.find((b) => b.textContent.startsWith('Save the'))?.disabled), 'Save is not disabled while obligations name no contract');
    await audit('Upload contracts, a preview with ready, warning, faulty and stray rows');

    // A misspelt Obligations sheet: none is read, and the page says so.
    await choose(await makeFile('misspelt.xlsx', good.slice(0, 2), obligations.slice(0, 3), (wb) => (wb.getWorksheet('Obligations').name = 'Obligation')));
    await checkFile();
    await sees(page, 'No obligations were read from this file. Kainow reads them only from a sheet named "Obligations". Not used, sheet: "Obligation".');
    await audit('Upload contracts, a misspelt Obligations sheet');

    // --- Checked, changed on the disk and chosen again at the same path: the new content shows and is saved ------------------
    await choose(await makeFile('contracts.xlsx', [contract(name('Before the correction'), running)]));
    await checkFile();
    await sees(page, name('Before the correction'));
    await choose(await makeFile('contracts.xlsx', [...good, ...bad], obligations));
    say((await page.$('#upload-preview')) === null, 'the old preview stays after the file was chosen again');
    await checkFile();
    await sees(page, '5 contracts ready with 3 obligations. 2 contracts need fixing.');
    say(!(await text(page)).includes(name('Before the correction')), 'the preview still shows the file as it was');
    await press(page, 'Save the 5 ready contracts');
    await sees(page, '5 contracts saved, C-');
    await settle(page);
    say((await focusedWords()).includes('5 contracts saved, C-'), `after saving focus is on "${await focusedWords()}"`);
    await sees(page, '2 contracts were not saved. Download the rows to fix before you leave this page or choose another file.');
    await audit('Upload contracts, saved with rows to fix');
    await press(page, 'Download the rows to fix');
    const toFix = (await downloaded('contracts-to-fix.xlsx')).getWorksheet('Contracts');
    const titles = [2, 3, 4].map((n) => toFix.getCell(n, 1).value);
    say(titles[0] === bad[0].Title && titles[1] === bad[1].Title && !titles[2], `the rows to fix are ${JSON.stringify(titles)}`);
    say(String(toFix.getCell(2, toFix.actualColumnCount).value).includes('Owner email: not an active user'), 'the rows to fix do not say what to fix');
    await press(page, 'Show these contracts');
    await sees(page, 'Showing one upload.');
    await sees(page, name('Training days'));
    await settle(page);
    const saved = (await db.query('select count(*)::int as n from contracts where title = $1', [name('Before the correction')])).rows[0].n;
    say(saved === 0, 'the file as it was before the correction was saved');
    await audit("Contracts, one upload's");

    // --- A contract already renewed; one signed without a date, then edited ----------------------------------------------------
    await open(page, await addressOf(name('Accounting licence')));
    await sees(page, '1 (Before Kainow)');
    await sees(page, 'Created by upload');
    await audit('a contract with a "Before Kainow" term');

    const cleaning = name('Office cleaning');
    await open(page, await addressOf(cleaning));
    await sees(page, 'Signed, date not recorded');
    await sees(page, 'Review (made by Kainow)');
    await audit('a contract signed without a date, with a Review made by Kainow');
    await press(page, 'Edit', '.contract-actions');
    await fill(page, 'Signed on (optional, not recorded yet)', addDays(-690));
    await fill(page, 'Reason for the change', 'Found in the file');
    await audit('Edit on a contract signed without a date');
    await press(page, 'Save changes', 'main form');
    await sees(page, 'Changes saved.');
    await settle(page);
    say(!(await text(page)).includes('Signed, date not recorded'), 'the signing date added with Edit does not show');

    // --- The Review made by Kainow: done and waived with a next date, then cancelled -------------------------------------------
    say((await reviews(cleaning)) === `${addDays(60)}: ${addDays(60)}`, `the Review made at the upload: ${await reviews(cleaning)}`);
    await onReview('Mark done');
    await sees(page, 'Leave empty if no further review is needed. No further review will be reminded.');
    await fill(page, 'Done on', addDays(0));
    await fill(page, 'Next review date (optional)', addDays(120));
    await audit('Mark done on a Review, with a next review date');
    await press(page, 'Mark done', '.contract-form form');
    await sees(page, 'Review marked done.');
    await settle(page);
    say((await reviews(cleaning)) === `${addDays(120)}: ${addDays(120)}`, `after Mark done with a next date: ${await reviews(cleaning)}`);
    await audit('a Review done, and the next one made');

    await onReview('Waive');
    await fill(page, 'Next review date (optional)', addDays(150));
    await fill(page, 'Reason for waiving it', 'Nothing to review yet');
    await audit('Waive on a Review, with a next review date');
    await press(page, 'Waive', '.contract-form form');
    await sees(page, 'Review waived.');
    await settle(page);
    say((await reviews(cleaning)) === `${addDays(150)}: ${addDays(150)}`, `after Waive with a next date: ${await reviews(cleaning)}`);

    await onReview('Cancel obligation');
    await sees(page, "This also clears the contract's Review date. No further review will be reminded.");
    await fill(page, 'Reason for cancelling it', 'No longer reviewed');
    await audit('Cancel on a Review made by Kainow');
    await press(page, 'Confirm cancel', '.contract-form form');
    await sees(page, 'Review cancelled.');
    await settle(page);
    say((await reviews(cleaning)) === 'null: ', `after the Review was cancelled: ${await reviews(cleaning)}`);

    // --- A Draft marked signed, the date not known -----------------------------------------------------------------------------
    await open(page, await addressOf(name('Training days')));
    await press(page, 'Mark signed', '.contract-actions');
    await fill(page, 'Signing date not known', true);
    await audit('Mark signed, the signing date not known');
    await press(page, 'Mark signed', 'main form');
    await sees(page, 'Marked signed. It is now active.');
    await sees(page, 'Signed, date not recorded');
    await settle(page);
    await audit('a Draft marked signed without a date');

    // --- An undo refused, because a person has changed contracts since ---------------------------------------------------------
    await open(page, '#/contracts/upload');
    await press(page, 'Undo');
    await fill(page, 'Reason', 'The wrong file');
    expectRefusal(page, 409, /^\/contracts\/uploads\/[0-9a-f-]+\/undo$/);
    await press(page, 'Undo this upload');
    await sees(page, 'These contracts have changed since the upload:');
    await audit('Upload contracts, an undo refused');
    await press(page, 'Cancel', 'main form');
    await sees(page, 'The upload was not undone.');

    // --- A save whose answer is lost -------------------------------------------------------------------------------------------
    await choose(await makeFile(`lost-${scheme}.xlsx`, [contract(name('Printer lease'), running), contract(name('Lift service'), running)]));
    await checkFile();
    await onReply('/contracts/uploads?check=', 'lost');
    await press(page, 'Save the 2 ready contracts');
    await sees(page, 'The contracts may have been saved. Reload this page and look under Your uploads before trying again.');
    await settle(page);
    say((await focusedWords()) === 'Check the file again', `after a lost answer focus is on "${await focusedWords()}"`);
    await audit('Upload contracts, the answer to a save lost');
    await open(page, '#/contracts/upload');
    await sees(page, `lost-${scheme}.xlsx`);

    // --- Undoing it, with the answer delayed: Cancel is disabled meanwhile -----------------------------------------------------
    await press(page, 'Undo');
    await sees(page, 'Every contract in this upload will be withdrawn.');
    await audit('Upload contracts, the undo form');
    await fill(page, 'Reason', 'The wrong file');
    await onReply('/undo', 'held');
    await press(page, 'Undo this upload');
    await page.waitForFunction(() => typeof window.releaseReply === 'function', { timeout: 8000 });
    const buttons = await page.$$eval('main form .inline-form button', (xs) => xs.map((b) => `${b.textContent.trim()}${b.disabled ? ' (off)' : ''}`).join(', '));
    say(buttons === 'Undo this upload (off), Cancel (off)', `while the undo runs the form offers ${buttons}`);
    await audit('Upload contracts, an undo being sent');
    await page.evaluate(() => window.releaseReply());
    await sees(page, 'Upload undone. 2 contracts are now Withdrawn.');
    await settle(page);
    const undoneRow = await page.$$eval('main tbody tr', (rows, file) => rows.find((r) => r.textContent.includes(file))?.textContent ?? '', `lost-${scheme}.xlsx`);
    say(undoneRow.includes('Undone on'), `after its undo the row of lost-${scheme}.xlsx says "${undoneRow}"`);
    await audit('Upload contracts, after an undo');
    const undone = (await db.query('select id from contract_uploads where file_name = $1', [`lost-${scheme}.xlsx`])).rows[0].id;
    await page.click(`main a[href*="${undone}"]`);
    await sees(page, 'Showing one upload.');
    await sees(page, name('Lift service'));
    await sees(page, 'Withdrawn', 'main table');
    await settle(page);
    await audit("Contracts, one upload's after its undo");

    // --- The most a file can hold ----------------------------------------------------------------------------------------------
    await open(page, '#/contracts/upload');
    await choose(
      await makeFile(
        'full.xlsx',
        Array.from({ length: 500 }, (_, i) => contract(name(`Full file ${i + 1}`), { ...running, Reference: ref(`F${i + 1}`), ...(i % 50 === 0 ? { 'Owner email': 'nobody@example.org' } : {}) })),
        Array.from({ length: 2000 }, (_, i) => ({ Contract: ref(`F${(i % 500) + 1}`), Type: 'Payment', 'Due date': day(60) })),
      ),
    );
    await checkFile();
    await sees(page, '490 contracts ready with 1960 obligations. 10 contracts need fixing.');
    const shown = await page.$$eval('main .upload-rows tbody tr', (xs) => xs.length);
    say(shown === 500, `the preview of 500 contracts shows ${shown} rows`);
    await audit('Upload contracts, a preview of 500 contracts');
  }

  // --- Keyboard only, from choosing the file to saving ---------------------------------------------------------------------------
  await db.query('update user_preferences set prefs = $2 where user_id = $1', [people.handler, JSON.stringify({ theme: 'light' })]);
  /** Tabs on until focus is on the control with these words, which must show it. */
  const tabTo = async (wanted) => {
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press('Tab');
      const at = await page.evaluate(() => {
        const e = document.activeElement;
        return { words: e.matches('input[type=file]') ? 'Contracts file' : e.innerText.replace(/\s+/g, ' ').trim(), outline: getComputedStyle(e).outlineStyle };
      });
      if (at.words !== wanted) continue;
      say(at.outline !== 'none', `focus on "${wanted}" does not show`);
      return;
    }
    throw new Error(`walkthrough: Tab does not reach "${wanted}" on ${await hashOf(page)}`);
  };
  for (const [label, width] of [['narrow', 375], ['wide', 1200]]) {
    const file = `keyboard-${label}.xlsx`;
    const path = await makeFile(file, [contract(`Keyboard only (${label})`, running)]);
    await page.setViewport({ width, height: 800 });
    await open(page, '#/contracts/upload');
    await tabTo('Contracts file');
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 8000 }), page.keyboard.press('Enter')]);
    await chooser.accept([path]);
    await wait(200);
    await tabTo('Check the file');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#upload-preview', { timeout: 30_000 });
    await wait(300);
    say((await focusedWords()) === file, `after the check by keyboard focus is on "${await focusedWords()}"`);
    await check(`${label}: Upload contracts by keyboard, checked`, page);
    await tabTo('Save the 1 ready contract');
    await page.keyboard.press('Enter');
    await sees(page, '1 contract saved, C-');
    await settle(page);
    say((await focusedWords()).includes('1 contract saved, C-'), `after saving by keyboard focus is on "${await focusedWords()}"`);
    await check(`${label}: Upload contracts by keyboard, saved`, page);
    await tabTo('Show these contracts');
    await page.keyboard.press('Enter');
    await sees(page, `Keyboard only (${label})`);
  }
  rmSync(folder, { recursive: true, force: true });
  await close();
}
