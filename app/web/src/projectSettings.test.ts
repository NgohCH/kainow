import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type GlanceRow, digestSource, projectGlanceRows } from './projectSettings.ts';

const existing: GlanceRow[] = [{ key: 'dayCounting', setting: 'Day counting', value: 'Working Days', source: 'The organisation', who: 'You may change this.' }];

test('projectGlanceRows adds Approvals needed, Owning department and Record deletion after the existing rows, in that order', () => {
  const rows = projectGlanceRows({
    existing,
    approvals: { effective: 2, own: false, mayEdit: false },
    department: { name: 'Facilities', mayEdit: true },
    recordDeletion: { delegated: false, mayEdit: false },
  });
  assert.deepEqual(rows.map((r) => r.setting), ['Day counting', 'Approvals needed', 'Owning department', 'Record deletion']);
  assert.equal(rows[1].value, '2 approvals');
  assert.equal(rows[1].source, 'The organisation');
  assert.equal(rows[2].value, 'Facilities');
  assert.equal(rows[3].value, 'Owners and Sponsors only');
});

test('a row is left out when the person would not have seen that setting', () => {
  const rows = projectGlanceRows({ existing: [], approvals: null, department: null, recordDeletion: null });
  assert.deepEqual(rows, []);
});

test('who may change it follows the permission, and the project own count and delegation read as such', () => {
  const rows = projectGlanceRows({
    existing: [],
    approvals: { effective: 1, own: true, mayEdit: true },
    department: { name: 'Facilities', mayEdit: true },
    recordDeletion: { delegated: true, mayEdit: true },
  });
  assert.equal(rows[0].value, '1 approval');
  assert.equal(rows[0].source, 'Set for this project');
  assert.equal(rows[0].who, 'You may change this.');
  assert.equal(rows[2].value, 'Project Manager allowed');
});

test('the action-item email schedule never says "Set for this project" when none is set (audit L34)', () => {
  assert.equal(digestSource(false, false), 'Not set');
  assert.equal(digestSource(false, true), 'Not set');
  assert.equal(digestSource(true, true), 'Set for this project');
  assert.match(digestSource(true, false), /before the Administrator stopped/);
});
