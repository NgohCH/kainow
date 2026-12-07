import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { isPastDay } from '../changes.ts';
import { type PickerTask, AT_MOST, MAX_START_LINKS, chosenText, ownDatesStart, pickerChoices, startAfterDue, toggleChoice } from '../ui/startsAfterPicker.ts';
import { DescriptionField, INVITE, type Person, who } from './AuthoriseForm.tsx';
import { NonWorkingDayNote } from './ProjectCalendar.tsx';
import { EstimateField } from './EstimateField.tsx';
import { estimateText, readEstimateBox } from '../estimate.ts';
import { amendDescription } from '../taskPage.ts';
import { useTaskDescription } from './useTaskDescription.ts';
import { personLabel } from '../person.ts';
import { OutsideAddressNotice } from '../ui/OutsideInviteNotice.tsx';
import { MILESTONE_BOX_HELP, MILESTONE_BOX_LABEL, MILESTONE_NO_START_HINT, milestoneBoxBlocked } from '../milestones.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { DateField } from '../ui/DateField.tsx';

export interface WorkTask {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  /** Known on the task page; the list of work does not carry it. */
  description?: string | null;
  assignee: { id: string | null; displayName: string };
  dueOn: string;
  status: string;
  /** Its planned start (11a.4); null: none. Left out where it is not known. */
  plannedStart?: string | null;
  /** The tasks it starts after, as the reader may see them. */
  startsAfter?: Array<{ id: string | null; title: string; state: string }>;
  /** A copy of a parent's shared item: its dates are set on the parent. */
  sharedItemId?: string | null;
  /** Its estimate in hours (D160); null: none. Left out where it is not known. */
  effortHours?: number | null;
  /** A milestone (D159). Left out where it is not known: the tick box is then not offered. */
  isMilestone?: boolean;
  /** The repeating task it is a copy of (D163), if any. */
  series?: { id: string } | null;
}
export interface WorkDecision {
  id: string;
  statement: string;
  rationale: string | null;
}
/** What the forms and the request panel need to know of the project's work. */
export interface WorkContext {
  people: Person[];
  tasks: WorkTask[];
  decisions: WorkDecision[];
  questions: Array<{ id: string; text: string; status: string }>;
  risks: Array<{ id: string; description: string; status: string }>;
  /** Hours in a working day (C129), for estimates written in days. */
  hoursPerDay: number;
}

export type Submit = (terms: Record<string, unknown>) => Promise<boolean>;
const FINISHED = ['completed', 'cancelled'];

const NEEDS_AUTHORISATION = 'Nothing changes until the change is authorised. It waits under Waiting for authorisation until then.';

/** A proposal form in its own box: what it proposes, what follows from sending it, the fields, then send or cancel. */
function Form({ label, children, onSubmit, onCancel, action, consequence = NEEDS_AUTHORISATION }: {
  label: string; children: ReactNode; onSubmit: () => Promise<boolean>; onCancel: () => void; action: string; consequence?: string;
}) {
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await onSubmit();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Box className="change-form"><form className="stack" onSubmit={submit} aria-label={label}>
      <p className="form-box-title">{label}</p>
      <p className="meta">{consequence}</p>
      {children}
      <div className="decision">
        <Button type="submit" variant="main" disabled={busy}>{action}</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form></Box>
  );
}

export function PastWarning({ day }: { day: string }) {
  return isPastDay(day) ? <Notice tone="warning">This date is already past, so the task will be overdue as soon as the change is authorised.</Notice> : null;
}

/**
 * "Planned start (optional)", placed before the due date (11a.4). A start after the due date is pointed out in the
 * server's words before sending; the server stays the authority. Blank means no start date.
 */
export function PlannedStartField({ value, onChange, dueOn, changed = true, warnPast = true, ownDatesFrom }: {
  value: string; onChange: (v: string) => void; dueOn: string; changed?: boolean; warnPast?: boolean;
  /**
   * On the "own dates" form: the start in force. The server then refuses only a start the person changed; a start left
   * as it is, after a new due date, is cleared, and a plain note says so.
   */
  ownDatesFrom?: string;
}) {
  const id = useId();
  const own = ownDatesFrom === undefined ? null : ownDatesStart({ startNow: ownDatesFrom, start: value, dueOn });
  const refusal = own ? own.refusal : startAfterDue(value, dueOn);
  return (
    <>
      <DateField
        label="Planned start (optional)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={refusal ? `${id}-after` : undefined}
        aria-invalid={refusal ? true : undefined}
        hint={<span className="hint">Blank: no start date. The task then counts as one working day, ending on its due date.</span>}
      />
      {refusal && <p id={`${id}-after`} className="field-error" role="alert">{refusal}</p>}
      <StatusRegion>{own?.note && <p className="meta">{own.note}</p>}</StatusRegion>
      {changed && warnPast && value !== '' && <PastWarning day={value} />}
      {changed && value !== '' && <NonWorkingDayNote date={value} />}
    </>
  );
}

/**
 * "Starts after": a filter box and a checkbox list of the project's tasks (the task itself and Deleted ones left out,
 * Cancelled ones marked), with the count chosen. At 20 the other boxes are disabled and "At most 20 tasks" is shown.
 */
export function StartsAfterField({ tasks, selfId, chosen, onChange }: { tasks: readonly PickerTask[]; selfId: string | null; chosen: string[]; onChange: (ids: string[]) => void }) {
  const id = useId();
  const [filter, setFilter] = useState('');
  const [refused, setRefused] = useState<string | null>(null);
  const choices = pickerChoices(tasks, selfId, filter);
  const full = chosen.length >= MAX_START_LINKS;
  const toggle = (taskId: string, on: boolean) => {
    const next = toggleChoice(chosen, taskId, on);
    setRefused(next.refused);
    onChange(next.chosen);
  };
  return (
    <fieldset className="starts-after">
      <legend>Starts after (optional)</legend>
      <p className="hint" id={`${id}-hint`}>It is planned to start once these tasks finish: up to {MAX_START_LINKS} tasks of this project.</p>
      <label>
        Find a task
        <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} aria-describedby={`${id}-hint`} />
      </label>
      <p className="meta" id={`${id}-count`} aria-live="polite">{chosenText(chosen.length)}</p>
      {refused && !full && <Notice tone="warning" live={false}>{refused}</Notice>}
      {choices.length === 0 ? (
        <p className="meta">{filter.trim() ? 'No task matches.' : 'No other tasks yet.'}</p>
      ) : (
        <ul className="plain starts-after-list" aria-label="Tasks it may start after">
          {choices.map((c) => {
            const on = chosen.includes(c.id);
            return (
              <li key={c.id}>
                <label className="check">
                  <input type="checkbox" checked={on} disabled={!on && full} onChange={(e) => toggle(c.id, e.target.checked)} /> {c.label}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {full && <p className="hint">{AT_MOST}: take one out to choose another.</p>}
    </fieldset>
  );
}

/**
 * "This is a milestone" (spec §5), with the spec's help beside it. `blocked` says why it can't be ticked (it is then
 * disabled, and the reason is read with it).
 */
export function MilestoneField({ checked, onChange, blocked = null }: { checked: boolean; onChange: (on: boolean) => void; blocked?: string | null }) {
  const id = useId();
  return (
    <div>
      <label className="check">
        <input type="checkbox" checked={checked} disabled={blocked !== null && !checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={`${id}-help`} />{' '}
        {MILESTONE_BOX_LABEL}
      </label>
      <p id={`${id}-help`} className="hint">
        {MILESTONE_BOX_HELP}
        {blocked !== null && !checked ? ` ${blocked}` : ''}
      </p>
    </div>
  );
}

/** Shown in place of the planned start while the milestone box is ticked. */
export function NoStartForMilestone() {
  return <p className="meta">Planned start: none. {MILESTONE_NO_START_HINT}</p>;
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * A person to choose, or an email to invite. `keepLabel` set means choosing nobody is allowed ("keep the current assignee").
 * With `projectId`, a typed address outside the organisation shows the invite form's notice (spec 5.2).
 */
function PersonField({ label, people, value, email, onChange, onEmail, keepLabel, projectId }: {
  label: string; people: Person[]; value: string; email: string; onChange: (v: string) => void; onEmail: (v: string) => void; keepLabel?: string; projectId?: string;
}) {
  return (
    <>
      <label>
        {label}
        <select required={keepLabel === undefined} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{keepLabel ?? 'Choose a person'}</option>
          {people.map((p) => (
            <option key={p.userId} value={p.userId}>{personLabel(p)} ({p.email})</option>
          ))}
          <option value={INVITE}>Invite by email…</option>
        </select>
      </label>
      {value === INVITE && (
        <label>
          Their work email
          <input type="email" required value={email} onChange={(e) => onEmail(e.target.value)} />
        </label>
      )}
      {value === INVITE && <OutsideAddressNotice projectId={projectId} email={email} />}
    </>
  );
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Propose a change to a task's wording, assignee or due date. */
export function AmendForm({ task, people, tasks, initial, projectId, hoursPerDay, hasOpenSubtasks = false, onSubmit, onCancel }: {
  hoursPerDay: number;
  /** The task has subtasks not cancelled: it can't be made a milestone. */
  hasOpenSubtasks?: boolean;
  task: WorkTask; people: Person[]; initial?: Record<string, unknown>; onSubmit: Submit; onCancel: () => void;
  /** The task's project, for the outside-address notice of "Invite by email". */
  projectId?: string;
  /** The project's tasks, for "Starts after"; without them the links are left as they are. */
  tasks?: readonly PickerTask[];
}) {
  const [title, setTitle] = useState(str(initial?.title) || task.title);
  const { description: current, failed } = useTaskDescription(task.id, task.description);
  const [typed, setTyped] = useState<string | null>(null);
  const proposed = initial && 'description' in initial ? str(initial.description) : undefined;
  const description = amendDescription({ current, proposed, typed });
  const [assignee, setAssignee] = useState(str(initial?.inviteEmail) ? INVITE : str(initial?.assigneeId));
  const [email, setEmail] = useState(str(initial?.inviteEmail));
  const [dueOn, setDueOn] = useState(str(initial?.dueOn) || task.dueOn);
  // The planned start and links in force (11a.4); a revision starts from what it proposed. Only a change is sent.
  const startNow = task.plannedStart ?? '';
  const [plannedStart, setPlannedStart] = useState(initial && 'plannedStart' in initial ? str(initial.plannedStart) : startNow);
  const linksNow = (task.startsAfter ?? []).flatMap((l) => (l.id ? [l.id] : []));
  const [links, setLinks] = useState<string[]>(Array.isArray(initial?.startsAfter) ? (initial.startsAfter as string[]) : linksNow);
  const knowsEstimate = task.effortHours !== undefined;
  const [estimate, setEstimate] = useState(initial && 'effortHours' in initial ? estimateText(initial.effortHours as number | null) : estimateText(task.effortHours));
  const [reason, setReason] = useState(str(initial?.reason));
  // A shared copy's dates are the parent's (or its own dates): its planned start is not changed here.
  const knowsStart = task.plannedStart !== undefined && !task.sharedItemId;
  // The milestone mark (D159): offered on a top-level task whose mark is known; a revision starts from what it proposed.
  const knowsMilestone = task.isMilestone !== undefined && task.depth === 0;
  const milestoneNow = task.isMilestone === true;
  const [milestone, setMilestone] = useState(initial && typeof initial.milestone === 'boolean' ? initial.milestone : milestoneNow);
  const blocked = milestoneBoxBlocked({ ...task, hasOpenSubtasks });
  // A copy of a repeating task can't start after other tasks (spec §8): its links are not offered.
  const picks = tasks !== undefined && task.startsAfter !== undefined && !task.series;
  return (
    <Form
      label={`Propose a change to ${task.title}`}
      action="Propose change"
      onCancel={onCancel}
      onSubmit={async () => {
        const mine = readEstimateBox(estimate, hoursPerDay);
        if (mine.error) return false;
        return onSubmit({
          ...(title.trim() !== task.title ? { title } : {}),
          ...(description.send !== undefined ? { description: description.send } : {}),
          ...(assignee ? who(assignee, email) : {}),
          ...(dueOn !== task.dueOn ? { dueOn } : {}),
          // A milestone has no planned start: ticking the box removes the one there is.
          ...(knowsStart && milestone && startNow !== '' ? { plannedStart: null } : {}),
          ...(knowsStart && !milestone && plannedStart !== startNow ? { plannedStart: plannedStart || null } : {}),
          ...(knowsMilestone && milestone !== milestoneNow ? { milestone } : {}),
          ...(picks && !sameList(links, linksNow) ? { startsAfter: links } : {}),
          ...(knowsEstimate && mine.hours !== (task.effortHours ?? null) ? { effortHours: mine.hours } : {}),
          reason,
        });
      }}
    >
      <label>Wording <input required value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      {description.known && <DescriptionField value={description.value} onChange={setTyped} hint="Clear it to remove the task's description." />}
      <StatusRegion>{!description.known && <p className="meta">{failed ? 'The description could not be read, so it stays as it is.' : 'Reading the description'}</p>}</StatusRegion>
      <PersonField label="Assignee" people={people} value={assignee} email={email} onChange={setAssignee} onEmail={setEmail} keepLabel={`Keep ${task.assignee.displayName}`} projectId={projectId} />
      {knowsMilestone && <MilestoneField checked={milestone} onChange={setMilestone} blocked={blocked} />}
      {knowsStart && !milestone && <PlannedStartField value={plannedStart} onChange={setPlannedStart} dueOn={dueOn} changed={plannedStart !== startNow} />}
      {knowsStart && milestone && <NoStartForMilestone />}
      <DateField label="Due date" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      {dueOn !== task.dueOn && <PastWarning day={dueOn} />}
      {dueOn !== task.dueOn && <NonWorkingDayNote date={dueOn} />}
      {picks && <StartsAfterField tasks={tasks} selfId={task.id} chosen={links} onChange={setLinks} />}
      {knowsEstimate && <EstimateField value={estimate} onChange={setEstimate} hoursPerDay={hoursPerDay} hint="In hours or days, such as 6 h or 1.5 d. Clear it to remove the estimate." />}
      <label>Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    </Form>
  );
}

/** Propose a new subtask under a task. */
export function AddSubtaskForm({ task, people, initial, projectId, hoursPerDay, onSubmit, onCancel }: { hoursPerDay: number; task: WorkTask; people: Person[]; initial?: Record<string, unknown>; projectId?: string; onSubmit: Submit; onCancel: () => void }) {
  const add = obj(initial?.addSubtask);
  const [title, setTitle] = useState(str(add.title));
  const [description, setDescription] = useState(str(add.description));
  const [assignee, setAssignee] = useState(str(add.inviteEmail) ? INVITE : str(add.assigneeId));
  const [email, setEmail] = useState(str(add.inviteEmail));
  const [dueOn, setDueOn] = useState(str(add.dueOn) || task.dueOn);
  const [estimate, setEstimate] = useState(estimateText(typeof add.effortHours === 'number' ? add.effortHours : null));
  const [reason, setReason] = useState(str(initial?.reason));
  return (
    <Form
      label="Propose a subtask"
      action="Propose subtask"
      onCancel={onCancel}
      onSubmit={async () => {
        const mine = readEstimateBox(estimate, hoursPerDay);
        if (mine.error) return false;
        return onSubmit({ addSubtask: { title, ...(description.trim() ? { description } : {}), ...who(assignee, email), dueOn, ...(mine.hours !== null ? { effortHours: mine.hours } : {}) }, reason });
      }}
    >
      <label>Wording <input required value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <DescriptionField value={description} onChange={setDescription} />
      <PersonField label="Assignee" people={people} value={assignee} email={email} onChange={setAssignee} onEmail={setEmail} projectId={projectId} />
      <DateField label="Due date" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      <PastWarning day={dueOn} />
      <NonWorkingDayNote date={dueOn} />
      <EstimateField value={estimate} onChange={setEstimate} hoursPerDay={hoursPerDay} />
      <label>Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    </Form>
  );
}

/** Every unfinished subtask below a task, at any depth, in the list's order. */
export function unfinishedBelow(tasks: WorkTask[], taskId: string): WorkTask[] {
  const out: WorkTask[] = [];
  const walk = (id: string) => {
    for (const t of tasks) {
      if (t.parentId !== id) continue;
      if (!FINISHED.includes(t.status)) out.push(t);
      walk(t.id);
    }
  };
  walk(taskId);
  return out;
}

/** Propose cancelling a task; every unfinished subtask needs a choice. */
export function CancelForm({ task, tasks, initial, onSubmit, onCancel }: { task: WorkTask; tasks: WorkTask[]; initial?: Record<string, unknown>; onSubmit: Submit; onCancel: () => void }) {
  const below = unfinishedBelow(tasks, task.id);
  const was = obj(initial?.subtasks);
  const [reason, setReason] = useState(str(initial?.reason));
  const [choice, setChoice] = useState<Record<string, string>>(Object.fromEntries(below.map((t) => [t.id, str(was[t.id])])));
  return (
    <Form label={`Propose cancelling ${task.title}`} action="Propose cancellation" onCancel={onCancel} onSubmit={() => onSubmit({ reason, subtasks: choice })}>
      <label>Reason <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {below.length > 0 && (
        <fieldset className="subtask-row">
          <legend>What happens to the unfinished subtasks?</legend>
          {below.map((t) => (
            <label key={t.id}>
              {t.title}
              <select required value={choice[t.id] ?? ''} onChange={(e) => setChoice({ ...choice, [t.id]: e.target.value })}>
                <option value="">Choose</option>
                <option value="cancel">Cancel it too</option>
                <option value="keep">Keep it open</option>
              </select>
            </label>
          ))}
        </fieldset>
      )}
    </Form>
  );
}

/** Propose a follow-up task for a Cancelled one (a people's proposal; an Owner or Sponsor authorises it later). */
export function FollowUpForm({ task, onSubmit, onCancel }: { task: WorkTask; onSubmit: Submit; onCancel: () => void }) {
  const [text, setText] = useState('');
  const [description, setDescription] = useState('');
  const [owner, setOwner] = useState('');
  const [due, setDue] = useState('');
  return (
    <Form
      label={`Propose a follow-up to ${task.title}`}
      action="Propose follow-up"
      consequence="It becomes a people's proposal; an Owner or Sponsor can authorise it from the Proposals tab."
      onCancel={onCancel} onSubmit={() => onSubmit({ text, ...(description.trim() ? { description } : {}), ...(owner ? { owner } : {}), ...(due ? { due } : {}) })}>
      <label>What should follow <textarea required rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <DescriptionField value={description} onChange={setDescription} />
      <label>Who (optional) <input maxLength={200} value={owner} onChange={(e) => setOwner(e.target.value)} /></label>
      <label>By when (optional) <input maxLength={200} value={due} onChange={(e) => setDue(e.target.value)} /></label>
    </Form>
  );
}

type Ref = { kind: 'task' | 'question' | 'risk'; id: string };
const key = (r: Ref) => `${r.kind}:${r.id}`;

/** The open work that a decision change should send back for review. */
function AffectedPicker({ work, value, onChange }: { work: WorkContext; value: Ref[]; onChange: (v: Ref[]) => void }) {
  const options: Array<Ref & { text: string; group: string }> = [
    ...work.tasks.filter((t) => !FINISHED.includes(t.status)).map((t) => ({ kind: 'task' as const, id: t.id, text: t.title, group: 'Task' })),
    ...work.questions.filter((q) => q.status === 'open' || q.status === 'answered').map((q) => ({ kind: 'question' as const, id: q.id, text: q.text, group: 'Question' })),
    ...work.risks.filter((r) => r.status !== 'resolved').map((r) => ({ kind: 'risk' as const, id: r.id, text: r.description, group: 'Risk' })),
  ];
  const chosen = new Set(value.map(key));
  if (options.length === 0) return <p className="meta">There is no open work to send back for review.</p>;
  return (
    <fieldset className="subtask-row">
      <legend>Open work that depends on this decision (it will be flagged for review)</legend>
      {options.map((o) => (
        <label key={key(o)} className="check">
          <input
            type="checkbox"
            checked={chosen.has(key(o))}
            onChange={(e) => onChange(e.target.checked ? [...value, { kind: o.kind, id: o.id }] : value.filter((r) => key(r) !== key(o)))}
          />{' '}
          {o.group}: {o.text}
        </label>
      ))}
    </fieldset>
  );
}

const refs = (v: unknown): Ref[] => (Array.isArray(v) ? (v as Ref[]) : []);

/** Propose replacing an Active decision with a new one. */
export function SupersedeForm({ decision, work, initial, onSubmit, onCancel }: { decision: WorkDecision; work: WorkContext; initial?: Record<string, unknown>; onSubmit: Submit; onCancel: () => void }) {
  const [statement, setStatement] = useState(str(initial?.statement) || decision.statement);
  const [rationale, setRationale] = useState(str(initial?.rationale) || decision.rationale || '');
  const [reason, setReason] = useState(str(initial?.reason));
  const [affected, setAffected] = useState<Ref[]>(refs(initial?.affected));
  return (
    <Form
      label="Propose a replacement decision"
      action="Propose replacement"
      onCancel={onCancel}
      onSubmit={() => onSubmit({ statement, ...(rationale.trim() ? { rationale } : {}), reason, affected })}
    >
      <label>The new decision <textarea required rows={2} maxLength={2000} value={statement} onChange={(e) => setStatement(e.target.value)} /></label>
      <label>Rationale (optional) <textarea rows={2} maxLength={4000} value={rationale} onChange={(e) => setRationale(e.target.value)} /></label>
      <label>Why replace it <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <AffectedPicker work={work} value={affected} onChange={setAffected} />
    </Form>
  );
}

/** Propose withdrawing an Active decision. */
export function WithdrawForm({ decision, work, initial, onSubmit, onCancel }: { decision: WorkDecision; work: WorkContext; initial?: Record<string, unknown>; onSubmit: Submit; onCancel: () => void }) {
  const [reason, setReason] = useState(str(initial?.reason));
  const [affected, setAffected] = useState<Ref[]>(refs(initial?.affected));
  return (
    <Form label={`Propose withdrawing the decision: ${decision.statement}`} action="Propose withdrawal" onCancel={onCancel} onSubmit={() => onSubmit({ reason, affected })}>
      <label>Why withdraw it <input required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <AffectedPicker work={work} value={affected} onChange={setAffected} />
    </Form>
  );
}
