// Takes the user guide's screenshots from the guide's own copy of Kainow, after seed.mjs has run.
// Each shot signs in as the right dummy person, at 1280 x 800, Light theme, the default colour scheme.
// Env: KAINOW_URL (default http://localhost:3540), KAINOW_API_LOG, CHROME_CHANNEL (default "chrome"; "" for
// Playwright's own Chromium). Usage: node screenshots.mjs [name ...]   (no names: every shot)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PEOPLE, signIn } from './seed-uiux.tmp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const images = join(here, '..', 'images');
const base = process.env.KAINOW_URL ?? 'http://localhost:3540';
const seed = JSON.parse(readFileSync(join(here, '.seed.json'), 'utf8'));
const channel = process.env.CHROME_CHANNEL ?? 'chrome';

const browser = await chromium.launch(channel ? { channel } : {});
const sessions = {};

/** A page signed in as `who` (a key of PEOPLE), or signed out when `who` is null. */
async function pageAs(who, views) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light' });
  if (who) {
    sessions[who] ??= await signIn(PEOPLE[who].email);
    const [name, ...value] = sessions[who].cookie.split('=');
    await context.addCookies([{ name, value: value.join('='), url: base }]);
    // The guide shows Kainow as a newcomer sees it: Light, the default scheme and the default views.
    await sessions[who].api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false, ...(views ? { views } : {}) });
  }
  const page = await context.newPage();
  return page;
}

async function open(page, hash, waitFor) {
  await page.goto(`${base}/${hash}`, { waitUntil: 'networkidle' });
  if (waitFor) await page.getByText(waitFor).first().waitFor({ timeout: 10_000 }).catch(() => console.warn(`WARNING: "${waitFor}" not seen on ${hash}`));
  await page.waitForTimeout(500);
}

/** Scrolls so the first heading with this text is at the top of the window. */
async function scrollToHeading(page, text) {
  await page.getByRole('heading', { name: text, exact: true }).first().evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await page.evaluate(() => window.scrollBy(0, -16));
  await page.waitForTimeout(300);
}

const project = (tab = '') => `#/projects/${seed.projectId}${tab ? `/${tab}` : ''}`;
/** A shot of one address as one person, waiting for a text that shows the content has loaded. */
const simple = (who, hash, waitFor, views) => async () => {
  const page = await pageAs(who, views);
  await open(page, typeof hash === 'function' ? hash() : hash, waitFor);
  return page;
};

const SHOTS = {
  'sign-in': async () => {
    const page = await pageAs(null);
    await open(page, '');
    return page;
  },
  // Taller than the others, so the three bands (boxes, charts, lists) are all in the picture.
  home: async () => {
    const page = await pageAs('pm');
    await page.setViewportSize({ width: 1280, height: 1400 });
    await open(page, '#/', 'Needs you');
    return page;
  },
  'home-arrange': async () => {
    const page = await pageAs('pm');
    await open(page, '#/', 'Needs you');
    await page.getByRole('button', { name: 'Arrange my page' }).click();
    await page.getByText('Arranging your page').first().waitFor();
    await page.waitForTimeout(300);
    return page;
  },
  'work-board': async () => {
    const page = await pageAs('pm');
    await open(page, `#/projects/${seed.projectId}/work`);
    return page;
  },
  'review-screen': async () => {
    const page = await pageAs('owner');
    await open(page, `#/runs/${seed.runId}/${seed.itemIds[0]}`);
    return page;
  },
  'authorise-form': async () => {
    const page = await pageAs('owner');
    await open(page, `#/runs/${seed.runId}/${seed.itemIds[0]}`);
    await page.getByRole('button', { name: 'Authorise', exact: true }).first().click();
    await page.getByText('Authorise this proposal').first().waitFor();
    await page.waitForTimeout(300);
    return page;
  },
  'settings-hub': async () => {
    const page = await pageAs('admin');
    await open(page, '#/settings');
    return page;
  },
  projects: simple('pm', '#/projects', 'Library refurbishment'),
  'new-project': async () => {
    const page = await pageAs('pm');
    await open(page, '#/projects', 'Library refurbishment');
    await page.getByRole('button', { name: 'New project', exact: true }).click();
    const form = page.getByRole('region', { name: 'New project' });
    await form.getByLabel('Name').fill('Study room booking');
    await form.getByLabel('Purpose').fill('Let students book the study rooms online.');
    await form.getByLabel('Owning department').selectOption({ label: 'Learning Services' });
    await page.waitForTimeout(300);
    return page;
  },
  overview: simple('pm', project(), 'Forecast finish'),
  'task-page': simple('mei', () => project(`tasks/${seed.taskIds.floorPlan}`), 'Update the library floor plan'),
  'my-tasks': simple('mei', '#/my-tasks', 'Update the library floor plan'),
  reviews: simple('owner', '#/reviews', 'Change a task'),
  'proposals-tab': simple('owner', project('proposals'), 'Can the library stay open until 9 pm'),
  discussion: simple('pm', () => `#/projects/${seed.projectId}/threads/${seed.threadId}`, 'Tom, please arrange two book trolleys'),
  notes: simple('pm', project('notes'), 'Supplier prices'),
  'timeline-gantt': async () => {
    const page = await pageAs('pm', { timeline: 'gantt' });
    await open(page, project('timeline'), 'Install the new shelving');
    await scrollToHeading(page, 'Gantt chart');
    return page;
  },
  reschedule: async () => {
    const page = await pageAs('pm', { timeline: 'gantt' });
    await open(page, project('timeline'), 'Install the new shelving');
    await page.getByRole('button', { name: /^Reschedule \(\d+\)$/ }).click();
    await page.waitForSelector('main form[aria-labelledby="reschedule-heading"] tbody tr', { timeout: 8000 });
    await page.locator('#reschedule-heading').evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await page.evaluate(() => window.scrollBy(0, -16));
    await page.waitForTimeout(300);
    return page;
  },
  people: simple('pm', project('people'), 'Omar Owner'),
  resources: simple('pm', project('resources'), 'Book trolley'),
  outputs: simple('pm', project('outputs'), 'Library floor plan, draft 2'),
  'project-settings': simple('pm', project('settings'), 'Library refurbishment'),
  'parent-grid': simple('pm', () => `#/projects/${seed.parentId}/grid`, 'North branch'),
  leadership: simple('sponsor', '#/leadership', 'Library refurbishment'),
  operations: simple('admin', '#/admin/operations'),
  'my-profile': simple('mei', '#/me', 'Mei Member'),
};

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SHOTS);
for (const name of wanted) {
  if (!SHOTS[name]) throw new Error(`No shot called ${name}`);
  const page = await SHOTS[name]();
  await page.screenshot({ path: join(images, `${name}.png`) });
  await page.context().close();
  console.log(`images/${name}.png`);
}
await browser.close();
