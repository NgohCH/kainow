import { Fragment, type FormEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, api, type ChildMemberParent, type InvitationRow, type Membership, type Project, isChildMemberView } from '../api.ts';
import { plural } from '../format.ts';
import {
  type ProjectRole,
  OUTCOME_LABEL,
  accessLabel,
  STATUS_LABEL,
  canManage,
  formatExpiry,
  sentExpiry,
  INVITATION_MEANING,
  MEMBERSHIP_MEANING,
  membershipStateLabel,
  roleLabel,
  transitionsFor,
  canArchive,
  PROPOSALS_START,
  proposalsStopped,
} from '../projects.ts';
import { go } from '../App.tsx';
import { type NeedsYouItem, type PersonalDashboard, type ProjectDashboard, dayLabel, plannedEndLabel } from '../dashboard.ts';
import { todayUtc8 } from '../changes.ts';
import { taskHref } from '../taskPage.ts';
import { TASK_STATUS_LABEL, TASK_STATUS_MEANING, type TaskStatus } from '../records.ts';
import { addDays, copiedDraftWait, dueWithin, projectAttention, taskStatusParts } from '../overview.ts';
import { stageFlowFrom, stageTiming } from '../ui/stages.ts';
import { AttentionQueue } from '../ui/AttentionQueue.tsx';
import { OVERVIEW_LABELS, waitingCount } from '../ui/overviewCounts.ts';
import { BinderTabs } from '../ui/BinderTabs.tsx';
import { projectsChanged } from '../ui/menu.ts';
import { Box } from '../ui/Box.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { StackedBar } from '../ui/StackedBar.tsx';
import { StageFlow } from '../ui/StageFlow.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { projectMeaning } from '../ui/meanings.ts';
import { projectTabs, projectViewFor, splitTabs, tabForHash } from '../ui/projectTabs.ts';
import { ProjectProposals } from './ProjectProposals.tsx';
import { Review } from './Review.tsx';
import { Closing, type ClosedSummary, type ClosureView } from './Closing.tsx';
import { DeadlineReview } from './DeadlineReview.tsx';
import { AskPanel } from './AskPanel.tsx';
import { AssistReview } from './AssistReview.tsx';
import { Drafts } from './Drafts.tsx';
import { Discussion, Notes } from './Discussion.tsx';
import { TaskPage } from './TaskPage.tsx';
import { ProjectHeader } from './ProjectHeader.tsx';
import { PHONE_MEDIA, useMedia } from '../ui/useMedia.ts';
import { Work } from './Work.tsx';
import { ProjectOutputs } from './ProjectOutputs.tsx';
import { CopiedFromLabel } from './CopiedFromLabel.tsx';
import { Resources } from './Resources.tsx';
import { ResourcesReport } from './ResourcesReport.tsx';
import { Feedback } from './Feedback.tsx';
import { ProjectSettings } from './ProjectSettings.tsx';
import { ProjectAi } from './ProjectAi.tsx';
import { mayViewAiTab, mayViewAiUsage } from '../ai.ts';
import { ProjectCalendarProvider } from './ProjectCalendar.tsx';
import { DeletedItemsList } from './DeletedItems.tsx';
import { ProjectFigures, RisksAndDecisions, type DashboardState, useProjectDashboard } from './ProjectFigures.tsx';
import { EDIT_DETAILS, ManageForm, ProjectManage, focusFirst } from './ProjectManage.tsx';
import { manageActions, showDelegationLine } from '../manage.ts';
import { Button, ButtonLink } from '../ui/Button.tsx';
import { DetailLayout } from '../ui/DetailLayout.tsx';
import { FactsPanel } from '../ui/FactsPanel.tsx';
import { TileRow } from '../ui/TileRow.tsx';
import { Timeline } from './Timeline.tsx';
import type { Prefs } from '../prefs.ts';
import { ProjectHistory } from './ProjectHistory.tsx';
import { LessonsSection } from './Lessons.tsx';
import { ProjectContract } from './ProjectContract.tsx';
import type { ProposalPrefill } from '../contracts.ts';
import { CopiesAwaitingList, HeldForReviewList } from './HeldReview.tsx';
import { type Act, ArchiveNote, GrantsSection, HandoverForm, HoldActions } from './ProjectAccessPanels.tsx';
import { Announcements } from './Announcements.tsx';
import { ParentGrid } from './ParentGrid.tsx';
import { ParentOverview } from './ParentOverview.tsx';
import { AttentionLine } from '../ui/AttentionLine.tsx';
import { SharedItems, SharedItemsCommon } from './SharedItems.tsx';
import { SubProjects } from './SubProjects.tsx';
import { type MilestoneSummary, overviewMilestoneLines } from '../milestones.ts';
import { PEOPLE_EFFORT_NOTE, formatDays, overviewEffortLine } from '../estimate.ts';
import { PersonName } from '../ui/PersonName.tsx';
import { rolesFor, secondCheckText, type PersonMark } from '../person.ts';
import { RoleRequests, type InvitePrefill } from './RoleRequests.tsx';
import { clearSetupNotice, inviteRoles, peekSetupNotice, resumeFrom, setupHref, showsSetupBox } from '../projectSetup.ts';
import { OutsideInviteNotice, useAddressCheck } from '../ui/OutsideInviteNotice.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';

/** What the address shows: a tab's key (`resources/report` sits under Resources), `run`, one run's review under Proposals, or `task`, one task's page under Work. */
export type ProjectView = 'overview' | 'grid' | 'sub-projects' | 'shared-items' | 'announcements' | 'resources' | 'resources/report' | 'people' | 'discussion' | 'notes' | 'proposals' | 'work' | 'drafts' | 'review' | 'settings' | 'ai' | 'feedback' | 'closing' | 'deadline-review' | 'deleted' | 'history' | 'timeline' | 'outputs' | 'run' | 'task';

/** What the binder tabs' badges and lifecycle tabs need. */
interface TabCounts { waiting: number; overdue: number; mayPrepare: boolean; deadlineTasks: number }
const NO_COUNTS: TabCounts = { waiting: 0, overdue: 0, mayPrepare: false, deadlineTasks: 0 };

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function ProjectPage({ projectId, tab, meId, itemId, runId, prefs, prefsReady, prefsFailed = false, onPrefs }: { projectId: string; tab: ProjectView; meId: string; itemId?: string; runId?: string; prefs: Prefs; prefsReady: boolean; prefsFailed?: boolean; onPrefs: (next: Prefs) => Promise<void> }) {
  const [loaded, setProject] = useState<Project | ChildMemberParent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const askButton = useRef<HTMLButtonElement>(null);
  // On a phone's task page the header is one line, and the tabs and the project's buttons open from "Tabs" (5.1, U09).
  const phone = useMedia(PHONE_MEDIA);
  const [tabsOpen, setTabsOpen] = useState(false);
  const tabsId = useId();
  useEffect(() => setTabsOpen(false), [tab, itemId]);
  // Focus goes back to the Ask button only after the panel has unmounted (the page behind it is inert until then).
  const wasAsking = useRef(false);
  useEffect(() => {
    if (wasAsking.current && !asking) askButton.current?.focus();
    wasAsking.current = asking;
  }, [asking]);
  const [notice, setNotice] = useState<string | null>(null);
  // Goes up each time "Add notes" is chosen in the header: the Notes tab opens its form.
  const [addNotes, setAddNotes] = useState(0);
  // "Propose as task" on the Contract section opens the Proposals tab's form with these first fields filled in.
  const [proposePrefill, setProposePrefill] = useState<ProposalPrefill | null>(null);

  // Counts failed reads of the project, so the Overview knows a read after a change did not come back.
  const [loadFailures, setLoadFailures] = useState(0);
  const load = useCallback(() => {
    api.get<{ project: Project | ChildMemberParent }>(`/projects/${projectId}`).then(
      (r) => setProject(r.project),
      (e: Error) => {
        setError(e.message);
        setLoadFailures((n) => n + 1);
      },
    );
  }, [projectId]);
  useEffect(load, [load]);
  // A message about the last change belongs to the tab it was made on.
  useEffect(() => setNotice(null), [tab]);

  // Badges and the lifecycle tabs, read again on each tab change so a finished review clears its badge.
  const [counts, setCounts] = useState<TabCounts>(NO_COUNTS);
  // Someone who reaches a parent only through a sub-project sees its name, announcements and shared items (D144).
  const project = loaded && !isChildMemberView(loaded) ? loaded : null;
  // Finish setup or Hide in the setup guide leaves a line for this page: shown once, with focus on the project's name (D172).
  const titleHeading = useRef<HTMLHeadingElement>(null);
  const shownId = project?.id;
  useEffect(() => {
    if (!shownId) return;
    const text = peekSetupNotice(shownId);
    if (!text) return;
    clearSetupNotice();
    setNotice(text);
    titleHeading.current?.focus();
  }, [shownId]);
  const status = project?.status;
  const myRoles = project?.myRoles.join(',');
  useEffect(() => {
    if (!status || myRoles === undefined) return;
    let stale = false;
    const roles = myRoles ? myRoles.split(',') : [];
    const pmOrDeputy = roles.some((r) => r === 'pm' || r === 'deputy_pm');
    // The same reads the Overview makes: a 404 or refusal means nothing to show this person.
    Promise.all([
      api.get<ProjectDashboard>(`/projects/${projectId}/dashboard`).catch(() => null),
      ['planned', 'active', 'deferred'].includes(status) && roles.length > 0
        ? api.get<ClosureView>(`/projects/${projectId}/closure`).catch(() => null)
        : null,
      (pmOrDeputy || roles.some((r) => r === 'owner' || r === 'sponsor')) && ['active', 'deferred', 'closed'].includes(status)
        ? api.get<{ tasks: unknown[] }>(`/projects/${projectId}/deadline-review`).catch(() => null)
        : null,
    ]).then(([dash, closure, review]) => {
      if (stale) return;
      setCounts({
        waiting: dash?.proposals?.waiting ?? 0,
        overdue: dash?.measures.overdue ?? 0,
        mayPrepare: Boolean(closure?.mayPrepare),
        deadlineTasks: review?.tasks.length ?? 0,
      });
    });
    return () => {
      stale = true;
    };
  }, [projectId, status, myRoles, tab]);

  /** Runs one change; shows the server's reason if it is refused, otherwise reloads the project (and the menu's list of projects). */
  const act = useCallback(
    async (work: () => Promise<unknown>, done: string | ((result: unknown) => string)) => {
      setError(null);
      setNotice(null);
      try {
        const result = await work();
        setNotice(typeof done === 'function' ? done(result) : done);
        load();
        projectsChanged();
        return true;
      } catch (e) {
        setError(errText(e, 'That did not work. Try again.'));
        return false;
      }
    },
    [load],
  );

  if (loaded && isChildMemberView(loaded)) return <ChildParentPage project={loaded} tab={tab} />;
  if (!project) {
    return (
      <main className="page narrow">
        {error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>}
        <a href="#/">My Projects</a>
      </main>
    );
  }

  const roles = project.myRoles;
  // Members read the notes; so does an Audit or Oversight grant holder, read-only.
  const contentAllowed = roles.length > 0 || project.access !== null;
  const isParent = project.isParent === true;
  // A person's proposal used to be linked as notes/<id>; it now sits on the Proposals tab. On a parent the Discussion is
  // its announcements space and its proposals are shared items (D144).
  const view = projectViewFor(tab, itemId, isParent) as ProjectView;
  const current = tabForHash(tab, itemId, isParent);
  // The shared leadership of a sub-project holds its roles as copies of the parent's: they may open the parent.
  const leadsFromParent = project.memberships.some((m) => m.userId === meId && m.fromParent && m.state === 'active');
  const tabs = projectTabs({
    isParent,
    roles,
    isAdmin: project.isAdmin,
    contentAllowed,
    inspectDeleted: Boolean(project.inspectDeleted),
    status: project.status,
    // Closing and Deadline review are tabs while they call for action, and while the person is on them.
    closingNeeded: counts.mayPrepare || current === 'closing',
    deadlineReview: counts.deadlineTasks > 0 || current === 'deadline-review',
    deadlineTasks: counts.deadlineTasks,
    mayViewAi: mayViewAiTab(roles, project.isAdmin),
    waiting: counts.waiting,
    overdue: counts.overdue,
  });
  // The project's current people, for choosing assignees, requesters and responsible people.
  const people = [
    ...new Map(
      project.memberships
        .filter((m) => m.state === 'active' || m.state === 'scheduled')
        .map((m) => [m.userId, { userId: m.userId, displayName: m.displayName, email: m.email, outside: m.outside, outsideDomain: m.outsideDomain }]),
    ).values(),
  ];
  const open = ['draft', 'planned', 'active'].includes(project.status);
  const base = `#/projects/${project.id}`;
  const { main, more } = splitTabs(tabs, isParent);
  const tabLink = (t: (typeof tabs)[number]) => ({ ...t, href: t.key === 'overview' ? base : `${base}/${t.key}` });
  const compact = phone && view === 'task';
  const copiedWait = copiedDraftWait(project, roles.length, counts.waiting);
  // Notes are imported straight away by the managing roles; a Member submits them for one of those to publish.
  const canAddNotes = roles.some((r) => r !== 'member') && open && !isParent;
  const canSubmitNotes = roles.length > 0 && !roles.some((r) => r !== 'member') && open && !isParent;

  return (
    <ProjectCalendarProvider projectId={project.id}>
    <main className="page">
      <ProjectHeader
        project={project}
        base={base}
        titleRef={titleHeading}
        showFacts={view !== 'overview'}
        titleIsHeading={view !== 'task'}
        compact={compact ? { open: tabsOpen, controls: tabsId, onToggle: () => setTabsOpen((v) => !v) } : undefined}
        workHref={view === 'task' && itemId ? `${base}/work/${itemId}` : undefined}
        contentAllowed={contentAllowed}
        isParent={isParent}
        leadsFromParent={leadsFromParent}
        notesLabel={canAddNotes ? 'Add notes' : canSubmitNotes ? 'Submit notes' : null}
        asking={asking}
        askButton={askButton}
        onAsk={() => setAsking((v) => !v)}
        onNotes={() => {
          setAddNotes((n) => n + 1);
          if (view !== 'notes') go(`${base}/notes`);
        }}
      />
      <div id={tabsId} hidden={compact && !tabsOpen}>
        <BinderTabs
          label="Project"
          current={current}
          tabs={main.map(tabLink)}
          more={more.map(tabLink)}
        />
      </div>
      {asking && contentAllowed && (
        <AskPanel
          projectId={project.id}
          onClose={() => setAsking(false)}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {/* The Overview keeps its boxes; the other tabs are divided by thin rules (11a.2 spec 7). */}
      <div className={view === 'overview' ? 'project-tab' : 'project-tab ruled'}>
      {view === 'overview' && copiedWait && (
        <Notice tone="warning" live={false}>{copiedWait} <a href={`${base}/proposals`}>Proposals</a>. {PROPOSALS_START}</Notice>
      )}
      {view === 'overview' && <Overview project={project} act={act} contentAllowed={contentAllowed} leadsFromParent={leadsFromParent} loadFailures={loadFailures} onPropose={(p) => { setProposePrefill(p); window.location.hash = `#/projects/${project.id}/proposals`; }} />}
      {view === 'grid' && isParent && contentAllowed && <ParentGrid projectId={project.id} />}
      {view === 'sub-projects' && isParent && contentAllowed && <SubProjects project={project} />}
      {view === 'shared-items' && isParent && contentAllowed && <SharedItems project={project} />}
      {view === 'announcements' && isParent && contentAllowed && (
        <Announcements projectId={project.id} canStart={roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor') && open} />
      )}
      {view === 'timeline' && contentAllowed && (
        <Timeline
          projectId={project.id}
          prefs={prefs}
          ready={prefsReady}
          failed={prefsFailed}
          onChange={onPrefs}
          isParent={isParent}
          mayReschedule={project.status === 'active' && roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor')}
          panel={{
            people,
            meId,
            canClear: roles.some((r) => r === 'pm' || r === 'deputy_pm'),
            roles,
            status: project.status,
            delegated: Boolean(project.recordDeletionDelegation),
          }}
        />
      )}
      {view === 'drafts' && contentAllowed && <Drafts projectId={project.id} draftId={itemId} />}
      {view === 'review' && contentAllowed && <AssistReview projectId={project.id} roles={roles} />}
      {view === 'feedback' && contentAllowed && <Feedback projectId={project.id} />}
      {view === 'settings' && <ProjectSettings project={project} reload={load} act={act} showFinance={project.isAdmin || roles.some((r) => ['pm', 'deputy_pm', 'owner', 'sponsor'].includes(r))} />}
      {view === 'outputs' && contentAllowed && (
        <ProjectOutputs
          key={itemId ?? 'register'}
          projectId={project.id}
          outputId={itemId}
          roles={roles}
          status={project.status}
          isParent={isParent}
          people={{
            people: people.map((p) => ({ userId: p.userId, displayName: p.displayName, outside: p.outside, outsideDomain: p.outsideDomain })),
            departments: [project.owningDepartment, ...project.contributingDepartments],
          }}
        />
      )}
      {view === 'ai' && mayViewAiTab(roles, project.isAdmin) && <ProjectAi projectId={project.id} mayViewUsage={mayViewAiUsage(roles)} />}
      {view === 'deleted' && project.inspectDeleted && <DeletedItemsList projectId={project.id} />}
      {view === 'resources' && <Resources projectId={project.id} roles={roles} status={project.status} />}
      {view === 'resources/report' && <ResourcesReport projectId={project.id} />}
      {view === 'history' && <ProjectHistory project={project} />}
      {view === 'closing' && <Closing project={project} act={act} />}
      {view === 'deadline-review' && <DeadlineReview project={project} />}
      {view === 'people' && <People project={project} act={act} meId={meId} />}
      {view === 'discussion' && contentAllowed && !isParent && (
        <Discussion
          projectId={project.id}
          canStart={roles.length > 0 && open}
          canRestrict={roles.some((r) => r !== 'member') && open}
          memberships={project.memberships}
          views={{ prefs, ready: prefsReady, failed: prefsFailed, onPrefs }}
        />
      )}
      {view === 'notes' && contentAllowed && !isParent && <Notes projectId={project.id} canAdd={canAddNotes} canSubmit={canSubmitNotes} addRequest={addNotes} onAddHandled={() => setAddNotes(0)} />}
      {view === 'proposals' && contentAllowed && !isParent && proposalsStopped(project.status) && <Notice tone="warning" live={false}>{proposalsStopped(project.status)}</Notice>}
      {view === 'proposals' && contentAllowed && !isParent && (
        <ProjectProposals
          projectId={project.id}
          canPropose={roles.length > 0 && open}
          canReview={roles.some((r) => r === 'owner' || r === 'sponsor') && ['planned', 'active'].includes(project.status)}
          people={people}
          meId={meId}
          focusId={itemId}
          prefill={proposePrefill}
          onPrefillUsed={() => setProposePrefill(null)}
          views={{ prefs, ready: prefsReady, failed: prefsFailed, onPrefs }}
        />
      )}
      {view === 'run' && runId && <Review key={runId} runId={runId} focusId={itemId} meId={meId} />}
      {view === 'task' && itemId && (
        <TaskPage
          key={itemId}
          projectId={project.id}
          taskId={itemId}
          people={people}
          meId={meId}
          canClear={roles.some((r) => r === 'pm' || r === 'deputy_pm')}
          roles={roles}
          status={project.status}
          delegated={Boolean(project.recordDeletionDelegation)}
        />
      )}
      {view === 'work' && contentAllowed && (
        <Work
          projectId={project.id}
          projectName={project.name}
          prefs={prefs}
          prefsReady={prefsReady}
          prefsFailed={prefsFailed}
          onPrefs={onPrefs}
          people={people}
          meId={meId}
          canClear={roles.some((r) => r === 'pm' || r === 'deputy_pm')}
          focusId={itemId}
          roles={roles}
          status={project.status}
          delegated={Boolean(project.recordDeletionDelegation)}
        />
      )}
      </div>
    </main>
    </ProjectCalendarProvider>
  );
}

/**
 * A parent as someone who reaches it only through one of its sub-projects sees it (D144, spec §5): its name and state, its
 * announcements space and the shared items' common part. Nothing else of the parent, and nothing of any other sub-project.
 */
function ChildParentPage({ project, tab }: { project: ChildMemberParent; tab: ProjectView }) {
  const base = `#/projects/${project.id}`;
  const view = tab === 'shared-items' ? 'shared-items' : 'announcements';
  const tabs = projectTabs({
    roles: [], isAdmin: false, contentAllowed: false, inspectDeleted: false, status: project.status, closingNeeded: false,
    deadlineReview: false, mayViewAi: false, waiting: 0, overdue: 0, isParent: true, childMember: true,
  });
  return (
    <main className="page">
      <header className="page-header project-header">
        <nav aria-label="Breadcrumb" className="crumbs no-print">
          <ol><li><a href="#/projects">Projects</a></li></ol>
        </nav>
        <div className="project-title">
          <h1>{project.name}</h1>
          <StatusLabel meaning={projectMeaning(project.status)} word={STATUS_LABEL[project.status]} />
        </div>
        <p className="meta">The parent project of your sub-project. You read its announcements and its shared items here.</p>
      </header>
      <BinderTabs label="Parent project" current={view} tabs={tabs.map((t) => ({ ...t, href: `${base}/${t.key}` }))} />
      <div className="project-tab ruled">
        {view === 'announcements' && <Announcements projectId={project.id} canStart={false} />}
        {view === 'shared-items' && <SharedItemsCommon projectId={project.id} initial={project.sharedItems} />}
      </div>
    </main>
  );
}

/**
 * `#/runs/<id>` (email links point at it): the run's review inside its project, under the Proposals tab. The run says
 * which project it belongs to; a run the person may not see shows the server's reason.
 */
export function RunInProject({ runId, itemId, meId, prefs, prefsReady, prefsFailed = false, onPrefs }: { runId: string; itemId?: string; meId: string; prefs: Prefs; prefsReady: boolean; prefsFailed?: boolean; onPrefs: (next: Prefs) => Promise<void> }) {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    api.get<{ projectId: string }>(`/extractions/${runId}`).then(
      (r) => !stale && setProjectId(r.projectId),
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [runId]);
  if (!projectId) {
    return (
      <main className="page narrow">
        {error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>}
        <a href="#/projects">Projects</a>
      </main>
    );
  }
  return <ProjectPage key={projectId} projectId={projectId} tab="run" runId={runId} itemId={itemId} meId={meId} prefs={prefs} prefsReady={prefsReady} prefsFailed={prefsFailed} onPrefs={onPrefs} />;
}

/** A task as the Overview reads it from `GET /projects/:id/records`. */
interface OverviewTask { id: string; title: string; dueOn: string; status: TaskStatus; assignee: { displayName: string } & PersonMark }

/** What the Overview reads besides the project: this person's items in it, its tasks and its milestone summary. */
interface OverviewReads {
  /** Undefined when not read (a parent). */
  attention: NeedsYouItem[] | null | undefined;
  attentionError: string | null;
  tasks: OverviewTask[] | null;
  tasksError: string | null;
  /** The next milestone and how many are missed; null when the summary cannot be read. */
  milestones: MilestoneSummary | null;
}

function useOverviewReads(projectId: string, readAttention: boolean, readTasks: boolean): OverviewReads {
  const [attention, setAttention] = useState<NeedsYouItem[] | null | undefined>(readAttention ? null : undefined);
  const [attentionError, setAttentionError] = useState<string | null>(null);
  const [tasks, setTasks] = useState<OverviewTask[] | null>(null);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [milestones, setMilestones] = useState<MilestoneSummary | null>(null);
  useEffect(() => {
    if (!readAttention) return setAttention(undefined);
    let stale = false;
    setAttention(null);
    setAttentionError(null);
    api.get<PersonalDashboard>('/dashboard/me?includeArchived=1&showCompleted=0').then(
      (r) => !stale && setAttention(projectAttention(r.needsYou, projectId)),
      (e: Error) => !stale && setAttentionError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [projectId, readAttention]);
  useEffect(() => {
    if (!readTasks) return;
    let stale = false;
    setTasks(null);
    setTasksError(null);
    api.get<{ tasks: OverviewTask[] }>(`/projects/${projectId}/records`).then(
      (r) => !stale && setTasks(r.tasks),
      (e: Error) => !stale && setTasksError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [projectId, readTasks]);
  useEffect(() => {
    if (!readTasks) return;
    let stale = false;
    setMilestones(null);
    api.get<MilestoneSummary>(`/projects/${projectId}/task-summary`).then(
      (r) => !stale && setMilestones(r),
      () => !stale && setMilestones(null),
    );
    return () => {
      stale = true;
    };
  }, [projectId, readTasks]);
  return { attention, attentionError, tasks, tasksError, milestones };
}

/** The people holding one role now (On Hold included, as the header names them), or null when nobody does. */
function holders(project: Project, role: ProjectRole): ReactNode {
  const ms = project.memberships.filter((m) => m.role === role && (m.state === 'active' || m.state === 'on_hold'));
  if (ms.length === 0) return null;
  return ms.map((m, i) => <Fragment key={m.id}>{i > 0 && ', '}<PersonName person={m} /></Fragment>);
}

/**
 * The project's Overview (spec 7.2, D175): a main column and a facts panel. The main column has the figures, what needs
 * attention, the boxes that ask the leadership to act, what is due, risks and decisions, the other figures, lessons and
 * the contract register; any form opened from the panel opens at its top. The panel has the stage, the project's facts,
 * "Edit details", what a closed project left at closure and "Manage this project".
 */
function Overview({ project, act, contentAllowed, leadsFromParent, loadFailures, onPropose }: { project: Project; act: Act; contentAllowed: boolean; leadsFromParent: boolean; loadFailures: number; onPropose: (p: ProposalPrefill) => void }) {
  const roles = project.myRoles;
  const isParent = project.isParent === true;
  const base = `#/projects/${project.id}`;
  const options = transitionsFor(project.status, roles, project.isAdmin);
  const canEdit = roles.some((r) => r === 'pm' || r === 'owner' || r === 'sponsor') && ['draft', 'planned', 'active'].includes(project.status);
  const canStage = roles.includes('pm') && project.status === 'active';
  // The form open at the top of the main column: a Manage action's key or "Edit details".
  const [opened, setOpened] = useState<string | null>(null);
  const [closure, setClosure] = useState<ClosureView | null>(null);
  const [markedTasks, setMarkedTasks] = useState(0);
  const [atClosure, setAtClosure] = useState<ClosedSummary | null>(null);
  const [tick, setTick] = useState(0);
  const closable = ['planned', 'active', 'deferred'].includes(project.status);
  const isOS = roles.some((r) => r === 'owner' || r === 'sponsor');
  const isPmOrDeputy = roles.some((r) => r === 'pm' || r === 'deputy_pm');
  useEffect(() => {
    if (!closable || roles.length === 0) return setClosure(null);
    api.get<ClosureView>(`/projects/${project.id}/closure`).then(setClosure, () => setClosure(null));
  }, [project.id, project.status, roles.length, closable, tick]);
  useEffect(() => {
    if (project.status !== 'closed') return setAtClosure(null);
    api.get<ClosureView>(`/projects/${project.id}/closure`).then((v) => setAtClosure(v.closedSummary ?? null), () => setAtClosure(null));
  }, [project.id, project.status]);
  useEffect(() => {
    if (!(isPmOrDeputy || isOS) || !['active', 'deferred', 'closed'].includes(project.status)) return setMarkedTasks(0);
    api.get<{ tasks: unknown[] }>(`/projects/${project.id}/deadline-review`).then((r) => setMarkedTasks(r.tasks.length), () => setMarkedTasks(0));
  }, [project.id, project.status, isPmOrDeputy, isOS]);
  const flags = project.openReviewFlags ?? 0;
  const dashboard = useProjectDashboard(project.id, contentAllowed);
  const reads = useOverviewReads(project.id, !isParent, contentAllowed && !isParent);

  /** Letting the PM close the project, or taking that back: the change, then the closure view read again. */
  const run = useCallback(
    async (work: () => Promise<unknown>, done: string) => {
      const ok = await act(work, done);
      setTick((n) => n + 1);
      return ok;
    },
    [act],
  );
  const actions = manageActions({
    projectId: project.id,
    transitions: options,
    mayChangeStage: canStage,
    mayPrepare: Boolean(closure?.mayPrepare),
    mayDelegate: isOS && closable && closure !== null,
    delegated: Boolean(closure?.delegation),
    mayArchive: canArchive(project.status, roles),
    archived: project.archived,
  });

  // Focus when a form closes: on Cancel, back to the button that opened it; after a change, once the project has been
  // read again, to that button if it is still offered, otherwise to the "Manage this project" heading or the page's title.
  const wasOpen = useRef<string | null>(null);
  const afterSave = useRef<string | null>(null);
  useEffect(() => {
    const was = wasOpen.current;
    wasOpen.current = opened;
    if (was !== null && opened === null && afterSave.current === null) focusFirst([was], ['#manage-heading', 'main h1']);
  }, [opened]);
  useEffect(() => {
    const key = afterSave.current;
    if (key === null) return;
    afterSave.current = null;
    focusFirst([key], ['#manage-heading', 'main h1']);
  }, [project]);
  // A read after a change that failed leaves nothing to wait for: a later, unrelated reload must not move focus.
  useEffect(() => {
    afterSave.current = null;
  }, [loadFailures]);
  // A form whose action is no longer offered (the closure view not read, the permission already given) closes.
  const formOffered = opened === null || (opened === EDIT_DETAILS ? canEdit : actions.some((a) => a.key === opened && a.kind === 'form'));
  useEffect(() => {
    if (!formOffered) setOpened(null);
  }, [formOffered]);
  const close = (saved: boolean) => {
    if (saved) afterSave.current = opened;
    setOpened(null);
  };
  const toggle = (key: string) => setOpened((o) => (o === key ? null : key));
  const takeBack = (key: string) => {
    if (key === 'delegate-close') void run(() => api.post(`/projects/${project.id}/closure/delegation/revoke`), 'The Project Manager can no longer close this project.');
  };

  const today = todayUtc8();
  const flow = stageFlowFrom(project.stages, project.stagePeriods, new Date());
  // A closed project shows where it stopped (D138); with no stopped stage recorded, every stage as done.
  const steps = project.status === 'closed' && !flow.some((s) => s.state === 'stopped') ? flow.map((s) => ({ name: s.name, state: 'done' as const })) : flow;
  const plannedEnd = dashboard.d ? plannedEndLabel(dashboard.d.measures.plannedEnd) : null;
  // The forecast finish (11a.4): a forecast, never a commitment; left out when there is none.
  const forecastFinish = dashboard.d?.measures.forecastFinish ?? null;
  const extras = flags > 0 || markedTasks > 0 ? (
    <ul className="overview-extra">
      {flags > 0 && (
        <li className="review-flags">
          {flags} {flags === 1 ? 'item is' : 'items are'} flagged for review after a decision changed. <a href={`${base}/work`}>Open Work</a>
        </li>
      )}
      {markedTasks > 0 && (
        <li>
          {markedTasks} {markedTasks === 1 ? 'task needs' : 'tasks need'} a new authorised due date. <a href={`${base}/deadline-review`}>Deadline review</a>
        </li>
      )}
    </ul>
  ) : null;

  const facts = [
    { term: 'Stage', value: project.stage ? `${project.stage.stage}${project.stage.substage ? `: ${project.stage.substage}` : ''} (${stageTiming(project.stage, new Date())})` : null },
    {
      term: 'Planned end',
      value: (
        <>
          {project.plannedEnd ? dayLabel(project.plannedEnd) : 'Not set'}
          {project.plannedEnd && plannedEnd && <span className="meta"> ({plannedEnd})</span>}
        </>
      ),
    },
    { term: 'Forecast finish', value: forecastFinish ? <>{dayLabel(forecastFinish)} <a className="meta" href={`${base}/timeline`}>See the Gantt chart</a></> : null },
    { term: 'Project Manager', value: holders(project, 'pm') ?? 'Not appointed' },
    { term: 'Owner', value: holders(project, 'owner') },
    { term: 'Sponsor', value: holders(project, 'sponsor') },
    { term: 'Owning department', value: project.owningDepartment.name },
    { term: 'Participating departments', value: project.contributingDepartments.length > 0 ? project.contributingDepartments.map((d) => d.name).join(', ') : null },
    { term: 'Sub-projects', value: isParent ? (contentAllowed ? <a href={`${base}/sub-projects`}>{plural(project.subProjectCount ?? 0, 'sub-project')}</a> : plural(project.subProjectCount ?? 0, 'sub-project')) : null },
    {
      term: 'Part of',
      value: project.parent ? (
        <>
          {leadsFromParent ? <a href={`#/projects/${project.parent.id}`}>{project.parent.name}</a> : project.parent.name}
          {!leadsFromParent && roles.length > 0 && <> · <a href={`#/projects/${project.parent.id}/announcements`}>Its announcements</a></>}
        </>
      ) : null,
    },
    {
      term: 'Sub-project lead',
      value: project.parent && project.lead !== undefined
        ? project.lead ? (project.lead.marked ? <PersonName person={project.lead} /> : <>No lead — <PersonName person={project.lead} /> stands in</>) : 'No lead'
        : null,
    },
    { term: 'Origin', value: project.copiedFrom ? <CopiedFromLabel from={project.copiedFrom} /> : null },
    { term: 'Stages', value: project.stageTemplate?.name ?? null },
    {
      term: 'You',
      value: roles.length > 0 ? roles.map(roleLabel).join(', ') : project.access ? `${accessLabel(project.access)} (read-only)` : project.isAdmin ? 'You manage appointments as an administrator' : null,
    },
    { term: 'Purpose', value: project.purpose },
    { term: 'Closure outcome', value: project.closureOutcome ? OUTCOME_LABEL[project.closureOutcome] : null },
  ];

  const panel = (
    <>
      <h2 className="box-title">About</h2>
      {project.stages.length > 0 && <StageFlow stages={steps} compact />}
      <FactsPanel facts={facts}>
        {canEdit && (
          <Button data-opener={EDIT_DETAILS} aria-expanded={opened === EDIT_DETAILS} onClick={() => toggle(EDIT_DETAILS)}>
            Edit details
          </Button>
        )}
        {atClosure && (atClosure.kept.length > 0 || atClosure.unresolved.length > 0) && (
          <section aria-labelledby="at-closure-heading" className="facts-panel-part">
            <h2 id="at-closure-heading" className="box-title">At closure</h2>
            {atClosure.kept.length > 0 && (
              <>
                <h3>Tasks kept outstanding</h3>
                <ul className="plain">
                  {atClosure.kept.map((k) => (
                    <li key={k.id}><strong>{k.title}</strong>: {k.reason}</li>
                  ))}
                </ul>
              </>
            )}
            {atClosure.unresolved.length > 0 && (
              <>
                <h3>Questions left unresolved</h3>
                <ul className="plain">
                  {atClosure.unresolved.map((q) => (
                    <li key={q.id}>
                      <strong>{q.text}</strong>: {q.reason}
                      {q.affectsDelivery ? ' (affects delivery acceptance)' : ''}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
        {project.status === 'closed' && (
          <div className="facts-panel-part">
            <ArchiveNote project={project} />
          </div>
        )}
        <ProjectManage actions={actions} opened={opened} onOpen={toggle} onAction={takeBack} />
        {closure?.delegation && showDelegationLine({ delegated: true, mayPrepare: closure.mayPrepare, markedTasks, flags, ownerOrSponsor: isOS, closable }) && (
          <p className="meta facts-panel-part">{closure.delegation.pm} may close this project. Allowed by {closure.delegation.by}: {closure.delegation.reason}</p>
        )}
      </FactsPanel>
    </>
  );

  const main = (
    <>
      {showsSetupBox(project) && <SetupBox project={project} act={act} />}
      {opened && formOffered && <ManageForm key={opened} formKey={opened} actions={actions} project={project} closure={closure} act={act} run={run} onDone={close} />}
      {isParent && contentAllowed && <ParentOverview projectId={project.id} subProjects={project.subProjectCount ?? 0} waiting={dashboard.d ? (dashboard.d.proposals?.waiting ?? 0) : null} canAuthorise={isOS} />}
      {!isParent && contentAllowed && <OverviewTiles base={base} reads={reads} dashboard={dashboard} today={today} canAuthorise={isOS} />}
      {(!isParent || extras) && (
        <Box title={OVERVIEW_LABELS.needsYou}>
          {reads.attentionError ? (
            <Notice tone="error">{reads.attentionError}</Notice>
          ) : reads.attention === null ? (
            <p className="loading">Loading</p>
          ) : reads.attention && (reads.attention.length > 0 || !extras) ? (
            <AttentionQueue items={reads.attention} empty="Nothing in this project needs you now." inProject />
          ) : null}
          {extras}
        </Box>
      )}
      {roles.some((r) => r === 'pm' || r === 'owner' || r === 'sponsor') && <HeldForReviewList projectId={project.id} />}
      {isPmOrDeputy && <CopiesAwaitingList projectId={project.id} />}
      {!isParent && contentAllowed && <DueSoon projectId={project.id} reads={reads} today={today} />}
      {!isParent && contentAllowed && <RisksAndDecisions state={dashboard} />}
      {!isParent && contentAllowed && <ProjectFigures projectId={project.id} canReadWork={contentAllowed} state={dashboard} />}
      {contentAllowed && project.status !== 'draft' && <LessonsSection project={project} />}
      {contentAllowed && !isParent && (
        <ProjectContract
          projectId={project.id}
          canPropose={isPmOrDeputy && !proposalsStopped(project.status)}
          onPropose={onPropose}
        />
      )}
    </>
  );

  return <DetailLayout main={main} panel={panel} panelLabel="About" />;
}

/**
 * The Overview's tile row (spec 7.2): tasks done with the status split, overdue, waiting for review and due in 14 days,
 * each linked to the list it counts; then the notes the Tasks box had (cancelled tasks, milestones, estimated effort).
 * Overdue and Waiting for review come from the project's figures and are left out when those cannot be read.
 */
function OverviewTiles({ base, reads, dashboard, today, canAuthorise }: { base: string; reads: OverviewReads; dashboard: DashboardState; today: string; canAuthorise: boolean }) {
  const { tasks, tasksError, milestones } = reads;
  if (tasksError) return <Notice tone="error">{tasksError}</Notice>;
  if (tasks === null) return <p className="loading">Loading</p>;
  const done = tasks.filter((t) => t.status === 'completed').length;
  const counted = tasks.filter((t) => t.status !== 'cancelled').length;
  const cancelled = tasks.length - counted;
  const due = dueWithin(tasks, today, 14).length;
  const d = dashboard.d;
  const overdue = d?.measures.overdue ?? 0;
  const waiting = d?.proposals?.waiting ?? 0;
  const lines = milestones ? overviewMilestoneLines(milestones) : null;
  return (
    <>
      {d && (
        <AttentionLine
          className="overview-attention"
          facts={{
            overdue: d.measures.overdue,
            blocked: d.measures.blocked,
            missedMilestones: milestones ? milestones.milestones.missed : undefined,
            significantRisks: d.measures.risks.significant,
            missingRole: d.measures.flags.missingRole,
            noIndependentEscalation: d.measures.flags.noIndependentEscalation,
            deadlineReview: d.measures.flags.deadlineReview,
          }}
          links={{ overdue: `${base}/work`, blocked: `${base}/work`, missedMilestones: `${base}/work?filter=missed-milestones`, missingRole: `${base}/people`, deadlineReview: `${base}/deadline-review` }}
        />
      )}
      <TileRow>
        <StatTile label="Tasks done" value={`${done} of ${counted}`} href={`${base}/work`}>
          <StackedBar parts={taskStatusParts(tasks)} />
        </StatTile>
        {d && <StatTile label={OVERVIEW_LABELS.overdue} value={String(overdue)} meaning={overdue > 0 ? 'overdue' : undefined} word={overdue > 0 ? 'Overdue' : undefined} href={`${base}/work`} />}
        {d && <StatTile {...waitingCount(waiting, canAuthorise)} value={String(waiting)} href={`${base}/proposals`} />}
        <StatTile label={OVERVIEW_LABELS.dueTiles} value={String(due)} meaning={due > 0 ? 'dueSoon' : undefined} word={due > 0 ? 'Due soon' : undefined} href={`${base}/work`} />
      </TileRow>
      {cancelled > 0 && <p className="meta">{cancelled} cancelled, not counted.</p>}
      {lines && (lines.next || lines.missed) && (
        <p className="meta">
          {lines.next}
          {lines.next && lines.missed && <br />}
          {lines.missed && <a href={`${base}/work?filter=missed-milestones`}>{lines.missed}</a>}
        </p>
      )}
      {milestones?.effort && (milestones.effort.openHours > 0 || milestones.effort.doneHours > 0 || milestones.effort.withoutEstimate > 0) && (
        <p className="meta">{overviewEffortLine(milestones.effort, milestones.hoursPerDay ?? 8)}</p>
      )}
    </>
  );
}

/** "Due in the next 14 days": the unfinished tasks due from today, soonest first. */
function DueSoon({ projectId, reads, today }: { projectId: string; reads: OverviewReads; today: string }) {
  const { tasks, tasksError } = reads;
  const columns: Column<OverviewTask>[] = [
    { key: 'task', header: 'Task', sortValue: (t) => t.title.toLowerCase(), cell: (t) => <a href={taskHref(projectId, t.id)}>{t.title}</a> },
    { key: 'due', header: 'Due', sortValue: (t) => t.dueOn, cell: (t) => (t.dueOn === today ? `Today, ${dayLabel(t.dueOn)}` : dayLabel(t.dueOn)) },
    { key: 'assignee', header: 'Assignee', sortValue: (t) => t.assignee.displayName.toLowerCase(), cell: (t) => <PersonName person={t.assignee} /> },
    { key: 'status', header: 'Status', sortValue: (t) => TASK_STATUS_LABEL[t.status], cell: (t) => <StatusLabel meaning={TASK_STATUS_MEANING[t.status]} word={TASK_STATUS_LABEL[t.status]} /> },
  ];
  return (
    <Box title="Due in the next 14 days">
      {tasksError ? (
        <p className="meta">Not available: the tasks could not be read.</p>
      ) : (
        <DataTable
          caption={`Unfinished tasks due by ${dayLabel(addDays(today, 14))}`}
          columns={columns}
          rows={dueWithin(tasks ?? [], today, 14)}
          rowKey={(t) => t.id}
          loading={tasks === null}
          empty="No unfinished task is due in the next 14 days."
          initialSort={{ key: 'due', dir: 'asc' }}
        />
      )}
    </Box>
  );
}

/** For the Project Manager of a Draft made through the setup guide, until the setup is finished or hidden (D172). */
function SetupBox({ project, act }: { project: Project; act: Act }) {
  // Read only while the box shows: whether any proposal is waiting decides the step to resume at.
  const [proposals, setProposals] = useState<{ reviewStatus: string; importBatchId?: string | null }[] | null>(null);
  useEffect(() => {
    let stale = false;
    api.get<{ proposals: { reviewStatus: string; importBatchId?: string | null }[] }>(`/projects/${project.id}/proposals`).then(
      (r) => !stale && setProposals(r.proposals),
      () => !stale && setProposals([]),
    );
    return () => {
      stale = true;
    };
  }, [project.id]);
  const step = resumeFrom({ invitations: project.invitations, roleRequests: project.roleRequests ?? [], proposals: proposals ?? [] });
  async function hide() {
    // The box goes away with its buttons: focus goes to the project's name, above the notice.
    if (await act(() => api.post(`/projects/${project.id}/setup`, { how: 'hidden' }), 'The setup guide is hidden for this project. Nothing you saved in it was undone.')) {
      document.querySelector<HTMLElement>('main h1')?.focus();
    }
  }
  return (
    <Box title="Set up this project">
      <p>The setup guide helps you appoint the people the project needs and file its first commitments, and says what is still missing before it can be Planned.</p>
      <div className="decision">
        <ButtonLink href={setupHref(project.id, step)}>Continue setup</ButtonLink>
        <Button onClick={() => void hide()}>Hide<span className="visually-hidden"> the setup guide</span></Button>
      </div>
    </Box>
  );
}

const INVITATION_STATE_WORD: Record<InvitationRow['status'], string> = { invited: 'Waiting', accepted: 'Accepted', declined: 'Declined', revoked: 'Withdrawn', expired: 'Expired' };

/** The project's People tab (spec 7.6): who holds which role, hand-over, Audit and Oversight access, and invitations. */
function People({ project, act, meId }: { project: Project; act: Act; meId: string }) {
  const [prefill, setPrefill] = useState<InvitePrefill | undefined>(undefined);
  // A parent has no Members; a sub-project's Owner, Sponsor and Project Manager come from its parent (D144).
  const invitable = inviteRoles(project);
  const current = project.memberships.filter((m) => m.state !== 'revoked');
  const past = project.memberships.filter((m) => m.state === 'revoked');
  const onHold = current.filter((m) => m.state === 'on_hold').length;
  const waitingInvitations = project.invitations.filter((i) => i.status === 'invited').length;
  // Totals of estimates on each person's open tasks in this project; left out when the summary cannot be read.
  const [effort, setEffort] = useState<MilestoneSummary | null>(null);
  useEffect(() => {
    let stale = false;
    api.get<MilestoneSummary>(`/projects/${project.id}/task-summary`).then(
      (r) => !stale && setEffort(r),
      () => !stale && setEffort(null),
    );
    return () => {
      stale = true;
    };
  }, [project.id]);
  const openHoursOf = (userId: string): number => effort?.effort?.byPerson.find((p) => p.userId === userId)?.openHours ?? 0;
  const memberColumns: Column<Membership>[] = [
    {
      key: 'person',
      header: 'Person',
      sortValue: (m) => m.displayName.toLowerCase(),
      cell: (m) => (
        <span>
          <PersonName person={m} />
          <span className="meta work-parent">{m.email}</span>
          {m.secondCheck && <span className="meta work-parent">{secondCheckText(m.secondCheck)}</span>}
        </span>
      ),
    },
    {
      key: 'role', header: 'Role', sortValue: (m) => roleLabel(m.role),
      cell: (m) => (
        <span>
          {roleLabel(m.role)}
          {m.isLead && <span className="meta work-parent">Sub-project lead</span>}
          {m.fromParent && <span className="meta work-parent">Shared from the parent project</span>}
        </span>
      ),
    },
    { key: 'dates', header: 'Dates', sortValue: (m) => m.startsOn, cell: (m) => `from ${dayLabel(m.startsOn)}${m.expiresOn ? ` to ${dayLabel(m.expiresOn)}` : ''}` },
    ...(effort?.effort
      ? [{
          key: 'effort',
          header: 'Estimated open effort',
          note: PEOPLE_EFFORT_NOTE,
          sortValue: (m: Membership) => openHoursOf(m.userId),
          cell: (m: Membership) => (openHoursOf(m.userId) > 0 ? formatDays(openHoursOf(m.userId), effort.hoursPerDay ?? 8) : <span className="meta">None</span>),
        } satisfies Column<Membership>]
      : []),
    {
      key: 'state',
      header: 'State',
      sortValue: (m) => membershipStateLabel(m.state),
      cell: (m) => (
        <span className="label-stack">
          <StatusLabel meaning={MEMBERSHIP_MEANING[m.state]} word={membershipStateLabel(m.state)} />
          {m.holdReason && <span className="meta">{m.holdReason}</span>}
        </span>
      ),
    },
    { key: 'actions', header: 'Actions', wide: true, cell: (m) => <MemberActions m={m} project={project} act={act} /> },
  ];
  const pastColumns: Column<Membership>[] = [
    { key: 'person', header: 'Person', sortValue: (m) => m.displayName.toLowerCase(), cell: (m) => <PersonName person={m} /> },
    { key: 'role', header: 'Role', sortValue: (m) => roleLabel(m.role), cell: (m) => roleLabel(m.role) },
    { key: 'from', header: 'From', sortValue: (m) => m.startsOn, cell: (m) => dayLabel(m.startsOn) },
    { key: 'state', header: 'State', cell: () => <StatusLabel meaning="off" word="Revoked" /> },
  ];
  const invitationColumns: Column<InvitationRow>[] = [
    { key: 'email', header: 'Email', sortValue: (i) => i.email.toLowerCase(), cell: (i) => (i.outside ? <span>{i.email}<span className="meta work-parent">External Partner · {i.outsideDomain}</span></span> : i.email) },
    { key: 'role', header: 'Role', sortValue: (i) => roleLabel(i.role), cell: (i) => (i.kind === 'handover' ? 'Project Manager (handover)' : roleLabel(i.role)) },
    {
      key: 'status',
      header: 'Status',
      sortValue: (i) => i.status,
      cell: (i) => (
        <span className="label-stack">
          <StatusLabel meaning={INVITATION_MEANING[i.status]} word={INVITATION_STATE_WORD[i.status]} />
          {i.status === 'invited' && <span className="meta">{formatExpiry(i.expiresAt)}</span>}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      cell: (i) => {
        const manage = canManage(i.role, project.myRoles, project.isAdmin, project.status, 'invitation');
        // Withdrawing is cleanup, allowed in any status; the PM may withdraw their own handover.
        const withdraw = canManage(i.role, project.myRoles, project.isAdmin, project.status, 'appointment') || (i.kind === 'handover' && project.myRoles.includes('pm'));
        const resend = manage && (i.status === 'invited' || i.status === 'expired');
        const canWithdraw = withdraw && i.status === 'invited';
        if (!resend && !canWithdraw) return <span className="meta">None</span>;
        return (
          <span className="decision">
            {resend && (
              <Button variant="quiet" size="small"
                onClick={() =>
                  void act(
                    () => api.post(`/invitations/${i.id}/resend`),
                    (r) => ((r as { delivered?: boolean }).delivered === false ? 'The email was not sent. Send again.' : `A new invitation was sent to ${i.email}.`),
                  )
                }
              >
                Send again<span className="visually-hidden"> to {i.email}</span>
              </Button>
            )}
            {canWithdraw && (
              <Button variant="danger" size="small" onClick={() => void act(() => api.post(`/invitations/${i.id}/revoke`), 'Invitation withdrawn.')}>
                Withdraw<span className="visually-hidden"> the invitation to {i.email}</span>
              </Button>
            )}
          </span>
        );
      },
    },
  ];
  return (
    <>
      <div className="stat-grid">
        <StatTile label="People with a role" value={String(new Set(current.map((m) => m.userId)).size)} note={plural(current.length, 'appointment')} />
        <StatTile label="On Hold" value={String(onHold)} meaning={onHold > 0 ? 'attention' : undefined} word={onHold > 0 ? 'Investigation needed' : undefined} />
        <StatTile label="Invitations waiting" value={String(waitingInvitations)} />
        {project.grants.length > 0 && <StatTile label="Audit and Oversight access" value={String(project.grants.filter((g) => g.state === 'active').length)} note="Active now" />}
      </div>
      <Box labelledBy="members-heading">
        <h2 id="members-heading" className="box-title">People</h2>
        <DataTable caption="Everyone who holds a role in this project" columns={memberColumns} rows={current} rowKey={(m) => m.id} empty="No one holds a role yet." />
        {past.length > 0 && (
          <details>
            <summary>Earlier appointments ({past.length})</summary>
            <DataTable caption="Earlier appointments" columns={pastColumns} rows={past} rowKey={(m) => m.id} empty="None." />
          </details>
        )}
      </Box>

      <RoleRequests project={project} act={act} meId={meId} onInvite={invitable.length > 0 ? (p) => setPrefill({ ...p }) : undefined} />
      <HandoverForm project={project} act={act} />
      <GrantsSection project={project} act={act} />

      {invitable.length > 0 && (
        <Box labelledBy="invite-heading">
          <h2 id="invite-heading" className="box-title">Invite someone</h2>
          <InviteForm project={project} roles={invitable} act={act} prefill={prefill} />
        </Box>
      )}
      <Box labelledBy="invitations-heading">
        <h2 id="invitations-heading" className="box-title">Invitations</h2>
        <DataTable caption="Invitations to this project" columns={invitationColumns} rows={project.invitations} rowKey={(i) => i.id} empty="No invitations yet." />
      </Box>
    </>
  );
}

/** A role's actions: the hold's findings and restore, Change expiry and Remove, each with its form in place. */
function MemberActions({ m, project, act }: { m: Membership; project: Project; act: Act }) {
  const manage = canManage(m.role, project.myRoles, project.isAdmin, project.status, 'appointment');
  const [mode, setMode] = useState<'none' | 'extend' | 'revoke'>('none');
  const [date, setDate] = useState(m.expiresOn ?? '');
  const [reason, setReason] = useState('');
  // The shared leadership's roles in a sub-project are changed on the parent only.
  if (m.fromParent) return <span className="meta">Managed on the parent project</span>;
  if (m.state !== 'on_hold' && !manage) return <span className="meta">None</span>;
  return (
    <div className="work-details">
      {m.state === 'on_hold' && <HoldActions m={m} project={project} act={act} canRestore={manage} />}
      {manage && mode === 'none' && (
        <span className="decision">
          <Button variant="quiet" size="small" onClick={() => setMode('extend')}>Change expiry<span className="visually-hidden"> for {m.displayName}</span></Button>
          <Button variant="danger" size="small" onClick={() => setMode('revoke')}>Remove<span className="visually-hidden"> {m.displayName} as {roleLabel(m.role)}</span></Button>
        </span>
      )}
      {mode === 'extend' && (
        <form
          className="inline-form stack change-form"
          aria-label={`Change the expiry of the role held by ${m.displayName}`}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act(() => api.post(`/memberships/${m.id}/extend`, { expiresOn: date }), 'Expiry changed.')) setMode('none');
          }}
        >
          <DateField label="New expiry" required value={date} onChange={(e) => setDate(e.target.value)} />
          <div className="decision">
            <Button variant="main" type="submit">Save</Button>
            <Button type="button" onClick={() => setMode('none')}>Cancel</Button>
          </div>
        </form>
      )}
      {mode === 'revoke' && (
        <form
          className="inline-form stack change-form"
          aria-label={`Remove ${m.displayName} as ${roleLabel(m.role)}`}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act(() => api.post(`/memberships/${m.id}/revoke`, { reason }), `${m.displayName} no longer holds the ${roleLabel(m.role)} role.`)) setMode('none');
          }}
        >
          <p className="meta">They lose this role straight away. The appointment stays under Earlier appointments.</p>
          <label>
            Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="decision">
            <Button variant="danger" type="submit">Remove</Button>
            <Button type="button" onClick={() => setMode('none')}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** `prefill` (a new object each time) fills the form from a role request and moves focus to its first field. */
export function InviteForm({ project, roles, act, prefill }: { project: Project; roles: ProjectRole[]; act: Act; prefill?: InvitePrefill }) {
  const emailField = useRef<HTMLInputElement>(null);
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<ProjectRole>(roles.includes('member') ? 'member' : roles[0]);
  const [startsOn, setStartsOn] = useState(today);
  const [expiresOn, setExpiresOn] = useState('');
  // Whether the typed address is outside the organisation (spec 5.2), asked of the server once it looks like an address.
  const asked = useAddressCheck(project.id, email);
  useEffect(() => {
    if (!prefill) return;
    setEmail(prefill.email);
    setDisplayName(prefill.displayName);
    if (roles.includes(prefill.role)) setRole(prefill.role);
    emailField.current?.focus();
    // Only a new prefill acts; the roles on offer are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);
  const offered = rolesFor(roles, asked);
  const chosenRole = offered.includes(role) ? role : (offered[0] ?? role);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await act(
      () => api.post(`/projects/${project.id}/invitations`, { email, displayName: displayName || null, role: chosenRole, startsOn, expiresOn: expiresOn || null }),
      (r) => ((r as { delivered?: boolean }).delivered === false ? 'The email was not sent. Send again.' : `Invitation sent to ${email}.${sentExpiry(r)}`),
    );
    if (ok) {
      setEmail('');
      setDisplayName('');
    }
  }
  return (
    <form className="stack" onSubmit={submit} aria-label="Invite someone">
      <div className="grid-2">
        <label>
          Work email
          <input ref={emailField} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Name (optional)
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        </label>
        <label>
          Role
          <select value={chosenRole} onChange={(e) => setRole(e.target.value as ProjectRole)}>
            {offered.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </select>
        </label>
        <DateField label="Starts on" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        <DateField label="Expires on (optional)" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
      </div>
      <OutsideInviteNotice check={asked} />
      <Button variant="main" type="submit">Send invitation</Button>
      <p className="meta">The person signs in, then accepts. An external partner signs in with a Microsoft or Google account that uses this email address.{asked?.outside && asked.allowed ? '' : ' Unless external partners are allowed, only addresses in an eligible organisation domain can be invited.'}</p>
    </form>
  );
}
