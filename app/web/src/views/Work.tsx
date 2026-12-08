import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { todayUtc8 } from '../changes.ts';
import { MILESTONE_PREFIX, TASK_FILTERS, type TaskFilter, filterTasks, readTaskFilter } from '../milestones.ts';
import { parseRoute } from '../route.ts';
import { type Prefs, type Views, shownViews } from '../prefs.ts';
import { boardTasks, byAssignee, byStatus } from '../ui/board.ts';
import { taskLabelList } from '../ui/boardView.ts';
import { TaskBoxView } from '../ui/BoardBoxes.tsx';
import { leaveGuard } from '../ui/leaveGuard.ts';
import { TaskBoard } from '../ui/TaskBoard.tsx';
import { boxFor, focusAfterClose, offBoardText, panelTarget, withProject } from '../ui/workBoard.ts';
import { ApiError, api } from '../api.ts';
import { type EvidenceSource, evidenceView } from '../discussion.ts';
import { formatWhen } from '../format.ts';
import { dayLabel } from '../dashboard.ts';
import {
  DECISION_STATUS_LABEL,
  QUESTION_STATUS_LABEL,
  QUESTION_STATUS_MEANING,
  RISK_STATUS_MEANING,
  decisionMeaning,
  type QuestionAction,
  type QuestionStatus,
  RISK_STATUS_LABEL,
  type RiskAction,
  type RiskStatus,
  SEVERITY_LABEL,
  type Severity,
  TASK_ACTION_DONE,
  TASK_ACTION_LABEL,
  actionsMainFirst,
  mainTaskAction,
  TASK_ACTION_PROMPT,
  TASK_STATUS_LABEL,
  type TaskAction,
  type TaskHistoryEntry,
  type TaskStatus,
  historyLine,
} from '../records.ts';
import { type ProposalRef, mayProposeFollowUp, mayProposeTaskChange, proposalHref, taskHref } from '../taskPage.ts';
import { flagSentence, mayDeleteRecord } from '../history.ts';
import type { ProjectRole, ProjectStatus } from '../projects.ts';
import { DeleteAction } from './DeleteRestore.tsx';
import { ImportEntry } from './ImportTasks.tsx';
import { RepeatingTasks } from './RepeatingTasks.tsx';
import { QuarantineBar, ReportSecret } from './ReportSecret.tsx';
import { createPortal } from 'react-dom';
import { Button } from '../ui/Button.tsx';
import { Assignee, type Person, who } from './AuthoriseForm.tsx';
import { ModeLabel } from './ProjectCalendar.tsx';
import { type RequestView } from '../changes.ts';
import { ProposeTaskButton } from './ProposeTask.tsx';
import { mayProposeTask } from '../proposeTask.ts';
import { ChangeRequestPanel, useRequests } from './ChangeRequest.tsx';
import { ChangeSelected } from './ChangeSelected.tsx';
import { LIMIT_TEXT, MAX_BULK, SELECT_ALL_LABEL, type BatchResult, approveSummary, changeSelectedLabel, groupWaiting, isOpenTask, selectAllOpen, stillPicked, toggle, workTabWaiting } from '../bulkChange.ts';
import { ExportControls } from './ProjectOutputs.tsx';
import { useOutputPolicy } from './ProjectOutputSettings.tsx';
import { useFocusItem } from './useFocusItem.ts';
import { type Act, type Propose, useRecordChanges } from './useRecordChanges.ts';
import { useReturnFocus } from './useReturnFocus.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { AddSubtaskForm, AmendForm, CancelForm, FollowUpForm, PlannedStartField, SupersedeForm, WithdrawForm, type WorkContext } from './ChangeForms.tsx';
import { PANEL_UNSAVED, TaskPanel } from './TaskPanel.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { markOfField, personLabel, type PersonMark } from '../person.ts';
import { Box } from '../ui/Box.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';

interface ReviewFlag {
  id: string;
  decision: { id: string | null; statement: string; status: string };
  raisedAt: string;
}

export interface TaskView {
  id: string;
  /** `Credential removed — under review` while the record is cleaned and under review. */
  quarantineLabel?: string | null;
  parentId: string | null;
  depth: number;
  title: string;
  /** A milestone marks a moment, not a stretch of work (D159). */
  isMilestone?: boolean;
  /** Planned hours (D160); null when there is no estimate. */
  effortHours?: number | null;
  /** A shared copy with no assignee yet has id null and the name "Not assigned" (D144). */
  assignee: { id: string | null; displayName: string } & PersonMark;
  ownerAsWritten: string | null;
  dueOn: string;
  /** Its planned start (11a.4); null: none ("No start date"). */
  plannedStart?: string | null;
  /** The tasks it starts after, as the reader may see them: a hidden one has id null and "a task you cannot see". */
  startsAfter?: Array<{ id: string | null; title: string; state: 'open' | 'completed' | 'cancelled' | 'deleted' }>;
  status: TaskStatus;
  overdue: boolean;
  dueSoon: boolean;
  /** The UTC+8 day it was completed (YYYY-MM-DD), else null. */
  completedOn: string | null;
  blockedReason: string | null;
  awaitingMembership: boolean;
  invitation: string | null;
  dueAfterParent: boolean;
  mayAct: TaskAction[];
  source: EvidenceSource | null;
  changeWaiting: boolean;
  parentCancelled: boolean;
  deadlineReviewRequired: boolean;
  follows: { id: string | null; title: string } | null;
  followedBy: { id: string | null; title: string } | null;
  reviewFlags: ReviewFlag[];
  proposal?: ProposalRef | null;
  /** A copy of a parent's shared item that has no assignee yet: it cannot be started. */
  notAssigned?: boolean;
  /** The parent's shared item this task copies, or null for the sub-project's own task. */
  sharedItemId?: string | null;
  /** This copy keeps its own due date, approved in the sub-project. */
  ownDates?: boolean;
  /** The viewer (the sub-project lead or its Project Manager) may give the copy its first assignee, without approval. */
  mayAssign?: boolean;
  /** How many evidence lines the task has. */
  evidenceCount?: number;
  /** The repeating task this is a copy of (D163): `description` is its rule and end in words. */
  series?: { id: string; title: string; description: string } | null;
}
interface QuestionView {
  id: string;
  /** `Credential removed — under review` while the record is cleaned and under review. */
  quarantineLabel?: string | null;
  text: string;
  status: QuestionStatus;
  requester: { id: string; displayName: string } & PersonMark;
  answers: Array<{ answer: string; author: string; at: string; authorOutside?: boolean; authorOutsideDomain?: string | null }>;
  mayAct: QuestionAction[];
  reviewFlags: ReviewFlag[];
  proposal?: ProposalRef | null;
}
interface RiskView {
  id: string;
  /** `Credential removed — under review` while the record is cleaned and under review. */
  quarantineLabel?: string | null;
  description: string;
  severity: Severity;
  status: RiskStatus;
  mitigation: string | null;
  reviewOn: string | null;
  responsible: ({ id: string; displayName: string } & PersonMark) | null;
  mayAct: RiskAction[];
  handedOverTo: { projectId: string; name: string } | null;
  handedOverFrom: { projectId: string; name: string } | null;
  reviewFlags: ReviewFlag[];
  proposal?: ProposalRef | null;
}
interface DecisionView {
  id: string;
  /** `Credential removed — under review` while the record is cleaned and under review. */
  quarantineLabel?: string | null;
  statement: string;
  rationale: string | null;
  status: 'active' | 'superseded' | 'withdrawn' | string;
  authorisedBy: string;
  authorisedAt: string;
  replaces: { id: string | null; statement: string } | null;
  replacedBy: { id: string | null; statement: string } | null;
  changeWaiting: boolean;
  mayAct: Array<'supersede' | 'withdraw'>;
  proposal?: ProposalRef | null;
}
export interface Records {
  tasks: TaskView[];
  decisions: DecisionView[];
  questions: QuestionView[];
  risks: RiskView[];
  /** Hours in a working day (C129). */
  hoursPerDay: number;
}

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** The task open in the side panel; `focusHeading` is false when an address opened it (focus is then on its box). */
type Selected = { id: string; focusHeading: boolean };

/**
 * The project's authorised work: tasks as a board with a side panel, or as a list (the person's saved choice), then
 * questions, decisions and risks.
 */
export function Work({
  projectId, projectName, people, meId, canClear, focusId, roles, status, delegated, prefs, prefsReady, prefsFailed = false, onPrefs,
}: {
  projectId: string; projectName: string; people: Person[]; meId: string; canClear: boolean; focusId?: string;
  roles: ProjectRole[]; status: ProjectStatus; delegated: boolean;
  prefs: Prefs; prefsReady: boolean; prefsFailed?: boolean; onPrefs: (next: Prefs) => Promise<void>;
}) {
  const [records, setRecords] = useState<Records | null>(null);
  const mayDelete = mayDeleteRecord(roles, status, delegated);
  const { requests, reload: reloadRequests, setRequests } = useRequests(projectId);
  // Whether "Export CSV" and "Save as output" are shown: the server says (D106); hidden otherwise.
  const { policy } = useOutputPolicy(projectId);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [panelTyped, setPanelTyped] = useState(false);
  // Many-task changes (D162): the ticked tasks of the list view, and the form that changes them.
  const [picked, setPicked] = useState<string[]>([]);
  const [changing, setChanging] = useState(false);
  // "Approve all" under way (audit L14): one at a time, so a double click does not send a second approval that refuses every line.
  const [approving, setApproving] = useState<string | null>(null);
  const approvingRef = useRef(false);
  const { leaving } = useReturnFocus(changing ? 'bulk-change' : null);
  const mayBulk = status === 'active' && roles.some((r) => r === 'pm' || r === 'deputy_pm');
  // Goes up when a change made outside the panel needs the panel (and with it the board) read again.
  const [panelReload, setPanelReload] = useState(0);
  const panelOpen = useRef(false);
  // The column the open panel's box was last seen in: where focus goes on closing when the box has left the board.
  const lastColumn = useRef<string | null>(null);
  // Board updates in the order their reads were made: a read overtaken by a newer one (Work's or the panel's) is dropped.
  const boardRead = useRef(0);
  const load = useCallback(() => {
    // With the panel open, its one reload refreshes the board too.
    if (panelOpen.current) {
      setPanelReload((n) => n + 1);
      return;
    }
    const mine = ++boardRead.current;
    api.get<Records>(`/projects/${projectId}/records`).then(
      (r) => {
        if (mine !== boardRead.current) return;
        setRecords(r);
        setLoadError(null);
      },
      (e: Error) => setLoadError(e.message),
    );
    reloadRequests();
  }, [projectId, reloadRequests]);
  useEffect(load, [load]);
  const { error: changeError, setError, notice, setNotice, act, propose, changed } = useRecordChanges(projectId, load);
  const error = changeError ?? loadError;

  // The view: saved per person (when preferences failed to load, chosen for this visit only); an address naming a task
  // that only the list shows opens the list until the person chooses.
  const [localViews, setLocalViews] = useState<Partial<Views>>({});
  const views = shownViews(prefs, prefsReady, localViews);
  // The tasks shown: all, milestones only, or missed milestones; an address may name one (`?filter=missed-milestones`).
  const [taskFilter, setTaskFilter] = useState<TaskFilter>(() => readTaskFilter(parseRoute(window.location.hash).query.get('filter')));
  useEffect(() => {
    const on = () => setTaskFilter(readTaskFilter(parseRoute(window.location.hash).query.get('filter')));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const [leftAddress, setLeftAddress] = useState<string | undefined>(undefined);
  const today = todayUtc8();
  const tasks = records ? filterTasks(withProject(records.tasks, projectId, projectName), taskFilter, today, meId) : [];
  const split = boardTasks(tasks, today);
  const columns = views.workBy === 'assignee' ? byAssignee(tasks, today) : byStatus(split.boxes);
  const drawn = columns.flatMap((c) => c.boxes);
  const target = records ? panelTarget(focusId, records, drawn) : 'none';
  const listForAddress = target === 'list' && focusId !== leftAddress && tasks.some((t) => t.id === focusId);
  const view = views.work === 'board' && !listForAddress ? 'board' : 'list';
  const onBoard = view === 'board' && tasks.length > 0;
  const addressBox = onBoard && target === 'panel' && focusId ? boxFor(focusId, drawn) ?? undefined : undefined;
  panelOpen.current = onBoard && selected !== null;

  // An address naming a task on the board opens its panel and puts focus on its box; any other record, on its row.
  useFocusItem(addressBox ?? focusId, records !== null);
  // The list shown for an address has no panel: what the panel held goes with it (the leave guard asked on the way here).
  useEffect(() => {
    if (!listForAddress) return;
    setSelected(null);
    setPanelTyped(false);
  }, [listForAddress]);
  useEffect(() => {
    if (addressBox && focusId) {
      lastColumn.current = null;
      setSelected({ id: focusId, focusHeading: false });
    }
    // Only a new address or the first read opens it; closing it later stands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, records !== null]);

  // Closing: focus back on the box, or on the heading of the column it was in when it has left the board. The box's
  // column is revealed first (selected on a narrow screen, unfolded, all shown), since it may have moved into Completed.
  if (selected) {
    const box = boxFor(selected.id, drawn);
    const col = box === null ? undefined : columns.find((c) => c.boxes.some((b) => b.task.id === box));
    if (col) lastColumn.current = col.key;
  }
  const [returnBox, setReturnBox] = useState<string | undefined>(undefined);
  // The task whose panel just closed. A read the panel started just before closing may still move its box a moment
  // later; if focus is then lost, it is put back on the box once more.
  const returnTo = useRef<{ id: string; fresh: boolean; until: number } | null>(null);
  useEffect(() => {
    const back = returnTo.current;
    if (selected !== null || back === null) return;
    if (!back.fresh && (Date.now() > back.until || (document.activeElement !== null && document.activeElement !== document.body))) return;
    // A late read may have moved the box: reveal it where it is now.
    if (!back.fresh) setReturnBox(boxFor(back.id, drawn) ?? undefined);
    back.fresh = false;
    let frame = 0;
    let tries = 0;
    // The column opens in the frames after this one; wait for the box to show before moving focus to it.
    const attempt = () => {
      const box = boxFor(back.id, drawn);
      const el = box === null ? null : document.getElementById(`item-${box}`)?.querySelector<HTMLElement>('.task-box-title button, .task-box-title a');
      const shown = el != null && el.getClientRects().length > 0;
      if (!shown && box !== null && tries++ < 10) {
        frame = requestAnimationFrame(attempt);
        return;
      }
      if (focusAfterClose(shown) === 'box') el?.focus();
      else if (lastColumn.current) document.querySelector<HTMLElement>(`[data-column="${CSS.escape(lastColumn.current)}"] .board-heading`)?.focus();
      // Placed: the column is no longer held open for it, so a later move into a folded column stays folded.
      setReturnBox(undefined);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, records]);
  /** False when the person chose to keep what they typed in the panel. */
  const mayDropPanel = () => !panelTyped || leaveGuard.mayDiscard(PANEL_UNSAVED);
  const closePanel = () => {
    if (!selected) return;
    returnTo.current = { id: selected.id, fresh: true, until: Date.now() + 3000 };
    setReturnBox(boxFor(selected.id, drawn) ?? undefined);
    setPanelTyped(false);
    setSelected(null);
    // A read the panel had under way is dropped with it; the board is read once more instead.
    panelOpen.current = false;
    load();
  };
  const openBox = (id: string) => {
    if (selected?.id === id) {
      if (mayDropPanel()) closePanel();
      return;
    }
    if (!mayDropPanel()) return;
    setPanelTyped(false);
    setReturnBox(undefined);
    lastColumn.current = null;
    setSelected({ id, focusHeading: true });
  };
  const choose = (next: Partial<Views>) => {
    if (selected && !mayDropPanel()) return false;
    setSelected(null);
    setPanelTyped(false);
    setLeftAddress(focusId);
    if (!prefsReady) {
      setLocalViews((v) => ({ ...v, ...next }));
      return true;
    }
    void onPrefs({ ...prefs, views: { ...views, ...next } }).catch(() => setError('Your choice of view could not be saved. Try again.'));
    return true;
  };
  const panelChanged = useCallback(
    (r: Records, q: RequestView[]) => {
      boardRead.current += 1;
      setRecords(r);
      setRequests(q);
      setLoadError(null);
    },
    [setRequests],
  );

  if (!records) return error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>;
  const hasChildren = new Set(records.tasks.map((t) => t.parentId).filter(Boolean));
  const work: WorkContext = { people, tasks: records.tasks, decisions: records.decisions, questions: records.questions, risks: records.risks, hoursPerDay: records.hoursPerDay };
  // Waiting requests: those the viewer may approve first, then the ones they can revise, then the rest.
  const rank = (r: RequestView) => (r.mayApprove ? 0 : r.mayRevise ? 1 : 2);
  const waiting = workTabWaiting(requests).sort((a, b) => rank(a) - rank(b));
  const exported = (m: string) => {
    setError(null);
    setNotice(m);
  };
  const titles = new Map(records.tasks.map((t) => [t.id, t.title]));
  const offBoard = offBoardText(split.offBoard.length);

  const listed = filterTasks(records.tasks, taskFilter, today, meId);
  const ticked = stillPicked(picked, listed);
  const atLimit = ticked.length >= MAX_BULK;
  const openListed = listed.filter(isOpenTask);
  const allTicked = openListed.length > 0 && openListed.every((t) => ticked.includes(t.id));
  const pickColumn: Column<TaskView> = {
    key: 'pick',
    header: 'Select',
    cell: (t) =>
      isOpenTask(t) ? (
        <input type="checkbox" aria-label={`Select ${t.title}`} checked={ticked.includes(t.id)} disabled={atLimit && !ticked.includes(t.id)} onChange={() => setPicked(toggle(ticked, t.id))} />
      ) : null,
  };
  async function approveAll(batchId: string) {
    if (approvingRef.current) return;
    approvingRef.current = true;
    setApproving(batchId);
    setError(null);
    try {
      const r = await api.post<{ results: BatchResult[] }>(`/changes/batch/${batchId}/approve`);
      const named = r.results.map((x) => ({ ...x, title: x.title ?? titles.get(x.taskId) }));
      changed(approveSummary(named));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not work. Try again.');
    } finally {
      approvingRef.current = false;
      setApproving(null);
    }
  }
  const seriesWaiting = requests.filter((r) => r.status === 'pending' && r.target.kind === 'task_series').length;

  const taskColumns: Column<TaskView>[] = [
    ...(mayBulk && view === 'list' ? [pickColumn] : []),
    {
      key: 'task',
      header: 'Task',
      rowHeader: true,
      sortValue: (t) => t.title.toLowerCase(),
      cell: (t) => (
        <span className={`work-title depth-${t.depth}`}>
          <a href={taskHref(projectId, t.id)}>{t.title}</a>
          {t.parentId && <span className="meta work-parent">Subtask of {titles.get(t.parentId) ?? 'another task'}</span>}
        </span>
      ),
    },
    { key: 'status', header: 'Status', sortValue: (t) => TASK_STATUS_LABEL[t.status], cell: (t) => <TaskLabels t={t} /> },
    {
      key: 'assignee',
      header: 'Assignee',
      sortValue: (t) => t.assignee.displayName.toLowerCase(),
      cell: (t) => (
        <span>
          <PersonName person={t.assignee} />
          {t.ownerAsWritten && <span className="meta work-parent">The notes say: {t.ownerAsWritten}</span>}
        </span>
      ),
    },
    { key: 'start', header: 'Start', sortValue: (t) => t.plannedStart ?? '', cell: (t) => (t.plannedStart ? <span>{dayLabel(t.plannedStart)}</span> : <span className="meta">No start date</span>) },
    { key: 'due', header: 'Due', sortValue: (t) => t.dueOn, cell: (t) => <span>{dayLabel(t.dueOn)}<ModeLabel /></span> },
    {
      key: 'details',
      header: 'Details and actions',
      wide: true,
      cell: (t) => (
        <TaskDetails projectId={projectId} t={t} hasChildren={hasChildren.has(t.id)} work={work} act={act} propose={propose} roles={roles} status={status} meId={meId} canClear={canClear} mayDelete={mayDelete} onChanged={changed} />
      ),
    },
  ];
  const questionColumns: Column<QuestionView>[] = [
    { key: 'question', header: 'Question', sortValue: (q) => q.text.toLowerCase(), cell: (q) => q.text },
    { key: 'status', header: 'Status', sortValue: (q) => QUESTION_STATUS_LABEL[q.status], cell: (q) => <StatusLabel meaning={QUESTION_STATUS_MEANING[q.status]} word={QUESTION_STATUS_LABEL[q.status]} /> },
    { key: 'requester', header: 'Requested by', sortValue: (q) => q.requester.displayName.toLowerCase(), cell: (q) => <PersonName person={q.requester} /> },
    {
      key: 'details',
      header: 'Answers and actions',
      wide: true,
      cell: (q) => <QuestionDetails projectId={projectId} q={q} act={act} canClear={canClear} mayDelete={mayDelete} onChanged={changed} />,
    },
  ];
  const decisionColumns: Column<DecisionView>[] = [
    { key: 'decision', header: 'Decision', sortValue: (d) => d.statement.toLowerCase(), cell: (d) => d.statement },
    {
      key: 'status',
      header: 'Status',
      sortValue: (d) => DECISION_STATUS_LABEL[d.status] ?? d.status,
      cell: (d) => (
        <span className="label-stack">
          <StatusLabel meaning={decisionMeaning(d.status)} word={DECISION_STATUS_LABEL[d.status] ?? d.status} />
          {d.changeWaiting && <StatusLabel meaning="review" word="Change waiting" />}
        </span>
      ),
    },
    { key: 'authorised', header: 'Authorised', sortValue: (d) => d.authorisedAt, cell: (d) => <><PersonName person={markOfField(d, 'authorisedBy')} />, {formatWhen(d.authorisedAt)}</> },
    {
      key: 'details',
      header: 'Details and actions',
      wide: true,
      cell: (d) => <DecisionDetails projectId={projectId} d={d} work={work} propose={propose} mayDelete={mayDelete} onChanged={changed} />,
    },
  ];
  const riskColumns: Column<RiskView>[] = [
    { key: 'risk', header: 'Risk', sortValue: (r) => r.description.toLowerCase(), cell: (r) => r.description },
    { key: 'status', header: 'Status', sortValue: (r) => RISK_STATUS_LABEL[r.status], cell: (r) => <StatusLabel meaning={RISK_STATUS_MEANING[r.status]} word={RISK_STATUS_LABEL[r.status]} /> },
    { key: 'severity', header: 'Severity', sortValue: (r) => SEVERITY_ORDER.indexOf(r.severity), cell: (r) => SEVERITY_LABEL[r.severity] },
    { key: 'responsible', header: 'Responsible', sortValue: (r) => r.responsible?.displayName.toLowerCase() ?? '', cell: (r) => (r.responsible ? <PersonName person={r.responsible} /> : 'No responsible person yet') },
    { key: 'review', header: 'Review on', sortValue: (r) => r.reviewOn ?? '', cell: (r) => (r.reviewOn ? dayLabel(r.reviewOn) : 'Not set') },
    {
      key: 'details',
      header: 'Details and actions',
      wide: true,
      cell: (r) => <RiskDetails projectId={projectId} r={r} people={people} act={act} canClear={canClear} mayDelete={mayDelete} onChanged={changed} />,
    },
  ];
  const itemId = (row: { id: string }) => `item-${row.id}`;

  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      <Box labelledBy="waiting-heading">
        <h2 id="waiting-heading" className="box-title">Waiting for authorisation</h2>
        {seriesWaiting > 0 && (
          <p className="meta">
            {seriesWaiting === 1 ? '1 change to a repeating task waits with its series' : `${seriesWaiting} changes to repeating tasks wait with their series`} in Repeating tasks, below.
          </p>
        )}
        {waiting.length === 0 ? (
          <Empty>{seriesWaiting > 0 ? 'Nothing else is waiting for authorisation.' : 'Nothing is waiting for authorisation.'}</Empty>
        ) : (
          groupWaiting(waiting).map((g) =>
            g.batchId && g.heading ? (
              <Box key={g.batchId} labelledBy={`batch-${g.batchId}`}>
                <div className="settings-box-head">
                  <h3 id={`batch-${g.batchId}`} className="box-title">{g.isImport ? g.heading : `${g.heading} (${g.requests.length})`}</h3>
                  {g.mayApprove && !g.isImport && <Button type="button" variant="main" disabled={approving !== null} aria-busy={approving === g.batchId} onClick={() => void approveAll(g.batchId as string)}>{approving === g.batchId ? 'Approving' : 'Approve all'}</Button>}
                </div>
                {g.isImport ? (
                  // An import is approved as one, in the order its tasks start after each other, with Review import.
                  <p className="meta">
                    {g.mayApprove ? 'Approve it with ' : 'It is approved with '}
                    <a href={`#/projects/${projectId}/proposals`}>Review import on the Proposals tab</a>.
                  </p>
                ) : (
                  <details>
                    <summary>Show the {g.requests.length === 1 ? 'change' : `${g.requests.length} changes`}</summary>
                    {g.requests.map((r) => <ChangeRequestPanel key={`${r.id}:${r.version}`} request={r} work={work} onChanged={changed} projectId={projectId} level={4} />)}
                  </details>
                )}
              </Box>
            ) : (
              g.requests.map((r) => <ChangeRequestPanel key={`${r.id}:${r.version}`} request={r} work={work} onChanged={changed} projectId={projectId} />)
            ),
          )
        )}
      </Box>
      <Box labelledBy="tasks-heading">
        <div className="box-head">
          <h2 id="tasks-heading" className="box-title" tabIndex={-1}>Tasks</h2>
          {mayProposeTask(roles, status) && <ProposeTaskButton projectId={projectId} people={people} onSent={setNotice} />}
        </div>
        <ImportEntry projectId={projectId} roles={roles} />
        <ExportControls projectId={projectId} kind="tasks" policy={policy} onSaved={exported} />
        {records.tasks.length > 0 && (
          <div className="table-filters work-view">
            <label>
              View
              <select value={view} disabled={!prefsReady && !prefsFailed} onChange={(e) => choose({ work: e.target.value === 'list' ? 'list' : 'board' })}>
                <option value="board">Board</option>
                <option value="list">List</option>
              </select>
            </label>
            <label>
              Show
              <select value={taskFilter} onChange={(e) => setTaskFilter(readTaskFilter(e.target.value))}>
                {TASK_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </label>
            {view === 'board' && (
              <label>
                Columns
                <select value={views.workBy} disabled={!prefsReady && !prefsFailed} onChange={(e) => choose({ workBy: e.target.value === 'assignee' ? 'assignee' : 'status' })}>
                  <option value="status">By status</option>
                  <option value="assignee">By assignee</option>
                </select>
              </label>
            )}
          </div>
        )}
        {records.tasks.length === 0 ? (
          <Empty>No tasks yet. Authorise an action on the review screen to create one.</Empty>
        ) : view === 'list' ? (
          <>
            {mayBulk && (
              <div className="table-filters work-bulk">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={allTicked || (atLimit && ticked.length > 0)}
                    disabled={openListed.length === 0}
                    onChange={() => setPicked(allTicked || atLimit ? [] : selectAllOpen(listed))}
                  />{' '}
                  {SELECT_ALL_LABEL}
                </label>
                {ticked.length > 0 && (
                  <Button type="button" variant="main" data-opener="bulk-change" onClick={() => setChanging(true)}>{changeSelectedLabel(ticked.length)}</Button>
                )}
                {atLimit && <span className="hint" role="status">{LIMIT_TEXT}</span>}
              </div>
            )}
            {mayBulk && changing && ticked.length > 0 && (
              <ChangeSelected
                projectId={projectId}
                tasks={ticked.map((id) => ({ id, title: titles.get(id) ?? 'A task' }))}
                people={people}
                onClose={() => setChanging(false)}
                onSent={(m) => { leaving('tasks-heading'); setChanging(false); setPicked([]); changed(m); }}
              />
            )}
            <DataTable caption="Tasks, each subtask under its parent task" columns={taskColumns} rows={listed} rowKey={(t) => t.id} rowId={itemId} empty={taskFilter === 'all' ? 'No tasks yet.' : 'No task matches this filter.'} />
          </>
        ) : (
          <div className={`work-board${selected ? ' has-panel' : ''}`}>
            <div className="work-board-main">
              <TaskBoard
                label={views.workBy === 'assignee' ? 'Tasks by assignee' : 'Tasks by status'}
                columns={columns}
                boxId={(b) => `item-${b.task.id}`}
                reveal={returnBox ?? addressBox}
                renderBox={(b, level) => (
                  <TaskBoxView box={b} level={level} action={{ onOpen: () => openBox(b.task.id), expanded: selected?.id === b.task.id }} />
                )}
              />
              {offBoard && (
                <p className="meta work-off-board">
                  {offBoard}.{' '}
                  <Button type="button" variant="quiet" size="small" onClick={() => choose({ work: 'list' })}>Open the list view</Button>
                </p>
              )}
            </div>
            {selected && (
              <TaskPanel
                key={selected.id}
                projectId={projectId}
                taskId={selected.id}
                people={people}
                meId={meId}
                canClear={canClear}
                roles={roles}
                status={status}
                delegated={delegated}
                focusHeading={selected.focusHeading}
                reloadKey={panelReload}
                onClose={closePanel}
                onChanged={panelChanged}
                onTyped={setPanelTyped}
              />
            )}
          </div>
        )}
      </Box>
      <RepeatingTasks projectId={projectId} people={people} hoursPerDay={records.hoursPerDay} focusId={focusId} requests={requests} reloadRequests={reloadRequests} />
      <Box labelledBy="questions-heading">
        <h2 id="questions-heading" className="box-title">Questions</h2>
        <ExportControls projectId={projectId} kind="questions" policy={policy} onSaved={exported} />
        {records.questions.length === 0 ? (
          <Empty>No questions yet.</Empty>
        ) : (
          <DataTable caption="Questions" captionHidden columns={questionColumns} rows={records.questions} rowKey={(q) => q.id} rowId={itemId} empty="No questions yet." />
        )}
      </Box>
      <Box labelledBy="decisions-heading">
        <h2 id="decisions-heading" className="box-title">Decisions</h2>
        <ExportControls projectId={projectId} kind="decisions" policy={policy} onSaved={exported} />
        {records.decisions.length === 0 ? (
          <Empty>No decisions yet.</Empty>
        ) : (
          <DataTable caption="Decisions" captionHidden columns={decisionColumns} rows={records.decisions} rowKey={(d) => d.id} rowId={itemId} empty="No decisions yet." />
        )}
      </Box>
      <Box labelledBy="risks-heading">
        <h2 id="risks-heading" className="box-title">Risks</h2>
        <ExportControls projectId={projectId} kind="risks" policy={policy} onSaved={exported} />
        {records.risks.length === 0 ? (
          <Empty>No risks yet.</Empty>
        ) : (
          <DataTable caption="Risks" captionHidden columns={riskColumns} rows={records.risks} rowKey={(r) => r.id} rowId={itemId} empty="No risks yet." />
        )}
      </Box>
    </>
  );
}

const SEVERITY_ORDER: Severity[] = ['low', 'medium', 'high', 'critical'];

/** A task's state and what else is true of it, each as a label with its symbol and word. */
export type TaskLabelFields = Pick<TaskView, 'status' | 'overdue'> & Partial<Omit<TaskView, 'status' | 'overdue'>>;
export function TaskLabels({ t }: { t: TaskLabelFields }) {
  return (
    <span className="label-stack">
      {taskLabelList(t).map((l) => <StatusLabel key={l.word} meaning={l.meaning} word={l.word} />)}
      {t.isMilestone && <span className="meta">{MILESTONE_PREFIX}</span>}
    </span>
  );
}

/** "Review: decision changed" flags on a record, each with the decision and (for the Project Manager or a Deputy) Clear. */
function Flags({ flags, canClear }: { flags: ReviewFlag[]; canClear: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [cleared, setCleared] = useState<Set<string>>(new Set());
  const shown = flags.filter((f) => !cleared.has(f.id));
  if (shown.length === 0) return null;
  return (
    <ul className="plain review-flags">
      {shown.map((f) => (
        <li key={f.id}>
          <StatusLabel meaning="review" word="Review: decision changed" />{' '}
          <span className="meta">{flagSentence(f.decision)}</span>
          {canClear && open !== f.id && (
            <Button variant="quiet" size="small" onClick={() => { setOpen(f.id); setError(null); }}>Clear</Button>
          )}
          {open === f.id && (
            <form
              className="inline-form"
              aria-label="Clear this review flag"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post(`/review-flags/${f.id}/clear`, { note });
                  setCleared(new Set([...cleared, f.id]));
                  setOpen(null);
                  setNote('');
                } catch (err) {
                  setError(errText(err, 'That did not work. Try again.'));
                }
              }}
            >
              <label>
                Note: what was reviewed <input required value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <Button type="submit" variant="main">Clear</Button>
              <Button type="button" onClick={() => setOpen(null)}>Cancel</Button>
              {error && <span role="alert" className="field-error">{error}</span>}
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The passage a record came from: the quote, the discussion message it came from, a review flag, or a note that the source is restricted. */
export function Evidence({ source, projectId }: { source: EvidenceSource; projectId: string }) {
  const ev = evidenceView(source, projectId);
  if (ev.kind === 'restricted') return <p className="quote restricted-evidence">{ev.text}</p>;
  return (
    <>
      <blockquote className="quote">{ev.quote}</blockquote>
      {ev.flag && <Notice tone="warning" live={false}>{ev.flag}</Notice>}
      {!('restricted' in source) && source.quoteChanged && <Notice tone="warning" live={false}>{source.quoteChanged}</Notice>}
      {ev.from && <p className="meta">{ev.href ? <a href={ev.href}>{ev.from}</a> : ev.from}</p>}
    </>
  );
}

/** The proposal a record came from, when the reader may open it (the server gives it only then). */
export function ProposalLink({ proposal, projectId, title }: { proposal: ProposalRef | null | undefined; projectId: string; title: string }) {
  if (!proposal) return null;
  // A link the reader acts on, so it is at body size, not in the small grey meta type.
  return (
    <p>
      <a href={proposalHref(projectId, proposal)}>Open its proposal<span className="visually-hidden">: {title}</span></a>
    </p>
  );
}

type TaskForm = TaskAction | 'amend' | 'subtask' | 'cancel' | 'followup' | 'assign' | 'own-dates';

interface TaskActionsProps {
  projectId: string; t: TaskView; hasChildren: boolean; work: WorkContext; act: Act; propose: Propose; canClear: boolean;
  /** Who is looking, with their roles, and the project's state: what decides which proposal buttons the server would accept. */
  roles: ProjectRole[]; status: ProjectStatus; meId: string;
  mayDelete: boolean; onChanged: (message: string) => void;
}

/** A task's source, then its actions with its history: the last cell of its row. */
function TaskDetails(props: TaskActionsProps) {
  const { projectId, t } = props;
  return (
    <div className="work-details">
      {(t.follows || t.followedBy) && (
        <p className="meta">
          {t.follows ? `Follows ${t.follows.title}` : ''}
          {t.follows && t.followedBy ? ' · ' : ''}
          {t.followedBy ? `Followed by ${t.followedBy.title}` : ''}
        </p>
      )}
      {t.source && <Evidence source={t.source} projectId={projectId} />}
      <ProposalLink proposal={t.proposal} projectId={projectId} title={t.title} />
      <TaskActions {...props} withHistory />
    </div>
  );
}

/** A task's report button, review flags, actions and their forms: in its row of the Work tab (with its history) and on its page. */
export function TaskActions({
  projectId, t, hasChildren, work, act, propose, roles, status, meId, canClear, mayDelete, onChanged, withHistory = false, panel,
}: TaskActionsProps & {
  withHistory?: boolean;
  /**
   * The task page's facts panel: the actions are stacked buttons (Delete in danger, "Report a suspected secret" quiet and last),
   * and an open form is drawn in `formTarget` (the main column) instead of in the panel.
   */
  panel?: { formTarget: HTMLElement | null };
}) {
  const [open, setOpen] = useState<TaskForm | null>(null);
  const [note, setNote] = useState('');
  const [override, setOverride] = useState('');
  const [history, setHistory] = useState<TaskHistoryEntry[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  // Opening a form replaces the buttons, so focus goes to its first field; closing it, sent or cancelled, gives focus back to the button that opened it.
  const opener = (form: TaskForm) => `${t.id}:${form}`;
  useReturnFocus(open === null ? null : opener(open));
  const formBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open !== null) formBox.current?.querySelector<HTMLElement>('input, select, textarea')?.focus();
  }, [open]);
  async function toggleHistory() {
    if (history) return setHistory(null);
    setHistoryError(null);
    try {
      setHistory((await api.get<{ history: TaskHistoryEntry[] }>(`/records/tasks/${t.id}`)).history);
    } catch (e) {
      setHistoryError((e as Error).message);
    }
  }
  async function run(action: TaskAction) {
    if (TASK_ACTION_PROMPT[action] === null) return act(`/records/tasks/${t.id}/${action}`, {}, TASK_ACTION_DONE[action]);
    // A note typed for another action, or left by Cancel, never carries into this one.
    setNote('');
    setOverride('');
    setOpen(action);
    return true;
  }
  const isAction = (o: TaskForm | null): o is TaskAction => o !== null && o in TASK_ACTION_LABEL;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isAction(open)) return;
    if (await act(`/records/tasks/${t.id}/${open}`, { note, ...(override ? { overrideReason: override } : {}) }, TASK_ACTION_DONE[open])) {
      setOpen(null);
      setNote('');
      setOverride('');
    }
  }
  /** Sends a proposal; closes the form when it was accepted. */
  const send = (kind: string) => async (terms: Record<string, unknown>) => {
    const ok = await propose(kind, 'task', t.id, terms);
    if (ok) setOpen(null);
    return ok;
  };
  const finished = t.status === 'completed' || t.status === 'cancelled';
  // Only the buttons the server would accept (D166 item 13): a change by the assignee or a managing role while Active;
  // a follow-up by anyone in the project while it is open. The server still checks and says why when it refuses.
  const proposer = mayProposeTaskChange(roles, status, meId, t);
  const mayProposeChange = proposer && !finished && !t.changeWaiting;
  // A milestone and a copy of a repeating task have no subtasks (D159, spec §8): the server refuses one, so it is not offered.
  const mayAddSubtask = mayProposeChange && t.depth < 2 && work.people.length > 0 && !t.isMilestone && !t.series;
  const hasOpenSubtasks = work.tasks.some((x) => x.parentId === t.id && x.status !== 'cancelled');
  const mayFollowUp = mayProposeFollowUp(roles, status) && t.status === 'cancelled';
  // A copy of a parent's shared item (D144): its first assignee is given here without approval; its own due date is a proposal.
  const mayAssign = Boolean(t.mayAssign);
  const mayOwnDates = Boolean(t.sharedItemId) && proposer && !finished && !t.changeWaiting;
  const cancel = () => {
    setOpen(null);
    setNote('');
    setOverride('');
  };
  const forms = (
      <div ref={formBox}>
        {isAction(open) && (
          <form className="inline-form stack change-form" onSubmit={submit} aria-label={`${TASK_ACTION_LABEL[open]} task`}>
            <label>
              {TASK_ACTION_PROMPT[open]} <input required value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            {open === 'complete' && hasChildren && (
              <label>
                Override reason (only if subtasks are unfinished; Project Manager or Deputy)
                <input value={override} onChange={(e) => setOverride(e.target.value)} />
              </label>
            )}
            <div className="decision">
              <Button type="submit" variant="main">{TASK_ACTION_LABEL[open]}</Button>
              <Button type="button" onClick={cancel}>Cancel</Button>
            </div>
          </form>
        )}
        {open === 'assign' && (
          <AssignForm
            projectId={projectId}
            task={t}
            people={work.people}
            onCancel={cancel}
            onSubmit={async (body) => {
              const ok = await act(`/records/tasks/${t.id}/assign`, body, 'Assigned. The history records who gave it its assignee.');
              if (ok) setOpen(null);
              return ok;
            }}
          />
        )}
        {open === 'own-dates' && <OwnDatesForm task={t} onSubmit={send('set_own_dates')} onCancel={cancel} />}
        {open === 'amend' && <AmendForm task={t} people={work.people} tasks={work.tasks} projectId={projectId} hoursPerDay={work.hoursPerDay} hasOpenSubtasks={hasOpenSubtasks} onSubmit={send('amend_task')} onCancel={cancel} />}
        {open === 'subtask' && <AddSubtaskForm task={t} people={work.people} projectId={projectId} hoursPerDay={work.hoursPerDay} onSubmit={send('amend_task')} onCancel={cancel} />}
        {open === 'cancel' && <CancelForm task={t} tasks={work.tasks} onSubmit={send('cancel_task')} onCancel={cancel} />}
        {open === 'followup' && (
          <FollowUpForm
            task={t}
            onCancel={cancel}
            onSubmit={async (body) => {
              const ok = await act(`/records/tasks/${t.id}/follow-up`, body, 'Follow-up proposed. An Owner or Sponsor can authorise it from the Proposals tab.');
              if (ok) setOpen(null);
              return ok;
            }}
          />
        )}
      </div>
  );
  if (panel) {
    return (
      <>
        {t.quarantineLabel && <Notice tone="warning" live={false}>{t.quarantineLabel}</Notice>}
        <Flags flags={t.reviewFlags} canClear={canClear} />
        {open === null && (
          <div className="task-actions">
            {/* The next step for the task's state is the main button, first (U14). */}
            {actionsMainFirst(t.status, t.mayAct).map((a) => (
              <Button key={a} variant={a === mainTaskAction(t.status, t.mayAct) && !mayAssign ? 'main' : 'plain'} data-opener={opener(a)} onClick={() => void run(a)}>{TASK_ACTION_LABEL[a]}</Button>
            ))}
            {mayAssign && <Button variant="main" data-opener={opener('assign')} onClick={() => setOpen('assign')}>Assign</Button>}
            {mayProposeChange && <Button data-opener={opener('amend')} onClick={() => setOpen('amend')}>Propose a change</Button>}
            {mayOwnDates && <Button data-opener={opener('own-dates')} onClick={() => setOpen('own-dates')}>Propose its own due date</Button>}
            {mayAddSubtask && <Button data-opener={opener('subtask')} onClick={() => setOpen('subtask')}>Add subtask</Button>}
            {mayFollowUp && <Button data-opener={opener('followup')} onClick={() => setOpen('followup')}>Propose follow-up task</Button>}
            {mayProposeChange && <Button variant="danger" data-opener={opener('cancel')} onClick={() => setOpen('cancel')}>Propose cancellation</Button>}
            {mayDelete && <DeleteAction danger kind="task" id={t.id} label={`task “${t.title}”`} onDone={onChanged} />}
          </div>
        )}
        <div className="task-actions">
          <ReportSecret quiet projectId={projectId} kind="task" id={t.id} label={`task “${t.title}”`} onReported={() => onChanged('Reported. The task is held while the text is removed.')} />
        </div>
        {panel.formTarget ? createPortal(forms, panel.formTarget) : forms}
      </>
    );
  }
  return (
    <>
      <QuarantineBar projectId={projectId} kind="task" id={t.id} label={`task “${t.title}”`} quarantineLabel={t.quarantineLabel} onReported={() => onChanged('Reported. The task is held while the text is removed.')} />
      <Flags flags={t.reviewFlags} canClear={canClear} />
      {open === null && (
        <div className="decision">
          {t.mayAct.map((a) => (
            <Button key={a} data-opener={opener(a)} onClick={() => void run(a)}>
              {TASK_ACTION_LABEL[a]}
            </Button>
          ))}
          {mayAssign && <Button variant="main" data-opener={opener('assign')} onClick={() => setOpen('assign')}>Assign</Button>}
          {mayProposeChange && <Button variant="quiet" size="small" data-opener={opener('amend')} onClick={() => setOpen('amend')}>Propose a change</Button>}
          {mayOwnDates && <Button variant="quiet" size="small" data-opener={opener('own-dates')} onClick={() => setOpen('own-dates')}>Propose its own due date</Button>}
          {mayAddSubtask && <Button variant="quiet" size="small" data-opener={opener('subtask')} onClick={() => setOpen('subtask')}>Add subtask</Button>}
          {mayProposeChange && <Button variant="quiet" size="small" data-opener={opener('cancel')} onClick={() => setOpen('cancel')}>Propose cancellation</Button>}
          {mayFollowUp && <Button variant="quiet" size="small" data-opener={opener('followup')} onClick={() => setOpen('followup')}>Propose follow-up task</Button>}
          {withHistory && (
            <Button variant="quiet" size="small" aria-expanded={history !== null} onClick={() => void toggleHistory()}>
              {history ? 'Hide history' : 'History'}
            </Button>
          )}
          {mayDelete && <DeleteAction danger kind="task" id={t.id} label={`task “${t.title}”`} onDone={onChanged} />}
        </div>
      )}
      {historyError && <Notice tone="error">{historyError}</Notice>}
      {history && (
        <ol className="history" aria-label={`History of ${t.title}`}>
          {history.map((h, i) => (
            <li key={i}>{historyLine(h)}</li>
          ))}
        </ol>
      )}
      {forms}
    </>
  );
}

/**
 * A shared copy's first assignee (D144, spec §6): given by the sub-project's lead or its Project Manager without approval,
 * to someone with an Active role in the sub-project or invited by email. Any later change is a proposal, as for any task.
 */
function AssignForm({ projectId, task, people, onSubmit, onCancel }: { projectId: string; task: TaskView; people: Person[]; onSubmit: (body: Record<string, unknown>) => Promise<boolean>; onCancel: () => void }) {
  const [value, setValue] = useState('');
  const [email, setEmail] = useState('');
  return (
    <form className="inline-form stack change-form" aria-label={`Assign ${task.title}`} onSubmit={(e) => { e.preventDefault(); void onSubmit(who(value, email)); }}>
      <p className="meta">This task is shared from the parent project and has no assignee yet. Giving it its first one needs no approval; a later change does.</p>
      <Assignee label="Assignee" people={people} value={value} onChange={setValue} email={email} onEmail={setEmail} projectId={projectId} />
      <div className="decision">
        <Button type="submit" variant="main">Assign</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/**
 * A different due date for this sub-project's copy (spec §6): approved by the Owner or Sponsor under the sub-project's
 * approval settings. From then on the copy keeps "Own dates": a later change of the parent's date is listed there for review.
 */
function OwnDatesForm({ task, onSubmit, onCancel }: { task: TaskView; onSubmit: (terms: Record<string, unknown>) => Promise<boolean>; onCancel: () => void }) {
  const [dueOn, setDueOn] = useState(task.dueOn);
  const startNow = task.plannedStart ?? '';
  const [plannedStart, setPlannedStart] = useState(startNow);
  const [reason, setReason] = useState('');
  return (
    <form
      className="inline-form stack change-form"
      aria-label={`Propose its own due date for ${task.title}`}
      onSubmit={(e) => { e.preventDefault(); void onSubmit({ dueOn, ...(plannedStart !== startNow ? { plannedStart: plannedStart || null } : {}), reason }); }}
    >
      {task.plannedStart !== undefined && <PlannedStartField value={plannedStart} onChange={setPlannedStart} dueOn={dueOn} changed={plannedStart !== startNow} ownDatesFrom={startNow} />}
      <DateField label="Due date for this sub-project" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      <label>
        Reason <input required maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="decision">
        <Button type="submit" variant="main">Propose</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** A decision's rationale, what it replaces or was replaced by, and the proposals that may be made about it. */
function DecisionDetails({ projectId, d, work, propose, mayDelete, onChanged }: { projectId: string; d: DecisionView; work: WorkContext; propose: Propose; mayDelete: boolean; onChanged: (message: string) => void }) {
  const [open, setOpen] = useState<'supersede' | 'withdraw' | null>(null);
  const send = (kind: string) => async (terms: Record<string, unknown>) => {
    const ok = await propose(kind, 'decision', d.id, terms);
    if (ok) setOpen(null);
    return ok;
  };
  const notes = [d.rationale, d.replaces ? `Replaces: ${d.replaces.statement}` : null, d.replacedBy ? `Replaced by: ${d.replacedBy.statement}` : null].filter(Boolean);
  return (
    <div className="work-details">
      {notes.length > 0 && <p className="meta">{notes.join(' · ')}</p>}
      <ProposalLink proposal={d.proposal} projectId={projectId} title={d.statement} />
      <QuarantineBar projectId={projectId} kind="decision" id={d.id} label={`decision “${d.statement}”`} quarantineLabel={d.quarantineLabel} onReported={() => onChanged('Reported. The decision is held while the text is removed.')} />
      {open === null && ((d.mayAct.length > 0 && !d.changeWaiting) || mayDelete) && (
        <div className="decision">
          {!d.changeWaiting && d.mayAct.includes('supersede') && <Button variant="quiet" size="small" onClick={() => setOpen('supersede')}>Propose a replacement</Button>}
          {!d.changeWaiting && d.mayAct.includes('withdraw') && <Button variant="quiet" size="small" onClick={() => setOpen('withdraw')}>Propose withdrawal</Button>}
          {mayDelete && <DeleteAction danger kind="decision" id={d.id} label={`decision “${d.statement}”`} onDone={onChanged} />}
        </div>
      )}
      {open === 'supersede' && <SupersedeForm decision={d} work={work} onSubmit={send('supersede_decision')} onCancel={() => setOpen(null)} />}
      {open === 'withdraw' && <WithdrawForm decision={d} work={work} onSubmit={send('withdraw_decision')} onCancel={() => setOpen(null)} />}
    </div>
  );
}

const Q_LABEL: Record<QuestionAction, string> = { answer: 'Answer', resolve: 'Resolve', reopen: 'Reopen', withdraw: 'Withdraw' };
const Q_FIELD: Record<QuestionAction, { name: string; prompt: string } | null> = {
  answer: { name: 'text', prompt: 'Your answer' },
  resolve: null,
  reopen: { name: 'reason', prompt: 'Why reopen it?' },
  withdraw: { name: 'reason', prompt: 'Why withdraw it?' },
};

/** A question's answers, flags and actions. */
function QuestionDetails({ projectId, q, act, canClear, mayDelete, onChanged }: { projectId: string; q: QuestionView; act: Act; canClear: boolean; mayDelete: boolean; onChanged: (message: string) => void }) {
  const [open, setOpen] = useState<QuestionAction | null>(null);
  const [value, setValue] = useState('');
  return (
    <div className="work-details">
      <ProposalLink proposal={q.proposal} projectId={projectId} title={q.text} />
      <QuarantineBar projectId={projectId} kind="question" id={q.id} label={`question “${q.text}”`} quarantineLabel={q.quarantineLabel} onReported={() => onChanged('Reported. The question is held while the text is removed.')} />
      <Flags flags={q.reviewFlags} canClear={canClear} />
      {q.answers.length > 0 ? (
        <ul className="plain answers">
          {q.answers.map((a, i) => (
            <li key={i}>
              {a.answer} <span className="meta">— <PersonName person={markOfField(a, 'author')} />, {formatWhen(a.at)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="meta">No answer yet.</p>
      )}
      {open === null ? (
        <div className="decision">
          {q.mayAct.map((a) => (
            <Button key={a} onClick={() => (Q_FIELD[a] ? setOpen(a) : void act(`/records/questions/${q.id}/${a}`, {}, `${Q_LABEL[a]}: done.`))}>
              {Q_LABEL[a]}
            </Button>
          ))}
          {mayDelete && <DeleteAction danger kind="question" id={q.id} label={`question “${q.text}”`} onDone={onChanged} />}
        </div>
      ) : (
        <form
          className="inline-form stack change-form"
          aria-label={`${Q_LABEL[open]} the question`}
          onSubmit={async (e) => {
            e.preventDefault();
            const field = Q_FIELD[open];
            if (field && (await act(`/records/questions/${q.id}/${open}`, { [field.name]: value }, `${Q_LABEL[open]}: done.`))) {
              setOpen(null);
              setValue('');
            }
          }}
        >
          <label>
            {Q_FIELD[open]?.prompt} <input required value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          <div className="decision">
            <Button type="submit" variant="main">{Q_LABEL[open]}</Button>
            <Button type="button" onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}

const R_LABEL: Record<RiskAction, string> = { mitigate: 'Start mitigating', update: 'Update', accept: 'Accept exposure', resolve: 'Approve resolution', reopen: 'Reopen' };

/** A risk's mitigation, hand-over, flags and actions. */
function RiskDetails({ projectId, r, people, act, canClear, mayDelete, onChanged }: { projectId: string; r: RiskView; people: Person[]; act: Act; canClear: boolean; mayDelete: boolean; onChanged: (message: string) => void }) {
  const [open, setOpen] = useState<RiskAction | null>(null);
  const [note, setNote] = useState('');
  const [mitigation, setMitigation] = useState(r.mitigation ?? '');
  const [responsible, setResponsible] = useState(r.responsible?.id ?? '');
  const [reviewOn, setReviewOn] = useState(r.reviewOn ?? '');
  const showFields = open === 'mitigate' || open === 'update' || open === 'accept';
  const notes = [
    r.mitigation ? `Mitigation: ${r.mitigation}` : null,
    r.handedOverFrom ? `Handed over from ${r.handedOverFrom.name}` : null,
    r.handedOverTo ? `Handed over to ${r.handedOverTo.name}` : null,
  ].filter(Boolean);
  return (
    <div className="work-details">
      {notes.length > 0 && <p className="meta">{notes.join(' · ')}</p>}
      <ProposalLink proposal={r.proposal} projectId={projectId} title={r.description} />
      <Flags flags={r.reviewFlags} canClear={canClear} />
      <QuarantineBar projectId={projectId} kind="risk" id={r.id} label={`risk “${r.description}”`} quarantineLabel={r.quarantineLabel} onReported={() => onChanged('Reported. The risk is held while the text is removed.')} />
      {open === null ? (
        <div className="decision">
          {r.mayAct.map((a) => (
            <Button key={a} onClick={() => setOpen(a)}>
              {R_LABEL[a]}
            </Button>
          ))}
          {mayDelete && <DeleteAction danger kind="risk" id={r.id} label={`risk “${r.description}”`} onDone={onChanged} />}
        </div>
      ) : (
        <form
          className="inline-form stack change-form"
          aria-label={`${R_LABEL[open]}: risk`}
          onSubmit={async (e) => {
            e.preventDefault();
            const body = { note, ...(showFields ? { mitigation, responsibleId: responsible || null, reviewOn: reviewOn || null } : {}) };
            if (await act(`/records/risks/${r.id}/${open}`, body, `${R_LABEL[open]}: done.`)) {
              setOpen(null);
              setNote('');
            }
          }}
        >
          <label>
            {open === 'accept' ? 'Why accept the remaining exposure?' : open === 'resolve' ? 'How was it resolved?' : open === 'reopen' ? 'Why reopen it?' : 'What is being done?'}{' '}
            <input required value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {showFields && (
            <>
              <label>
                Mitigation <input value={mitigation} onChange={(e) => setMitigation(e.target.value)} />
              </label>
              <label>
                Risk Responsible Person
                <select value={responsible} onChange={(e) => setResponsible(e.target.value)}>
                  <option value="">Not yet</option>
                  {people.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {personLabel(p)}
                    </option>
                  ))}
                </select>
              </label>
              <DateField label={`Review date${open === 'accept' ? ' (required)' : ''}`} required={open === 'accept'} value={reviewOn} onChange={(e) => setReviewOn(e.target.value)} />
            </>
          )}
          <div className="decision">
            <Button type="submit" variant="main">{R_LABEL[open]}</Button>
            <Button type="button" onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}
