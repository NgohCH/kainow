import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The web build cannot reach outside app/web (the Docker context), so the page reads an in-app copy of the file people edit.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the in-app copy of the known issues matches docs/release', () => {
  const docs = read('../../../docs/release/v0.1-known-issues.md');
  const copy = read('./release/v0.1-known-issues.md');
  assert.ok(docs.trim().length > 0, 'docs/release/v0.1-known-issues.md is empty');
  assert.equal(copy, docs, 'app/web/src/release/v0.1-known-issues.md is out of date: copy docs/release/v0.1-known-issues.md over it');
});
