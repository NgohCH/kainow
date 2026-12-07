/** The facts of a task's panel (spec 7.3), as words: what its status means, who, when, and where it sits in the schedule. */
import { dayLabel } from './dashboard.ts';
import { statusMeaning } from './taskPage.ts';
import { startLinkWords } from './ui/startsAfterPicker.ts';
import { factsWithValues } from './ui/parts.ts';
import type { TaskView } from './views/Work.tsx';

/** What the task's row in the project's schedule and its reply add; each is left out when not known. */
export interface TaskFactsExtra {
  forecastFinish?: string | null;
  lateDays?: number;
  slack?: string | null;
  estimate?: string | null;
  authorisedBy?: string | null;
}

/** Order: What it means, Assignee, Due, Planned start, Starts after, Forecast finish, Slack, Estimate, Authorised by, Series. Empty values are dropped. The overdue and milestone marks are the task's labels, not facts. */
export function taskFacts(t: TaskView, _today: string, extra: TaskFactsExtra = {}): { term: string; value: string }[] {
  const late = extra.lateDays ?? 0;
  const links = (t.startsAfter ?? []).map(startLinkWords).join(', ');
  return factsWithValues([
    { term: 'What it means', value: statusMeaning(t.status) },
    { term: 'Assignee', value: t.notAssigned ? 'Not assigned' : t.assignee.displayName },
    { term: 'Due', value: dayLabel(t.dueOn) },
    { term: 'Planned start', value: t.plannedStart ? dayLabel(t.plannedStart) : '' },
    { term: 'Starts after', value: links },
    { term: 'Forecast finish', value: extra.forecastFinish ? `${dayLabel(extra.forecastFinish)}${late > 0 ? ` (${late} working ${late === 1 ? 'day' : 'days'} late)` : ''}` : '' },
    { term: 'Slack', value: extra.slack ?? '' },
    { term: 'Estimate', value: extra.estimate ?? '' },
    { term: 'Authorised by', value: extra.authorisedBy ?? '' },
    { term: 'Series', value: t.series ? t.series.description : '' },
  ]);
}
