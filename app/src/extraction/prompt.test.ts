import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXTRACTION_SYSTEM_PROMPT } from './prompt';

test('the prompt asks for the things the human review found missing', () => {
  const p = EXTRACTION_SYSTEM_PROMPT;
  assert.match(p, /more than once[^.]*only once|once[^.]*more than one place|report it once/i, 'duplicates');
  assert.match(p, /next meeting[^.]*not a decision/i, 'next meeting date');
  assert.match(p, /owner[^.]*not[^.]*(approves|approver)/i, 'owner is not the approver');
  assert.match(p, /due[^.]*deadline[^.]*not[^.]*(date of the meeting|event)/i, 'event dates');
});

test('the prompt asks for the meeting date, due wording and events, and clearly worded questions', () => {
  const p = EXTRACTION_SYSTEM_PROMPT;
  assert.match(p, /meeting_date/);
  assert.match(p, /due_event/);
  assert.match(p, /decision only when the notes make clear/i);
  assert.match(p, /propose it as a question/i);
  assert.match(p, /alternatives/);
});

test('the prompt asks for one item per sub-action when a row lists several', () => {
  assert.match(EXTRACTION_SYSTEM_PROMPT, /several sub-actions[^.]*each sub-action as its own item/i);
});
