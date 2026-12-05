/** Importing a task list in a project's first 24 hours (D161): the wording the screens print. Pure. */
import { formatWhen, plural } from './format.ts';

export const IMPORT_NOTICE_NEW =
  "You can import tasks from a spreadsheet for 24 hours after you create this project. Imported tasks join the project's proposal and are approved together, in one batch, by the Owner or a Sponsor. After 24 hours, tasks are added only by proposing them one at a time.";
export const IMPORT_NOTICE_DUPLICATE = IMPORT_NOTICE_NEW.replace('after you create this project', 'after the new project is created');

/** The largest file the screen sends; a larger one is refused before it leaves the page. */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const FILE_TOO_LARGE = 'The file is larger than 2 MB.';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Import closes in 17 h 40 min (at 14:05, 6 Dec)", with the clock time in UTC+8. */
export function windowLine(closesAt: Date, now: Date): string {
  const left = closesAt.getTime() - now.getTime();
  if (left <= 0) return 'The import window has closed';
  const minutes = Math.max(1, Math.ceil(left / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const span = h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
  const d = new Date(closesAt.getTime() + 8 * 3_600_000);
  return `Import closes in ${span} (at ${d.toISOString().slice(11, 16)}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]})`;
}

export interface BatchFacts { fileName: string; rowCount: number; importedBy: string; importedAt: string }

/** "Imported from tasks.xlsx · 48 tasks · by Aisyah Rahman, 5 Dec 2026, 10:00 am". */
export const batchLine = (b: BatchFacts): string => `Imported from ${b.fileName} · ${plural(b.rowCount, 'task')} · by ${b.importedBy}, ${formatWhen(b.importedAt)}`;

export interface BatchState { status: string; pending: number; created: number; waiting: number; approvals: number; required: number; approvalsReset: number }

/** What a batch still needs, in a line. */
export function batchStatusLine(b: BatchState): string {
  if (b.status === 'withdrawn') return 'This import was withdrawn.';
  const parts: string[] = [];
  if (b.pending > 0) parts.push(`${b.pending} waiting for approval`);
  if (b.created > 0) parts.push(`${b.created} on the Work tab`);
  if (b.pending > 0 && b.required > 1) parts.push(`${b.approvals} of ${b.required} approvals given`);
  if (parts.length === 0) parts.push('Nothing is waiting');
  return `${parts.join(' · ')}.`;
}

export type RowOutcome = 'created' | 'waiting' | 'held' | 'left_out';
export interface RowResult { proposalId: string; line: number; outcome: RowOutcome; reason?: string; taskId?: string }

const OUTCOME_WORD: Record<RowOutcome, string> = { created: 'Authorised', waiting: 'Waiting for more approvals', held: 'Not authorised', left_out: 'Left out' };

/** One row's result: its word, and the reason where there is one. */
export function resultText(r: RowResult): { word: string; detail: string } {
  const detail = r.reason ?? (r.outcome === 'created' ? 'It is now on the Work tab.' : r.outcome === 'waiting' ? 'Another Owner or Sponsor can approve it.' : r.outcome === 'left_out' ? 'It stays waiting for a later decision.' : '');
  return { word: OUTCOME_WORD[r.outcome], detail };
}

/** "12 authorised, 2 waiting for more approvals, 1 not authorised, 3 left out". */
export function resultsSummary(results: readonly RowResult[]): string {
  const n = (o: RowOutcome) => results.filter((r) => r.outcome === o).length;
  const parts = [`${n('created')} authorised`, `${n('waiting')} waiting for more approvals`, `${n('held')} not authorised`, `${n('left_out')} left out`].filter((p) => !p.startsWith('0 '));
  return parts.length === 0 ? 'Nothing was waiting.' : `${parts.join(', ')}.`;
}

/** The label of the batch button: "Authorise 46 tasks". */
export const authoriseLabel = (n: number): string => `Authorise ${plural(n, 'task')}`;

/** The project's history line for an event the import writes. */
export function eventLine(e: { kind: string; actor: string | null; reason: string | null; detail: Record<string, unknown> }): string {
  const by = e.actor ? ` by ${e.actor}` : '';
  const why = e.reason ? ` — "${e.reason}"` : '';
  const file = typeof e.detail.fileName === 'string' ? ` from ${e.detail.fileName}` : '';
  switch (e.kind) {
    case 'import': return `A task list was imported${file}${by}.`;
    case 'import_window_closed': return 'The import window closed.';
    case 'import_authorised': return `An import was authorised${by}.`;
    case 'import_withdrawn': return `An import was withdrawn${by}${why}.`;
    case 'import_row_corrected': return `Row ${String(e.detail.line ?? '')} of an import was corrected${by}${why}.`;
    case 'import_row_withdrawn': return `Row ${String(e.detail.line ?? '')} of an import was withdrawn${by}${why}.`;
    default: return `${e.kind.replace(/_/g, ' ')}${by}.`;
  }
}
