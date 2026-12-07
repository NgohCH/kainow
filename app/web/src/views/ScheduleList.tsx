import { useMemo } from 'react';
import { dayLabel, type ScheduleReply, type ScheduleRow } from '../dashboard.ts';
import { Box } from '../ui/Box.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { ganttLayout, type GanttRow } from '../ui/ganttLayout.ts';
import { MILESTONE_PREFIX } from '../milestones.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { forecastLine } from './Gantt.tsx';
import { Button } from '../ui/Button.tsx';

type Line = GanttRow & { stage: string; task: ScheduleRow };

/**
 * The schedule as a list (11a.4, plan call 6): every row of the Gantt chart, in the same order, with its stage, assignee,
 * start, due date, forecast, slack, status and warnings. It is the full equivalent of the drawing.
 */
export function ScheduleList({ reply, openId, onOpen }: { reply: ScheduleReply; openId: string | null; onOpen: (id: string) => void }) {
  const lines = useMemo(() => {
    const byId = new Map(reply.rows.map((r) => [r.id, r]));
    return ganttLayout(reply, 'month').groups.flatMap((g) => g.rows.map((r): Line => ({ ...r, stage: g.stage, task: byId.get(r.id)! })));
  }, [reply]);
  const forecast = forecastLine(reply);
  const columns: Column<Line>[] = [
    {
      key: 'name',
      header: 'Task',
      sortValue: (l) => l.title.toLowerCase(),
      cell: (l) => (
        <span className={l.depth > 0 ? 'schedule-sub' : undefined}>
          {l.depth > 0 && <span aria-hidden="true">↳ </span>}
          <Button type="button" variant="quiet" size="small" data-schedule-task={l.id} aria-expanded={openId === l.id} onClick={() => onOpen(l.id)}>{l.title}</Button>
          {l.depth > 0 && <span className="visually-hidden"> (subtask)</span>}
          {l.milestone && <span className="meta"> {MILESTONE_PREFIX}</span>}
        </span>
      ),
    },
    { key: 'stage', header: 'Stage', cell: (l) => l.stage },
    { key: 'assignee', header: 'Assignee', cell: (l) => l.assignee ?? <span className="meta">Not assigned</span> },
    {
      key: 'start',
      header: 'Start',
      sortValue: (l) => l.task.plannedStart ?? l.task.dueOn,
      cell: (l) => (l.task.plannedStart ? dayLabel(l.task.plannedStart) : <span className="meta">{l.milestone ? 'On its due date' : 'No start date'}</span>),
    },
    { key: 'due', header: 'Due', sortValue: (l) => l.task.dueOn, cell: (l) => dayLabel(l.task.dueOn) },
    {
      key: 'forecast',
      header: 'Forecast',
      sortValue: (l) => l.task.forecastFinish,
      cell: (l) =>
        l.task.status === 'completed' ? (
          <span className="meta">Finished</span>
        ) : l.forecast ? (
          <>
            {dayLabel(l.task.forecastStart)} to {dayLabel(l.task.forecastFinish)}
            {l.task.lateDays > 0 && <span className="meta"> ({l.forecastText})</span>}
          </>
        ) : (
          <span className="meta">As approved</span>
        ),
    },
    { key: 'slack', header: 'Slack', sortValue: (l) => (l.task.overdueDays > 0 ? -1_000_000 - l.task.overdueDays : l.critical ? -1 : l.task.slack ?? Number.MAX_SAFE_INTEGER), cell: (l) => l.slackText ?? <span className="meta">–</span> },
    { key: 'status', header: 'Status', cell: (l) => <StatusLabel meaning={l.status.meaning} word={l.status.word} /> },
    {
      key: 'warnings',
      header: 'Starts after and warnings',
      wide: true,
      cell: (l) => {
        const parts = [...(l.startsAfter.length > 0 ? [`Starts after ${l.startsAfter.join(', ')}`] : []), ...l.warnings];
        return parts.length > 0 ? parts.join('. ') : <span className="meta">None</span>;
      },
    },
  ];
  return (
    <Box title="Schedule" headingLevel={3}>
      {forecast && <p className="gantt-finish">{forecast}</p>}
      <DataTable caption="Tasks by stage, each subtask under its parent task, with forecasts" columns={columns} rows={lines} rowKey={(l) => l.id} empty="No tasks to show yet." />
    </Box>
  );
}
