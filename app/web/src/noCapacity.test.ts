// Estimates are never capacity or availability (D160): no line about effort or estimates says otherwise, and no view reads a person's total across projects.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PEOPLE_EFFORT_NOTE } from './estimate.ts';

const dirs = ['views', 'ui'].map((d) => new URL(`./${d}/`, import.meta.url));
const files = dirs.flatMap((d) => readdirSync(d).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f)).map((f) => ({ name: f, text: readFileSync(new URL(f, d), 'utf8') })));

test('no line about effort or estimates speaks of capacity or availability', () => {
  assert.ok(files.length > 20);
  const bad: string[] = [];
  for (const f of files) {
    f.text.split(/\r?\n/).forEach((line, i) => {
      if (!/effort|estimate/i.test(line) || !/capacity|available|overloaded|over capacity|busy/i.test(line)) return;
      if (line.includes(PEOPLE_EFFORT_NOTE) || line.includes('PEOPLE_EFFORT_NOTE')) return;
      bad.push(`${f.name}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, []);
});

test('no personal view reads a total of estimates across projects', () => {
  for (const name of ['MyTasks.tsx', 'Home.tsx', 'Resources.tsx', 'ResourcesReport.tsx']) {
    const f = files.find((x) => x.name === name);
    assert.ok(f, `${name} exists`);
    assert.doesNotMatch(f.text, /effort/i, name);
  }
});
