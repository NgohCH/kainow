import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { api, type Project } from '../api.ts';
import { openerSelector } from '../focusReturn.ts';
import type { ManageAction } from '../manage.ts';
import { type ClosureOutcome, OUTCOME_LABEL, type TransitionOption } from '../projects.ts';
import { Button, ButtonLink } from '../ui/Button.tsx';
import type { ProjectStage } from '../ui/stages.ts';
import { DelegationControl, type ClosureView } from './Closing.tsx';
import { type Act, ArchiveForm } from './ProjectAccessPanels.tsx';

/** The form key "Edit details" opens with; the Manage actions use their own keys. */
export const EDIT_DETAILS = 'edit-details';

/**
 * Focus the first that exists: the button opened with one of `openers` (its `data-opener`), else the first element
 * matching one of `selectors`. An element that is not focusable (a heading) is made focusable from script only.
 */
export function focusFirst(openers: string[], selectors: string[]): void {
  const found = [...openers.map(openerSelector), ...selectors].map((s) => document.querySelector<HTMLElement>(s)).find((el) => el !== null);
  if (!found) return;
  if (!found.hasAttribute('tabindex') && found.tabIndex < 0) found.tabIndex = -1;
  found.focus();
}

/**
 * "Manage this project" in the facts panel (spec 7.2): one full-width button per action. A form opens at the top of the
 * main column (`onOpen`); Prepare closure and Close… are links to the Closing page; Close… is the danger style and last.
 * Nothing at all when there are no actions (Review Focus 2).
 */
export function ProjectManage({ actions, opened, onOpen, onAction, delegation }: {
  actions: ManageAction[];
  opened: string | null;
  onOpen: (key: string) => void;
  /** An action that acts at once (taking back the Project Manager's permission to close). */
  onAction: (key: string) => void;
  delegation: ClosureView['delegation'] | undefined;
}) {
  if (actions.length === 0) return null;
  return (
    <section aria-labelledby="manage-heading" className="facts-panel-part">
      <h2 id="manage-heading" className="box-title" tabIndex={-1}>Manage this project</h2>
      <ul className="manage-actions">
        {actions.map((a) => (
          <li key={a.key}>
            {a.kind === 'danger-link' || a.kind === 'link' ? (
              <ButtonLink variant={a.kind === 'danger-link' ? 'danger' : 'link'} href={a.href ?? '#'}>{a.label}</ButtonLink>
            ) : a.kind === 'action' ? (
              <Button data-opener={a.key} onClick={() => onAction(a.key)}>{a.label}</Button>
            ) : (
              <Button data-opener={a.key} aria-expanded={opened === a.key} onClick={() => onOpen(a.key)}>{a.label}</Button>
            )}
            {a.key === 'delegate-close' && delegation && (
              <p className="meta">{delegation.pm} may close this project. Allowed by {delegation.by}: {delegation.reason}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The open form, at the top of the main column, in a box headed with the action's words. Focus moves to the heading when
 * it opens; Escape or Cancel closes it (`onDone(false)`), and a change made closes it too (`onDone(true)`).
 */
export function ManageForm({ formKey, actions, project, closure, act, run, onDone }: {
  formKey: string;
  actions: ManageAction[];
  project: Project;
  closure: ClosureView | null;
  act: Act;
  /** For letting the PM close the project: `act`, then the closure view read again. */
  run: (work: () => Promise<unknown>, done: string) => Promise<boolean>;
  onDone: (saved: boolean) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [formKey]);
  const action = actions.find((a) => a.key === formKey);
  const title = formKey === EDIT_DETAILS ? 'Edit details' : action?.label;
  let body: ReactNode = null;
  if (formKey === EDIT_DETAILS) body = <EditDetails project={project} act={act} onDone={onDone} />;
  else if (action?.transition) body = <TransitionForm project={project} option={action.transition} act={act} onDone={onDone} />;
  else if (formKey === 'change-stage') body = <StageForm project={project} act={act} onDone={onDone} />;
  else if ((formKey === 'archive' || formKey === 'unarchive') && action) body = <ArchiveForm project={project} act={act} onDone={onDone} />;
  else if (formKey === 'delegate-close' && closure) {
    body = (
      <>
        <DelegationControl
          project={project}
          view={closure}
          run={async (work, done) => {
            const ok = await run(work, done);
            if (ok) onDone(true);
            return ok;
          }}
        />
        <div className="decision">
          <Button onClick={() => onDone(false)}>Cancel</Button>
        </div>
      </>
    );
  }
  if (!title || body === null) return null;
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    onDone(false);
  };
  return (
    <section aria-labelledby="manage-form-heading" className="box" onKeyDown={onKeyDown}>
      <h2 id="manage-form-heading" className="box-title" tabIndex={-1} ref={heading}>{title}</h2>
      {body}
    </section>
  );
}

/** The stages a person may move the project into: the active ones, in the project's order. */
const activeStages = (project: Project): ProjectStage[] => project.stages.filter((s) => s.status === 'active');

/** A cancel that is not a change: the form's own Cancel calls `onDone` with nothing saved. */
type Done = (saved: boolean) => void;

function TransitionForm({ project, option, act, onDone }: { project: Project; option: TransitionOption; act: Act; onDone: Done }) {
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<ClosureOutcome | ''>(option.outcomes?.length === 1 ? option.outcomes[0] : '');
  const choices = activeStages(project);
  const [stage, setStage] = useState(choices.find((s) => s.name === project.stage?.stage)?.name ?? choices[0]?.name ?? '');

  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await act(
      () =>
        api.post(`/projects/${project.id}/transition`, {
          to: option.to,
          reason: reason || null,
          outcome: option.needs.outcome ? outcome || null : null,
          objectivesMet: false,
          stage: option.needs.stage ? stage : null,
        }),
      `${option.label}: done.`,
    );
    if (ok) onDone(true);
  }

  return (
    <form className="stack" onSubmit={submit} aria-label={option.label}>
      {option.needs.outcome && (
        <label>
          Closure outcome
          <select required value={outcome} onChange={(e) => setOutcome(e.target.value as ClosureOutcome)}>
            <option value="">Choose an outcome</option>
            {(option.outcomes ?? []).map((o) => (
              <option key={o} value={o}>
                {OUTCOME_LABEL[o]}
              </option>
            ))}
          </select>
        </label>
      )}
      {option.needs.stage && (
        <label>
          Stage to continue in
          <select value={stage} onChange={(e) => setStage(e.target.value)}>
            {choices.map((s) => (
              <option key={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        Reason{option.needs.reason ? '' : ' (optional)'}
        <textarea rows={2} required={option.needs.reason} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="decision">
        <Button type="submit" variant="main">{option.label}</Button>
        <Button onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}

function StageForm({ project, act, onDone }: { project: Project; act: Act; onDone: Done }) {
  const choices = activeStages(project);
  const [stage, setStage] = useState(choices.find((s) => s.name === project.stage?.stage)?.name ?? choices[0]?.name ?? '');
  const [substage, setSubstage] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await act(() => api.post(`/projects/${project.id}/stage`, { stage, substage: substage || null }), 'Stage changed.')) onDone(true);
  }
  return (
    <form className="stack" onSubmit={submit} aria-label="Change stage">
      <label>
        Stage
        <select value={stage} onChange={(e) => { setStage(e.target.value); setSubstage(''); }}>
          {choices.map((s) => (
            <option key={s.id}>{s.name}</option>
          ))}
        </select>
      </label>
      <label>
        Substage (optional)
        <select value={substage} onChange={(e) => setSubstage(e.target.value)}>
          <option value="">None</option>
          {(choices.find((c) => c.name === stage)?.substages ?? []).map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <div className="decision">
        <Button type="submit" variant="main">Change stage</Button>
        <Button onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}

function EditDetails({ project, act, onDone }: { project: Project; act: Act; onDone: Done }) {
  const [name, setName] = useState(project.name);
  const [purpose, setPurpose] = useState(project.purpose);
  const [plannedEnd, setPlannedEnd] = useState(project.plannedEnd ?? '');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await act(
      () => api.post(`/projects/${project.id}/edit`, { name, purpose, plannedEnd: plannedEnd || null }),
      'Details saved.',
    );
    if (ok) onDone(true);
  }
  return (
    <form className="stack" onSubmit={submit} aria-label="Edit details">
      <label>
        Name
        <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Purpose
        <textarea required rows={3} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
      </label>
      <p className="meta">
        Owning department: {project.owningDepartment.name}. Only an Enterprise Administrator can move a project to another department.
      </p>
      <label>
        Planned end (optional)
        <input type="date" value={plannedEnd} onChange={(e) => setPlannedEnd(e.target.value)} />
      </label>
      <div className="decision">
        <Button type="submit" variant="main">Save</Button>
        <Button onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}
