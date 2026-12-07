/**
 * Home's Organisation items (11a.5 spec 5.3), the pure part: tiles and charts over the projects a leadership grant covers
 * or, for an Enterprise Administrator, the whole organisation. Both sources give the same units (every status but
 * archived Closed; a parent counts through its sub-projects, never itself), so a leader and an Administrator over the
 * same projects see the same numbers. Counts and department names only: no project name and no record text.
 */
import type { HomeItemKey } from '../dashboards/home-items';
import { percent } from '../dashboards/measures';
import type { HomeOrgUnit } from '../leadership/summary.service';
import type { ProjectStatus } from '../projects/matrix';
import { type ChartValue, type HomeValue, type TileValue, addDays, countTile, weekLabel } from './home-figures';

export type OrgSource = 'leadership' | 'admin';

/** One project counted by the Organisation items: the approved summary fields only. Both sources give these. */
export type OrgUnit = HomeOrgUnit;

/** Weekly counts of tasks that became overdue (Mondays, first to last), for Administrators. */
export type OrgTrend = { weeks: string[]; counts: number[] };

/** Departments on a per-department chart before "and n more". */
export const MAX_DEPTS = 10;
const ALL_STATUSES: readonly { status: ProjectStatus; label: string }[] = [
  { status: 'draft', label: 'Draft' },
  { status: 'planned', label: 'Planned' },
  { status: 'active', label: 'Active' },
  { status: 'deferred', label: 'Deferred' },
  { status: 'closed', label: 'Closed' },
];
const ALL = ALL_STATUSES.map((s) => s.status).join(',');

/**
 * Where each number opens (spec 5.3): the Leadership page for leaders, the Analytics panels for Administrators. Every
 * link names exactly the statuses it counts (ruling R8), as both pages default to Planned, Active and Deferred: the
 * Active projects tile opens Active only; the task figures count every status.
 */
function links(source: OrgSource) {
  if (source === 'leadership') {
    return {
      active: '#/leadership?status=active',
      problems: `#/leadership?sort=overdue&status=${ALL}`,
      status: (s: ProjectStatus) => `#/leadership?status=${s}`,
      department: (id: string) => `#/leadership?status=${ALL}&department=${id}`,
    };
  }
  return {
    active: '#/analytics?panel=progress&status=active',
    problems: `#/analytics?panel=problems&status=${ALL}`,
    status: (s: ProjectStatus) => `#/analytics?panel=progress&status=${s}`,
    // Owned only: each project counts under its owning department, as the bars do.
    department: (id: string) => `#/analytics?panel=progress&status=${ALL}&department=${id}&ownership=owned`,
  };
}

type Dept = { id: string; name: string; overdue: number; blocked: number; done: number; due: number };

function departments(units: OrgUnit[]): Dept[] {
  const out = new Map<string, Dept>();
  for (const u of units) {
    const d = out.get(u.departmentId) ?? { id: u.departmentId, name: u.department, overdue: 0, blocked: 0, done: 0, due: 0 };
    d.overdue += u.overdue;
    d.blocked += u.blocked;
    d.done += u.onTime?.done ?? 0;
    d.due += u.onTime?.due ?? 0;
    out.set(u.departmentId, d);
  }
  return [...out.values()];
}
const byName = (a: Dept, b: Dept) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export function orgItems(source: OrgSource, units: OrgUnit[], trend: OrgTrend | null): Partial<Record<HomeItemKey, HomeValue>> {
  const to = links(source);
  const where = source === 'admin' ? 'Across the organisation' : 'Across the projects you oversee';
  const sum = (f: (u: OrgUnit) => number) => units.reduce((s, u) => s + f(u), 0);
  const count = (s: ProjectStatus) => units.filter((u) => u.status === s).length;
  const depts = departments(units);

  const active: TileValue = { kind: 'tile', value: count('active'), note: `${count('planned')} Planned, ${count('deferred')} Deferred`, link: to.active, tone: 'none' };

  const byState: ChartValue = {
    kind: 'chart',
    shape: 'bars',
    title: 'Projects by state',
    period: 'Now, archived Closed projects left out',
    series: [{ key: 'projects', label: 'Projects', tone: 'none' }],
    rows: ALL_STATUSES.map((s) => ({ label: s.label, cells: [{ value: count(s.status), link: to.status(s.status) }] })),
    more: 0,
    unit: 'count',
    ...(units.length === 0 ? { empty: 'No projects to show yet.' } : {}),
  };

  const worst = [...depts].sort((a, b) => b.overdue + b.blocked - (a.overdue + a.blocked) || byName(a, b));
  const byDept: ChartValue = {
    kind: 'chart',
    shape: 'grouped',
    title: 'Overdue and blocked tasks by department',
    period: 'Now, by owning department',
    series: [
      { key: 'overdue', label: 'Overdue', tone: 'overdue' },
      { key: 'blocked', label: 'Blocked', tone: 'blocked' },
    ],
    rows: worst.slice(0, MAX_DEPTS).map((d) => ({ label: d.name, cells: [{ value: d.overdue, link: to.department(d.id) }, { value: d.blocked, link: to.department(d.id) }] })),
    more: Math.max(0, worst.length - MAX_DEPTS),
    unit: 'count',
    ...(depts.length === 0 ? { empty: 'No departments to show yet.' } : {}),
  };

  const named = [...depts].sort(byName);
  const onTimeByDept: ChartValue = {
    kind: 'chart',
    shape: 'bars',
    title: 'On time by department',
    period: 'Tasks due so far, by owning department',
    series: [{ key: 'value', label: 'Done', tone: 'done' }],
    rows: named.slice(0, MAX_DEPTS).map((d) => ({
      label: d.name,
      cells: [d.due > 0 ? { value: percent(d.done, d.due), link: to.department(d.id) } : { value: null, text: 'Nothing due yet', link: to.department(d.id) }],
    })),
    more: Math.max(0, named.length - MAX_DEPTS),
    unit: 'percent',
    ...(depts.length === 0 ? { empty: 'No departments to show yet.' } : {}),
  };

  const items: Partial<Record<HomeItemKey, HomeValue>> = {
    'org.active': active,
    'org.overdue': countTile(sum((u) => u.overdue), where, to.problems, 'overdue'),
    'org.blocked': countTile(sum((u) => u.blocked), where, to.problems, 'blocked'),
    'org.risks': countTile(sum((u) => u.risks), 'Open High and Critical risks', to.problems, 'attention'),
    'org.byState': byState,
    'org.byDept': byDept,
    'org.onTimeByDept': onTimeByDept,
  };
  if (source === 'admin' && trend) items['org.trend'] = trendChart(trend);
  return items;
}

/** A flow, not a count at each week's end: the title and the series say "became overdue". */
export function trendChart(trend: OrgTrend): ChartValue {
  const total = trend.counts.reduce((s, n) => s + n, 0);
  return {
    kind: 'chart',
    shape: 'columns',
    title: 'Tasks that became overdue each week',
    period: 'Last 12 weeks',
    series: [{ key: 'became_overdue', label: 'Became overdue', tone: 'overdue' }],
    rows: trend.weeks.map((w, i) => ({ label: weekLabel(w, addDays(w, 6)), cells: [{ value: trend.counts[i] ?? 0, link: `#/analytics?panel=trends&status=${ALL}` }] })),
    more: 0,
    unit: 'count',
    ...(total === 0 ? { empty: 'No tasks became overdue in the last 12 weeks.' } : {}),
  };
}
