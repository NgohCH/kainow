// Raw rows from a task list to checked rows: what is ready, and what needs fixing and why. Pure: no database; the
// assignee lookup is passed in.
import { MAX_START_LINKS } from '../forecast/links';
import { parseEstimate } from '../records/estimate';
import { MAX_TASK_DESCRIPTION } from '../records/task-description';
import type { RawRow } from './parse';

/** A task's wording is up to this long, as for a task proposed by hand. */
export const MAX_IMPORT_TITLE = 2000;

export type AssigneeCheck =
  | { kind: 'member'; userId: string }
  | { kind: 'invite'; email: string; outside: boolean }
  | { kind: 'refused'; reason: string };

export interface CheckedRow {
  line: number;
  ref: string | null;
  title: string;
  description: string;
  parentRef: string | null;
  email: string;
  dueOn: string | null;
  plannedStart: string | null;
  startsAfterRefs: string[];
  effortHours: number | null;
  isMilestone: boolean;
  status: 'ready' | 'needs_fixing';
  reasons: string[];
  note: string | null;
}


const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
function validDate(s: string): boolean {
  const m = DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

const key = (ref: string): string => ref.trim().toLowerCase();

/** Rows in a circle of "starts after": every row of a loop of two or more rows, or one that starts after itself. */
function circles(starts: Map<number, number[]>): number[][] {
  // Tarjan's strongly connected components over line numbers.
  let counter = 0;
  const index = new Map<number, number>();
  const low = new Map<number, number>();
  const onStack = new Set<number>();
  const stack: number[] = [];
  const found: number[][] = [];
  const visit = (v: number): void => {
    index.set(v, counter);
    low.set(v, counter++);
    stack.push(v);
    onStack.add(v);
    for (const w of starts.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) === index.get(v)) {
      const comp: number[] = [];
      let w: number;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || (starts.get(v) ?? []).includes(v)) found.push(comp.sort((a, b) => a - b));
    }
  };
  for (const v of starts.keys()) if (!index.has(v)) visit(v);
  return found;
}

export function checkRows(rows: RawRow[], ctx: { hoursPerDay: number; resolveAssignee: (email: string) => AssigneeCheck }): CheckedRow[] {
  const out: CheckedRow[] = [];
  const refCount = new Map<string, number>();
  const byRef = new Map<string, number>(); // ref -> index into out
  const cell = (r: RawRow, h: string): string => (r.cells[h] ?? '').trim();

  for (const r of rows) {
    const ref = cell(r, 'Ref');
    if (ref) refCount.set(key(ref), (refCount.get(key(ref)) ?? 0) + 1);
  }

  rows.forEach((r, i) => {
    const reasons: string[] = [];
    const ref = cell(r, 'Ref') || null;
    if (ref && !byRef.has(key(ref))) byRef.set(key(ref), i);
    if (ref && (refCount.get(key(ref)) ?? 0) > 1) reasons.push(`Ref used twice: ${ref}`);

    const title = cell(r, 'Task');
    if (!title) reasons.push('Task missing');
    else if (title.length > MAX_IMPORT_TITLE) reasons.push(`Task is too long (up to ${MAX_IMPORT_TITLE.toLocaleString('en-US')} characters)`);
    if (cell(r, 'Description').length > MAX_TASK_DESCRIPTION) reasons.push(`Description is too long (up to ${MAX_TASK_DESCRIPTION.toLocaleString('en-US')} characters)`);

    const email = cell(r, 'Assignee email').toLowerCase();
    let note: string | null = null;
    if (!email) reasons.push('Assignee email missing');
    else {
      const a = ctx.resolveAssignee(email);
      if (a.kind === 'refused') reasons.push(a.reason);
      else if (a.kind === 'invite') note = a.outside ? 'Ready (will be invited as an external partner)' : 'Ready (will be invited as Member)';
    }

    const dateOf = (heading: string): string | null => {
      const v = cell(r, heading);
      if (!v) return null;
      if (validDate(v)) return v;
      reasons.push(`Not a date: ${v}`);
      return null;
    };
    const dueRaw = cell(r, 'Due date');
    const dueOn = dateOf('Due date');
    if (!dueRaw) reasons.push('Due date missing');
    const plannedRaw = cell(r, 'Planned start');
    const plannedStart = dateOf('Planned start');

    const mRaw = cell(r, 'Milestone');
    let isMilestone = false;
    if (mRaw.toLowerCase() === 'yes') isMilestone = true;
    else if (mRaw) reasons.push('Milestone must be yes or empty');
    if (isMilestone && plannedRaw) reasons.push('Milestones have no planned start');
    if (!isMilestone && plannedStart && dueOn && plannedStart > dueOn) reasons.push('Planned start is after the due date');

    let effortHours: number | null = null;
    const est = cell(r, 'Estimate');
    if (est) {
      const p = parseEstimate(est, ctx.hoursPerDay);
      if ('error' in p) reasons.push(`Estimate: ${p.error}`);
      else effortHours = p.hours;
    }

    const startsAfterRefs: string[] = [];
    for (const s of cell(r, 'Starts after').split(';').map((x) => x.trim()).filter(Boolean)) {
      if (!startsAfterRefs.some((x) => key(x) === key(s))) startsAfterRefs.push(s);
    }
    if (startsAfterRefs.length > MAX_START_LINKS) reasons.push(`A row can start after at most ${MAX_START_LINKS} rows`);

    out.push({
      line: r.line, ref, title, description: cell(r, 'Description'), parentRef: cell(r, 'Subtask of') || null, email, dueOn,
      plannedStart, startsAfterRefs, effortHours, isMilestone, status: 'ready', reasons, note,
    });
  });

  const target = (ref: string): CheckedRow | undefined => {
    const i = byRef.get(key(ref));
    return i === undefined ? undefined : out[i];
  };

  // Structure: subtasks, milestones, starts after.
  for (const row of out) {
    if (row.parentRef) {
      const p = target(row.parentRef);
      if (!p || p.parentRef) row.reasons.push(`Subtask of must name a top-level row: ${row.parentRef}`);
      if (row.isMilestone || p?.isMilestone) row.reasons.push("A milestone can't be a subtask or have subtasks");
      if (row.startsAfterRefs.length) row.reasons.push('Only top-level rows can start after other rows');
    } else if (row.isMilestone && out.some((o) => o.parentRef && key(o.parentRef) === key(row.ref ?? '\u0000'))) {
      row.reasons.push("A milestone can't be a subtask or have subtasks");
    }
    if (!row.parentRef) {
      for (const ref of row.startsAfterRefs) {
        const t = target(ref);
        if (!t) row.reasons.push(`Starts after a Ref that isn't in the file: ${ref}`);
        else if (t.parentRef) row.reasons.push(`Starts after must name a top-level row: ${ref}`);
      }
    }
  }

  const starts = new Map<number, number[]>();
  for (const row of out) {
    if (row.parentRef) continue;
    const to = row.startsAfterRefs.map((r) => target(r)).filter((t): t is CheckedRow => !!t && !t.parentRef).map((t) => t.line);
    if (to.length) starts.set(row.line, to);
  }
  for (const comp of circles(starts)) {
    const reason = `These rows start after each other in a circle: ${comp.join(', ')}`;
    for (const line of comp) out.find((o) => o.line === line)!.reasons.push(reason);
  }

  // A row tied to a row that needs fixing needs fixing too, as far as the chain goes.
  for (let changed = true; changed; ) {
    changed = false;
    for (const row of out) {
      if (row.reasons.length) continue;
      const parent = row.parentRef ? target(row.parentRef) : undefined;
      if (parent?.reasons.length) row.reasons.push(`Its task needs fixing (row ${parent.line})`);
      for (const ref of row.startsAfterRefs) {
        const t = target(ref);
        if (t?.reasons.length) row.reasons.push(`Starts after a row that needs fixing (row ${t.line})`);
      }
      if (row.reasons.length) changed = true;
    }
  }

  for (const row of out) {
    row.status = row.reasons.length ? 'needs_fixing' : 'ready';
    if (row.status === 'needs_fixing') row.note = null;
  }
  return out;
}
