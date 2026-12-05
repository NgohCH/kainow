import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRows, type AssigneeCheck } from './rows';

type Cells = Partial<Record<string, string>>;
const GOOD: Cells = { Task: 'Do it', 'Assignee email': 'a@example.test', 'Due date': '2026-12-10' };
const resolveAssignee = (email: string): AssigneeCheck => {
  if (email === 'a@example.test') return { kind: 'member', userId: 'u1' };
  if (email === 'new@example.test') return { kind: 'invite', email, outside: false };
  if (email === 'partner@other.test') return { kind: 'invite', email, outside: true };
  return { kind: 'refused', reason: "This address is outside your organisation, and external partners aren't allowed" };
};
const ctx = { hoursPerDay: 8, resolveAssignee };
const mk = (...cells: Cells[]) => cells.map((c, i) => ({ line: i + 2, cells: { ...c } as Record<string, string> }));
const one = (c: Cells) => checkRows(mk({ ...GOOD, ...c }), ctx)[0];

test('a complete row is ready and carries everything', () => {
  const r = one({ Ref: 'T1', Description: 'Details', 'Planned start': '2026-12-01', Estimate: '1.5 d' });
  assert.equal(r.status, 'ready');
  assert.deepEqual(r.reasons, []);
  assert.equal(r.line, 2);
  assert.equal(r.ref, 'T1');
  assert.equal(r.title, 'Do it');
  assert.equal(r.description, 'Details');
  assert.equal(r.email, 'a@example.test');
  assert.equal(r.dueOn, '2026-12-10');
  assert.equal(r.plannedStart, '2026-12-01');
  assert.equal(r.effortHours, 12);
  assert.equal(r.isMilestone, false);
  assert.equal(r.note, null);
});

test('invited assignees get a note', () => {
  assert.equal(one({ 'Assignee email': 'new@example.test' }).note, 'Ready (will be invited as Member)');
  assert.equal(one({ 'Assignee email': 'partner@other.test' }).note, 'Ready (will be invited as an external partner)');
});

test('Task missing', () => assert.deepEqual(one({ Task: '' }).reasons, ['Task missing']));
test('Assignee email missing', () => assert.deepEqual(one({ 'Assignee email': ' ' }).reasons, ['Assignee email missing']));
test('Due date missing', () => assert.deepEqual(one({ 'Due date': '' }).reasons, ['Due date missing']));

test('a date that is not a date', () => {
  assert.deepEqual(one({ 'Due date': '31/31/2026' }).reasons, ['Not a date: 31/31/2026']);
  assert.deepEqual(one({ 'Due date': '2026-02-30' }).reasons, ['Not a date: 2026-02-30']);
  assert.deepEqual(one({ 'Planned start': 'soon' }).reasons, ['Not a date: soon']);
});

test('an address the organisation refuses', () => {
  assert.deepEqual(one({ 'Assignee email': 'x@elsewhere.test' }).reasons, ["This address is outside your organisation, and external partners aren't allowed"]);
});

test('planned start after the due date', () => {
  assert.deepEqual(one({ 'Planned start': '2026-12-11' }).reasons, ['Planned start is after the due date']);
  assert.equal(one({ 'Planned start': '2026-12-10' }).status, 'ready');
});

test('milestones', () => {
  const m = one({ Milestone: 'Yes' });
  assert.equal(m.isMilestone, true);
  assert.equal(m.status, 'ready');
  assert.deepEqual(one({ Milestone: 'yes', 'Planned start': '2026-12-01' }).reasons, ['Milestones have no planned start']);
  assert.deepEqual(one({ Milestone: 'maybe' }).reasons, ['Milestone must be yes or empty']);
});

test('estimate errors carry the estimate message', () => {
  assert.deepEqual(one({ Estimate: 'lots' }).reasons, ['Estimate: Write an estimate in hours or days, such as 6 h or 1.5 d.']);
  assert.equal(one({ Estimate: '' }).effortHours, null);
});

test('a Ref used twice is named on both rows', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'A' }, { ...GOOD, Ref: 'A' }), ctx);
  assert.deepEqual(r.map((x) => x.reasons), [['Ref used twice: A'], ['Ref used twice: A']]);
});

test('a subtask names a top-level row', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'P' }, { ...GOOD, 'Subtask of': 'P' }, { ...GOOD, 'Subtask of': 'Nope' }, { ...GOOD, Ref: 'S', 'Subtask of': 'P' }, { ...GOOD, 'Subtask of': 'S' }), ctx);
  assert.equal(r[1].status, 'ready');
  assert.equal(r[1].parentRef, 'P');
  assert.deepEqual(r[2].reasons, ['Subtask of must name a top-level row: Nope']);
  assert.deepEqual(r[4].reasons, ['Subtask of must name a top-level row: S']);
});

test('only top-level rows start after other rows', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'P' }, { ...GOOD, 'Subtask of': 'P', 'Starts after': 'P' }), ctx);
  assert.deepEqual(r[1].reasons, ['Only top-level rows can start after other rows']);
});

test("a milestone can't be a subtask or have subtasks", () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'M', Milestone: 'yes' }, { ...GOOD, 'Subtask of': 'M' }, { ...GOOD, Ref: 'P' }, { ...GOOD, 'Subtask of': 'P', Milestone: 'yes' }), ctx);
  assert.ok(r[0].reasons.includes("A milestone can't be a subtask or have subtasks"));
  assert.ok(r[1].reasons.includes("A milestone can't be a subtask or have subtasks"));
  assert.ok(r[3].reasons.includes("A milestone can't be a subtask or have subtasks"));
  assert.equal(r[2].status, 'ready');
});

test("Starts after a Ref that isn't in the file", () => {
  const r = one({ 'Starts after': 'X; Y' });
  assert.deepEqual(r.reasons, ["Starts after a Ref that isn't in the file: X", "Starts after a Ref that isn't in the file: Y"]);
});

test('starts after lists are split on commas and semicolons', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'A' }, { ...GOOD, Ref: 'B' }, { ...GOOD, 'Starts after': 'A; B' }), ctx);
  assert.deepEqual(r[2].startsAfterRefs, ['A', 'B']);
  assert.equal(r[2].status, 'ready');
});

test('a row cannot start after a subtask row, and that link stays out of the circle check', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'P' }, { ...GOOD, Ref: 'S', 'Subtask of': 'P' }, { ...GOOD, Ref: 'Q', 'Starts after': 'S' }, { ...GOOD, Ref: 'Z', 'Starts after': 'Q; Z2' }), ctx);
  assert.deepEqual(r[2].reasons, ['Starts after must name a top-level row: S']);
  assert.equal(r[0].status, 'ready');
  assert.deepEqual(r[3].reasons.filter((x) => x.includes('circle')), []);
  const own = checkRows(mk({ ...GOOD, Ref: 'P', 'Starts after': 'S' }, { ...GOOD, Ref: 'S', 'Subtask of': 'P' }), ctx);
  assert.deepEqual(own[0].reasons, ['Starts after must name a top-level row: S']);
});

test('repeated refs in Starts after count once', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'A' }, { ...GOOD, 'Starts after': 'A; a ; A' }), ctx);
  assert.deepEqual(r[1].startsAfterRefs, ['A']);
});

test('a row can start after at most 20 rows', () => {
  const refs = Array.from({ length: 21 }, (_, i) => `R${i}`);
  const base = refs.map((ref) => ({ ...GOOD, Ref: ref }));
  const r = checkRows(mk(...base, { ...GOOD, 'Starts after': refs.join(';') }), ctx);
  assert.deepEqual(r[21].reasons, ['A row can start after at most 20 rows']);
  const ok = checkRows(mk(...base.slice(0, 20), { ...GOOD, 'Starts after': refs.slice(0, 20).join(';') }), ctx);
  assert.equal(ok[20].status, 'ready');
});

test('a circle of rows 4, 9 and 12 is named on each of them', () => {
  const rows: Record<string, string>[] = [];
  for (let line = 2; line <= 13; line++) rows.push({ ...GOOD, Ref: `L${line}` });
  rows[2]['Starts after'] = 'L12'; // line 4 after line 12
  rows[7]['Starts after'] = 'L4'; // line 9 after line 4
  rows[10]['Starts after'] = 'L9'; // line 12 after line 9
  const r = checkRows(rows.map((cells, i) => ({ line: i + 2, cells })), ctx);
  const circle = 'These rows start after each other in a circle: 4, 9, 12';
  for (const line of [4, 9, 12]) assert.deepEqual(r[line - 2].reasons, [circle], `line ${line}`);
  assert.equal(r[0].status, 'ready');
});

test('a row cannot start after itself', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'A', 'Starts after': 'A' }), ctx);
  assert.deepEqual(r[0].reasons, ['These rows start after each other in a circle: 2']);
});

test('a subtask of a row that needs fixing needs fixing too', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'P', Task: '' }, { ...GOOD, 'Subtask of': 'P' }), ctx);
  assert.deepEqual(r[1].reasons, ['Its task needs fixing (row 2)']);
  assert.equal(r[1].status, 'needs_fixing');
});

test('a row starting after a row that needs fixing needs fixing too, all the way down', () => {
  const r = checkRows(mk({ ...GOOD, Ref: 'A', 'Due date': '' }, { ...GOOD, Ref: 'B', 'Starts after': 'A' }, { ...GOOD, 'Starts after': 'B' }), ctx);
  assert.deepEqual(r[1].reasons, ['Starts after a row that needs fixing (row 2)']);
  assert.deepEqual(r[2].reasons, ['Starts after a row that needs fixing (row 3)']);
});

test('the pure checker asks only for the injected lookup', () => {
  let asked = 0;
  checkRows(mk(GOOD), { hoursPerDay: 8, resolveAssignee: (e) => { asked++; return resolveAssignee(e); } });
  assert.equal(asked, 1);
});
