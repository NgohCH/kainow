// Takes the user guide's screenshots from the guide's own copy of Kainow, after seed.mjs has run.
// Each shot signs in as the right dummy person, at 1280 x 800, Light theme, the default colour scheme.
// Env: KAINOW_URL (default http://localhost:3471), KAINOW_API_LOG, CHROME_CHANNEL (default "chrome"; "" for
// Playwright's own Chromium). Usage: node screenshots.mjs [name ...]   (no names: every shot)
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PEOPLE, signIn } from './seed.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const images = join(here, '..', 'images');
const base = process.env.KAINOW_URL ?? 'http://localhost:3471';
const seed = JSON.parse(readFileSync(join(here, '.seed.json'), 'utf8'));
const channel = process.env.CHROME_CHANNEL ?? 'chrome';

const browser = await chromium.launch(channel ? { channel } : {});
const sessions = {};

/** A page signed in as `who` (a key of PEOPLE), or signed out when `who` is null. */
async function pageAs(who) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, colorScheme: 'light' });
  if (who) {
    sessions[who] ??= await signIn(PEOPLE[who].email);
    const [name, ...value] = sessions[who].cookie.split('=');
    await context.addCookies([{ name, value: value.join('='), url: base }]);
    // The guide shows Kainow as a newcomer sees it: Light, the default scheme and the default views.
    await sessions[who].api('PUT', '/me/preferences', { theme: 'light', accent: 'red', accentChosen: false });
  }
  const page = await context.newPage();
  return page;
}

async function open(page, hash) {
  await page.goto(`${base}/${hash}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
}

const SHOTS = {
  'sign-in': async () => {
    const page = await pageAs(null);
    await open(page, '');
    return page;
  },
  home: async () => {
    const page = await pageAs('pm');
    await open(page, '#/');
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
