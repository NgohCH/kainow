import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkGuide } from './check-guide.mjs';

async function guide(files) {
  const dir = await mkdtemp(join(tmpdir(), 'guide-'));
  await mkdir(join(dir, 'images'));
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
  return dir;
}
const rules = (problems) => problems.map((p) => p.rule);

test('a clean guide has no problems', async () => {
  const dir = await guide({ 'a.md': '# A\n\nSee [B](b.md#start) and write to ada@example.org.\n', 'b.md': '# B\n' });
  assert.deepEqual(await checkGuide(dir), []);
});

test('broken relative link', async () => {
  const dir = await guide({ 'a.md': 'See [B](b.md).\n' });
  const p = await checkGuide(dir);
  assert.deepEqual(rules(p), ['link']);
  assert.equal(p[0].file, 'a.md');
  assert.equal(p[0].line, 1);
});

test('missing image', async () => {
  const dir = await guide({ 'a.md': '# A\n\n![Home](images/home.png)\n' });
  const p = await checkGuide(dir);
  assert.deepEqual(rules(p), ['image']);
  assert.equal(p[0].line, 3);
});

test('email or web address at another domain', async () => {
  const dir = await guide({ 'a.md': 'Mail someone@acme.com or open https://acme.com/x. ada@example.org, pat@partnerco.example and https://github.com/NgohCH/sawitclean are fine.\n' });
  assert.deepEqual(rules(await checkGuide(dir)), ['domain', 'domain']);
});

test('decision numbers', async () => {
  const dir = await guide({ 'a.md': 'As D145 says, and O14, and Q05.\nCOVID-19 and v0.1 and UTC+8 are fine.\n' });
  assert.deepEqual(rules(await checkGuide(dir)), ['decision-number', 'decision-number', 'decision-number']);
});

test('link to a chapter that does not exist yet', async () => {
  const dir = await guide({ 'a.md': 'See [Work](07-tasks-and-subtasks.md).\nSee Tasks and subtasks (full chapter coming).\n' });
  assert.deepEqual(rules(await checkGuide(dir)), ['link']);
});

test('unfinished markers', async () => {
  const dir = await guide({ 'a.md': 'TODO write this.\nTBD.\nXXX\n' });
  assert.deepEqual(rules(await checkGuide(dir)), ['unfinished', 'unfinished', 'unfinished']);
});

test('external links are not checked as files', async () => {
  const dir = await guide({ 'a.md': 'Repo: [code](https://github.com/NgohCH/sawitclean).\n' });
  assert.deepEqual(await checkGuide(dir), []);
});
