const when = new Intl.DateTimeFormat('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' });

/** Times are stored in UTC and shown in UTC+8, as the product rules require. */
export function formatWhen(iso: string): string {
  return when.format(new Date(iso));
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Notices start from Tue 10 Nov 2026, 09:30 (UTC+8)" for a stored UTC time. */
export function noticesStartLine(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 8 * 3_600_000);
  const hm = d.toISOString().slice(11, 16);
  return `Notices start from ${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hm} (UTC+8)`;
}

export function plural(n: number, one: string, many: string = one + 's'): string {
  return `${n} ${n === 1 ? one : many}`;
}

export const KIND_LABEL = { decision: 'Decision', action: 'Action', question: 'Open question', risk: 'Risk' } as const;

/** "3 Dec 2026" for a stored UTC time, as the calendar day in UTC+8. */
export function formatDay(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 8 * 3_600_000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const LONG_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Wednesday 9 Dec 2026" for a day written YYYY-MM-DD, for the hint under a date box; '' when the box is empty or not a date. */
export function dateInWords(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? '');
  if (!m) return '';
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return '';
  return `${LONG_WEEKDAYS[date.getUTCDay()]} ${d} ${MONTHS[mo - 1]} ${y}`;
}
