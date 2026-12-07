import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api, type CommonPart, type Project } from '../api.ts';
import { type RequestView, sharedItemCurrent, waitingLine } from '../changes.ts';
import { dayLabel } from '../dashboard.ts';
import { formatWhen } from '../format.ts';
import { taskHref } from '../taskPage.ts';
import { Box } from '../ui/Box.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { DescriptionField } from './AuthoriseForm.tsx';
import { PlannedStartField } from './ChangeForms.tsx';
import { ChangeRequestPanel, pendingAuthorisation, useRequests } from './ChangeRequest.tsx';
import { QuarantineNote } from './ReportSecret.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/Empty.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

type Named = { subProjectId: string; name: string; reason: string };
/** A shared item as the parent's leadership reads it, with how far each change has reached the sub-projects. */
interface SharedItemView extends CommonPart {
  removed: { at: string; reason: string } | null;
  authorisedAt: string;
  progress: { total: number; applied: number; pending: number; refused: Named[]; waiting: Named[]; notApplied: Named[] };
  ownDatesReview: Array<{ subProjectId: string; name: string; taskId: string; dueOn: string; parentDueOn: string }>;
}

/** An AI analysis run on the parent (its announcements space), as `GET /projects/:id/proposal-runs` lists it. */
interface AiRun { runId: string; sourceTitle: string; finishedAt: string; waiting: number; total: number }

/** A people's proposal of an action on the parent: once authorised it is a shared item. */
interface Proposal {
  id: string;
  kind: string;
  text: string;
  description: string | null;
  due: string | null;
  plannedStart?: string | null;
  proposedBy: string;
  proposedAt: string;
  reviewStatus: 'pending' | 'approved' | 'rejected';
  quarantineLabel?: string | null;
}

/** "Starts 1 Dec 2026 · Due 10 Dec 2026", or just the due date when there is no planned start. */
const datesText = (i: { plannedStart?: string | null; dueOn: string }) => `${i.plannedStart ? `Starts ${dayLabel(i.plannedStart)} · ` : ''}Due ${dayLabel(i.dueOn)}`;

/** "Applied to 198 of 200 sub-projects" and what is still on its way. */
function progressLine(p: SharedItemView['progress']): string {
  if (p.total === 0) return 'No sub-project has received it yet.';
  const waiting = p.pending > 0 ? `; ${p.pending} on the way` : '';
  return `Applied to ${p.applied} of ${p.total} sub-projects${waiting}.`;
}

/** Sub-projects named with the reason, for one kind of outcome (refused, waiting or not applied). */
function NamedList({ title, meaning, list }: { title: string; meaning: 'attention' | 'review' | 'off'; list: Named[] }) {
  if (list.length === 0) return null;
  return (
    <div>
      <StatusLabel meaning={meaning} word={`${title} (${list.length})`} />
      <ul className="plain">
        {list.map((r) => <li key={r.subProjectId}><a href={`#/projects/${r.subProjectId}`}>{r.name}</a>: {r.reason}</li>)}
      </ul>
    </div>
  );
}

/** The shared items' common part, as a sub-project's people read it on the parent: no progress, no sub-project names. */
export function SharedItemsCommon({ projectId, initial }: { projectId: string; initial?: CommonPart[] }) {
  const [items, setItems] = useState<CommonPart[] | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ sharedItems: CommonPart[] }>(`/projects/${projectId}/shared-items`).then((r) => setItems(r.sharedItems), (e) => setError(errText(e)));
  }, [projectId]);
  return (
    <section aria-labelledby="shared-heading">
      <h2 id="shared-heading">Shared items</h2>
      <p className="meta">The parent project shares these items with every sub-project. Your sub-project&apos;s own copy of each is on its Work tab, where it is assigned and worked on.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {!items && !error && <p className="loading">Loading</p>}
      {items && items.length === 0 && <Empty>No shared items yet.</Empty>}
      {items && items.length > 0 && (
        <ul className="plain shared-items">
          {items.map((i) => (
            <li key={i.id}>
              <strong>{i.title}</strong> <span className="meta">{i.stage ? `${i.stage.name} · ` : ''}{datesText(i)}</span>
              {i.description && <p className="task-description">{i.description}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The parent's Shared items tab (spec §6): propose an item, authorise it (Owner or Sponsor, under the parent's approval
 * policy) so it reaches every Planned or Active sub-project; propose a change or a removal, approved once on the parent;
 * and, for each item, how far the latest change has reached: applied, on the way, refused, waiting or not applied, each
 * sub-project named with the server's reason. Own due dates to review are listed too.
 */
export function SharedItems({ project }: { project: Project }) {
  const [items, setItems] = useState<SharedItemView[] | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [runs, setRuns] = useState<AiRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [proposing, setProposing] = useState(false);
  const { requests, reload: reloadRequests } = useRequests(project.id);
  const roles = project.myRoles;
  const open = ['draft', 'planned', 'active'].includes(project.status);
  const working = project.status === 'planned' || project.status === 'active';
  const leadership = roles.some((r) => r === 'pm' || r === 'deputy_pm' || r === 'owner' || r === 'sponsor');
  const canReview = roles.some((r) => r === 'owner' || r === 'sponsor') && working;
  const stages = project.stages.filter((s) => s.status === 'active');

  const load = useCallback(() => {
    api.get<{ sharedItems: SharedItemView[] }>(`/projects/${project.id}/shared-items`).then((r) => setItems(r.sharedItems), (e) => setError(errText(e)));
    api.get<{ proposals: Proposal[] }>(`/projects/${project.id}/proposals`).then((r) => setProposals(r.proposals), () => setProposals([]));
    api.get<{ runs: AiRun[] }>(`/projects/${project.id}/proposal-runs`).then((r) => setRuns(r.runs), () => setRuns([]));
    reloadRequests();
  }, [project.id, reloadRequests]);
  useEffect(load, [load]);

  /** Runs one change, shows its outcome, and reads everything again. */
  const run = useCallback(
    async (work: () => Promise<unknown>, done: string | ((r: unknown) => string)) => {
      setError(null);
      setNotice(null);
      try {
        const r = await work();
        setNotice(typeof done === 'function' ? done(r) : done);
        load();
        return true;
      } catch (e) {
        setError(errText(e));
        return false;
      }
    },
    [load],
  );

  const waiting = proposals.filter((p) => p.kind === 'action' && p.reviewStatus === 'pending');
  const live = (items ?? []).filter((i) => !i.removed);
  const removed = (items ?? []).filter((i) => i.removed);
  const changesFor = (id: string) => requests.filter((r) => r.target.kind === 'shared_item' && r.target.id === id && r.status === 'pending');

  return (
    <section aria-labelledby="shared-heading">
      <div className="row">
        <h2 id="shared-heading">Shared items</h2>
        {roles.length > 0 && open && (
          <Button variant="main" aria-expanded={proposing} onClick={() => setProposing((p) => !p)}>
            {proposing ? 'Close' : 'Propose a shared item'}
          </Button>
        )}
      </div>
      <p className="meta">
        A shared item, once authorised, becomes a task in every Planned or Active sub-project, with no assignee until the sub-project&apos;s lead or Project Manager gives it one. Each sub-project sets its copy&apos;s status itself.
      </p>
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {error && <Notice tone="error">{error}</Notice>}
      {proposing && (
        <ProposeItem
          onSubmit={(body) =>
            run(() => api.post(`/projects/${project.id}/proposals`, { kind: 'action', ...body }), 'Proposed. The Owner or a Sponsor authorises it here.').then((ok) => {
              if (ok) setProposing(false);
              return ok;
            })
          }
        />
      )}

      {runs.some((r) => r.waiting > 0) && (
        <Box title="Proposals from AI">
          <p className="meta">The AI proposes shared items from the announcements. Each becomes a shared item only once an Owner or Sponsor authorises it.</p>
          <ul className="plain">
            {runs.filter((r) => r.waiting > 0).map((r) => (
              <li key={r.runId}>
                <a href={`#/runs/${r.runId}`}>Review {r.waiting} of {r.total} from {r.sourceTitle}</a>{' '}
                <span className="meta">{formatWhen(r.finishedAt)}</span>
              </li>
            ))}
          </ul>
        </Box>
      )}

      {waiting.length > 0 && (
        <Box title="Waiting for authorisation">
          <ul className="plain">
            {waiting.map((p) => (
              <WaitingProposal
                key={p.id}
                p={p}
                request={pendingAuthorisation(requests, p.id)}
                canReview={canReview}
                stages={stages}
                run={run}
              />
            ))}
          </ul>
        </Box>
      )}

      {!items && !error && <p className="loading">Loading</p>}
      {items && live.length === 0 && <Empty>No shared items yet.{roles.length > 0 && open ? ' Propose the first one.' : ''}</Empty>}
      {live.map((i) => (
        <SharedItemBox key={i.id} item={i} projectId={project.id} stages={stages} changes={changesFor(i.id)} mayChange={leadership && working} run={run} onChanged={(m) => { setNotice(m); load(); }} />
      ))}
      {removed.length > 0 && (
        <details>
          <summary>Removed shared items ({removed.length})</summary>
          {removed.map((i) => (
            <SharedItemBox key={i.id} item={i} projectId={project.id} stages={stages} changes={[]} mayChange={false} run={run} onChanged={(m) => { setNotice(m); load(); }} />
          ))}
        </details>
      )}
    </section>
  );
}

type Run = (work: () => Promise<unknown>, done: string | ((r: unknown) => string)) => Promise<boolean>;
type Stage = { id: string; name: string };

/** A new shared item: what is to be done, how, and (as written) when. The Owner or a Sponsor sets its due date. */
function ProposeItem({ onSubmit }: { onSubmit: (body: { text: string; description?: string; due?: string; plannedStart?: string }) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [description, setDescription] = useState('');
  const [due, setDue] = useState('');
  const [plannedStart, setPlannedStart] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    await onSubmit({ text, ...(description.trim() ? { description } : {}), ...(due ? { due } : {}), ...(plannedStart ? { plannedStart } : {}) });
    setBusy(false);
  }
  return (
    <Box label="Propose a shared item">
      <form className="stack" onSubmit={submit}>
        <label>
          What is to be done
          <input required maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <DescriptionField value={description} onChange={setDescription} />
        <PlannedStartField value={plannedStart} onChange={setPlannedStart} dueOn={due} warnPast={false} />
        <DateField label="Due (optional)" value={due} onChange={(e) => setDue(e.target.value)} hint={<span className="hint">The Owner or Sponsor sets the due date when authorising it.</span>} />
        <Button type="submit" variant="main" disabled={busy}>Propose</Button>
      </form>
    </Box>
  );
}

/** A proposed item waiting for the Owner or a Sponsor: authorise it (due date and stage) or reject it with a reason. */
function WaitingProposal({ p, request, canReview, stages, run }: {
  p: Proposal; request: RequestView | undefined; canReview: boolean; stages: Stage[]; run: Run;
}) {
  const [mode, setMode] = useState<'authorise' | 'reject' | null>(null);
  const [dueOn, setDueOn] = useState(p.due && /^\d{4}-\d{2}-\d{2}$/.test(p.due) ? p.due : '');
  const [description, setDescription] = useState(p.description ?? '');
  const [stageId, setStageId] = useState('');
  const [plannedStart, setPlannedStart] = useState(p.plannedStart ?? '');
  const [reason, setReason] = useState('');
  return (
    <li>
      <strong>{p.text}</strong>{' '}
      <span className="meta">Proposed by {p.proposedBy}, {formatWhen(p.proposedAt)}{p.plannedStart ? ` · planned start: ${dayLabel(p.plannedStart)}` : ''}{p.due ? ` · due as written: ${p.due}` : ''}</span>
      <QuarantineNote text={p.quarantineLabel} />
      {request && <ChangeRequestPanel request={request} onChanged={(m) => void run(async () => undefined, m)} />}
      {!request && canReview && mode === null && (
        <div className="decision">
          <Button variant="main" onClick={() => setMode('authorise')}>Authorise<span className="visually-hidden"> {p.text}</span></Button>
          <Button onClick={() => setMode('reject')}>Reject<span className="visually-hidden"> {p.text}</span></Button>
        </div>
      )}
      {mode === 'authorise' && (
        <form
          className="inline-form stack change-form"
          aria-label={`Authorise the shared item ${p.text}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(
              () => api.post<{ request?: RequestView }>(`/proposals/${p.id}/authorise`, { dueOn, plannedStart: plannedStart || null, description, ...(stageId ? { stageId } : {}) }),
              (r) => ((r as { request?: RequestView }).request
                ? `${waitingLine((r as { request: RequestView }).request)}. Another Owner or Sponsor can approve it here.`
                : 'Authorised. It is being shared with every Planned and Active sub-project.'),
            );
            if (ok) setMode(null);
          }}
        >
          <DescriptionField value={description} onChange={setDescription} />
          <PlannedStartField value={plannedStart} onChange={setPlannedStart} dueOn={dueOn} warnPast={false} />
          <DateField label="Due date" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          {stages.length > 0 && (
            <label>
              Stage
              <select value={stageId} onChange={(e) => setStageId(e.target.value)}>
                <option value="">No stage</option>
                {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          )}
          <p className="meta">No assignee here: each sub-project&apos;s lead or Project Manager gives its copy one.</p>
          <div className="decision">
            <Button type="submit" variant="main">Authorise</Button>
            <Button type="button" onClick={() => setMode(null)}>Cancel</Button>
          </div>
        </form>
      )}
      {mode === 'reject' && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => api.post(`/proposals/${p.id}/reject`, { reason }), 'Rejected.')) setMode(null);
          }}
        >
          <label>
            Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <Button type="submit">Reject</Button>
          <Button type="button" onClick={() => setMode(null)}>Cancel</Button>
        </form>
      )}
    </li>
  );
}

/** One shared item: its common part, how far its latest change has reached, own dates to review, and its changes. */
function SharedItemBox({ item, projectId, stages, changes, mayChange, run, onChanged }: {
  item: SharedItemView; projectId: string; stages: Stage[]; changes: RequestView[]; mayChange: boolean; run: Run; onChanged: (m: string) => void;
}) {
  const [mode, setMode] = useState<'amend' | 'remove' | null>(null);
  const p = item.progress;
  const propose = (kind: 'amend_shared_item' | 'remove_shared_item', terms: Record<string, unknown>) =>
    run(
      () => api.post(`/projects/${projectId}/changes`, { kind, targetKind: 'shared_item', targetId: item.id, terms, reason: String(terms.reason ?? '') }),
      'Proposed. It now waits for authorisation on this tab.',
    ).then((ok) => {
      if (ok) setMode(null);
      return ok;
    });
  return (
    <Box title={item.title} headingLevel={3} meaning={item.removed ? 'off' : p.refused.length > 0 ? 'attention' : undefined}>
      <p className="meta">
        {item.stage ? `${item.stage.name} · ` : ''}{datesText(item)} · authorised {formatWhen(item.authorisedAt)}
      </p>
      {item.description && <p className="task-description">{item.description}</p>}
      {item.removed ? (
        <p><StatusLabel meaning="off" word="Removed" /> {formatWhen(item.removed.at)}: {item.removed.reason}</p>
      ) : (
        <>
          <p>
            <StatusLabel meaning={p.total > 0 && p.applied === p.total ? 'ok' : 'dueSoon'} word={p.total > 0 && p.applied === p.total ? 'Applied everywhere' : 'In progress'} />{' '}
            {progressLine(p)}
          </p>
          <NamedList title="Refused" meaning="attention" list={p.refused} />
          <NamedList title="Waiting" meaning="review" list={p.waiting} />
          <NamedList title="Not applied" meaning="off" list={p.notApplied} />
          {item.ownDatesReview.length > 0 && (
            <div>
              <StatusLabel meaning="review" word={`Own due dates to review (${item.ownDatesReview.length})`} />
              <ul className="plain">
                {item.ownDatesReview.map((r) => (
                  <li key={r.taskId}>
                    <a href={taskHref(r.subProjectId, r.taskId)}>{r.name}</a> keeps its own due date {dayLabel(r.dueOn)}; this item&apos;s is now {dayLabel(r.parentDueOn)}.
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      {changes.map((r) => (
        <ChangeRequestPanel key={`${r.id}:${r.version}`} request={r} projectId={projectId} current={sharedItemCurrent(item, stages)} onChanged={onChanged} level={5} />
      ))}
      {mayChange && !item.removed && changes.length === 0 && mode === null && (
        <div className="decision">
          <Button variant="quiet" size="small" onClick={() => setMode('amend')}>Propose a change<span className="visually-hidden"> to {item.title}</span></Button>
          <Button variant="quiet" size="small" onClick={() => setMode('remove')}>Propose removal<span className="visually-hidden"> of {item.title}</span></Button>
        </div>
      )}
      {mode === 'amend' && <AmendItem item={item} stages={stages} onSubmit={(t) => propose('amend_shared_item', t)} onCancel={() => setMode(null)} />}
      {mode === 'remove' && <RemoveItem item={item} onSubmit={(t) => propose('remove_shared_item', t)} onCancel={() => setMode(null)} />}
    </Box>
  );
}

/** A change to the common part: only what differs is sent. It applies to every copy not Completed or Cancelled. */
function AmendItem({ item, stages, onSubmit, onCancel }: { item: SharedItemView; stages: Stage[]; onSubmit: (terms: Record<string, unknown>) => Promise<boolean>; onCancel: () => void }) {
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? '');
  const [dueOn, setDueOn] = useState(item.dueOn);
  const startNow = item.plannedStart ?? '';
  const [plannedStart, setPlannedStart] = useState(startNow);
  const [stageId, setStageId] = useState(item.stage?.id ?? '');
  const [reason, setReason] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    const terms: Record<string, unknown> = { reason };
    if (title.trim() !== item.title) terms.title = title.trim();
    if (description !== (item.description ?? '')) terms.description = description;
    if (dueOn !== item.dueOn) terms.dueOn = dueOn;
    if (plannedStart !== startNow) terms.plannedStart = plannedStart || null;
    if (stageId !== (item.stage?.id ?? '')) terms.stageId = stageId || null;
    void onSubmit(terms);
  }
  return (
    <form className="inline-form stack change-form" onSubmit={submit} aria-label={`Propose a change to ${item.title}`}>
      <label>
        Wording <input required maxLength={2000} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <DescriptionField value={description} onChange={setDescription} />
      <PlannedStartField value={plannedStart} onChange={setPlannedStart} dueOn={dueOn} changed={plannedStart !== startNow} />
      <DateField label="Due date" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} hint={<span className="hint">A sub-project with its own due date keeps it; the change is then listed here for review.</span>} />
      {stages.length > 0 && (
        <label>
          Stage
          <select value={stageId} onChange={(e) => setStageId(e.target.value)}>
            <option value="">No stage</option>
            {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}
      <label>
        Reason <input required maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="decision">
        <Button type="submit" variant="main">Propose the change</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** Removal, with a reason: it cancels every copy that is not Completed; completed copies stay as they are. */
function RemoveItem({ item, onSubmit, onCancel }: { item: SharedItemView; onSubmit: (terms: Record<string, unknown>) => Promise<boolean>; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  return (
    <form className="inline-form stack change-form" aria-label={`Propose removal of ${item.title}`} onSubmit={(e) => { e.preventDefault(); void onSubmit({ reason }); }}>
      <p className="meta">Once approved, every copy that is not Completed is cancelled with this reason. Completed copies stay as they are.</p>
      <label>
        Reason <input required maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="decision">
        <Button type="submit" variant="danger">Propose removal</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
