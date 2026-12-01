import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byCardName } from './leadership-fields';

const order = (names: string[]) => names.map((name, i) => ({ id: `id-${String(i).padStart(2, '0')}`, name })).sort(byCardName).map((p) => p.name);

test('leadership cards go by name with numbers in number order, not as text', () => {
  assert.deepEqual(order(['Phase 10', 'Phase 2', 'Phase 1']), ['Phase 1', 'Phase 2', 'Phase 10']);
  assert.deepEqual(order(['Road 2027', 'Road 203', 'Road 99']), ['Road 99', 'Road 203', 'Road 2027']);
});

test('leadership card names ignore case, and equal names keep a fixed order by id', () => {
  assert.deepEqual(order(['beta', 'Alpha', 'alpha']), ['Alpha', 'alpha', 'beta']);
  const same = [{ id: 'b', name: 'Clinic' }, { id: 'a', name: 'clinic' }].sort(byCardName);
  assert.deepEqual(same.map((p) => p.id), ['a', 'b']);
});
