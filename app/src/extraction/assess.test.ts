import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assessInputs } from './assess';
import { ModelCallError, type ModelClient, type ModelRequest } from './model';
import { EXTRACTION_SYSTEM_PROMPT, MAX_OUTPUT_TOKENS, REQUEST_TIMEOUT_MS } from './prompt';

const usage = { inputTokens: 5, outputTokens: 2, cachedInputTokens: 0 } as never;

function dirs() {
  const root = mkdtempSync(join(tmpdir(), 'assess-ts-'));
  const inputs = join(root, 'in');
  const out = join(root, 'out');
  mkdirSync(inputs);
  return { inputs, out };
}

test('each input is sent with the product prompt, the product token limit and the text unchanged', async () => {
  const d = dirs();
  const text = 'Sam will send the budget.\nLee decided on Friday.\n';
  writeFileSync(join(d.inputs, 'SYN-01-a.md'), text);
  const seen: ModelRequest[] = [];
  const client: ModelClient = {
    async extract(req) {
      seen.push(req);
      return { meetingDate: '2026-11-02', usage, items: [{ kind: 'action', text: 't', owner: null, due: null, due_event: null, alternatives: [], source_quote: 'Sam will send the budget.' }] };
    },
  };
  await assessInputs({ client, provider: 'openai', modelId: 'm1', inputsDir: d.inputs, outDir: d.out });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].system, EXTRACTION_SYSTEM_PROMPT);
  assert.equal(seen[0].maxOutputTokens, MAX_OUTPUT_TOKENS);
  assert.equal(seen[0].timeoutMs, REQUEST_TIMEOUT_MS);
  assert.equal(seen[0].user, text);
  assert.equal(seen[0].modelId, 'm1');
  const saved = JSON.parse(readFileSync(join(d.out, 'SYN-01-a.md.json'), 'utf8'));
  assert.equal(saved.input, 'SYN-01-a.md');
  assert.equal(saved.provider, 'openai');
  assert.equal(saved.model, 'm1');
  assert.deepEqual(saved.settings, { maxOutputTokens: MAX_OUTPUT_TOKENS, timeoutMs: REQUEST_TIMEOUT_MS });
  assert.equal(saved.sentText, text);
  assert.equal(saved.meetingDate, '2026-11-02');
  assert.equal(saved.items.length, 1);
  assert.equal(saved.error, undefined);
  assert.ok(typeof saved.ms === 'number' && typeof saved.startedAt === 'string');
});

test('the text is stored the way the product stores it: CRLF becomes LF, a byte order mark is dropped', async () => {
  const d = dirs();
  writeFileSync(join(d.inputs, 'SYN-01-a.md'), '﻿Line one.\r\nLine two.\r\n');
  const seen: string[] = [];
  const client: ModelClient = { async extract(req) { seen.push(req.user); return { meetingDate: null, usage, items: [] }; } };
  await assessInputs({ client, provider: 'openai', modelId: 'm', inputsDir: d.inputs, outDir: d.out });
  assert.equal(seen[0], 'Line one.\nLine two.\n');
});

test('a failed call is saved with its error and the run continues', async () => {
  const d = dirs();
  writeFileSync(join(d.inputs, 'SYN-01-a.md'), 'One.\n');
  writeFileSync(join(d.inputs, 'SYN-02-b.md'), 'Two.\n');
  const client: ModelClient = {
    async extract(req) {
      if (req.user.startsWith('One')) throw new ModelCallError('OpenAI returned 500', 'unknown', true, 500);
      return { meetingDate: null, usage, items: [] };
    },
  };
  const r = await assessInputs({ client, provider: 'openai', modelId: 'm', inputsDir: d.inputs, outDir: d.out });
  assert.equal(r.failed, 1);
  const a = JSON.parse(readFileSync(join(d.out, 'SYN-01-a.md.json'), 'utf8'));
  assert.match(a.error, /500/);
  assert.deepEqual(a.items, []);
  const b = JSON.parse(readFileSync(join(d.out, 'SYN-02-b.md.json'), 'utf8'));
  assert.equal(b.error, undefined);
});

test('inputs that differ only by extension are saved under different names', async () => {
  const d = dirs();
  writeFileSync(join(d.inputs, 'SYN-01-a.md'), 'One.\n');
  writeFileSync(join(d.inputs, 'SYN-01-a.txt'), 'Two.\n');
  const client: ModelClient = { async extract() { return { meetingDate: null, usage, items: [] }; } };
  await assessInputs({ client, provider: 'openai', modelId: 'm', inputsDir: d.inputs, outDir: d.out });
  assert.equal(readdirSync(d.out).length, 2);
});
