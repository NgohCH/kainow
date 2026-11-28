/**
 * The parent's combined views (D144, spec §8), the pure part: the query, sorting and paging of sub-projects, progress,
 * and a grid cell's labels. No database here.
 */
import { BadRequestException } from '@nestjs/common';
import { isDueSoon } from '../records/board-fields';
import { type TaskStatus, taskIndicators } from '../records/tasks';
import { PROJECT_STATUSES, type ProjectStatus } from './matrix';

/** Sub-projects shown per page of the grid and of the sub-projects table. */
export const PAGE_SIZE = 10;

export const SORT_FIELDS = ['name', 'progress', 'overdue', 'blocked', 'dueSoon', 'activity'] as const;
export type SortField = (typeof SORT_FIELDS)[number];
export type SortDir = 'asc' | 'desc';

/** The grid's default state filter (spec §8): open sub-projects. */
export const DEFAULT_STATES: readonly ProjectStatus[] = ['draft', 'planned', 'active'];
export const TASK_STATUSES: readonly TaskStatus[] = ['not_started', 'in_progress', 'blocked', 'completed', 'cancelled'];

/** One sub-project's figures, as every combined view lists them. */
export interface SubProjectFigures {
  id: string;
  name: string;
  state: ProjectStatus;
  /** % of its shared copies Completed among those not Cancelled; null when it has none to count. */
  progress: number | null;
  /** Its live tasks (shared copies and local items) by the shared measures' rules. */
  overdue: number;
  blocked: number;
  dueSoon: number;
  /** The latest event in its history, UTC+8 ISO; null when there is none. */
  lastActivity: string | null;
}

/** Whole percent of `done` in `counted`, rounded down (100 only when all are done); null when nothing is counted. */
export function progressFromCounts(done: number, counted: number): number | null {
  return counted === 0 ? null : Math.floor((done * 100) / counted);
}

/** Progress from the shared copies' statuses: Completed among those not Cancelled. */
export function progressOf(copies: ReadonlyArray<{ status: string }>): number | null {
  const counted = copies.filter((c) => c.status !== 'cancelled');
  return progressFromCounts(counted.filter((c) => c.status === 'completed').length, counted.length);
}

const byName = (a: SubProjectFigures, b: SubProjectFigures): number =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

const valueOf = (s: SubProjectFigures, field: Exclude<SortField, 'name'>): number | string | null =>
  field === 'progress' ? s.progress : field === 'activity' ? s.lastActivity : s[field];

/**
 * Sorted by one field in one direction, ties by name. An empty progress or no activity is last in either direction.
 * Returns a new list.
 */
export function sortSubProjects<T extends SubProjectFigures>(list: readonly T[], sort: SortField, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...list].sort((a, b) => {
    if (sort === 'name') return sign * byName(a, b);
    const x = valueOf(a, sort);
    const y = valueOf(b, sort);
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1;
    const c = x < y ? -1 : x > y ? 1 : 0;
    return sign * c || byName(a, b);
  });
}

/** One page (1-based) of `size`; a page past the end shows the last one. */
export function pageOf<T>(list: readonly T[], page: number, size = PAGE_SIZE): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const shown = Math.min(Math.max(1, page), pages);
  return { items: list.slice((shown - 1) * size, shown * size), page: shown, pages };
}

export interface ViewQuery {
  page: number;
  sort: SortField;
  dir: SortDir;
  /** The sub-project states shown (the grid's filter; the sub-projects table splits by state instead). */
  states: ProjectStatus[];
  /** Task statuses: only rows with a copy in one of them on the page; null for every row. */
  statuses: TaskStatus[] | null;
}

/** The direction each field reads in when none is chosen: names A to Z, the least progress first, the largest counts and the latest activity first. */
const DEFAULT_DIR: Readonly<Record<SortField, SortDir>> = { name: 'asc', progress: 'asc', overdue: 'desc', blocked: 'desc', dueSoon: 'desc', activity: 'desc' };

const list = (v: unknown): string[] | null => {
  if (v === undefined || v === null || v === '') return null;
  const raw = Array.isArray(v) ? v : String(v).split(',');
  return raw.map((x) => String(x).trim()).filter((x) => x !== '');
};

/** `?page=&sort=&dir=&states=&statuses=` read and checked: 400 with the choices for anything else. Default: most overdue first. */
export function parseViewQuery(query: unknown): ViewQuery {
  const q = query && typeof query === 'object' ? (query as Record<string, unknown>) : {};
  let page = 1;
  if (q.page !== undefined && q.page !== '') {
    const n = Number(q.page);
    if (!Number.isInteger(n) || n < 1) throw new BadRequestException('Choose a page number from 1.');
    page = n;
  }
  const sort = q.sort === undefined || q.sort === '' ? 'overdue' : q.sort;
  if (typeof sort !== 'string' || !(SORT_FIELDS as readonly string[]).includes(sort)) {
    throw new BadRequestException(`Sort by one of: ${SORT_FIELDS.join(', ')}.`);
  }
  const dir = q.dir === undefined || q.dir === '' ? DEFAULT_DIR[sort as SortField] : q.dir;
  if (dir !== 'asc' && dir !== 'desc') throw new BadRequestException('Choose the direction: asc or desc.');
  const states = list(q.states);
  if (states && states.some((s) => !(PROJECT_STATUSES as readonly string[]).includes(s))) {
    throw new BadRequestException(`Choose states from: ${PROJECT_STATUSES.join(', ')}.`);
  }
  const statuses = list(q.statuses);
  if (statuses && statuses.some((s) => !(TASK_STATUSES as readonly string[]).includes(s))) {
    throw new BadRequestException(`Choose statuses from: ${TASK_STATUSES.join(', ')}.`);
  }
  return {
    page,
    sort: sort as SortField,
    dir,
    states: states && states.length > 0 ? PROJECT_STATUSES.filter((s) => states.includes(s)) : [...DEFAULT_STATES],
    statuses: statuses && statuses.length > 0 ? TASK_STATUSES.filter((s) => statuses.includes(s)) : null,
  };
}

/** What a grid cell needs of its copy. */
export interface CopyFacts {
  status: TaskStatus;
  dueOn: string;
  ownDates: boolean;
  deadlineReviewRequired: boolean;
}

/**
 * A grid cell's labels, in this order, by today's rules (spec §8): Overdue (`taskIndicators`), Due soon (the one due-soon
 * rule, to `soonEnd` by the sub-project's calendar), Own due date, Blocked.
 */
export function cellLabels(copy: CopyFacts, today: string, soonEnd: string): string[] {
  const ind = taskIndicators({
    status: copy.status, dueOn: copy.dueOn, parentDueOn: null, assigneeActive: true, invitationStatus: null, today, deadlineReviewRequired: copy.deadlineReviewRequired,
  });
  const labels: string[] = [];
  if (ind.overdue) labels.push('Overdue');
  else if (isDueSoon(copy, today, soonEnd)) labels.push('Due soon');
  if (copy.ownDates) labels.push('Own due date');
  if (copy.status === 'blocked') labels.push('Blocked');
  return labels;
}

/** An instant as UTC+8 ISO to the second: "2026-11-09T10:00:00+08:00". */
export function utc8Iso(at: Date): string {
  return `${new Date(at.getTime() + 8 * 3_600_000).toISOString().slice(0, 19)}+08:00`;
}
