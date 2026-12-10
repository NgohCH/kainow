/** Uploading contracts from a spreadsheet (D185): the types the server sends and the words the page prints. Pure. */
import { ApiError, replyLost } from './api.ts';
import { type Attempt, NO_FILTERS, STATUS_LABEL, cancelledText, hashFromFilters, longDay } from './contracts.ts';
import { formatDay, plural } from './format.ts';

export type RowResult = 'ready' | 'warning' | 'needs_fixing';
export interface PreviewRow {
  line: number;
  title: string;
  category: string;
  owner: string;
  signed: boolean;
  signedOn: string | null;
  startOn: string | null;
  endOn: string | null;
  comesInAs: 'draft' | 'active' | 'pending_conditions' | 'expired' | null;
  result: RowResult;
  reasons: string[];
  warnings: string[];
  /** What Kainow filled in. */
  filled: string[];
  obligations: number;
}
/** An obligation that names no contract in the file. */
export interface Stray {
  line: number;
  contract: string;
  reason: string;
}
export interface UploadPreview {
  /** Sent back when saving: it stands for the result the person saw. */
  checkId: string;
  contracts: PreviewRow[];
  strays: Stray[];
  notUsed: string[];
  notUsedSheets: string[];
  /** Obligations, overdue ones and statuses are those of the ready contracts. */
  counts: { ready: number; needsFixing: number; obligations: number; overdue: number; byStatus: Record<string, number> };
}
export interface UploadSaved {
  uploadId: string;
  contracts: number;
  obligations: number;
  first: string;
  last: string;
}
export interface RecentUpload {
  id: string;
  fileName: string;
  at: string;
  contracts: number;
  undoneAt: string | null;
}

/** "46 contracts ready with 112 obligations. 2 contracts need fixing." */
export function previewSummary(p: UploadPreview): string {
  const { ready, needsFixing, obligations } = p.counts;
  const strays = p.strays.length;
  const withObligations = `with ${obligations === 0 ? 'no obligations' : plural(obligations, 'obligation')}.`;
  const out: string[] = [];
  if (ready === 0) out.push('No contracts are ready.');
  else if (needsFixing > 0 || strays > 0) out.push(`${plural(ready, 'contract')} ready ${withObligations}`);
  else out.push(`${ready === 1 ? '1 contract is' : `All ${ready} contracts are`} ready ${withObligations}`);
  if (needsFixing > 0) out.push(`${plural(needsFixing, 'contract needs', 'contracts need')} fixing.`);
  if (strays > 0) out.push(`${plural(strays, 'obligation names', 'obligations name')} no contract in the file.`);
  return out.join(' ');
}

const COMES_IN_AS = ['active', 'pending_conditions', 'expired', 'draft'] as const;
/** "40 Active · 1 Pending conditions · 3 Expired · 2 Draft", of the ready contracts. */
export const statusLine = (p: UploadPreview): string =>
  COMES_IN_AS.filter((s) => (p.counts.byStatus[s] ?? 0) > 0).map((s) => `${p.counts.byStatus[s]} ${STATUS_LABEL[s]}`).join(' · ');

/** "5 obligations are already overdue", or '' for none. */
export const overdueLine = (p: UploadPreview): string =>
  p.counts.overdue === 0 ? '' : `${plural(p.counts.overdue, 'obligation is', 'obligations are')} already overdue`;

const RESULT_TEXT: Record<RowResult, string> = { ready: 'Ready', warning: 'Ready, with a warning', needs_fixing: 'Needs fixing' };
export const resultText = (row: Pick<PreviewRow, 'result'>): string => RESULT_TEXT[row.result];

/** A cell with nothing to show, because the row needs fixing or the contract has none. */
export const NOTHING = '—';
/** The signing date, or what is known without one. A row that needs fixing may hold a date that can't be read. */
export function signedCell(row: Pick<PreviewRow, 'signed' | 'signedOn' | 'result'>): string {
  if (row.signedOn) return longDay(row.signedOn);
  if (row.result === 'needs_fixing') return NOTHING;
  return row.signed ? 'Yes, no date' : 'No';
}

/** The lines under a title: what Kainow filled in, then the obligations and the next renewal, which the server sends in the same list. */
export function rowNotes(row: Pick<PreviewRow, 'filled' | 'obligations'>): string[] {
  const isRenewal = (f: string) => f.startsWith('Next renewal ');
  const filled = row.filled.filter((f) => !isRenewal(f));
  const facts = [...(row.obligations > 0 ? [plural(row.obligations, 'obligation')] : []), ...row.filled.filter(isRenewal)];
  return [...(filled.length > 0 ? [`Filled in by Kainow: ${filled.join(' · ')}`] : []), ...(facts.length > 0 ? [facts.join(' · ')] : [])];
}

/** What to say after a save that failed, and whether the preview no longer holds. `sent`: the save itself was sent, not only the rows to fix. */
export function saveFailure(e: unknown, sent: boolean, words: string): { message: string; checkAgain: boolean } {
  if (sent && replyLost(e)) return { message: 'The contracts may have been saved. Reload this page and look under Your uploads before trying again.', checkAgain: true };
  return { message: words, checkAgain: e instanceof ApiError && e.status === 409 };
}

export const undoneText = (undoneAt: string): string => `This upload was undone on ${formatDay(undoneAt)}.`;
/** Trying again is safe: an upload is undone once. */
export const UNDO_LOST = 'Kainow did not answer, so the upload may have been undone. Press Undo this upload again to find out.';
const UNDO_CANCELLED: Record<Attempt, string> = {
  none: cancelledText('none'),
  refused: 'The upload was not undone.',
  lost: 'The upload may have been undone. Open this page again to see.',
};
export const undoCancelledText = (attempt: Attempt): string => UNDO_CANCELLED[attempt];

/** "46 contracts saved, C-0151 to C-0196." */
export const savedText = (r: Pick<UploadSaved, 'contracts' | 'first' | 'last'>): string =>
  `${plural(r.contracts, 'contract')} saved, ${r.contracts === 1 ? r.first : `${r.first} to ${r.last}`}.`;

export const hasRowsToFix = (p: UploadPreview): boolean => p.counts.needsFixing > 0 || p.strays.length > 0;
/** Nothing is saved while an obligation names no contract: Kainow can't tell which contract would lose it. */
export const canSave = (p: UploadPreview): boolean => p.counts.ready > 0 && p.strays.length === 0;

export type RowFilter = 'all' | 'needs_fixing' | 'warning';
export const shownRows = (rows: PreviewRow[], filter: RowFilter): PreviewRow[] => (filter === 'all' ? rows : rows.filter((r) => r.result === filter));

/** The headings and sheets Kainow passed over. A warning when no obligation was read: another sheet may be the Obligations sheet, misspelt. */
export function notUsedNotice(p: UploadPreview): { tone: 'info' | 'warning'; lines: string[] } | null {
  if (p.notUsed.length === 0 && p.notUsedSheets.length === 0) return null;
  const list = (one: string, names: string[]) => (names.length === 0 ? [] : [`Not used, ${names.length === 1 ? one : `${one}s`}: ${names.map((n) => `"${n}"`).join(', ')}.`]);
  const lines = [...list('column', p.notUsed), ...list('sheet', p.notUsedSheets)];
  const noneRead = p.strays.length === 0 && p.contracts.every((k) => k.obligations === 0);
  if (!noneRead || p.notUsedSheets.length === 0) return { tone: 'info', lines };
  return { tone: 'warning', lines: ['No obligations were read from this file. Kainow reads them only from a sheet named "Obligations".', ...lines] };
}

/** One upload's contracts. Every status, because after an undo they are Withdrawn. */
export const uploadHref = (uploadId: string): string => hashFromFilters({ ...NO_FILTERS, status: 'all', upload: uploadId });
