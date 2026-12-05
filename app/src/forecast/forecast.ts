// Pure forecasting and critical path for a project's tasks (11a.4, spec sections 4, 6 and 8).
// No database and no clock: the caller passes the tasks, links, calendar and today (UTC+8, YYYY-MM-DD).
// Forecasts are never stored as dates and never replace approved dates.

import { type Calendar, addWorkingDays, nextWorkingDay, onOrAfterWorking, spanWorkingDays, stepBackWorking, workingDaysBetween } from '../notifications/calendar';
import type { TaskStatus } from '../records/tasks';

export interface ScheduleTask {
  id: string;
  status: TaskStatus;
  plannedStart: string | null;
  dueOn: string;
  completedOn: string | null;
  /** A milestone is zero-length on its due date (D159). */
  isMilestone?: boolean;
}
/** taskId starts after afterId. */
export interface ScheduleLink { taskId: string; afterId: string }

export interface TaskForecast {
  id: string;
  noStartDate: boolean;
  durationDays: number;
  forecastStart: string;
  forecastFinish: string;
  /** Working days forecastFinish is past dueOn (0 if not). */
  lateDays: number;
  /** Open tasks only. */
  slack: number | null;
  critical: boolean;
  /** The afterId that set the forecast start, if a link pushed it. */
  pushedBy: string | null;
  /** afterIds forecast to finish on or after this task's planned start. */
  startsBeforeWarnings: string[];
  /** afterIds that are Cancelled. */
  ignoredLinks: string[];
}
export interface ProjectForecast { tasks: Map<string, TaskForecast>; forecastFinish: string | null }

const later = (a: string, b: string): string => (a >= b ? a : b);

/** Strongly connected components (iterative Tarjan); returns the component number of each node. */
function components(nodes: string[], preds: Map<string, string[]>): Map<string, number> {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const comp = new Map<string, number>();
  let counter = 0;
  let comps = 0;
  for (const root of nodes) {
    if (index.has(root)) continue;
    const work: Array<{ v: string; i: number }> = [{ v: root, i: 0 }];
    index.set(root, counter);
    low.set(root, counter);
    counter += 1;
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const out = preds.get(frame.v) ?? [];
      if (frame.i < out.length) {
        const w = out[frame.i];
        frame.i += 1;
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter);
          counter += 1;
          stack.push(w);
          onStack.add(w);
          work.push({ v: w, i: 0 });
        } else if (onStack.has(w)) {
          low.set(frame.v, Math.min(low.get(frame.v) as number, index.get(w) as number));
        }
      } else {
        work.pop();
        if (work.length > 0) {
          const parent = work[work.length - 1].v;
          low.set(parent, Math.min(low.get(parent) as number, low.get(frame.v) as number));
        }
        if (low.get(frame.v) === index.get(frame.v)) {
          let w: string;
          do {
            w = stack.pop() as string;
            onStack.delete(w);
            comp.set(w, comps);
          } while (w !== frame.v);
          comps += 1;
        }
      }
    }
  }
  return comp;
}

export function forecastProject(input: {
  tasks: ScheduleTask[];
  links: ScheduleLink[];
  calendar: Calendar;
  today: string;
}): ProjectForecast {
  const { calendar: cal, today } = input;
  const byId = new Map<string, ScheduleTask>();
  for (const t of input.tasks) if (t.status !== 'cancelled') byId.set(t.id, t);
  const cancelled = new Set(input.tasks.filter((t) => t.status === 'cancelled').map((t) => t.id));

  // Links: a Cancelled predecessor is ignored and named; a predecessor that is not in the list is dropped silently.
  const preds = new Map<string, string[]>(); // task -> kept predecessors, in link order
  const ignored = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const { taskId, afterId } of input.links) {
    if (!byId.has(taskId)) continue;
    const key = `${taskId}\u0000${afterId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (cancelled.has(afterId)) {
      const list = ignored.get(taskId);
      if (list) list.push(afterId);
      else ignored.set(taskId, [afterId]);
    } else if (byId.has(afterId)) {
      const list = preds.get(taskId);
      if (list) list.push(afterId);
      else preds.set(taskId, [afterId]);
    }
  }

  // Guard: stored data should never hold a loop, but if it does, skip the links that sit inside one.
  const comp = components([...byId.keys()], preds);
  for (const [id, list] of preds) {
    const kept = list.filter((p) => p !== id && comp.get(p) !== comp.get(id));
    if (kept.length > 0) preds.set(id, kept);
    else preds.delete(id);
  }

  // Kahn's order.
  const succs = new Map<string, string[]>();
  const waiting = new Map<string, number>();
  for (const id of byId.keys()) waiting.set(id, preds.get(id)?.length ?? 0);
  for (const [id, list] of preds) for (const p of list) (succs.get(p) ?? succs.set(p, []).get(p)!).push(id);
  const order: string[] = [];
  const queue = [...byId.keys()].filter((id) => waiting.get(id) === 0);
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head];
    order.push(id);
    for (const s of succs.get(id) ?? []) {
      const left = (waiting.get(s) as number) - 1;
      waiting.set(s, left);
      if (left === 0) queue.push(s);
    }
  }

  // Forward pass.
  const result = new Map<string, TaskForecast>();
  for (const id of order) {
    const t = byId.get(id) as ScheduleTask;
    const duration = t.isMilestone ? 0 : t.plannedStart === null ? 1 : spanWorkingDays(cal, t.plannedStart, t.dueOn);
    const base = {
      id,
      noStartDate: t.plannedStart === null,
      durationDays: duration,
      slack: null as number | null,
      critical: false,
      pushedBy: null as string | null,
      startsBeforeWarnings: [] as string[],
      ignoredLinks: ignored.get(id) ?? [],
    };
    if (t.status === 'completed') {
      const finish = t.completedOn ?? t.dueOn;
      const start = t.plannedStart !== null && t.plannedStart <= finish ? t.plannedStart : finish;
      result.set(id, { ...base, forecastStart: start, forecastFinish: finish, lateDays: Math.max(0, workingDaysBetween(cal, t.dueOn, finish)) });
      continue;
    }

    const own = t.plannedStart ?? t.dueOn;
    let latest: string | null = null;
    let pushedBy: string | null = null;
    for (const p of preds.get(id) ?? []) {
      const f = (result.get(p) as TaskForecast).forecastFinish;
      if (latest === null || f > latest) {
        latest = f;
        pushedBy = p;
      }
    }
    const pushedStart = latest === null ? null : nextWorkingDay(cal, latest);
    const overdue = today > t.dueOn;
    // An overdue task can finish today at the earliest: today, or the next working day when today is not one (calendar
    // day counting keeps today), so it never shows 0 days late on a weekend or a holiday.
    const baseFinish = overdue ? onOrAfterWorking(cal, today) : t.dueOn;
    let start: string;
    let finish: string;
    let pusher: string | null = null;
    if (t.isMilestone) {
      // Zero length: it falls on its due date, or on the day its latest predecessor finishes (the same day, not the next).
      finish = latest !== null && latest > baseFinish ? latest : baseFinish;
      start = finish;
      if (finish === latest) pusher = pushedBy;
    } else if (pushedStart !== null && pushedStart > own) {
      pusher = pushedBy;
      const end = duration > 1 ? addWorkingDays(cal, pushedStart, duration - 1) : pushedStart;
      finish = later(baseFinish, end);
      // When the due date or today sets the finish, keep the duration ending at it.
      start = finish === end ? pushedStart : duration === 1 ? finish : stepBackWorking(cal, finish, duration - 1);
    } else {
      finish = baseFinish;
      start = t.plannedStart === null ? finish : own;
    }
    const warnings: string[] = [];
    if (t.plannedStart !== null) {
      for (const p of preds.get(id) ?? []) {
        if ((result.get(p) as TaskForecast).forecastFinish >= t.plannedStart) warnings.push(p);
      }
    }
    result.set(id, {
      ...base,
      forecastStart: start,
      forecastFinish: finish,
      lateDays: Math.max(0, workingDaysBetween(cal, t.dueOn, finish)),
      pushedBy: pusher,
      startsBeforeWarnings: warnings,
    });
  }

  const isOpen = (id: string): boolean => (byId.get(id) as ScheduleTask).status !== 'completed';
  let projectFinish: string | null = null;
  for (const id of order) {
    if (isOpen(id)) projectFinish = projectFinish === null ? (result.get(id) as TaskForecast).forecastFinish : later(projectFinish, (result.get(id) as TaskForecast).forecastFinish);
  }

  // Backward pass over open tasks: latest finish = the earliest successor's latest start, less one working day.
  if (projectFinish !== null) {
    const latestFinish = new Map<string, string>();
    const latestStart = new Map<string, string>();
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const id = order[i];
      if (!isOpen(id)) continue;
      const f = result.get(id) as TaskForecast;
      let lf = projectFinish;
      for (const s of succs.get(id) ?? []) {
        const ls = latestStart.get(s);
        if (ls === undefined) continue; // a Completed successor does not constrain it
        // A milestone successor sits on the same day its predecessor finishes.
        const candidate = (byId.get(s) as ScheduleTask).isMilestone ? ls : stepBackWorking(cal, ls, 1);
        if (candidate < lf) lf = candidate;
      }
      latestFinish.set(id, lf);
      const length = (byId.get(id) as ScheduleTask).isMilestone ? 0 : spanWorkingDays(cal, f.forecastStart, f.forecastFinish);
      latestStart.set(id, length > 1 ? stepBackWorking(cal, lf, length - 1) : lf);
      f.slack = Math.max(0, workingDaysBetween(cal, f.forecastFinish, lf));
      f.critical = f.slack === 0;
    }
  }

  return { tasks: result, forecastFinish: projectFinish };
}
