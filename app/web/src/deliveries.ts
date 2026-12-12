/** Email delivery helpers for the Email delivery page. */
/** `resent`: the server says a copy of this email was queued; `resendOf`: this row is itself such a copy. */
export interface DeliveryLike { id?: string; status: string; createdAt: string; resent?: boolean; resendOf?: string | null }

/** What to say after a page of emails is read: a fresh list starts again at the newest 50, so an earlier "more loaded" no longer holds. */
export const moreLoaded = (further: boolean, count: number): string | null => (further ? `${count} more ${count === 1 ? 'email' : 'emails'} loaded.` : null);

/** Failed or uncertain, by status alone. */
export const needsAction = (status: string): boolean => status === 'failed' || status === 'uncertain';

/** The ids of emails already resent: those the server marks, and those a loaded copy points back to. */
export function resentIds(rows: DeliveryLike[]): Set<string> {
  const ids = new Set<string>();
  for (const r of rows) {
    if (r.resent && r.id) ids.add(r.id);
    if (r.resendOf) ids.add(r.resendOf);
  }
  return ids;
}

/** Whether a row still needs someone to act: failed or uncertain, and not resent already (its copy carries on). */
export const stillNeedsAction = (r: DeliveryLike, resent: Set<string>): boolean => needsAction(r.status) && !(r.id && resent.has(r.id));

/** Failed and uncertain emails not yet resent first, then the rest; each group keeps its order (newest first). */
export function failuresFirst<T extends DeliveryLike>(rows: T[]): T[] {
  const resent = resentIds(rows);
  return [...rows.filter((r) => stillNeedsAction(r, resent)), ...rows.filter((r) => !stillNeedsAction(r, resent))];
}

/** What the last 24 hours look like in the rows that are loaded. A failed or uncertain email already resent is not counted again. */
export function lastDay(rows: DeliveryLike[], now: number): { sent: number; failed: number; uncertain: number; waiting: number; total: number } {
  const since = now - 24 * 3600 * 1000;
  const resent = resentIds(rows);
  const recent = rows.filter((r) => new Date(r.createdAt).getTime() >= since);
  const open = recent.filter((r) => !(r.id && resent.has(r.id)));
  const count = (list: DeliveryLike[], f: (s: string) => boolean) => list.filter((r) => f(r.status)).length;
  return {
    sent: count(recent, (s) => s === 'sent'),
    failed: count(open, (s) => s === 'failed'),
    uncertain: count(open, (s) => s === 'uncertain'),
    waiting: count(recent, (s) => s === 'queued' || s === 'sending' || s === 'retry_wait'),
    total: recent.length,
  };
}
