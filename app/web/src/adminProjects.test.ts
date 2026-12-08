import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesSearch, roleSummary } from './adminProjects.ts';
import type { ProjectRole } from './projects.ts';

const h = (...roles: ProjectRole[]) => roles.map((role) => ({ role }));

test('role holders as a count, lead roles first (U17)', () => {
  assert.equal(roleSummary(h('member', 'pm', 'sponsor', 'owner', 'member', 'member', 'member', 'member', 'member')), 'PM, Owner, Sponsor, 6 members');
  assert.equal(roleSummary(h('sponsor', 'sponsor', 'member')), '2 Sponsors, 1 member');
  assert.equal(roleSummary(h('deputy_pm')), 'Deputy PM');
  assert.equal(roleSummary([]), 'None yet');
});

test('search matches every word in the name or the department', () => {
  const p = { name: 'Harbour works', owningDepartment: 'Operations' };
  assert.ok(matchesSearch(p, ''));
  assert.ok(matchesSearch(p, 'harb ops'.replace('ops', 'oper')));
  assert.ok(!matchesSearch(p, 'harbour finance'));
});
