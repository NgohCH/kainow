import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCsv } from './csv';

test('plain fields and rows', () => {
  assert.deepEqual(parseCsv('a,b,c\n1,2,3\n'), [['a', 'b', 'c'], ['1', '2', '3']]);
});

test('a quoted field keeps its comma', () => {
  assert.deepEqual(parseCsv('"a, b",c'), [['a, b', 'c']]);
});

test('a doubled quote inside quotes is one quote', () => {
  assert.deepEqual(parseCsv('"say ""hi""",x'), [['say "hi"', 'x']]);
});

test('a newline inside quotes stays in the field', () => {
  assert.deepEqual(parseCsv('"line one\nline two",x\ny,z'), [['line one\nline two', 'x'], ['y', 'z']]);
});

test('CRLF ends a row, and a final row without a newline is kept', () => {
  assert.deepEqual(parseCsv('a,b\r\nc,d'), [['a', 'b'], ['c', 'd']]);
});

test('a byte order mark at the start is dropped', () => {
  assert.deepEqual(parseCsv('\uFEFFTask,Due date\nx,y'), [['Task', 'Due date'], ['x', 'y']]);
});

test('empty fields are kept', () => {
  assert.deepEqual(parseCsv('a,,c\n,,'), [['a', '', 'c'], ['', '', '']]);
});
