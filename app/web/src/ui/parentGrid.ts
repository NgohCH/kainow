/**
 * A parent project's combined views (D144, sub-projects spec §8, §11, §12): the grid's and the sub-projects table's page
 * and sort in the address, what a grid cell says, the narrow-screen picker, the lead column, and how sub-projects are
 * grouped under their parent in the Projects list, the side menu, Needs you and Reviews. Pure; the screens only draw it.
 */
import type { NeedsYouItem } from '../dashboard.ts';
import { plural } from '../format.ts';
import type { ProjectStatus } from '../projects.ts';
import { TASK_STATUS_LABEL, TASK_STATUS_MEANING, type TaskStatus } from '../records.ts';
import { MEANINGS, type Meaning } from './meanings.ts';

export const SORT_FIELDS = ['overdue', 'blocked', 'dueSoon', 'progress', 'name', 'activity'] as const;
export type SortField = (typeof SORT_FIELDS)[number];
export type SortDir = 'asc' | 'desc';
export interface ViewState { page: number; sort: SortField; dir: SortDir }

/**
 * The sort choices in words. Overdue, blocked and due soon count every item of a sub-project (shared and its own);
 * progress counts the shared items only, so the words say so.
 */
export const SORT_LABEL: Readonly<Record<SortField, string>> = {
  overdue: 'Overdue (all items)',
  blocked: 'Blocked (all items)',
  dueSoon: 'Due soon (all items)',
  progress: 'Progress (shared items)',
  name: 'Name',
  activity: 'Last activity',
};

/** The direction each field reads in when none is chosen, as the server's: names A to Z, least progress first, the rest largest or latest first. */
const DEFAULT_DIR: Readonly<Record<SortField, SortDir>> = { name: 'asc', progress: 'asc', overdue: 'desc', blocked: 'desc', dueSoon: 'desc', activity: 'desc' };
export const DEFAULT_VIEW: ViewState = { page: 1, sort: 'overdue', dir: 'desc' };

/** The page and sort of `#/projects/<id>/grid?page=&sort=&dir=` (or `…/sub-projects?…`); anything unknown reads as the default. */
export function parseGridQuery(hash: string): ViewState {
  const at = hash.indexOf('?');
  const q = new URLSearchParams(at < 0 ? '' : hash.slice(at + 1));
  const sortRaw = q.get('sort');
  const sort = (SORT_FIELDS as readonly string[]).includes(sortRaw ?? '') ? (sortRaw as SortField) : DEFAULT_VIEW.sort;
  const dirRaw = q.get('dir');
  const dir: SortDir = dirRaw === 'asc' || dirRaw === 'desc' ? dirRaw : DEFAULT_DIR[sort];
  const pageRaw = q.get('page');
  const n = pageRaw === null ? 1 : Number(pageRaw);
  const page = Number.isInteger(n) && n >= 1 ? n : 1;
  return { page, sort, dir };
}

/** The address of a page and sort of the grid or the sub-projects table; the default values are left out. */
export function gridAddress(projectId: string, tab: 'grid' | 'sub-projects', state: ViewState): string {
  const q = new URLSearchParams();
  if (state.page !== 1) q.set('page', String(state.page));
  if (state.sort !== DEFAULT_VIEW.sort) q.set('sort', state.sort);
  if (state.dir !== DEFAULT_DIR[state.sort]) q.set('dir', state.dir);
  const s = q.toString();
  return `#/projects/${projectId}/${tab}${s ? `?${s}` : ''}`;
}

/** The query string the server reads for that state. */
export const viewQuery = (state: ViewState): string => new URLSearchParams({ page: String(state.page), sort: state.sort, dir: state.dir }).toString();

/** One sub-project's figures, as the grid, the sub-projects table and the overview list them. */
export interface SubProjectFigures {
  id: string;
  name: string;
  state: ProjectStatus;
  /** % of its shared copies completed (Cancelled not counted); null when there is none to count. */
  progress: number | null;
  /** Every live item of the sub-project, shared and its own. */
  overdue: number;
  blocked: number;
  dueSoon: number;
  /** Its latest event, UTC+8 ISO; null when there is none. */
  lastActivity: string | null;
}

export interface GridCell { subProjectId: string; taskId: string | null; status: TaskStatus | null; labels: string[]; evidenceCount: number }
export interface GridRow { sharedItemId: string; title: string; stage: { id: string; name: string } | null; due: string; cells: GridCell[] }
export interface GridView {
  subProjects: SubProjectFigures[];
  page: number;
  pages: number;
  rows: GridRow[];
  local: Array<{ subProjectId: string; counts: Record<TaskStatus, number> }>;
}

export interface CellLabel { meaning: Meaning; symbol: string; word: string }

/** The server's label words and the meaning each is drawn with. */
const LABEL_MEANING: Readonly<Record<string, Meaning>> = { Overdue: 'overdue', 'Due soon': 'dueSoon', 'Own due date': 'review', Blocked: 'blocked' };

const labelOf = (meaning: Meaning, word: string): CellLabel => ({ meaning, symbol: MEANINGS[meaning].symbol, word });

/**
 * What a grid cell says, each part a symbol and a word: the copy's status first, then Overdue or Due soon, Own due date,
 * and how many evidence lines it has ("✓ 2 files": a count only, never a name). A cell with no copy says so.
 */
export function cellLabelList(cell: GridCell): CellLabel[] {
  if (cell.status === null) return [labelOf('off', 'No copy')];
  const out = [labelOf(TASK_STATUS_MEANING[cell.status], TASK_STATUS_LABEL[cell.status])];
  for (const word of cell.labels) {
    // A blocked copy already says Blocked as its status.
    if (word === 'Blocked' && cell.status === 'blocked') continue;
    out.push(labelOf(LABEL_MEANING[word] ?? 'attention', word));
  }
  if (cell.evidenceCount > 0) out.push(labelOf('ok', plural(cell.evidenceCount, 'file')));
  return out;
}

/** Progress as shown, and as a screen reader says it: "—" when the sub-project has no shared item to count yet. */
export function progressShown(progress: number | null): { text: string; spoken: string } {
  if (progress === null) return { text: '—', spoken: 'No shared items yet' };
  return { text: `${progress}%`, spoken: `${progress}% of shared items completed` };
}

/** The narrow-screen picker: one choice per sub-project of the page, with its progress and overdue count. */
export function pickerChoices(list: readonly SubProjectFigures[]): Array<{ id: string; label: string }> {
  return list.map((s) => ({
    id: s.id,
    label: `${s.name}: ${s.progress === null ? 'no shared items yet' : `${s.progress}% done`}, ${s.overdue} overdue`,
  }));
}

/** The lead column: the marked lead, or the vacancy with who stands in (the parent's Project Manager, spec §11). */
export function leadText(row: { lead: { userId: string; displayName: string; marked: boolean } | null; vacancy: boolean }): string {
  if (row.lead && row.lead.marked && !row.vacancy) return row.lead.displayName;
  return row.lead ? `No lead — ${row.lead.displayName} stands in` : 'No lead';
}

/** Who stands in while a sub-project has no lead, as its own short line under the "No lead" label; null when nobody does. */
export function standInText(row: { lead: { userId: string; displayName: string; marked: boolean } | null; vacancy: boolean }): string | null {
  return row.vacancy && row.lead ? `${row.lead.displayName} stands in` : null;
}

const byName = (a: { name: string; id: string }, b: { name: string; id: string }) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id);

/**
 * The Projects list (spec §12): a sub-project whose parent is listed too folds under it (by name, any state); one whose
 * parent is not listed (a sub-project's own people never see the parent there) stands as its own row.
 */
export function foldSubProjects<P extends { id: string; name: string; parent?: { id: string; name: string } | null }>(
  rows: readonly P[],
): { top: P[]; children: Map<string, P[]> } {
  const listed = new Set(rows.map((r) => r.id));
  const top: P[] = [];
  const children = new Map<string, P[]>();
  for (const r of rows) {
    const parentId = r.parent?.id;
    if (parentId && listed.has(parentId)) children.set(parentId, [...(children.get(parentId) ?? []), r]);
    else top.push(r);
  }
  for (const list of children.values()) list.sort(byName);
  return { top, children };
}

/**
 * Needs you and Reviews for the shared leadership (spec §11): an item of a sub-project stands under its parent, named
 * with its sub-project, and those of one parent come by sub-project. Its link still opens it in its own sub-project.
 * Items without a parent (a sub-project's own people never get one) are left as they are, in their place.
 */
export function underParent(items: readonly NeedsYouItem[]): NeedsYouItem[] {
  const own = items.filter((i) => !i.parent);
  const grouped = items
    .filter((i) => i.parent)
    .map((i, n) => ({ i, n }))
    .sort((a, b) => a.i.parent!.name.localeCompare(b.i.parent!.name) || a.i.parent!.id.localeCompare(b.i.parent!.id) || a.i.projectName.localeCompare(b.i.projectName) || a.n - b.n)
    .map(({ i }) => ({ ...i, projectId: i.parent!.id, projectName: i.parent!.name, label: `${i.projectName}: ${i.label}` }));
  return [...own, ...grouped];
}
