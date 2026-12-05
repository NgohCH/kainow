// Repeating tasks (D163): a rule and its end in plain words, as the task page and the series panel show them.

export type SeriesRule =
  | { every: 'week'; weekdays: number[] }
  | { every: 'month'; day: number | 'last_working_day' }
  | { every: 'working_days'; n: number };
export type SeriesEnd = { until: string } | { count: number };

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "30 Jun 2027" for a calendar date (YYYY-MM-DD). */
export function dayWords(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : date;
}

const list = (names: string[]): string => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** 'every Monday, until 30 Jun 2027', 'every Monday and Thursday, 10 times', 'monthly on day 1, until …', 'every 3 working days, …'. */
export function describeRule(rule: SeriesRule, end: SeriesEnd): string {
  let how: string;
  if (rule.every === 'week') how = `every ${list([...rule.weekdays].sort((a, b) => a - b).map((d) => WEEKDAYS[d - 1] ?? String(d)))}`;
  else if (rule.every === 'month') how = rule.day === 'last_working_day' ? 'monthly on the last working day' : `monthly on day ${rule.day}`;
  else how = rule.n === 1 ? 'every working day' : `every ${rule.n} working days`;
  const until = 'until' in end ? `until ${dayWords(end.until)}` : `${end.count} ${end.count === 1 ? 'time' : 'times'}`;
  return `${how}, ${until}`;
}
