import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type GuideInput, buildGuide } from './setup-guide';

const REGISTERED = new Date('2026-12-06T09:00:00Z');
const NOW = new Date('2026-12-06T12:00:00Z');

const notDone = { done: false, skipped: false };
function base(): GuideInput {
  return {
    closedAt: null,
    holds: {},
    steps: Object.fromEntries(['organisation', 'signin', 'logos', 'second_admin', 'recovery', 'mailbox', 'test_email', 'calendar', 'backups', 'department', 'users', 'project', 'storage', 'updates'].map((k) => [k, { ...notDone }])),
    custodianRecorded: false,
    everSucceeded: false,
    backupStatus: 'none',
    storageWorst: 'unknown',
    firstBackup: { phase: 'quiet', dueBy: new Date(REGISTERED.getTime() + 14 * 86_400_000), daysLeft: 14, day: 0 },
    aiApprovedModel: false,
    aiLimitsSaved: false,
    confirmations: {},
  };
}
const line = (i: GuideInput, key: string) => {
  const l = buildGuide(i).lines.find((x) => x.key === key);
  assert.ok(l, key);
  return l;
};

describe('setup guide lines', () => {
  test('lines are the 19 keys in order', () => {
    const g = buildGuide(base());
    assert.deepEqual(g.lines.map((l) => l.key), [
      'database_account', 'protected_key', 'key_copies',
      'first_backup', 'schedule', 'drill', 'updater',
      'organisation', 'second_admin', 'recovery', 'mailbox', 'test_email', 'calendar', 'ai', 'signin', 'logos', 'storage',
      'real_use', 'https',
    ]);
    assert.equal(g.total, 16);
    assert.ok(g.lines.every((l) => l.explanation.length >= 1 && l.explanation.length <= 160), 'explanations 1-160');
    assert.ok(g.lines.every((l) => l.text.length > 0));
  });

  test('nothing done', () => {
    const g = buildGuide(base());
    assert.equal(g.done, 0);
    assert.ok(g.lines.filter((l) => l.kind !== 'optional').every((l) => !l.done));
    assert.equal(g.firstBackup?.phase, 'quiet');
    assert.equal(g.firstBackup?.daysLeft, 14);
    assert.equal(g.firstBackup?.dueBy, '2026-12-20T09:00:00.000Z');
    assert.equal(g.closedAt, null);
  });

  test('auto lines follow the go-live conditions', () => {
    const i = base();
    i.holds = { database_account: true, protected_key: true, organisation: true, second_admin: true, backups: true, updates: true };
    const g = buildGuide(i);
    for (const k of ['database_account', 'protected_key', 'organisation', 'second_admin', 'drill', 'updater']) {
      assert.equal(g.lines.find((l) => l.key === k)?.done, true, k);
    }
    assert.equal(g.done, 6);
  });

  test('schedule needs a healthy backup and a storage reading', () => {
    const i = base();
    i.everSucceeded = true;
    i.backupStatus = 'healthy';
    assert.equal(line(i, 'schedule').done, false);
    i.storageWorst = 'normal';
    assert.equal(line(i, 'schedule').done, true);
    i.storageWorst = 'warning';
    assert.equal(line(i, 'schedule').done, true);
    i.backupStatus = 'last_failed';
    assert.equal(line(i, 'schedule').done, false);
  });

  test('first backup done but schedule lapsed', () => {
    const i = base();
    i.everSucceeded = true;
    i.backupStatus = 'target_exceeded';
    i.storageWorst = 'normal';
    const g = buildGuide(i);
    assert.equal(g.lines.find((l) => l.key === 'first_backup')?.done, true);
    assert.equal(g.lines.find((l) => l.key === 'schedule')?.done, false);
    assert.equal(g.firstBackup, null);
  });

  test('real_use names what is missing', () => {
    const i = base();
    i.steps.department = { done: true, skipped: false };
    const l = line(i, 'real_use');
    assert.equal(l.done, false);
    assert.deepEqual(l.missing, ['real users', 'the first project']);
    i.steps.users = { done: true, skipped: false };
    i.steps.project = { done: true, skipped: false };
    assert.equal(line(i, 'real_use').done, true);
    assert.deepEqual(line(i, 'real_use').missing, []);
  });

  test('ai needs both an approved model and saved limits', () => {
    const i = base();
    i.aiApprovedModel = true;
    assert.equal(line(i, 'ai').done, false);
    i.aiLimitsSaved = true;
    assert.equal(line(i, 'ai').done, true);
    assert.match(line(i, 'ai').explanation, /go-live/);
  });

  test('optional skipped counts as settled but not in total', () => {
    const i = base();
    i.steps.storage = { done: true, skipped: true };
    const g = buildGuide(i);
    const s = g.lines.find((l) => l.key === 'storage');
    assert.equal(s?.done, true);
    assert.equal(s?.skipped, true);
    assert.equal(g.total, 16);
    assert.equal(g.done, 0);
  });

  test('checklist-confirm lines follow the go-live ticks and say where to tick', () => {
    const i = base();
    assert.match(line(i, 'calendar').waiting ?? '', /go-live checklist/);
    i.steps.calendar = { done: true, skipped: false };
    assert.equal(line(i, 'calendar').done, true);
    assert.equal(line(i, 'calendar').waiting, undefined);
  });

  test('recovery waiting text once the custodian is recorded', () => {
    const i = base();
    i.custodianRecorded = true;
    assert.match(line(i, 'recovery').waiting ?? '', /^Custodian recorded\./);
  });

  test('a confirmation is shown with who, when and the note', () => {
    const i = base();
    i.confirmations.https = { by: { id: 'u1', name: 'Alex Admin' }, at: NOW, note: 'Signed off' };
    const l = line(i, 'https');
    assert.equal(l.done, true);
    assert.deepEqual(l.confirmedBy, { id: 'u1', name: 'Alex Admin' });
    assert.equal(l.confirmedAt, NOW.toISOString());
    assert.equal(l.note, 'Signed off');
    assert.equal(line(i, 'key_copies').done, false);
  });

  test('page links and INSTALL sections', () => {
    const i = base();
    assert.equal(line(i, 'second_admin').link, '#/people');
    assert.equal(line(i, 'second_admin').linkText, 'Open Administrators');
    assert.equal(line(i, 'protected_key').link, 'INSTALL.md, the section on Protected key');
  });
});

describe('mailbox line on SMTP', () => {
  test('never says the step is not needed: the checklist still waits for its tick', () => {
    const l = buildGuide(base()).lines.find((x) => x.key === 'mailbox');
    assert.doesNotMatch(l?.explanation ?? '', /not needed/i);
    assert.match(l?.explanation ?? '', /SMTP/);
    assert.match(l?.explanation ?? '', /go-live checklist/);
  });
});
