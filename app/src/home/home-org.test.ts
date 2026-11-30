import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ChartValue } from './home-figures';
import { MAX_DEPTS, type OrgUnit, orgItems, trendChart } from './home-org';

const ALL = 'draft,planned,active,deferred,closed';
const unit = (id: string, name: string, overdue: number, blocked = 0, onTime: OrgUnit['onTime'] = null): OrgUnit => ({
  status: 'active', departmentId: id, department: name, overdue, blocked, risks: 0, onTime,
});
const labels = (c: ChartValue) => c.rows.map((r) => r.label);

describe('orgItems (pure)', () => {
  // 12 departments: D01..D12, each with overdue 1 except two tied leaders and a blocked-heavy one.
  const units: OrgUnit[] = Array.from({ length: 12 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return unit(`id${n}`, `Dept ${n}`, 1, 0, { done: i, due: 12 });
  });
  units.push(unit('id05', 'Dept 05', 4)); // Dept 05: 5 in all
  units.push(unit('id09', 'Dept 09', 0, 4)); // Dept 09: 5 in all (blocked count too)
  units.push(unit('id03', 'Dept 03', 2)); // Dept 03: 3

  test('org.byDept: at most 10, overdue + blocked desc, then name; more is the rest', () => {
    const c = orgItems('admin', units, null)['org.byDept'] as ChartValue;
    assert.equal(MAX_DEPTS, 10);
    assert.equal(c.rows.length, 10);
    assert.equal(c.more, 2);
    assert.deepEqual(labels(c), ['Dept 05', 'Dept 09', 'Dept 03', 'Dept 01', 'Dept 02', 'Dept 04', 'Dept 06', 'Dept 07', 'Dept 08', 'Dept 10']);
    assert.deepEqual(c.rows[1].cells.map((x) => x.value), [1, 4]);
    assert.equal(c.rows[0].cells[0].link, `#/analytics?panel=progress&status=${ALL}&department=id05&ownership=owned`);
  });

  test('org.onTimeByDept: at most 10 by name; more is the rest', () => {
    const c = orgItems('leadership', units, null)['org.onTimeByDept'] as ChartValue;
    assert.equal(c.rows.length, 10);
    assert.equal(c.more, 2);
    assert.deepEqual(labels(c), Array.from({ length: 10 }, (_, i) => `Dept ${String(i + 1).padStart(2, '0')}`));
    assert.equal(c.rows[0].cells[0].value, 0);
    assert.equal(c.rows[6].cells[0].value, 50, 'Dept 07: 6 of 12');
    assert.equal(c.rows[0].cells[0].link, `#/leadership?status=${ALL}&department=id01`);
  });

  test('a tie on name is broken by id; nothing due shows text, not a zero', () => {
    const c = orgItems('admin', [unit('b', 'Same', 1), unit('a', 'Same', 1)], null);
    assert.deepEqual((c['org.byDept'] as ChartValue).rows.map((r) => r.cells[0].link?.match(/department=(\w+)/)?.[1]), ['a', 'b']);
    assert.deepEqual((c['org.onTimeByDept'] as ChartValue).rows[0].cells[0], { value: null, text: 'Nothing due yet', link: `#/analytics?panel=progress&status=${ALL}&department=a&ownership=owned` });
  });

  test('every tile link names exactly the statuses it counts', () => {
    assert.equal((orgItems('admin', units, null)['org.active'] as { link: string }).link, '#/analytics?panel=progress&status=active');
    assert.equal((orgItems('leadership', units, null)['org.active'] as { link: string }).link, '#/leadership?status=active');
    for (const source of ['admin', 'leadership'] as const) {
      const items = orgItems(source, units, null);
      for (const k of ['org.overdue', 'org.blocked', 'org.risks'] as const) {
        assert.match((items[k] as { link: string }).link, new RegExp(`status=${ALL}$`), `${source} ${k}`);
      }
    }
    assert.equal(orgItems('leadership', units, { weeks: ['2026-11-02'], counts: [1] })['org.trend'], undefined);
    assert.equal(trendChart({ weeks: ['2026-11-02'], counts: [1] }).rows[0].cells[0].link, `#/analytics?panel=trends&status=${ALL}`);
  });
});
