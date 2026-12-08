import { todayUtc8 } from '../changes.ts';
import type { MyTask, NeedsYouItem, PersonalProject } from '../dashboard.ts';
import { type HomeItemKey, itemOf } from '../homeItems.ts';
import type { ProjectStatus } from '../projects.ts';
import { taskHref } from '../taskPage.ts';
import { groupAttention } from './attention.ts';
import { Box } from './Box.tsx';
import { type ListValue, type TaskGroup, type Unavailable, onlyOwnTasksText, taskUrgency } from './homeValues.ts';
import { projectMeaning } from './meanings.ts';
import { ProgressBar } from './ProgressBar.tsx';
import { AttentionLine } from './AttentionLine.tsx';
import { meaningVar, StatusLabel } from './StatusLabel.tsx';

/**
 * Where each list's "All n ›" goes, and what the n are, for screen readers. My tasks also shows tasks completed in the
 * last 30 days, so its link does not claim the page holds exactly n: it reads "All your tasks (n open)" (`own`).
 */
const ALL: Partial<Record<HomeItemKey, { href: string; what: string; empty: string; own?: (n: number) => string }>> = {
  'list.needsYou': { href: '#/needs-you', what: 'items that need you', empty: 'Nothing needs you.' },
  'list.myTasks': { href: '#/my-tasks', what: 'on My tasks, with those completed in the last 30 days', empty: 'No open tasks are assigned to you.', own: (n) => `All your tasks (${n} open)` },
  'list.myProjects': { href: '#/projects', what: 'of your current projects', empty: 'You have no current projects.' },
};

/** Needs you, compact: the queue's urgency groups and rows, without the counts (the list shows only its first rows). */
function NeedsYouRows({ items }: { items: NeedsYouItem[] }) {
  return (
    <div className="attention-queue home-list-needs">
      {groupAttention(items).map((g) => (
        <section key={g.group} className={`attention-group edge-left m-${meaningVar(g.meaning)}`}>
          <h4 className="attention-heading"><StatusLabel meaning={g.meaning} word={g.heading} /></h4>
          <ul>
            {g.items.map((i, n) => (
              <li key={`${i.kind}-${i.projectId}-${n}`}>
                <a href={i.link} className="attention-what">{i.label}{i.count && i.count > 1 ? ` (${i.count})` : ''}</a>
                <span className="row-note">{i.projectName}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** My tasks, compact: the task, its project, and how urgent it is in a word as on My tasks ("Due soon" included). */
function TaskRows({ tasks, today }: { tasks: (MyTask & { group?: TaskGroup })[]; today: string }) {
  return (
    <ul className="home-list-rows">
      {tasks.map((t) => {
        const u = taskUrgency(t, today);
        return (
          <li key={t.id}>
            <a href={taskHref(t.projectId, t.id)} className="home-list-head">{t.title}</a>
            <span className="home-list-meta">
              {'meaning' in u ? <StatusLabel meaning={u.meaning} word={u.word} /> : <span className="row-note">{u.text}</span>}
              {!('meaning' in u && u.meaning === 'blocked') && t.status === 'blocked' && <StatusLabel meaning="blocked" />}
              <span className="row-note">{t.projectName}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const GRANT_WORD: Record<string, string> = { audit: 'Audit access (read-only)', oversight: 'Oversight access (read-only)' };

/**
 * My projects, compact: name, state, progress and the attention statement (D177). A project read through an Audit or
 * Oversight grant alone also says so and links straight to its records (D178, U16): the proposals and their decisions,
 * the work with its decisions, and the change history. The detail is on the project's own Figures.
 */
function ProjectRows({ projects }: { projects: PersonalProject[] }) {
  return (
    <ul className="home-list-rows">
      {projects.map((p) => (
        <li key={p.id}>
          {/* On Hold: the name only, as on today's Home (no figures, nothing to open). */}
          {p.onHold || !p.header ? <strong className="home-list-head">{p.name}</strong> : <a href={`#/projects/${p.id}`} className="home-list-head">{p.name}</a>}
          <span className="home-list-meta">
            {p.onHold || !p.header ? <StatusLabel meaning="attention" word="Your membership is on hold" /> : <StatusLabel meaning={projectMeaning(p.header.status as ProjectStatus)} />}
          </span>
          {p.header && !p.onHold && <ProgressBar completion={p.header.completion} />}
          {p.header && !p.onHold && (
            <AttentionLine
              as="span"
              className="home-list-attention"
              facts={{
                overdue: p.header.flags.overdue,
                blocked: p.header.flags.blocked,
                significantRisks: p.significantRisks,
                missingRole: p.header.flags.missingRole,
                noIndependentEscalation: p.header.flags.noIndependentEscalation,
                deadlineReview: p.header.flags.deadlineReview,
              }}
            />
          )}
          {p.header && !p.onHold && p.grant && (
            <span className="home-list-audit">
              <span className="meta">{GRANT_WORD[p.grant] ?? 'Read-only access'}</span>
              <span className="link-row">
                <a href={`#/projects/${p.id}/proposals`}>Proposals and decisions ›</a>
                <a href={`#/projects/${p.id}/work`}>Work ›</a>
                <a href={`#/projects/${p.id}/history`}>Change history ›</a>
              </span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * One Home list (11a.5 spec section 4): the first rows of Needs you, My tasks or My projects, and an "All n ›" link to
 * the full list.
 */
export function HomeList({ itemKey, value, today = todayUtc8(), tasksOnPage = false }: { itemKey: HomeItemKey; value: ListValue | Unavailable; today?: string; tasksOnPage?: boolean }) {
  const label = itemOf(itemKey).label;
  const all = ALL[itemKey];
  if (value.kind === 'unavailable') {
    return (
      <Box title={label} headingLevel={3}>
        <p className="home-list-unavailable"><strong>Not available.</strong> {value.reason}</p>
      </Box>
    );
  }
  // With My tasks on the page, Needs you leaves the person's own tasks to it, so no task is listed twice (U18).
  const besides = itemKey === 'list.needsYou' && tasksOnPage ? value.besidesTasks : undefined;
  const taskCount = besides ? value.total - besides.total : 0;
  const rows = besides ? besides.rows : value.rows;
  const body =
    rows.length === 0 ? <p className="attention-empty">{besides && taskCount > 0 ? onlyOwnTasksText(taskCount) : (all?.empty ?? 'Nothing to show.')}</p>
    : itemKey === 'list.needsYou' ? <NeedsYouRows items={rows as NeedsYouItem[]} />
    : itemKey === 'list.myTasks' ? <TaskRows tasks={value.rows as (MyTask & { group?: TaskGroup })[]} today={today} />
    : <ProjectRows projects={value.rows as PersonalProject[]} />;
  return (
    <Box title={label} headingLevel={3}>
      {body}
      {besides && taskCount > 0 && rows.length > 0 && <p className="meta">Your overdue, blocked and due-soon tasks are in My tasks.</p>}
      {all && (
        <p className="home-list-all">
          {itemKey === 'list.myProjects' && value.history ? (
            <>
              <a href="#/projects/history">{value.history} in History</a>
              <span aria-hidden="true"> · </span>
            </>
          ) : null}
          <a href={all.href}>
            {all.own ? all.own(value.total) : `All ${value.total}`}<span className="visually-hidden"> {all.what}</span> <span aria-hidden="true">›</span>
          </a>
        </p>
      )}
    </Box>
  );
}
