import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type ManageAction, historyRows, manageActions, showDelegationLine } from './manage.ts';
import { type ProjectRole, type ProjectStatus, transitionsFor } from './projects.ts';
import type { HistoryLine } from './history.ts';

const ROLES: ProjectRole[] = ['pm', 'owner'];
const base = { projectId: 'p1', mayChangeStage: false, mayPrepare: false, mayDelegate: false, mayArchive: false, archived: false };
const forStatus = (status: ProjectStatus, more: Partial<typeof base> = {}) => manageActions({ ...base, transitions: transitionsFor(status, ROLES, false), ...more });
const labels = (a: ManageAction[]) => a.map((x) => x.label);

test('Draft: Move to Planned and Fast-track to Active, both forms', () => {
  const a = forStatus('draft');
  assert.deepEqual(labels(a), ['Move to Planned', 'Fast-track to Active']);
  assert.ok(a.every((x) => x.kind === 'form'));
  assert.deepEqual(a.map((x) => x.key), ['to-planned', 'to-active']);
});

test('Planned: Make Active, then Close as Abandoned… last as a link to the Closing page', () => {
  const a = forStatus('planned');
  assert.deepEqual(labels(a), ['Make Active', 'Close as Abandoned…']);
  assert.equal(a[1].kind, 'danger-link');
  assert.equal(a[1].href, '#/projects/p1/closing');
});

test('Active: Defer, then Close… last', () => {
  const a = forStatus('active');
  assert.deepEqual(labels(a), ['Defer', 'Close…']);
  assert.equal(a.at(-1)?.kind, 'danger-link');
});

test('Active as the PM: Change stage comes right after the moves that do not close', () => {
  const a = forStatus('active', { mayChangeStage: true, mayPrepare: true, mayDelegate: true });
  assert.deepEqual(labels(a), ['Defer', 'Change stage', 'Prepare closure', 'Let the PM close this project', 'Close…']);
  const stage = a.find((x) => x.key === 'change-stage');
  assert.equal(stage?.kind, 'form');
});

test('Change stage alone, with no moves, still gives a section', () => {
  const a = manageActions({ ...base, transitions: [], mayChangeStage: true });
  assert.deepEqual(a.map((x) => x.key), ['change-stage']);
});

test('Prepare closure is a link to the Closing page; letting the PM close is a form, taking it back acts at once', () => {
  const a = forStatus('active', { mayPrepare: true, mayDelegate: true });
  const prep = a.find((x) => x.key === 'prepare-closure');
  assert.equal(prep?.kind, 'link');
  assert.equal(prep?.href, '#/projects/p1/closing');
  assert.equal(a.find((x) => x.key === 'delegate-close')?.kind, 'form');
  const back = forStatus('active', { mayDelegate: true, delegated: true }).find((x) => x.key === 'delegate-close');
  assert.equal(back?.label, "Take back the Project Manager's permission to close");
  assert.equal(back?.kind, 'action');
});

test('Deferred: Resume, then Close… last', () => {
  assert.deepEqual(labels(forStatus('deferred', { mayPrepare: true })), ['Resume', 'Prepare closure', 'Close…']);
});

test('Closed: Reopen, and Archive when the person may archive', () => {
  assert.deepEqual(labels(forStatus('closed')), ['Reopen']);
  assert.deepEqual(labels(forStatus('closed', { mayArchive: true })), ['Reopen', 'Archive']);
});

test('Archived (still Closed): Unarchive', () => {
  assert.deepEqual(labels(forStatus('closed', { mayArchive: true, archived: true })), ['Reopen', 'Unarchive']);
});

test('no moves and no rights give no actions, so no Manage section (Review Focus 2)', () => {
  assert.deepEqual(manageActions({ ...base, transitions: [] }), []);
  // A Member has no lifecycle move in any status.
  for (const s of ['draft', 'planned', 'active', 'deferred', 'closed'] as const) {
    assert.deepEqual(manageActions({ ...base, transitions: transitionsFor(s, ['member'], false) }), []);
  }
});

test('every danger link comes after every other action and goes to the Closing page', () => {
  for (const s of ['draft', 'planned', 'active', 'deferred', 'closed'] as const) {
    const a = forStatus(s, { mayChangeStage: true, mayPrepare: true, mayDelegate: true, mayArchive: true });
    const firstDanger = a.findIndex((x) => x.kind === 'danger-link');
    if (firstDanger === -1) continue;
    assert.ok(a.slice(firstDanger).every((x) => x.kind === 'danger-link'), s);
    assert.ok(a.slice(firstDanger).every((x) => x.href === '#/projects/p1/closing'), s);
    assert.ok(a.slice(firstDanger).every((x) => x.label.endsWith('…')), s);
  }
});

test('an administrator alone may Resume a Deferred project, and nothing else', () => {
  assert.deepEqual(labels(manageActions({ ...base, transitions: transitionsFor('deferred', [], true) })), ['Resume']);
});

test('a form for a move carries its transition', () => {
  const a = forStatus('active');
  assert.equal(a[0].transition?.to, 'deferred');
});

const stage = (name: string, startedAt: string, endedAt: string | null = null) => ({ stage: name, substage: null, startedAt, endedAt, stopped: null, reason: null });
const change = (from: ProjectStatus, to: ProjectStatus, at: string, reason: string | null = null) => ({ from, to, at, reason, outcome: null, fastTrack: false, actor: 'Aisyah Rahman' });
const deletion = (at: string): HistoryLine => ({ at, kind: 'task', action: 'deleted', actor: 'Daniel Tan', reason: 'Duplicate' });

test('historyRows merges stages, status changes and deletions, newest first', () => {
  const rows = historyRows({
    stages: [stage('Initiation', '2026-11-01T01:00:00Z', '2026-11-10T01:00:00Z'), stage('Delivery', '2026-11-10T01:00:00Z')],
    statusChanges: [change('draft', 'active', '2026-11-01T01:00:00Z', 'Urgent')],
    deletions: [deletion('2026-11-20T03:00:00Z')],
  });
  assert.deepEqual(rows.map((r) => r.kind), ['Deletion', 'Stage', 'Status', 'Stage']);
  assert.match(rows[1].what, /^Delivery/);
  assert.match(rows[1].what, /\(current\)/);
  assert.equal(rows[2].what, 'Draft → Active');
  assert.equal(rows[2].who, 'Aisyah Rahman');
  assert.equal(rows[2].details, 'Urgent');
  assert.equal(rows[0].who, 'Daniel Tan');
  assert.match(rows[0].what, /^A task was deleted by Daniel Tan/);
  assert.ok(rows[0].deletion);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
});

test('historyRows keeps a stable order for equal times: status changes, then stages, then deletions', () => {
  const at = '2026-11-05T01:00:00Z';
  const rows = historyRows({ stages: [stage('A', at), stage('B', at)], statusChanges: [change('planned', 'active', at)], deletions: [deletion(at)] });
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.what.slice(0, 1)}`), ['Status:P', 'Stage:A', 'Stage:B', 'Deletion:A']);
});

test('historyRows includes import lines when given, as Import', () => {
  const rows = historyRows({ stages: [], statusChanges: [], deletions: [], events: [{ id: 'e1', kind: 'import', at: '2026-11-02T00:00:00Z', detail: {}, reason: null, actor: 'Mei Lin' }] });
  assert.equal(rows[0].kind, 'Import');
  assert.equal(rows[0].who, 'Mei Lin');
  assert.match(rows[0].what, /imported/);
});

const line = { delegated: true, mayPrepare: false, markedTasks: 0, flags: 0, ownerOrSponsor: false, closable: true };
test('the delegation line shows to the delegated PM, who may prepare the closure', () => {
  assert.equal(showDelegationLine({ ...line, mayPrepare: true }), true);
});
test('the delegation line shows to a deputy who sees flags or tasks needing a new due date', () => {
  assert.equal(showDelegationLine({ ...line, flags: 2 }), true);
  assert.equal(showDelegationLine({ ...line, markedTasks: 1 }), true);
});
test('the delegation line shows to an Owner or Sponsor while the project can close, not after', () => {
  assert.equal(showDelegationLine({ ...line, ownerOrSponsor: true }), true);
  assert.equal(showDelegationLine({ ...line, ownerOrSponsor: true, closable: false }), false);
});
test('a plain Member, or no delegation, gets no delegation line', () => {
  assert.equal(showDelegationLine(line), false);
  assert.equal(showDelegationLine({ ...line, delegated: false, mayPrepare: true, ownerOrSponsor: true }), false);
});

test('historyRows of nothing is empty', () => {
  assert.deepEqual(historyRows({ stages: [], statusChanges: [], deletions: [] }), []);
});
