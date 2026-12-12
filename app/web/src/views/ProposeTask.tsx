import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { api, type Project } from '../api.ts';
import { readEstimateBox } from '../estimate.ts';
import { personLabel } from '../person.ts';
import { type ProposeTaskForm, chosenProject, currentPeople, hasDraft, keepDraft, proposeTaskBody, readDraft, startProposeTask } from '../proposeTask.ts';
import { Button } from '../ui/Button.tsx';
import { DateField } from '../ui/DateField.tsx';
import { Notice } from '../ui/Notice.tsx';
import { SidePanel } from '../ui/SidePanel.tsx';
import type { PickerTask } from '../ui/startsAfterPicker.ts';
import { DescriptionField, type Person } from './AuthoriseForm.tsx';
import { MilestoneField, NoStartForMilestone, PlannedStartField, StartsAfterField } from './ChangeForms.tsx';
import { EstimateField } from './EstimateField.tsx';

export const PROPOSED = 'Proposed. The Owner or a Sponsor reviews it.';

/**
 * "Propose a task" in a side panel (UI/UX review 03 change 2.1, U05), from the Work tab, My tasks or a task. Title, who
 * and by when first; "More details" holds the rest. What is typed is kept as a draft on this device until it is sent
 * or discarded, so closing loses nothing. It sends the same proposal the Proposals tab does: it becomes a task only
 * when the Owner or a Sponsor authorises it. Without `people` the project's people are read here.
 */
export function ProposeTaskPanel({ projectId, projectName, projectChoice, people: given, followUpOf, followUpTo, onClose, onSent }: {
  projectId: string; projectName?: string; projectChoice?: ReactNode; people?: Person[];
  /** A follow-up: the task's title (written into the description) and its id (the follow-up's own draft is kept under it). */
  followUpOf?: string; followUpTo?: string;
  onClose: () => void; onSent: (message: string) => void;
}) {
  // A follow-up keeps its draft per task, apart from the project's "Propose a task" draft (audit M4).
  const draftTo = followUpOf !== undefined ? (followUpTo ?? followUpOf) : undefined;
  const [start] = useState(() => startProposeTask(followUpOf));
  const place = { followUpTo: draftTo, start };
  const [form, setForm] = useState<ProposeTaskForm>(() => readDraft(window.localStorage, projectId, draftTo) ?? start);
  const [restored] = useState(() => readDraft(window.localStorage, projectId, draftTo) !== null);
  const [people, setPeople] = useState<Person[]>(given ?? []);
  const [tasks, setTasks] = useState<PickerTask[]>([]);
  const [hoursPerDay, setHoursPerDay] = useState(8);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!given) api.get<{ project: Project }>(`/projects/${projectId}`).then((r) => setPeople(currentPeople(r.project.memberships)), () => setPeople([]));
    api.get<{ tasks: PickerTask[]; hoursPerDay?: number }>(`/projects/${projectId}/records`).then((r) => { setTasks(r.tasks); setHoursPerDay(r.hoursPerDay ?? 8); }, () => setTasks([]));
  }, [projectId, given]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `place` is fixed for the panel's life
  useEffect(() => keepDraft(window.localStorage, projectId, form, place), [projectId, form]);

  const set = (patch: Partial<ProposeTaskForm>) => setForm((f) => ({ ...f, ...patch }));
  async function send(e: FormEvent) {
    e.preventDefault();
    const estimate = readEstimateBox(form.estimate, hoursPerDay);
    if (estimate.error) return setError(estimate.error);
    setSending(true);
    try {
      await api.post(`/projects/${projectId}/proposals`, proposeTaskBody(form, people, estimate.hours));
      keepDraft(window.localStorage, projectId, start, place);
      onSent(PROPOSED);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }
  const discard = () => {
    keepDraft(window.localStorage, projectId, start, place);
    onClose();
  };

  return (
    <SidePanel title="Propose a task" onClose={onClose}>
      <form className="stack" onSubmit={send} aria-label="Propose a task">
        {projectChoice ?? (projectName && <p className="meta">Project: {projectName}</p>)}
        {restored && <Notice tone="info" live={false}>Your unsent draft is back.</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        <label>
          Task
          <textarea required rows={2} maxLength={2000} value={form.text} onChange={(e) => set({ text: e.target.value })} />
        </label>
        <label>
          Who (optional)
          <select value={form.who} onChange={(e) => set({ who: e.target.value })}>
            <option value="">Not decided yet</option>
            {people.map((p) => (
              <option key={p.userId} value={p.userId}>{personLabel(p)}</option>
            ))}
          </select>
        </label>
        <DateField label="By when (optional)" value={form.due} onChange={(e) => set({ due: e.target.value })} />
        <details className="more-details">
          <summary>More details</summary>
          <div className="stack">
            <DescriptionField value={form.description} onChange={(description) => set({ description })} />
            <MilestoneField checked={form.milestone} onChange={(milestone) => set({ milestone })} blocked={null} />
            {form.milestone ? <NoStartForMilestone /> : <PlannedStartField value={form.plannedStart} onChange={(plannedStart) => set({ plannedStart })} dueOn={form.due} warnPast={false} />}
            <StartsAfterField tasks={tasks} selfId={null} chosen={form.startsAfter} onChange={(startsAfter) => set({ startsAfter })} />
            <EstimateField value={form.estimate} onChange={(estimate) => set({ estimate })} hoursPerDay={hoursPerDay} />
            <p className="meta">To propose a repeating task, use Propose something on the Proposals tab.</p>
          </div>
        </details>
        <p className="meta">This becomes a task only when the Owner or a Sponsor authorises it. It is labelled "Human proposal — no discussion source" with your name.</p>
        <div className="row">
          <Button type="submit" variant="main" disabled={sending}>Send proposal</Button>
          <Button onClick={onClose}>Keep as draft</Button>
          {hasDraft(form, start) && <Button variant="quiet" onClick={discard}>Discard draft</Button>}
        </div>
      </form>
    </SidePanel>
  );
}

/** The "Propose a task" button and its panel; `label` lets the task page say "Propose a follow-up task". */
export function ProposeTaskButton({ label = 'Propose a task', variant = 'plain', onSent, ...panel }: {
  label?: string; variant?: 'main' | 'plain' | 'quiet'; projectId: string; projectName?: string; people?: Person[]; followUpOf?: string; followUpTo?: string; onSent: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} aria-haspopup="dialog" onClick={() => setOpen(true)}>{label}</Button>
      {open && <ProposeTaskPanel {...panel} onClose={() => setOpen(false)} onSent={(m) => { setOpen(false); onSent(m); }} />}
    </>
  );
}

/**
 * "Propose a task" on My tasks: the person first picks one of their open projects (the panel then reads that project's
 * people). Each project keeps its own draft. The server still refuses a project the person may not propose in.
 */
export function ProposeTaskAnywhere({ projects, onSent }: { projects: Array<{ id: string; name: string }>; onSent: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [picked, setChosen] = useState('');
  if (projects.length === 0) return null;
  // The list often arrives after the first render, so an empty or stale choice falls back to the first project.
  const chosen = chosenProject(projects, picked);
  const choice = (
    <label>
      Project
      <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>Propose a task</Button>
      {open && chosen && <ProposeTaskPanel key={chosen} projectId={chosen} projectChoice={choice} onClose={() => setOpen(false)} onSent={(m) => { setOpen(false); onSent(m); }} />}
    </>
  );
}
