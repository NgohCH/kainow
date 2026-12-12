/**
 * The address of a page and the filters a list reads from it (11a.5 spec section 7). Every number on Home links to the
 * list behind it, so those lists take their filters from the query string. Pure: a value that is not understood is
 * left out, never thrown, and the page then shows itself unfiltered.
 */
import { type Filters, queryToFilters, VIEW_PANELS, type ViewPanel } from './analytics.ts';
import { dayLabel, type NeedsYouItem } from './dashboard.ts';
import { type ProjectStatus, STATUS_LABEL } from './projects.ts';
import { KIND_GROUP } from './ui/attention.ts';

export type NeedsYouKind = NeedsYouItem['kind'];

/** The path (`#/my-tasks`) and the query (`show=overdue`) of a hash. An empty hash is Home. */
export function parseRoute(hash: string): { path: string; query: URLSearchParams } {
  const h = hash && hash !== '#' ? hash : '#/';
  const at = h.indexOf('?');
  if (at < 0) return { path: h, query: new URLSearchParams() };
  return { path: h.slice(0, at) || '#/', query: new URLSearchParams(h.slice(at + 1)) };
}

/** What Home says when it is shown in place of a page this person cannot open, or that does not exist (D166 item 17). */
export const REFUSED_PAGE = "You can't open that page. Ask the project's Project Manager if you need it.";
/** The same for Leadership: that access is an organisation grant from the Administrator, not a project's to give. */
export const REFUSED_LEADERSHIP = "You can't open Leadership. Leadership access is given by the Administrator: ask them if you need it.";

/** What Home says in place of the page at this address. */
export function refusedPageText(hash: string): string {
  return parseRoute(hash).path === '#/leadership' ? REFUSED_LEADERSHIP : REFUSED_PAGE;
}

/**
 * Whether an address is Home's own: the empty address, `#/`, and the landing places of a sign-in (`#/signed-in`,
 * `#/sign-in?failed=…`, `#/setup/<token>`). Any other address that ends on Home is a page the person cannot open.
 */
export function isHomeAddress(hash: string): boolean {
  const { path } = parseRoute(hash);
  return path === '#/' || path === '#/signed-in' || path === '#/sign-in' || path.startsWith('#/setup/');
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day written YYYY-MM-DD (not 2026-02-30, and not year 0000: there is no year zero). */
export const isDay = (d: string | null | undefined): d is string =>
  !!d && DAY_RE.test(d) && !d.startsWith('0000') && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const pick = <T extends string>(allowed: readonly T[], v: string | null): T | undefined => (v !== null && (allowed as readonly string[]).includes(v) ? (v as T) : undefined);
const STATUSES = Object.keys(STATUS_LABEL) as ProjectStatus[];

// ---- My tasks ---------------------------------------------------------------------------------------------------------

export const MY_SHOWS = ['overdue', 'due-soon', 'completed'] as const;
export type MyShow = (typeof MY_SHOWS)[number];
export const MY_STATUSES = ['not_started', 'in_progress', 'blocked'] as const;
export type MyTasksFilter = { show?: MyShow; status?: (typeof MY_STATUSES)[number]; due?: { from: string; to: string }; project?: string };

export function myTasksFilter(q: URLSearchParams): MyTasksFilter {
  const out: MyTasksFilter = {};
  const show = pick(MY_SHOWS, q.get('show'));
  if (show) out.show = show;
  const status = pick(MY_STATUSES, q.get('status'));
  if (status) out.status = status;
  const [from, to, ...rest] = (q.get('due') ?? '').split('..');
  if (rest.length === 0 && isDay(from) && isDay(to) && from <= to) out.due = { from, to };
  const project = q.get('project');
  if (project && ID_RE.test(project)) out.project = project;
  return out;
}

// ---- Needs you --------------------------------------------------------------------------------------------------------

export const NEEDS_YOU_KINDS = Object.keys(KIND_GROUP) as NeedsYouKind[];

export function needsYouFilter(q: URLSearchParams): { kind?: NeedsYouKind } {
  const kind = pick(NEEDS_YOU_KINDS, q.get('kind'));
  return kind ? { kind } : {};
}

/** The kind as the chip names it. */
export const KIND_WORDS: Record<NeedsYouKind, string> = {
  approval: 'proposals to approve',
  minutes: 'minutes to approve',
  question: 'questions to resolve',
  copies: 'copies to check',
  deadline_review: 'deadline reviews',
  resources: 'resources to arrange',
  overdue: 'overdue items',
  blocked: 'blocked items',
  due_soon: 'items due soon',
  risk_review: 'risk reviews due',
  proposal: 'proposals to review',
  role_request: 'Owner and Sponsor requests',
};

// ---- Projects ---------------------------------------------------------------------------------------------------------

export const PROJECT_HAS = ['overdue', 'blocked', 'risks', 'questions', 'due', 'not_started', 'in_progress', 'completed'] as const;
export type ProjectHas = (typeof PROJECT_HAS)[number];
export type ProjectsFilter = { has?: ProjectHas; from?: string; to?: string; status?: ProjectStatus; sort?: 'onTime' };

export function projectsFilter(q: URLSearchParams): ProjectsFilter {
  const out: ProjectsFilter = {};
  const has = pick(PROJECT_HAS, q.get('has'));
  if (has === 'due') {
    const from = q.get('from');
    const to = q.get('to');
    if (from === 'overdue' && to === 'overdue') Object.assign(out, { has, from, to });
    else if (isDay(from) && isDay(to) && from <= to) Object.assign(out, { has, from, to });
  } else if (has) out.has = has;
  const status = pick(STATUSES, q.get('status'));
  if (status) out.status = status;
  if (q.get('sort') === 'onTime') out.sort = 'onTime';
  return out;
}

/** The query `GET /dashboard/home/projects` takes for a `has=` filter. */
export function behindQuery(f: ProjectsFilter): string | null {
  if (!f.has) return null;
  const q = new URLSearchParams({ has: f.has });
  if (f.has === 'due' && f.from && f.to) {
    q.set('from', f.from);
    q.set('to', f.to);
  }
  return q.toString();
}

const HAS_WORDS: Record<Exclude<ProjectHas, 'due'>, { what: string; one: string; many: string }> = {
  overdue: { what: 'overdue tasks', one: 'overdue task', many: 'overdue tasks' },
  blocked: { what: 'blocked tasks', one: 'blocked task', many: 'blocked tasks' },
  risks: { what: 'significant risks', one: 'significant risk', many: 'significant risks' },
  questions: { what: 'open questions', one: 'open question', many: 'open questions' },
  not_started: { what: 'tasks not started', one: 'task not started', many: 'tasks not started' },
  in_progress: { what: 'tasks in progress', one: 'task in progress', many: 'tasks in progress' },
  completed: { what: 'completed tasks', one: 'completed task', many: 'completed tasks' },
};
const rangeWords = (from: string, to: string) => (from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`);

/** What a `has=` filter counts, as a phrase ("overdue tasks", "tasks due 7 Dec 2026 to 13 Dec 2026"), and its unit. */
export function hasWords(f: ProjectsFilter): { what: string; one: string; many: string } | null {
  if (!f.has) return null;
  if (f.has !== 'due') return HAS_WORDS[f.has];
  if (f.from === 'overdue') return HAS_WORDS.overdue;
  return { what: `tasks due ${rangeWords(f.from ?? '', f.to ?? '')}`, one: 'task due', many: 'tasks due' };
}

/** "3 projects have overdue tasks (12 tasks)": the line above the table of projects behind a number. */
export function behindLine(f: ProjectsFilter, projects: number, total: number): string {
  const w = hasWords(f);
  if (!w) return '';
  const unit = f.has === 'risks' ? (total === 1 ? 'risk' : 'risks') : f.has === 'questions' ? (total === 1 ? 'question' : 'questions') : total === 1 ? 'task' : 'tasks';
  if (projects === 0) return `No project has ${w.what}.`;
  return `${projects} ${projects === 1 ? 'project has' : 'projects have'} ${w.what} (${total} ${unit})`;
}

/** One project's count in the "Behind this number" column: "5 overdue tasks". */
export function behindCell(f: ProjectsFilter, count: number): string {
  const w = hasWords(f);
  if (!w) return String(count);
  return `${count} ${count === 1 ? w.one : w.many}`;
}

// ---- Leadership and Analytics -----------------------------------------------------------------------------------------

export type LeadershipFilter = { statuses?: ProjectStatus[]; department?: string; sort?: 'overdue' };

export function leadershipFilter(q: URLSearchParams): LeadershipFilter {
  const out: LeadershipFilter = {};
  const listed = (q.get('status') ?? '').split(',').map((s) => s.trim());
  const statuses = STATUSES.filter((s) => listed.includes(s));
  if (statuses.length > 0) out.statuses = statuses;
  const department = q.get('department');
  if (department && ID_RE.test(department)) out.department = department;
  if (q.get('sort') === 'overdue') out.sort = 'overdue';
  return out;
}

export function analyticsFilter(q: URLSearchParams): { panel?: ViewPanel; filters: Filters } {
  const panel = pick(VIEW_PANELS, q.get('panel'));
  const filters = queryToFilters(q.toString());
  return panel ? { panel, filters } : { filters };
}

// ---- The chip ---------------------------------------------------------------------------------------------------------

export type FilterChipModel = { text: string; clearHref: string; clearLabel: string };

/** The removable chip of an active filter ("Showing: overdue ✕"); removing it opens `clearHref`, the page with no filter. */
export function filterChip(label: string, clearHref: string): FilterChipModel {
  return { text: `Showing: ${label}`, clearHref, clearLabel: `Remove the filter: ${label}` };
}

const STATUS_WORDS: Record<(typeof MY_STATUSES)[number], string> = { not_started: 'not started', in_progress: 'in progress', blocked: 'blocked' };
const SHOW_WORDS: Record<MyShow, string> = { overdue: 'overdue', 'due-soon': 'due soon', completed: 'completed in the last 30 days' };

/** The chip of My tasks' address filters, or null when there are none (a project alone is shown by its own select). */
export function myTasksChip(f: MyTasksFilter): FilterChipModel | null {
  const parts = [f.show && SHOW_WORDS[f.show], f.status && STATUS_WORDS[f.status], f.due && `due ${rangeWords(f.due.from, f.due.to)}`].filter(Boolean) as string[];
  return parts.length === 0 ? null : filterChip(parts.join(', '), '#/my-tasks');
}

export function needsYouChip(f: { kind?: NeedsYouKind }): FilterChipModel | null {
  return f.kind ? filterChip(KIND_WORDS[f.kind], '#/needs-you') : null;
}

export function projectsChip(f: ProjectsFilter): FilterChipModel | null {
  const w = hasWords(f);
  if (w) return filterChip(`projects with ${w.what}`, '#/projects');
  if (f.sort === 'onTime') return filterChip('current projects by on-time completion', '#/projects');
  return null;
}
