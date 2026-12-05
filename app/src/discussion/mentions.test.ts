import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_MENTIONS, TOO_MANY_MENTIONS, cantSee, mentionsToPlain, parseMentions } from './mentions';
import { replyQuote } from './messages';

const A = '0190f0a0-0000-7000-8000-00000000000a';
const B = '0190f0a0-0000-7000-8000-00000000000b';
const tok = (name: string, id: string) => `@[${name}](person:${id})`;

test('parseMentions finds each token once, in order', () => {
  const text = `Hi ${tok('Ada Tan', A)} and ${tok('Ben', B)}, and again ${tok('Ada', A.toUpperCase())}.`;
  assert.deepEqual(parseMentions(text), [
    { id: A, name: 'Ada Tan' },
    { id: B, name: 'Ben' },
  ]);
});

test('a plain @word or a malformed token is just text', () => {
  assert.deepEqual(parseMentions('@ada please look'), []);
  assert.deepEqual(parseMentions('@[Ada](person:nope)'), []);
  assert.deepEqual(parseMentions(`@[A\nB](person:${A})`), []);
  assert.deepEqual(parseMentions(`@[](person:${A})`), []);
  assert.deepEqual(parseMentions(`@[A[B]](person:${A})`), []);
  assert.deepEqual(parseMentions('mail ada@example.org'), []);
});

test('mentionsToPlain shows a token as @Name', () => {
  assert.equal(mentionsToPlain(`Hi ${tok('Ada Tan', A)}!`), 'Hi @Ada Tan!');
  assert.equal(mentionsToPlain('no tokens'), 'no tokens');
});

test('a reply quote never shows the token markup', () => {
  assert.equal(replyQuote(`Over to ${tok('Ada Tan', A)} for the plan.`), 'Over to @Ada Tan for the plan.');
});

test('the words', () => {
  assert.equal(MAX_MENTIONS, 20);
  assert.equal(TOO_MANY_MENTIONS, 'A message can mention at most 20 people.');
  assert.equal(cantSee('Ada Tan'), "Ada Tan can't see this thread. Add them to its audience first, or remove the mention.");
});
