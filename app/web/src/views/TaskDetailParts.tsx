import type { ReactNode, RefObject } from 'react';
import { type RequestView } from '../changes.ts';
import { dayLabel } from '../dashboard.ts';
import { taskEstimateLine } from '../estimate.ts';
import { formatWhen } from '../format.ts';
import { mayDeleteRecord } from '../history.ts';
import type { ProjectRole, ProjectStatus } from '../projects.ts';
import { TASK_STATUS_LABEL, TASK_STATUS_MEANING, historyLine } from '../records.ts';
import { type TaskFactsExtra, taskFacts } from '../taskFacts.ts';
import { NO_DESCRIPTION, blockedLine, emptySectionsLine, historyChanges, mayChangeEvidence, taskHref } from '../taskPage.ts';
import { startLinkWords } from '../ui/startsAfterPicker.ts';
import { Box } from '../ui/Box.tsx';
import { Empty } from '../ui/Empty.tsx';
import { FactsPanel } from '../ui/FactsPanel.tsx';
import { Notice } from '../ui/Notice.tsx';
import { slackLabel } from '../ui/ganttLayout.ts';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import type { Person } from './AuthoriseForm.tsx';
import type { WorkContext } from './ChangeForms.tsx';
import { ChangeRequestPanel } from './ChangeRequest.tsx';
import { TaskEvidence } from './Evidence.tsx';
import { ModeLabel } from './ProjectCalendar.tsx';
import type { Act, Propose } from './useRecordChanges.ts';
import type { TaskDetail } from './useTaskDetail.ts';
import { Evidence, ProposalLink, TaskActions } from './Work.tsx';
import { PersonName } from '../ui/PersonName.tsx';

export interface TaskDetailProps {
  projectId: string; people: Person[]; canClear: boolean;
  roles: ProjectRole[]; status: ProjectStatus; delegated: boolean;
  /** The person looking: an assignee may propose changes to their own task and add its evidence. */
  meId: string;
}

/** What both halves of the task's detail need: the reply, the viewer's roles and the project. */
type Shared = TaskDetailProps & { detail: TaskDetail };

/** The task's work context for its forms and its waiting requests. */
function workContext(detail: TaskDetail, people: Person[]): WorkContext {
  const { reply, records } = detail;
  const t = reply.task;
  return {
    people,
    tasks: records.tasks.map((x) => (x.id === t.id ? { ...x, description: t.description } : x)),
    decisions: records.decisions,
    questions: records.questions,
    risks: records.risks,
    hoursPerDay: records.hoursPerDay,
  };
}

/**
 * The main column of one task: the change waiting on it, description, source, evidence, subtasks, the slot where an open form
 * is drawn, and its history folded at the bottom. `level` is the level of each part's heading (2 on the task page, 4 in the
 * board's side panel).
 */
export function TaskMain({
  detail, projectId, people, roles, status, meId, changed, onFormSlot, level = 2,
}: Omit<Shared, 'canClear' | 'delegated'> & {
  changed: (message: string) => void; level?: 2 | 4;
  /** Receives the element an open form is drawn in (the task page's panel buttons open forms here). */
  onFormSlot?: (el: HTMLDivElement | null) => void;
}) {
  const { reply, requests } = detail;
  const t = reply.task;
  const work = workContext(detail, people);
  // Approvals first, as on the Work tab.
  const rank = (r: RequestView) => (r.mayApprove ? 0 : r.mayRevise ? 1 : 2);
  const waiting = requests.filter((r) => r.target.kind === 'task' && r.target.id === t.id).sort((a, b) => rank(a) - rank(b));
  const names = Object.fromEntries([...people.map((p) => [p.userId, p.displayName]), ...(t.assignee.id ? [[t.assignee.id, t.assignee.displayName]] : [])]);
  const H = `h${level}` as 'h2';
  const empty = { description: !t.description, source: !t.source && !reply.proposal, subtasks: reply.subtasks.length === 0 };
  const emptyLine = emptySectionsLine(empty);
  return (
    <>
      {waiting.length > 0 && (
        <Notice tone="review">
          <H className="box-title">Waiting for authorisation</H>
          {waiting.map((r) => <ChangeRequestPanel key={`${r.id}:${r.version}`} request={r} work={work} onChanged={changed} projectId={projectId} level={level === 4 ? 5 : 3} />)}
        </Notice>
      )}
      {/* Empty sections fold into one line, so the task's content and actions come first (U14). */}
      {emptyLine && <Empty>{emptyLine}</Empty>}
      {!empty.description && (
        <Box title="Description" headingLevel={level}>
          <p className="task-description">{t.description}</p>
        </Box>
      )}
      {!empty.source && (
        <Box title="Source" headingLevel={level}>
          {t.source ? <Evidence source={t.source} projectId={projectId} /> : <Empty>No quote from a note or discussion.</Empty>}
          <ProposalLink proposal={reply.proposal} projectId={projectId} title={t.title} />
        </Box>
      )}
      <Box title="Evidence" headingLevel={level}>
        <TaskEvidence projectId={projectId} taskId={t.id} lines={reply.evidence ?? []} mayAdd={mayChangeEvidence(roles, status, meId, t)} onChanged={changed} />
      </Box>
      {!empty.subtasks && (
        <Box title="Subtasks" headingLevel={level}>
          <ul className="plain task-subtasks">
            {reply.subtasks.map((s) => (
              <li key={s.id}>
                <a href={taskHref(projectId, s.id)}>{s.title}</a>{' '}
                <StatusLabel meaning={TASK_STATUS_MEANING[s.status]} word={TASK_STATUS_LABEL[s.status]} /> <span className="meta">due {dayLabel(s.dueOn)}</span>
              </li>
            ))}
          </ul>
        </Box>
      )}
      {onFormSlot && <div className="task-form-slot" ref={onFormSlot} />}
      <details className="task-history-fold">
        <summary>History</summary>
        <ol className="task-history">
          {reply.history.map((h, i) => {
            const changes = historyChanges(h.detail, names);
            return (
              <li key={i}>
                {historyLine(h)}
                {changes.length > 0 && (
                  <dl className="facts">
                    {changes.flatMap((c) =>
                      c.from === ''
                        ? [<dt key={`${c.label}-what`}>{c.label}</dt>, <dd key={`${c.label}-is`}>{c.to}</dd>]
                        : [
                            <dt key={`${c.label}-from`}>{c.label} before</dt>,
                            <dd key={`${c.label}-was`}>{c.from}</dd>,
                            <dt key={`${c.label}-to`}>{c.label} after</dt>,
                            <dd key={`${c.label}-is`}>{c.to}</dd>,
                          ],
                    )}
                  </dl>
                )}
              </li>
            );
          })}
        </ol>
      </details>
    </>
  );
}

/**
 * The facts of one task and its actions, for a facts panel: status meaning, assignee, dates, schedule, then the action buttons.
 * `formTarget` is the element an opened form is drawn in (the main column's slot); without one the form opens under the buttons.
 */
export function TaskFacts({
  detail, projectId, people, canClear, roles, status, delegated, meId, act, propose, changed, actionsHeading, actionsHeadingId, formTarget = null, level = 2, actionsFirst = false,
}: Shared & {
  act: Act; propose: Propose; changed: (message: string) => void;
  actionsHeading: RefObject<HTMLHeadingElement | null>; actionsHeadingId: string;
  formTarget?: HTMLElement | null; level?: 2 | 4;
  /** On a phone's task page the actions come before the facts, so the main action is on the first screen (5.1, U09). */
  actionsFirst?: boolean;
}) {
  const { reply, records, schedule } = detail;
  const t = reply.task;
  // The forecast and slack, only when the schedule has this task (11a.4); slack only while critical marks are shown.
  const planned = schedule?.rows.find((r) => r.id === t.id) ?? null;
  const open = t.status !== 'completed' && t.status !== 'cancelled';
  const showPlan = planned !== null && open;
  const slack = showPlan && schedule && slackLabel(planned, schedule.criticalShown, schedule.today) !== null
    ? planned.dueOn < schedule.today
      ? slackLabel(planned, schedule.criticalShown, schedule.today)
      : planned.critical ? '◆ Critical: it cannot slip without moving the project finish' : slackLabel(planned, schedule.criticalShown, schedule.today)
    : null;
  const extra: TaskFactsExtra = {
    forecastFinish: showPlan ? planned.forecastFinish : null,
    lateDays: showPlan ? planned.lateDays : 0,
    slack,
    estimate: taskEstimateLine({ effortHours: t.effortHours ?? null }, reply.subtasks.map((s) => ({ effortHours: s.effortHours ?? null, status: s.status })), records.hoursPerDay),
    authorisedBy: `${reply.authorised.by}, ${formatWhen(reply.authorised.at)}`,
  };
  const work = workContext(detail, people);
  const related = (r: { id: string | null; title: string }) => (r.id ? <a href={taskHref(projectId, r.id)}>{r.title}</a> : r.title);

  // The words come from taskFacts; the value is dressed where it carries a label, a note or a link.
  const dress: Record<string, (words: string) => ReactNode> = {
    Assignee: () => (
      <>
        {t.notAssigned ? <StatusLabel meaning="attention" word="Not assigned" /> : <PersonName person={t.assignee} />}
        {t.notAssigned && <span className="meta work-parent">It cannot be started until the sub-project&apos;s lead or Project Manager assigns it.</span>}
        {t.ownerAsWritten && <span className="meta work-parent">The notes say: {t.ownerAsWritten}</span>}
      </>
    ),
    Due: (words) => (
      <>
        {words}
        {t.ownDates && <> <StatusLabel meaning="review" word="Own dates" /></>}
        <ModeLabel />
      </>
    ),
    'Starts after': () => (
      <ul className="plain">
        {(t.startsAfter ?? []).map((l, i) => (
          <li key={l.id ?? `unseen-${i}`}>{l.id && l.state !== 'deleted' ? <a href={taskHref(projectId, l.id)}>{startLinkWords(l)}</a> : startLinkWords(l)}</li>
        ))}
      </ul>
    ),
    Series: (words) => (t.series ? (
      <>
        Part of a repeating task: <a href={`#/projects/${projectId}/work/${t.series.id}`}>{words}<span className="visually-hidden"> (open the repeating task {t.series.title})</span></a>
      </>
    ) : words),
  };
  const facts: { term: string; value: ReactNode }[] = taskFacts(t, extra).map((f) => ({ term: f.term, value: dress[f.term] ? dress[f.term](f.value) : f.value }));
  // Where the task sits among others, which the plain words cannot link.
  const after: { term: string; value: ReactNode }[] = [
    { term: 'Shared item', value: t.sharedItemId ? `Shared from the parent project: its wording and due date are set there${t.ownDates ? ", except this sub-project's own due date" : ''}.` : null },
    { term: 'Subtask of', value: reply.parent ? related(reply.parent) : null },
    { term: 'Follows', value: t.follows ? related(t.follows) : null },
    { term: 'Followed by', value: t.followedBy ? related(t.followedBy) : null },
  ];
  const H = `h${level}` as 'h2';

  const actions = (
    <>
      {reply.blocked && <p>{blockedLine(reply.blocked)}</p>}
      <section className="facts-panel-part" aria-labelledby={actionsHeadingId}>
        <H id={actionsHeadingId} className="box-title" tabIndex={-1} ref={actionsHeading}>Actions</H>
        <TaskActions
          projectId={projectId}
          t={t}
          hasChildren={reply.subtasks.length > 0}
          work={work}
          act={act}
          propose={propose}
          roles={roles}
          status={status}
          meId={meId}
          canClear={canClear}
          mayDelete={mayDeleteRecord(roles, status, delegated)}
          onChanged={changed}
          panel={{ formTarget }}
        />
      </section>
    </>
  );
  return actionsFirst
    ? <FactsPanel facts={[...facts, ...after]} lead={actions} />
    : <FactsPanel facts={[...facts, ...after]}>{actions}</FactsPanel>;
}
