// Supported-browsers smoke run (10b spec 14.1): the same journey in every browser and size, each step asserting what is on
// screen, that the browser logged no console error and got no 4xx or 5xx reply, and that the page does not scroll sideways, with a
// screenshot. See README.md. It signs in with a code read from
// the API log, so the API must run with LOG_SIGN_IN_CODES=true on a scratch database seeded by `npm run load-test -- --seed`.
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { REVIEW_NOTE, REVIEW_NOTE_PROJECT, createReviewRun } from './review-run.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const current = require('playwright');

const base = (process.env.KAINOW_URL ?? 'http://localhost:3312').replace(/\/$/, '');
const EMAIL = process.env.KAINOW_EMAIL ?? 'load-001@example.org';
const API_LOG = process.env.KAINOW_API_LOG ?? join(here, 'api.log');
const WANTED = (process.env.BROWSERS ?? 'chrome,msedge,firefox,webkit,chrome-previous,msedge-previous,firefox-previous').split(',').map((b) => b.trim()).filter(Boolean);
// The seeded load-test organisation: the Administrator is the Project Manager of Load Project 01 and the Owner of Load Project 06.
const WORK_PROJECT = process.env.KAINOW_PROJECT ?? 'Load Project 01';
// Comma list; the first with a decision waiting is used. The Administrator is the Owner of each (the seed's Owners review proposals).
const REVIEW_PROJECTS = (process.env.KAINOW_REVIEW_PROJECTS ?? 'Load Project 06,Load Project 16,Load Project 26,Load Project 36').split(',').map((p) => p.trim());
// Optional: the test installation's database, to insert a finished AI run for the review screen (review-run.mjs).
const DATABASE_URL = process.env.DATABASE_URL;
const STEP_TIMEOUT = 15_000;
// The API runs with KAINOW_DEV_OIDC_ISSUER (tests/fake-oidc-serve.mjs): the run sets up Microsoft (the organisation's tenant)
// and Google sign-in with dummy client IDs, allows external partners, and adds the external-partner steps.
const FAKE_PROVIDER = Boolean(process.env.KAINOW_FAKE_PROVIDER);
const WORKER_LOG = process.env.KAINOW_WORKER_LOG;
const ORG_TENANT = '11111111-2222-3333-4444-555555555555';
const RESEND_GAP_MS = 61_000; // the API sends at most one code a minute per person

const SIZES = {
  desktop: { label: 'desktop 1280×800', viewport: { width: 1280, height: 800 } },
  phone: { label: 'phone 390×844', viewport: { width: 390, height: 844 } },
  tablet: { label: 'tablet 820×1180', viewport: { width: 820, height: 1180 } },
};

/** Every browser the run knows: how to launch it, its label and its sizes (tablet only in Chrome and WebKit). */
const BROWSERS = {
  chrome: { label: 'Chrome (installed)', sizes: ['desktop', 'phone', 'tablet'], launch: () => current.chromium.launch({ channel: 'chrome' }) },
  msedge: { label: 'Edge (installed)', sizes: ['desktop', 'phone'], launch: () => current.chromium.launch({ channel: 'msedge' }) },
  firefox: { label: `Firefox (Playwright ${require('playwright/package.json').version} build)`, sizes: ['desktop', 'phone'], launch: () => current.firefox.launch() },
  webkit: { label: 'WebKit engine, not Safari', sizes: ['desktop', 'phone', 'tablet'], launch: () => current.webkit.launch() },
  'firefox-previous': {
    label: `Firefox (previous Playwright release, ${require('playwright-previous/package.json').version})`,
    sizes: ['desktop', 'phone'],
    launch: () => require('playwright-previous').firefox.launch(),
  },
  'chrome-previous': {
    label: 'Chrome previous major',
    sizes: ['desktop', 'phone'],
    launch: () => {
      if (!process.env.CHROME_PREVIOUS) throw new NotObtainable('no previous Chrome is installed on this PC (set CHROME_PREVIOUS to its chrome.exe; Beta or Dev is not a previous version)');
      return current.chromium.launch({ executablePath: process.env.CHROME_PREVIOUS });
    },
  },
  'msedge-previous': {
    label: 'Edge previous major',
    sizes: ['desktop', 'phone'],
    launch: () => {
      if (!process.env.MSEDGE_PREVIOUS) throw new NotObtainable('no previous Edge is installed on this PC (set MSEDGE_PREVIOUS to its msedge.exe; Beta or Dev is not a previous version)');
      return current.chromium.launch({ executablePath: process.env.MSEDGE_PREVIOUS });
    },
  },
};
class NotObtainable extends Error {}
/** A step that cannot be checked in this setup (recorded as "not checked", not as a failure). */
class NotChecked extends Error {}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactly = (s) => new RegExp('^' + escape(s) + '$');
const codes = () => [...readFileSync(API_LOG, 'utf8').matchAll(new RegExp(escape(EMAIL) + ': (\\d{6})', 'g'))].map((m) => m[1]);
let lastCodeRequest = 0;

async function newCode(page, seenBefore) {
  for (let i = 0; i < 20; i++) {
    const all = codes();
    if (all.length > seenBefore) return all[all.length - 1];
    await wait(250);
  }
  return null;
}

/** The journey: each step does something a person does and then checks what should be on screen. */
const STEPS = [
  ['Sign-in page', async (page) => {
    await page.goto(`${base}/`);
    await page.getByText('Sign in to Kainow').waitFor();
    // With Microsoft and Google set up (KAINOW_FAKE_PROVIDER), they come first and the emailed code is the third choice.
    if (FAKE_PROVIDER) {
      await page.getByRole('link', { name: 'Sign in with Microsoft' }).waitFor();
      await page.getByRole('link', { name: 'Sign in with Google' }).waitFor();
      await page.getByRole('button', { name: 'Sign in with an emailed code' }).click();
    }
    await page.getByLabel('Work email').waitFor();
  }],
  ['Sign in with a code', async (page) => {
    const pause = lastCodeRequest + RESEND_GAP_MS - Date.now();
    if (pause > 0) await wait(pause);
    let before = codes().length;
    await page.getByLabel('Work email').fill(EMAIL);
    await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
    lastCodeRequest = Date.now();
    await page.getByText('a 6-digit code is on its way').waitFor();
    let code = await newCode(page, before);
    if (!code) {
      // A code asked for in the last minute (outside this run) silences a new one: wait the gap and ask again.
      await page.getByRole('button', { name: 'Use a different email' }).click();
      await wait(RESEND_GAP_MS);
      before = codes().length;
      await page.getByLabel('Work email').fill(EMAIL);
      await page.getByRole('button', { name: 'Email me a sign-in code' }).click();
      lastCodeRequest = Date.now();
      code = await newCode(page, before);
      if (!code) throw new Error(`no sign-in code for ${EMAIL} appeared in ${API_LOG}`);
    }
    await page.getByLabel('Sign-in code').fill(code);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    // Home: its heading is a greeting ("Good morning, Load"), and the side menu marks Home as the current page.
    await page.getByRole('heading', { name: /^Good (morning|afternoon|evening)/, level: 1 }).waitFor();
  }],
  ['Projects', async (page) => {
    await menuLink(page, 'Projects');
    await page.getByRole('heading', { name: 'Projects', level: 1 }).waitFor();
    await page.locator('main').getByRole('link', { name: new RegExp('^' + escape(WORK_PROJECT)) }).first().waitFor();
  }],
  ['Open a project', async (page) => {
    await page.locator('main').getByRole('link', { name: new RegExp('^' + escape(WORK_PROJECT)) }).first().click();
    await page.getByRole('heading', { name: WORK_PROJECT, level: 1 }).waitFor();
    await page.getByRole('heading', { name: 'About', level: 2 }).waitFor();
  }],
  ['Work tab', async (page) => {
    await projectTab(page, 'Work');
    await page.getByRole('heading', { name: 'Tasks', level: 2, exact: true }).waitFor();
    // The board by status (D142); an earlier run may have left the person's view on the list or by assignee.
    await chooseView(page, 'View', 'board');
    await chooseView(page, 'Columns', 'status');
    await page.getByRole('group', { name: 'Tasks by status' }).waitFor();
    await page.locator('main .task-box:visible').first().waitFor();
  }],
  ['Work board by assignee', async (page) => {
    await chooseView(page, 'Columns', 'assignee');
    await page.getByRole('group', { name: 'Tasks by assignee' }).locator('.task-box:visible').first().waitFor();
    await notSideways(page);
    await chooseView(page, 'Columns', 'status');
    await page.getByRole('group', { name: 'Tasks by status' }).waitFor();
  }],
  ['Completed folded, then unfolded', async (page) => {
    // Below 700 px one column shows at a time, chosen in its Column list.
    const picker = page.locator('main .board-picker select');
    if (await picker.isVisible()) await picker.selectOption('completed');
    const fold = page.locator('main [data-column="completed"] .board-fold');
    if ((await fold.getAttribute('aria-expanded')) !== 'false') throw new Error('Completed does not start folded');
    await fold.click();
    await page.locator('main [data-column="completed"] .board-fold[aria-expanded="true"]').waitFor();
    await page.locator('main [data-column="completed"] .board-body').waitFor();
  }],
  ['Open a box in the side panel and close it', async (page) => {
    const picker = page.locator('main .board-picker select');
    if (await picker.isVisible()) {
      // The first open column with boxes: its option reads "Not started (3)".
      const key = await picker.evaluate((s) => [...s.options].find((o) => o.value !== 'completed' && !/\(0\)$/.test(o.textContent))?.value);
      if (!key) throw new Error('the board has no open column with a box');
      await picker.selectOption(key);
    }
    const box = page.locator('main .task-box-title button:visible').first();
    const title = (await box.textContent()).trim();
    await box.click();
    const panel = page.locator('main section.task-panel');
    await panel.getByRole('heading', { name: title, level: 3, exact: true }).waitFor();
    await panel.getByRole('link', { name: /^Open full page/ }).waitFor();
    await panel.getByRole('heading', { name: 'Actions', level: 4 }).or(panel.getByRole('heading', { name: 'Status and dates', level: 4 })).first().waitFor();
    await notSideways(page);
    await panel.getByRole('button', { name: /^Close/ }).click();
    await panel.waitFor({ state: 'detached' });
    // Focus goes back to the box.
    const back = await page.evaluate(() => document.activeElement?.closest('.task-box-title')?.textContent.trim() ?? '');
    if (back !== title) throw new Error(`after Close, focus is not on the box "${title}" (it is on "${back}")`);
  }],
  ['Save a task progress change from the Work list', async (page) => {
    await chooseView(page, 'View', 'list');
    // A task the signed-in person may act on: block an In progress one with a reason, or (when none is left) unblock a
    // Blocked one with how it was resolved. Either is a saved progress change. Tasks are rows of the Tasks table.
    const rows = page.getByRole('table', { name: /^Tasks/ }).locator('tbody tr');
    await rows.first().waitFor();
    const withButton = (label) => rows.filter({ has: page.getByRole('button', { name: label, exact: true }) });
    const [action, prompt, note, after] = (await withButton('Block').count()) > 0
      ? ['Block', 'Why is it blocked?', 'Waiting for the browser smoke run', 'Blocked']
      : ['Unblock', 'How was it resolved?', 'Resolved during the browser smoke run', 'In progress'];
    const id = await withButton(action).first().getAttribute('id');
    const task = page.locator(`tr[id="${id}"]`);
    await task.scrollIntoViewIfNeeded();
    await task.getByRole('button', { name: action, exact: true }).click();
    await task.getByLabel(prompt).fill(note);
    await task.getByRole('form', { name: `${action} task` }).getByRole('button', { name: action, exact: true }).click();
    await page.getByRole('status').filter({ hasText: action === 'Block' ? 'Task marked blocked.' : 'Task unblocked: back in progress.' }).waitFor();
    await task.getByText(after, { exact: true }).first().waitFor();
  }],
  ['Follow a task link to its page', async (page) => {
    // The first task of the Work list: its title opens the task page, inside the project with the Work tab open (D133).
    const link = page.getByRole('table', { name: /^Tasks/ }).locator('tbody a[href*="/tasks/"]').first();
    const title = (await link.textContent()).trim();
    await link.click();
    // The task's title is the page's heading; its facts panel says what its status means (spec 7.3).
    await page.getByRole('heading', { name: title, level: 1, exact: true }).waitFor();
    // Its Description: a heading, or, when there is none (U14), one line that folds the empty parts together.
    await page.getByRole('heading', { name: 'Description', level: 2 }).or(page.getByText(/^No description(, source)?( or (source|subtasks))? yet\./)).first().waitFor();
    await page.getByRole('complementary', { name: 'Task details' }).getByText(/^(Not started: nobody|In progress: the work|Blocked: the work|Completed: the work|Cancelled: the work)/).waitFor();
    // One breadcrumb: Projects › the project › Work.
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Work', exact: true }).click();
    await page.getByRole('heading', { name: 'Tasks', level: 2, exact: true }).waitFor();
    await chooseView(page, 'View', 'board');
    await page.getByRole('group', { name: 'Tasks by status' }).waitFor();
  }],
  ['Post a discussion comment', async (page, run) => {
    await projectTab(page, 'Discussion');
    await page.getByRole('heading', { name: 'Discussion', level: 2 }).waitFor();
    await page.locator('main a[href*="/threads/"]').first().click();
    const text = `Smoke run comment, ${run.browser} at ${run.size}, ${new Date().toISOString()}`;
    await page.getByLabel('Write a message').fill(text);
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    await page.getByRole('region', { name: 'Messages' }).getByText(text).waitFor();
  }],
  ['Open a note', async (page) => {
    // A thread is its own page (outside the project's tabs), so go back to the project first.
    await openProject(page, WORK_PROJECT);
    await projectTab(page, 'Notes');
    const note = page.locator('main a[href^="#/notes/"]').first();
    const name = (await note.locator('strong').first().textContent()).trim();
    await note.click();
    await page.getByRole('heading', { name, level: 1 }).waitFor();
  }],
  ['Review screen with a proposal', async (page, run) => {
    // The AI review screen (#/runs/:id, inside the project) needs a finished run; with DATABASE_URL the run inserts one
    // (review-run.mjs) on "Meeting notes 6.1" in Load Project 06, where the Administrator is the Owner.
    if (!DATABASE_URL) throw new NotChecked('DATABASE_URL not set, so no AI run to review');
    const { runId, decisions } = await createReviewRun(DATABASE_URL, 1);
    run.decision = decisions[0];
    await openProject(page, REVIEW_NOTE_PROJECT);
    await projectTab(page, 'Notes');
    await page.locator('main a[href^="#/notes/"]').filter({ has: page.locator('strong', { hasText: exactly(REVIEW_NOTE) }) }).first().click();
    await page.getByRole('heading', { name: REVIEW_NOTE, level: 1 }).waitFor();
    await page.locator(`a[href="#/runs/${runId}"]`).click();
    await page.getByRole('heading', { name: 'Review proposals' }).waitFor();
    const card = reviewCard(page, run.decision);
    await card.getByRole('button', { name: 'Authorise', exact: true }).waitFor();
    // Below 900 px the notes open in their own view from each proposal ("Show in the notes"), with a way back.
    const showNotes = card.getByRole('button', { name: /^Show in the notes/ });
    if (await showNotes.isVisible()) {
      await showNotes.click();
      await page.getByRole('region', { name: 'Source text' }).waitFor();
      await page.getByRole('button', { name: /^Back to proposal/ }).click();
      await card.getByRole('button', { name: 'Authorise', exact: true }).waitFor();
    } else {
      await page.getByRole('region', { name: 'Source text' }).waitFor();
    }
  }],
  ['Approve a proposal', async (page, run) => {
    if (!run.decision) throw new NotChecked('the review screen step was not checked');
    const card = reviewCard(page, run.decision);
    await card.scrollIntoViewIfNeeded();
    await card.getByRole('button', { name: 'Authorise', exact: true }).click();
    await page.getByRole('form', { name: 'Authorise this proposal' }).getByRole('button', { name: 'Authorise', exact: true }).click();
    // The link opens the record it became: a decision's row in Work (D136).
    await card.getByRole('link', { name: /^Authorised: open the decision/ }).click();
    await page.locator('tr[id^="item-"]').filter({ hasText: run.decision }).first().waitFor();
  }],
  ["Authorise a person's proposal", async (page) => {
    // People's proposals (the project's Proposals tab › Proposals from people). Each journey authorises one decision; when
    // a project has none left waiting, the next project in the list is used.
    let item = null;
    for (const project of REVIEW_PROJECTS) {
      await openProject(page, project);
      await projectTab(page, 'Proposals');
      await page.getByRole('heading', { name: 'Proposals from people', level: 2 }).waitFor();
      await page.locator('section[aria-labelledby="human-proposals-heading"] tbody tr').first().waitFor();
      if ((await pendingDecision(page).count()) > 0) {
        item = pendingDecision(page);
        break;
      }
    }
    if (!item) throw new Error(`no decision proposal is waiting in ${REVIEW_PROJECTS.join(', ')}`);
    const text = (await item.locator('strong').first().textContent()).trim();
    await item.scrollIntoViewIfNeeded();
    // The row's Authorise names the proposal ("Authorise “…”"); the form opens below the table.
    await item.getByRole('button', { name: /^Authorise “/ }).click();
    await page.getByRole('form', { name: 'Authorise this proposal' }).getByRole('button', { name: 'Authorise', exact: true }).click();
    await page.getByText('Authorised: it is now on the Work tab.').waitFor();
    // Authorised ones fold under "Already authorised or rejected (N)" (audit M6); the link to the decision sits in the
    // row's "⋯" list (More for <proposal>).
    const folded = page.locator('section[aria-labelledby="human-proposals-heading"] details.decided-proposals');
    if (!(await folded.evaluate((d) => d.open))) await folded.locator('summary').click();
    const row = page.locator('section[aria-labelledby="human-proposals-heading"] tbody tr').filter({ has: page.locator('strong', { hasText: exactly(text) }) });
    await row.getByRole('button', { name: `More for ${text}`, exact: true }).click();
    await row.getByRole('link', { name: /^authorised: open the decision/ }).waitFor();
  }],
  ['Home dashboard: tiles, charts and lists', async (page) => {
    // Home (11a.5): a band of tiles, a band of charts and a band of lists, each under a heading for screen readers.
    await menuLink(page, 'Home');
    await page.getByRole('heading', { name: /^Good (morning|afternoon|evening)/, level: 1 }).waitFor();
    await page.getByRole('region', { name: 'Your figures' }).locator('a.stat-tile').first().waitFor();
    // A chart, then the same numbers as a table, and back.
    const chart = page.getByRole('region', { name: 'Charts' }).locator('.chart').first();
    await chart.waitFor();
    const toggle = chart.getByRole('button', { name: 'Show as a table' });
    await toggle.click();
    await chart.locator('table').waitFor();
    await notSideways(page);
    await toggle.click();
    await chart.locator('table').waitFor({ state: 'detached' });
    // The Needs you list, with its "All n ›" link to the full page.
    const lists = page.getByRole('region', { name: 'Lists' });
    await lists.getByRole('heading', { name: 'Needs you', level: 3, exact: true }).waitFor();
    await lists.getByRole('link', { name: /^All \d+ items that need you/ }).waitFor();
  }],
  ['Needs you page as a board and by project', async (page) => {
    // Home's Needs you "All n ›" opens #/needs-you: the whole queue, as a board (D142) or by project (D141).
    await page.getByRole('region', { name: 'Lists' }).getByRole('link', { name: /^All \d+ items that need you/ }).click();
    await page.getByRole('heading', { name: 'Needs you', level: 1 }).waitFor();
    await chooseView(page, 'View', 'board');
    await page.getByRole('group', { name: 'Needs you' }).locator('.task-box:visible').first().waitFor();
    if ((await page.locator('main .project-group').count()) > 0) throw new Error('Needs you as a board also shows project groups');
    await notSideways(page);
    await chooseView(page, 'View', 'project');
    await page.locator('main .project-group').first().waitFor();
    if ((await page.locator('main .board, main .task-box').count()) > 0) throw new Error('Needs you by project still shows a board');
    await notSideways(page);
    await chooseView(page, 'View', 'board');
    await page.locator('main .board').first().waitFor();
  }],
  ["Open a tile's list", async (page) => {
    // "My overdue tasks" opens My tasks with only the overdue ones, and says so ("Showing: overdue").
    await menuLink(page, 'Home');
    await page.getByRole('region', { name: 'Your figures' }).locator('a.stat-tile').filter({ hasText: 'My overdue tasks' }).click();
    await page.getByRole('heading', { name: 'My tasks', level: 1 }).waitFor();
    await page.locator('main .chip').filter({ hasText: 'Showing: overdue' }).waitFor();
    const at = await page.evaluate(() => location.hash);
    if (at !== '#/my-tasks?show=overdue') throw new Error(`the tile opened ${at}`);
  }],
  ['Arrange Home', async (page) => {
    // Arrange my page (11a.5 spec 8): remove a tile, add it back, move one by keyboard; the order is kept after a reload;
    // Put back the default restores the starting page.
    const saved = () => page.waitForResponse((r) => r.url().endsWith('/me/preferences') && r.request().method() === 'PUT' && r.ok());
    const figures = page.getByRole('region', { name: 'Your figures' });
    // Read through a CSS scope: in Firefox 159 (Playwright 1.65.1) reading several elements under a role locator
    // (evaluateAll, allTextContents) crashes the page; clicks and waits under it are fine.
    const band = page.locator('main section[aria-labelledby="home-figures"]');
    const shownTiles = () => band.locator('.stat-label').evaluateAll((xs) => xs.map((x) => x.textContent.trim()));
    const arrangedTiles = () => band.locator('.arrange-item').evaluateAll((xs) => xs.map((x) => x.getAttribute('aria-label')));
    await menuLink(page, 'Home');
    await figures.locator('a.stat-tile').first().waitFor();
    const start = await shownTiles();
    await page.getByRole('button', { name: 'Arrange my page' }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).waitFor();
    const tile = 'My overdue tasks';
    // Remove it: it leaves the band and is offered in the tray.
    let save = saved();
    await figures.getByRole('button', { name: `Remove ${tile}`, exact: true }).click();
    await save;
    await figures.getByRole('group', { name: tile, exact: true }).waitFor({ state: 'detached' });
    // Add it back: it comes at the end of its band.
    save = saved();
    await page.getByRole('region', { name: 'Add to your page' }).getByRole('button', { name: `Add ${tile}`, exact: true }).click();
    await save;
    await figures.getByRole('group', { name: tile, exact: true }).waitFor();
    const added = await arrangedTiles();
    if (added[added.length - 1] !== tile) throw new Error(`${tile} was not added at the end: ${added.join(', ')}`);
    // Move the first tile one place later by keyboard: Space picks it up, ArrowRight moves it, Space drops it.
    await figures.locator('.arrange-handle').first().focus();
    save = saved();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Space');
    await save;
    const arranged = await arrangedTiles();
    if (arranged[1] !== added[0] || arranged[0] !== added[1]) throw new Error(`the keyboard did not move ${added[0]}: ${arranged.join(', ')}`);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    // A reload keeps the arrangement.
    await page.reload();
    await figures.locator('a.stat-tile').first().waitFor();
    const kept = await shownTiles();
    if (kept.join('|') !== arranged.join('|')) throw new Error(`after a reload Home shows ${kept.join(', ')}, not ${arranged.join(', ')}`);
    // Put back the default, after its question.
    await page.getByRole('button', { name: 'Arrange my page' }).click();
    page.once('dialog', (d) => d.accept());
    save = saved();
    await page.getByRole('button', { name: 'Put back the default' }).click();
    await save;
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.reload();
    await figures.locator('a.stat-tile').first().waitFor();
    const back = await shownTiles();
    if (back.join('|') !== start.join('|')) throw new Error(`Put back the default shows ${back.join(', ')}, not ${start.join(', ')}`);
  }],
  ['My tasks: board, by project and by due date', async (page) => {
    await menuLink(page, 'My tasks');
    await page.getByRole('heading', { name: 'My tasks', level: 1 }).waitFor();
    for (const [view, shows] of [['board', 'main .board .task-box:visible'], ['project', 'main .project-group'], ['due', 'main table']]) {
      await chooseView(page, 'View', view);
      await page.locator(shows).first().waitFor();
      await notSideways(page);
    }
    await chooseView(page, 'View', 'board');
  }],
  ['My profile', async (page) => {
    await openPersonMenu(page);
    await page.getByRole('link', { name: 'My profile' }).click();
    await page.getByRole('heading', { name: 'My profile', level: 1 }).waitFor();
    await page.getByRole('table', { name: 'Projects and roles' }).getByRole('link', { name: WORK_PROJECT, exact: true }).first().waitFor();
    await page.getByRole('table', { name: 'Past roles' }).or(page.getByText('No past roles.')).first().waitFor();
  }],
  ['Each tab style', async (page) => {
    // Chosen on My profile, then looked at on a project: the open tab is marked, and every tab is inside the page (D135).
    for (const [label, style] of [['Grey dividers', 'grey'], ['Tinted dividers', 'tinted'], ['Boxes', 'boxes']]) {
      await openPersonMenu(page);
      await page.getByRole('link', { name: 'My profile' }).click();
      const saved = page.waitForResponse((r) => r.url().endsWith('/me/preferences') && r.request().method() === 'PUT');
      const choice = page.getByRole('group', { name: 'Tab style' }).getByRole('radio', { name: new RegExp('^' + label) });
      // Boxes, the default, may already be the choice of the person (then nothing is saved).
      if (await choice.isChecked()) saved.catch(() => undefined);
      else {
        await choice.check();
        await saved;
      }
      await openProject(page, WORK_PROJECT);
      await page.locator(`html[data-tabs="${style}"] nav.binder-tabs a[aria-current="page"]`).filter({ hasText: 'Overview' }).waitFor();
      await notSideways(page);
      await projectTab(page, 'Work');
      await page.locator('nav.binder-tabs a[aria-current="page"]').filter({ hasText: 'Work' }).waitFor();
      await page.getByRole('heading', { name: 'Tasks', level: 2, exact: true }).waitFor();
    }
  }],
  ['Dark, dark side menu and compact spacing', async (page) => {
    // Chosen on My profile (D143), looked at on Home and the Work board, then put back to Light, light menu and comfortable.
    const choose = async (legend, label) => {
      const radio = page.getByRole('group', { name: legend }).getByRole('radio', { name: label, exact: true });
      if (await radio.isChecked()) return;
      const saved = page.waitForResponse((r) => r.url().endsWith('/me/preferences') && r.request().method() === 'PUT');
      await radio.check();
      await saved;
    };
    const profile = async () => {
      await openPersonMenu(page);
      await page.getByRole('link', { name: 'My profile' }).click();
      await page.getByRole('heading', { name: 'My profile', level: 1 }).waitFor();
    };
    await profile();
    await choose('Light or dark', 'Dark');
    await choose('Side menu', 'Dark, in the scheme colour');
    await choose('Spacing', 'Compact');
    await page.locator('html[data-theme="dark"][data-menu="dark"][data-density="compact"]').waitFor({ state: 'attached' });
    await menuLink(page, 'Home');
    await page.getByRole('region', { name: 'Lists' }).getByRole('heading', { name: 'Needs you', level: 3, exact: true }).waitFor();
    await notSideways(page);
    await openProject(page, WORK_PROJECT);
    await projectTab(page, 'Work');
    await page.getByRole('group', { name: 'Tasks by status' }).locator('.task-box:visible').first().waitFor();
    await notSideways(page);
    await profile();
    await choose('Light or dark', 'Light');
    await choose('Side menu', 'Light');
    await choose('Spacing', 'Comfortable');
    await page.locator('html[data-theme="light"][data-menu="light"][data-density="comfortable"]').waitFor({ state: 'attached' });
  }],
  ['Project dashboard', async (page) => {
    await menuLink(page, 'Projects');
    await page.getByRole('heading', { name: 'Projects', level: 1 }).waitFor();
    await page.locator('main').getByRole('link', { name: new RegExp('^' + escape(WORK_PROJECT)) }).first().click();
    await page.getByRole('heading', { name: 'Figures', level: 2 }).waitFor();
    await page.locator('section[aria-labelledby="figures-heading"] a').first().waitFor();
  }],
  ['Analytics as Administrator', async (page) => {
    await menuLink(page, 'Analytics');
    await page.getByRole('heading', { name: 'Analytics', level: 1 }).waitFor();
    await page.getByRole('heading', { name: 'Saved views', level: 2 }).waitFor();
  }],
  ['Operations page', async (page) => {
    await menuLink(page, 'Operations');
    await page.getByRole('heading', { name: 'Operations', level: 1 }).waitFor();
    await page.getByRole('heading', { name: 'Backups', level: 3, exact: true }).waitFor();
  }],
  // Sub-projects (11a.3, D144): a parent made on screen, two sub-projects, a shared item authorised once that reaches both,
  // given its first assignee in one of them, and the parent's grid. The Owner role and the sub-projects' Members are added
  // in the database (no email is read), as review-run.mjs adds its run; the worker must run, since copies go through its queue.
  ['Create a parent project', async (page, run) => {
    if (!DATABASE_URL) throw new NotChecked('DATABASE_URL is not set, so the parent cannot be given its Owner');
    run.parentName = `Smoke parent ${run.browser} ${run.size} ${Date.now().toString(36)}`;
    await menuLink(page, 'Projects');
    await page.getByRole('heading', { name: 'Projects', level: 1 }).waitFor();
    await page.locator('main').getByRole('button', { name: 'New project', exact: true }).click();
    const form = page.getByRole('region', { name: 'New project' });
    await form.getByLabel('Name', { exact: true }).fill(run.parentName);
    await form.getByLabel('Purpose').fill('The same checklist in every programme of Example Organisation.');
    await form.getByLabel('Owning department').selectOption({ index: 1 });
    await form.getByLabel('Parent of sub-projects').check();
    await form.getByRole('button', { name: 'Create project' }).click();
    await page.getByRole('heading', { name: run.parentName, level: 1 }).waitFor();
    run.parentId = page.url().match(/#\/projects\/([0-9a-f-]{36})/)[1];
    // The creator is its Project Manager; the Administrator is also its Owner, so it may authorise its shared items.
    await sql("INSERT INTO memberships (id, project_id, user_id, role, starts_on) SELECT $1, $2, id, 'owner', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date - 1 FROM users WHERE email = $3", [randomUUID(), run.parentId, EMAIL]);
    // The page's own reads finish first: WebKit reports a read cut short by the reload as a page error ("… due to access
    // control checks"), which is the reload's doing, not Kainow's. (A hash change is no navigation, so "networkidle" does
    // not wait for them: the page is waited on until nothing says Loading, then a moment more.)
    await page.waitForFunction(() => !document.querySelector('main .loading'));
    await wait(1500);
    await page.reload();
    await page.getByRole('heading', { name: run.parentName, level: 1 }).waitFor();
    await moveTo(page, 'Move to Planned');
    await moveTo(page, 'Make Active');
  }],
  ['Add two sub-projects', async (page, run) => {
    await projectTab(page, 'Sub-projects');
    run.subs = [];
    for (const [name, member] of [['Programme A', 'load-150@example.org'], ['Programme B', 'load-151@example.org']]) {
      await page.locator('main').getByRole('button', { name: 'New sub-project', exact: true }).click();
      const form = page.getByRole('region', { name: 'New sub-project' });
      // The Name label also holds its hint, so the field's name starts with "Name".
      await form.getByRole('textbox', { name: /^Name/ }).fill(name);
      await form.getByRole('button', { name: 'Create sub-project' }).click();
      await page.getByText(`"${name}" was created as a Draft.`).waitFor();
      const id = (await sql('SELECT id FROM projects WHERE parent_id = $1 AND name = $2', [run.parentId, name]))[0].id;
      await sql("INSERT INTO memberships (id, project_id, user_id, role, starts_on) SELECT $1, $2, id, 'member', (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date - 1 FROM users WHERE email = $3", [randomUUID(), id, member]);
      run.subs.push({ id, name, member });
    }
    await page.locator('main table').getByRole('link', { name: 'Programme B', exact: true }).waitFor();
    // Each is started on its own Overview: Planned gives it the parent's shared items.
    for (const s of run.subs) {
      await page.goto(`${base}/#/projects/${s.id}`);
      await page.getByRole('heading', { name: s.name, level: 1 }).waitFor();
      await page.getByText(run.parentName).first().waitFor();
      await moveTo(page, 'Move to Planned');
      await moveTo(page, 'Make Active');
    }
  }],
  ['Authorise a shared item', async (page, run) => {
    run.item = 'Submit the self-assessment report';
    await page.goto(`${base}/#/projects/${run.parentId}/shared-items`);
    await page.getByRole('heading', { name: 'Shared items', level: 2 }).waitFor();
    await page.locator('main').getByRole('button', { name: 'Propose a shared item', exact: true }).click();
    const form = page.getByRole('region', { name: 'Propose a shared item' });
    await form.getByLabel('What is to be done').fill(run.item);
    await form.getByRole('button', { name: 'Propose', exact: true }).click();
    await page.getByText('Proposed. The Owner or a Sponsor authorises it here.').waitFor();
    await page.locator('main').getByRole('button', { name: `Authorise ${run.item}` }).click();
    const authorise = page.getByRole('form', { name: `Authorise the shared item ${run.item}` });
    const due = new Date(Date.now() + 8 * 3600e3 + 14 * 86400e3).toISOString().slice(0, 10);
    // Since 11a.4 the form also has a Planned start, whose hint mentions the due date: the field whose label starts "Due date".
    await authorise.locator('label').filter({ hasText: /^\s*Due date/ }).locator('input').fill(due);
    await authorise.getByRole('button', { name: 'Authorise', exact: true }).click();
    await page.getByText('Authorised. It is being shared with every Planned and Active sub-project.').waitFor();
    // The worker makes the copies; the page shows how far it has got.
    for (let i = 0; i < 25; i++) {
      await page.reload();
      await page.getByRole('heading', { name: 'Shared items', level: 2 }).waitFor();
      // The heading comes before the list: wait for the list's words, not just count them.
      if (await page.getByText('Applied to 2 of 2 sub-projects').first().waitFor({ timeout: 3000 }).then(() => true, () => false)) return;
    }
    throw new Error('the shared item was not applied to both sub-projects within 90 s (is the worker running?)');
  }],
  ['See it in both sub-projects', async (page, run) => {
    for (const s of run.subs) {
      await page.goto(`${base}/#/projects/${s.id}/work`);
      await page.getByRole('heading', { name: 'Tasks', level: 2, exact: true }).waitFor();
      await page.locator('main').getByText(run.item).first().waitFor();
      s.copy = (await sql('SELECT t.id FROM tasks t JOIN shared_items i ON i.id = t.shared_item_id WHERE t.project_id = $1 AND i.title = $2', [s.id, run.item]))[0].id;
    }
  }],
  ['Assign it', async (page, run) => {
    const [a] = run.subs;
    await page.goto(`${base}/#/projects/${a.id}/tasks/${a.copy}`);
    await page.getByRole('heading', { name: run.item, level: 1 }).waitFor();
    await page.locator('main').getByText('Not assigned').first().waitFor();
    await page.locator('main').getByRole('button', { name: 'Assign', exact: true }).click();
    const form = page.getByRole('form', { name: `Assign ${run.item}` });
    const who = form.locator('label').filter({ hasText: /^\s*Assignee/ }).locator('select').first();
    const person = await who.locator('option').filter({ hasText: /Load Person 150/ }).first().getAttribute('value');
    await who.selectOption(person);
    await form.getByRole('button', { name: 'Assign', exact: true }).click();
    await page.getByText('Assigned. The history records who gave it its assignee.').waitFor();
    // The assignee shows in the task's facts panel.
    await page.getByRole('complementary', { name: 'Task details' }).getByText('Load Person 150', { exact: true }).waitFor();
  }],
  ['Open the grid', async (page, run) => {
    await page.goto(`${base}/#/projects/${run.parentId}`);
    await page.getByRole('heading', { name: run.parentName, level: 1 }).waitFor();
    await projectTab(page, 'Grid');
    await page.getByRole('heading', { name: 'Grid', level: 2 }).waitFor();
    const grid = page.locator('main table.parent-grid');
    await grid.getByRole('rowheader', { name: new RegExp('^' + escape(run.item)) }).waitFor();
    // Below 700 px one sub-project at a time, chosen from a list.
    const picker = page.locator('main .grid-picker select');
    if (await picker.isVisible()) {
      await picker.selectOption({ label: (await picker.locator('option').filter({ hasText: /^Programme B/ }).first().textContent()) });
      await grid.getByRole('columnheader', { name: /^Programme B/ }).waitFor();
    } else {
      for (const s of run.subs) await grid.getByRole('columnheader', { name: new RegExp('^' + escape(s.name)) }).waitFor();
    }
  }],
  // Sub-project 11a.4 (D145): the Gantt chart on the Timeline tab, on a project the Administrator is the Owner of (the seed's
  // overdue tasks are forecast to finish today, so Reschedule has lines to offer).
  ['Timeline shows the Gantt', async (page) => {
    await openProject(page, REVIEW_PROJECTS[0]);
    await projectTab(page, 'Timeline');
    await page.getByRole('heading', { name: 'Timeline', level: 2 }).waitFor();
    await chooseView(page, 'View', 'gantt');
    await page.getByRole('group', { name: /^Gantt chart/ }).waitFor();
    await page.locator('main .gantt-bar').first().waitFor();
    await page.locator('main .gantt-finish').waitFor();
  }],
  ['Timeline List, then back to the Gantt', async (page) => {
    await chooseView(page, 'View', 'list');
    await page.getByRole('table', { name: /Tasks by stage/ }).locator('tbody tr').first().waitFor();
    await notSideways(page);
    await chooseView(page, 'View', 'gantt');
    await page.locator('main .gantt-bar').first().waitFor();
  }],
  ['Open a bar in the side panel', async (page) => {
    // The first task row's bar (a stage row comes first and has no bar); it opens the task in the side panel.
    const line = page.locator('main .gantt-body .gantt-line').filter({ has: page.locator('.gantt-bar') }).first();
    const title = (await line.locator('.gantt-name').textContent()).replace(/^↳\s*/, '').trim();
    // A bar near the start of the window can sit under the sticky name column, which then takes the click: the bar's own
    // click is sent instead.
    const bar = line.locator('.gantt-bar');
    await bar.click({ timeout: 5000 }).catch(() => bar.dispatchEvent('click'));
    const panel = page.locator('main section.task-panel');
    await panel.getByRole('heading', { name: title, level: 3, exact: true }).waitFor();
    await notSideways(page);
    await panel.getByRole('button', { name: /^Close/ }).click();
    await panel.waitFor({ state: 'detached' });
  }],
  ['Send a Reschedule and approve it', async (page) => {
    const open = page.locator('main').getByRole('button', { name: /^Reschedule \(\d+\)$/ });
    if (!(await open.count())) throw new Error('no Reschedule button: no open task of the project is forecast away from its approved dates');
    await open.click();
    const form = page.getByRole('form', { name: 'Reschedule' });
    const boxes = form.locator('tbody input[type=checkbox]:not([disabled])');
    await boxes.first().waitFor();
    // One line only: each browser and size sends its own, so the next run still has lines to choose from.
    const n = await boxes.count();
    for (let i = n - 1; i > 0; i--) await boxes.nth(i).uncheck();
    await form.getByRole('button', { name: 'Send for approval' }).click();
    await page.getByRole('status').filter({ hasText: 'Sent for approval' }).waitFor();
    const batch = page.locator('main section.box').filter({ has: page.getByRole('heading', { name: 'Reschedule waiting for approval (1)', level: 3 }) }).first();
    await batch.waitFor();
    // Approve all names its count and asks first (D188).
    page.once('dialog', (d) => d.accept());
    await batch.getByRole('button', { name: /^Approve all/ }).first().click();
    await page.getByRole('status').filter({ hasText: 'applied' }).waitFor();
  }],
  // Uploading contracts (D185): the first journey turns the contract register On and lets the Administrator handle a category;
  // each one fills in the template it downloads, saves it, looks at the upload's contracts and undoes it.
  ['Upload contracts, then undo the upload', async (page, run) => {
    await letHandleContracts(page);
    await menuLink(page, 'Contracts');
    await page.getByRole('heading', { name: 'Contracts', level: 1 }).waitFor();
    await page.locator('main').getByRole('link', { name: 'Upload contracts', exact: true }).click();
    await page.getByRole('heading', { name: 'Upload contracts', level: 1 }).waitFor();
    const title = `Smoke licence ${run.browser} ${run.size} ${Date.now().toString(36)}`;
    const name = `${title}.xlsx`;
    await page.getByLabel('Contracts file').setInputFiles({ name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await contractsFile(page, title) });
    await page.getByRole('button', { name: 'Check the file', exact: true }).click();
    await page.getByRole('heading', { name, level: 2, exact: true }).waitFor();
    await page.getByText('1 contract is ready with 1 obligation.').waitFor();
    await notSideways(page);
    await page.getByRole('button', { name: 'Save the 1 ready contract', exact: true }).click();
    await page.getByText(/^1 contract saved, C-\d+\.$/).waitFor();
    await page.getByRole('link', { name: 'Show these contracts', exact: true }).click();
    await page.getByText('Showing one upload.').waitFor();
    await page.locator('main table').getByRole('link', { name: new RegExp('^' + escape(title)) }).waitFor();
    await notSideways(page);
    await page.goto(`${base}/#/contracts/upload`);
    await page.getByRole('button', { name: new RegExp('^Undo the upload of ' + escape(name)) }).click();
    const form = page.getByRole('form', { name: `Undo the upload of ${name}` });
    await form.getByLabel('Reason').fill('Browser smoke run');
    await form.getByRole('button', { name: 'Undo this upload', exact: true }).click();
    await page.getByText('Upload undone. 1 contract is now Withdrawn.').waitFor();
  }],
  // External partners and sign-in with Microsoft or Google (D147 to D151), through the fake OpenID provider: the Administrator
  // signs in with Microsoft, invites an outside address (the form says it is outside and offers Member only), and the outside
  // member accepts through Google and sees their project and nothing else.
  ['Sign in with Microsoft through the fake provider', async (page) => {
    if (!FAKE_PROVIDER) throw new NotChecked('KAINOW_FAKE_PROVIDER is not set (the API is not running with the fake OpenID provider)');
    await signOut(page);
    await paceProvider();
    await page.getByRole('link', { name: 'Sign in with Microsoft' }).click();
    await approveAtFakeProvider(page, [`${EMAIL.split('@')[0]}-oid`, EMAIL, ORG_TENANT, 'pwd,mfa', ''].join('|'));
    await page.getByRole('heading', { name: /^Good (morning|afternoon|evening)/, level: 1 }).waitFor();
  }],
  ['Invite an external partner', async (page, run) => {
    if (!FAKE_PROVIDER) throw new NotChecked('KAINOW_FAKE_PROVIDER is not set');
    run.outside = `smoke.${run.browser}.${run.size}.${Date.now().toString(36)}` + '@partnerco.example';
    await openProject(page, WORK_PROJECT);
    await projectTab(page, 'People');
    const form = page.getByRole('form', { name: 'Invite someone' });
    await form.getByLabel('Work email').fill(run.outside);
    await form.getByText('This person is outside your organisation.').waitFor();
    // Only the Member role is offered for an outside address.
    const roles = await form.getByLabel('Role').locator('option').allTextContents();
    if (roles.length !== 1 || roles[0] !== 'Member') throw new Error(`the roles offered for an outside address are ${JSON.stringify(roles)}`);
    await form.getByRole('button', { name: 'Send invitation' }).click();
    await page.getByRole('status').filter({ hasText: `Invitation sent to ${run.outside}` }).waitFor();
  }],
  ['Accept as the external partner', async (page, run) => {
    if (!FAKE_PROVIDER) throw new NotChecked('KAINOW_FAKE_PROVIDER is not set');
    const token = await invitationToken(run.outside);
    await signOut(page);
    await page.goto(`${base}/#/invitations/${token}`);
    await page.getByRole('heading', { name: 'Invitation', level: 1 }).waitFor();
    await paceProvider();
    await page.getByRole('link', { name: 'Sign in with Google' }).click();
    await approveAtFakeProvider(page, [`google-${run.outside}`, run.outside, '', 'pwd', 'true'].join('|'));
    await page.getByText('Waiting for your answer').waitFor();
    await page.getByRole('button', { name: 'Accept', exact: true }).click();
    await page.getByRole('heading', { name: WORK_PROJECT, level: 1 }).waitFor();
  }],
  ['The external partner sees only their project', async (page) => {
    if (!FAKE_PROVIDER) throw new NotChecked('KAINOW_FAKE_PROVIDER is not set');
    // The first-sign-in notice, once.
    await page.getByText('2-step verification').waitFor();
    await page.getByRole('button', { name: 'Got it' }).click();
    await page.locator('.second-check-notice').waitFor({ state: 'detached' });
    await menuLink(page, 'Projects');
    await page.getByRole('heading', { name: 'Projects', level: 1 }).waitFor();
    await page.locator('main').getByRole('link', { name: new RegExp('^' + escape(WORK_PROJECT)) }).first().waitFor();
    // Every project named on the page links to it: exactly one, theirs.
    const listed = await page.locator('main a').evaluateAll((links) => [...new Set(links.map((a) => a.getAttribute('href')).filter((h) => /^#\/projects\/[0-9a-f-]{36}$/.test(h ?? '')))]);
    if (listed.length !== 1) throw new Error(`the external partner's Projects links ${listed.length} projects, not 1`);
    if (await page.locator('main').getByRole('button', { name: 'New project' }).count()) throw new Error('an external partner is offered New project');
    // Below 900 px the side menu is closed behind its Menu button: its words are read all the same.
    const menu = await page.locator('nav.side-menu').textContent();
    if (/Organisation|Administration|Analytics|Settings|Leadership/.test(menu)) throw new Error(`the external partner's side menu offers more than their work: ${menu}`);
    await openProject(page, WORK_PROJECT);
    await projectTab(page, 'Work');
    await page.getByRole('heading', { name: 'Tasks', level: 2, exact: true }).waitFor();
  }],
  ['Sign out', async (page) => {
    await signOut(page);
  }],
];

const CONTRACT_CATEGORY = 'Smoke contracts';
/** The contract register On, and the signed-in Administrator a handler of one category; nothing when an earlier journey did it. */
async function letHandleContracts(page) {
  const changed = await page.evaluate(async (category) => {
    const me = await (await fetch('/auth/me')).json();
    const call = async (method, path, body) => {
      const r = await fetch(`/admin/contracts${path}`, { method, headers: { 'content-type': 'application/json', 'x-csrf-token': me.csrfToken }, body: body && JSON.stringify({ ...body, reason: 'Browser smoke run' }) });
      const answer = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`${method} /admin/contracts${path} answered ${r.status} ${JSON.stringify(answer)}`);
      return answer;
    };
    // Turning it On twice is refused, and so is reading the categories while it is Off.
    if (!(await call('GET', '/settings')).settings.enabled) await call('PUT', '/settings', { settings: { enabled: true } });
    if ((await call('GET', '')).categories.some((c) => c.name === category)) return false;
    const categoryId = (await call('POST', '/categories', { name: category, financial: false })).id;
    const group = (await call('POST', '/groups', { name: 'Smoke contracts desk' })).id;
    await call('POST', `/groups/${group}/members`, { userId: me.user.id });
    await call('POST', `/groups/${group}/rights`, { scope: 'category', categoryId, level: 'handle' });
    return true;
  }, CONTRACT_CATEGORY);
  if (!changed) return;
  // The side menu offers Contracts from the next load on. The page's own reads finish first (see "Create a parent project").
  await page.waitForFunction(() => !document.querySelector('main .loading'));
  await wait(1500);
  await page.reload();
}

/** The upload template as Kainow gives it, with one contract and one obligation. */
async function contractsFile(page, title) {
  const ExcelJS = createRequire(join(here, '..', '..', 'app', 'package.json'))('exceljs');
  const reply = await page.request.get(`${base}/contracts/uploads/template`);
  if (!reply.ok()) throw new Error(`the upload template answered ${reply.status()}`);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await reply.body());
  const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const fill = (sheet, cells) => {
    const ws = wb.getWorksheet(sheet);
    ws.getRow(1).eachCell((c, n) => {
      const value = cells[String(c.value).replace(/\*$/, '').trim()];
      if (value) ws.getRow(2).getCell(n).value = value;
    });
  };
  fill('Contracts', { Title: title, Category: CONTRACT_CATEGORY, Counterparty: 'Vendor A', 'Owner email': EMAIL, 'Signed date': day(-30), 'End date': day(400), 'Row label': 'A' });
  fill('Obligations', { Contract: 'A', Type: 'Payment', 'Due date': day(60) });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Sign out in the person menu (the button with the person's name): the sign-in page again. */
async function signOut(page) {
  await openPersonMenu(page);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByText('Sign in to Kainow').waitFor();
  if (FAKE_PROVIDER) await page.getByRole('link', { name: 'Sign in with Microsoft' }).waitFor();
  else await page.getByLabel('Work email').waitFor();
}

/**
 * At the fake provider's one-field form (app/src/testing/fake-oidc.ts): approve as `login`
 * (`<sub>|<email>|<tid>|<amr csv>|<email_verified>`), then wait to be back in Kainow.
 */
async function approveAtFakeProvider(page, login) {
  await page.locator('#login_hint').fill(login);
  await page.locator('#approve').click();
  await page.waitForURL((u) => u.origin === new URL(base).origin && !u.hash.startsWith('#/signed-in'));
}
/**
 * Kainow allows one address ten provider redirects (start and callback) a minute; a sign-in takes two, so after four
 * sign-ins in this minute the next waits for the next minute.
 */
let providerMinute = { minute: -1, count: 0 };
async function paceProvider() {
  const minute = () => Math.floor(Date.now() / 60_000);
  if (providerMinute.minute === minute() && providerMinute.count >= 4) await wait(60_000 - (Date.now() % 60_000) + 1500);
  if (providerMinute.minute !== minute()) providerMinute = { minute: minute(), count: 0 };
  providerMinute.count += 1;
}

/** An invitation's link, from the worker's log (project invitations go out through the email outbox). */
async function invitationToken(address) {
  if (!WORKER_LOG) throw new NotChecked('KAINOW_WORKER_LOG is not set, so the invitation link cannot be read');
  const pattern = new RegExp(escape(address) + String.raw`:[\s\S]*?#\/invitations\/([A-Za-z0-9_-]+)`, 'g');
  for (let i = 0; i < 120; i++) {
    const found = [...readFileSync(WORKER_LOG, 'utf8').matchAll(pattern)].pop();
    if (found) return found[1];
    await wait(500);
  }
  throw new Error(`no invitation link for ${address} in ${WORKER_LOG}`);
}

/** The page never scrolls sideways (wide drawings and tables scroll inside their own box). */
async function notSideways(page) {
  const w = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: document.documentElement.clientWidth }));
  if (w.scroll > w.inner) throw new Error(`the page scrolls sideways: ${w.scroll} px wide in ${w.inner} px`);
}

/** A side-menu link. Below 900 px the side menu is closed behind the top bar's Menu button, so that is opened first. */
/** One statement on the test installation's database (DATABASE_URL); its rows. */
async function sql(text, params = []) {
  const pg = createRequire(join(here, '..', '..', 'app', 'package.json'))('pg');
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  try {
    return (await db.query(text, params)).rows;
  } finally {
    await db.end();
  }
}

/** A lifecycle change on the project's Overview: its button, then the same button in the form it opens. */
async function moveTo(page, label) {
  // In Firefox a press made while the Overview is still drawing its parts can be lost (the form does not open); the
  // button is pressed again then, up to three times.
  const form = page.getByRole('form', { name: label });
  for (let i = 0; ; i++) {
    // The lifecycle buttons are under "Manage this project" in the Overview's facts panel (README row 27).
    await page.locator('main aside').getByRole('button', { name: label, exact: true }).first().click();
    try {
      await form.waitFor({ timeout: 4000 });
      break;
    } catch (e) {
      if (i === 2) throw e;
    }
  }
  await form.getByRole('button', { name: label, exact: true }).click();
  await page.getByText(`${label}: done.`).waitFor();
}

async function menuLink(page, name) {
  await toTop(page);
  const toggle = page.locator('#menu-toggle');
  const link = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: new RegExp('^' + escape(name)) });
  if (await toggle.isVisible()) {
    // The menu closes when the page changes; in WebKit that can land just after the last step, so let it settle, then
    // open the menu unless its link is already showing.
    await wait(300);
    if (!(await link.isVisible())) await toggle.click();
  }
  await link.click();
}

/**
 * Chooses a view in the select labelled `label` (View or Columns) inside main, and waits for the choice to be saved when it
 * changes. The selects sit inside their labels, so they are found by the label's first words, not by Playwright's getByLabel.
 */
async function chooseView(page, label, value) {
  const select = page.locator('main label').filter({ has: page.locator('select') }).filter({ hasText: new RegExp('^\\s*' + escape(label)) }).locator('select').first();
  await select.waitFor();
  await page.waitForFunction((el) => !el.disabled, await select.elementHandle());
  if ((await select.inputValue()) === value) return;
  const saved = page.waitForResponse((r) => r.url().endsWith('/me/preferences') && r.request().method() === 'PUT');
  await select.selectOption(value);
  await saved;
}

/** Back to the top of the page, where the top bar is: WebKit does not always scroll it back into view for a click. */
async function toTop(page) {
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** The person menu (the button with the person's name in the top bar). */
async function openPersonMenu(page) {
  await toTop(page);
  await page.locator('#person-menu-button').click();
}

/** A project's binder tab (the project's section navigation). */
async function projectTab(page, name) {
  await page.locator('nav.binder-tabs').getByRole('link', { name: new RegExp('^' + escape(name) + '(\\s*\\d|$)') }).click();
}
/** From any page: Projects in the side menu, then the project in the page (the side menu also lists it, D143). Each click waits for the page it opens. */
async function openProject(page, project) {
  await menuLink(page, 'Projects');
  await page.getByRole('heading', { name: 'Projects', level: 1 }).waitFor();
  await page.locator('main').getByRole('link', { name: new RegExp('^' + escape(project)) }).first().click();
  await page.getByRole('heading', { name: project, level: 1 }).waitFor();
}

/** The proposal card on the review screen with this text. */
const reviewCard = (page, text) =>
  page.getByRole('region', { name: 'Proposals' }).locator('article').filter({ has: page.locator('.proposal-text', { hasText: exactly(text) }) });

/** The first decision proposal still waiting, with its Authorise button. */
const pendingDecision = (page) =>
  page.locator('section[aria-labelledby="human-proposals-heading"] tbody tr').filter({ hasText: 'Proposed: change the' }).filter({ has: page.getByRole('button', { name: /^Authorise “/ }) }).first();

/**
 * The one error a browser logs by design: signed out, the page asks GET /auth/me and the API answers 401 (the session
 * check; tests rely on that answer). Chrome, Edge and Firefox log any 4xx as "Failed to load resource". Nothing else is excused.
 */
const expectedWhileSignedOut = (m) => /\b401\b/.test(m.text()) && new URL(m.location()?.url || 'about:blank').pathname === '/auth/me';

async function runJourney(browser, key, sizeKey, shotDir) {
  const context = await browser.newContext({ viewport: SIZES[sizeKey].viewport });
  context.setDefaultTimeout(STEP_TIMEOUT);
  const page = await context.newPage();
  let errors = [];
  page.on('console', (m) => {
    if (m.type() !== 'error' || expectedWhileSignedOut(m)) return;
    errors.push(`console: ${m.text()}${m.location()?.url ? ` (${m.location().url})` : ''}`);
  });
  // Any 4xx or 5xx reply, whatever the browser logs (WebKit does not log every one): signed out, only the session check's 401.
  page.on('response', (r) => {
    const path = new URL(r.url()).pathname;
    if (r.status() >= 400 && !(r.status() === 401 && path === '/auth/me')) errors.push(`reply: ${r.status()} ${r.request().method()} ${path}`);
  });
  page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
  const steps = [];
  const state = { browser: key, size: sizeKey };
  let failed = false;
  let signedIn = false;
  for (const [i, [name, step]] of STEPS.entries()) {
    const n = String(i + 1).padStart(2, '0');
    if (failed && (name !== 'Sign out' || !signedIn)) {
      steps.push({ n, name, result: 'skipped', detail: 'an earlier step failed' });
      continue;
    }
    errors = [];
    let detail = '';
    try {
      await step(page, state);
      await wait(400); // let late requests (and their console errors) land
      await notSideways(page);
    } catch (e) {
      if (e instanceof NotChecked) {
        steps.push({ n, name, result: 'not checked', detail: e.message });
        console.log(`  --   ${n} ${name} — not checked: ${e.message}`);
        continue;
      }
      // The first line, plus what Playwright was waiting for (which link or heading), when it says.
      const lines = e.message.split('\n');
      detail = [lines[0], lines.find((l) => /waiting for/.test(l))?.trim()].filter(Boolean).join(' — ');
    }
    // The step's errors are read before the screenshot: in WebKit, Playwright's screenshot inserts a style of its own,
    // which the page's Content Security Policy refuses and WebKit logs. That message is Playwright's, not Kainow's.
    const problems = [detail, ...errors].filter(Boolean);
    const shot = join(shotDir, `${n}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`);
    await page.screenshot({ path: shot, fullPage: false }).catch(() => undefined);
    const ok = problems.length === 0;
    if (name === 'Sign in with a code' && !detail) signedIn = true;
    if (!ok) failed = true;
    steps.push({ n, name, result: ok ? 'passed' : 'failed', detail: problems.join('; '), shot });
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${n} ${name}${ok ? '' : ' — ' + problems.join('; ')}`);
  }
  await context.close();
  return steps;
}

// The date on the PC (Kainow's times are UTC+8; a run late at night UTC is still that day here).
const now = new Date();
const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const resultsDir = join(here, 'results');
const shotsRoot = join(resultsDir, date);
rmSync(shotsRoot, { recursive: true, force: true });

/**
 * With KAINOW_FAKE_PROVIDER, the Administrator (signed in through the API with an emailed code) sets up Microsoft, for the
 * organisation's tenant, and Google, with dummy client IDs and secrets (the protected key must be loaded), and allows
 * external partners. Saving the same values again on a later run changes nothing that matters.
 */
async function setUpSignIn() {
  let code = null;
  // A code asked for in the last minute silences a new one: then wait the gap and ask again.
  for (let attempt = 0; attempt < 2 && !code; attempt++) {
    if (attempt) await wait(RESEND_GAP_MS);
    const before = codes().length;
    await fetch(`${base}/auth/request-code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL }) });
    lastCodeRequest = Date.now();
    code = await newCode(null, before);
  }
  if (!code) throw new Error(`setting up sign-in: no sign-in code for ${EMAIL} appeared in ${API_LOG} (was one asked for in the last minute?)`);
  const v = await fetch(`${base}/auth/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL, code }) });
  const cookie = v.headers.get('set-cookie').split(';')[0];
  const { csrfToken } = await v.json();
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie, 'x-csrf-token': csrfToken }, body: body && JSON.stringify(body) });
    const answer = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`setting up sign-in: ${method} ${path} answered ${r.status} ${JSON.stringify(answer)}`);
    return answer;
  };
  const reason = 'Browser smoke run: sign-in through the fake provider';
  await call('PUT', '/admin/sign-in/microsoft', { tenantId: ORG_TENANT, clientId: '66666666-7777-8888-9999-000000000000', acceptsOtherOrganisations: false, reason });
  await call('PUT', '/admin/sign-in/microsoft/secret', { clientSecret: 'dummy-microsoft-secret-for-the-smoke-run', reason });
  await call('PUT', '/admin/sign-in/google', { clientId: '1234567890-smoke.apps.googleusercontent.com', reason });
  await call('PUT', '/admin/sign-in/google/secret', { clientSecret: 'dummy-google-secret-for-the-smoke-run', reason });
  if (!(await call('GET', '/admin/sign-in')).outsideMembersAllowed) await call('PUT', '/admin/outside-members', { allowed: true, reason });
  await call('POST', '/auth/logout', {}).catch(() => undefined);
  console.log('Sign-in set up: Microsoft (organisation tenant) and Google through the fake provider; external partners allowed.');
}
if (FAKE_PROVIDER) await setUpSignIn();

const runs = [];
for (const key of WANTED) {
  const def = BROWSERS[key];
  if (!def) {
    runs.push({ key, label: key, version: '—', size: '—', status: 'not checked', detail: 'unknown browser name' });
    continue;
  }
  let browser;
  try {
    browser = await def.launch();
  } catch (e) {
    const reason = e instanceof NotObtainable ? e.message : `could not be started: ${e.message.split('\n')[0]}`;
    console.log(`${def.label}: not checked — ${reason}`);
    runs.push({ key, label: def.label, version: '—', size: '—', status: 'not checked', detail: reason });
    continue;
  }
  const version = browser.version();
  for (const sizeKey of def.sizes.filter((s) => !process.env.KAINOW_SIZES || process.env.KAINOW_SIZES.split(',').includes(s))) {
    console.log(`${def.label} ${version}, ${SIZES[sizeKey].label}`);
    const shotDir = join(shotsRoot, `${key}-${sizeKey}`);
    mkdirSync(shotDir, { recursive: true });
    const steps = await runJourney(browser, key, sizeKey, shotDir);
    const failedSteps = steps.filter((s) => s.result === 'failed' || s.result === 'skipped');
    const unchecked = steps.filter((s) => s.result === 'not checked').length;
    const status = failedSteps.length ? 'failed' : unchecked ? `passed, ${unchecked} step${unchecked > 1 ? 's' : ''} not checked` : 'passed';
    runs.push({ key, label: def.label, version, size: SIZES[sizeKey].label, status, steps, shotDir });
  }
  await browser.close();
}

const rel = (p) => p.slice(resultsDir.length + 1).replace(/\\/g, '/');
const lines = [
  `# Browser smoke run, ${date}`,
  '',
  `Against ${base} as ${EMAIL} (the seeded load-test organisation, "Example Organisation"). Journey: ${STEPS.length} steps (10b spec 14.1); each asserts visible content, no console error, no 4xx or 5xx reply and no sideways scroll, and takes a screenshot (in \`results/${date}/\`, not committed).`,
  '',
  '| Browser | Exact version | Size | Result | Steps passed |',
  '|---|---|---|---|---|',
  ...runs.map((r) => `| ${r.label} | ${r.version} | ${r.size} | ${r.status}${r.status === 'not checked' ? ': ' + r.detail : ''} | ${r.steps ? `${r.steps.filter((s) => s.result === 'passed').length}/${r.steps.length}` : '—'} |`),
  '',
  '## Steps',
  '',
  ...runs.filter((r) => r.steps).flatMap((r) => [
    `### ${r.label} ${r.version}, ${r.size}`,
    '',
    '| # | Step | Result | Detail |',
    '|---|---|---|---|',
    ...r.steps.map((s) => `| ${s.n} | ${s.name} | ${s.result} | ${(s.detail || (s.shot ? `\`${rel(s.shot)}\`` : '')).replace(/[\\|]/g, '\\$&')} |`),
    '',
  ]),
];
const failedRuns = runs.filter((r) => r.status === 'failed');
lines.push('## Failures', '', failedRuns.length ? failedRuns.map((r) => `- ${r.label} ${r.version}, ${r.size}: ${r.steps.filter((s) => s.result === 'failed').map((s) => `${s.n} ${s.name}: ${s.detail}`).join('; ')}`).join('\n') : 'None.', '');
mkdirSync(resultsDir, { recursive: true });
writeFileSync(join(resultsDir, `${date}.md`), lines.join('\n'));
console.log(`\nWrote results/${date}.md: ${runs.filter((r) => r.status.startsWith('passed')).length} passed, ${failedRuns.length} failed, ${runs.filter((r) => r.status === 'not checked').length} not checked.`);
process.exit(failedRuns.length ? 1 : 0);
