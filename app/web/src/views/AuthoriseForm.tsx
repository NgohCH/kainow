import { type FormEvent, useState } from 'react';
import type { DueReading } from '../api.ts';
import { INVITE, type ProposedSubtask } from '../authoriseMany.ts';
import { NonWorkingDayNote } from './ProjectCalendar.tsx';
import { MilestoneField, NoStartForMilestone, PlannedStartField, StartsAfterField } from './ChangeForms.tsx';
import { EstimateField } from './EstimateField.tsx';
import { estimateText, readEstimateBox } from '../estimate.ts';
import { type PickerTask, shownChoices } from '../ui/startsAfterPicker.ts';
import { SEVERITY_LABEL, type Severity, defaultDueOn, likelyAssignee, splitNames } from '../records.ts';
import { personLabel } from '../person.ts';
import { REPEATING_LIMITS } from '../series.ts';
import { OutsideAddressNotice } from '../ui/OutsideInviteNotice.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';

export interface Person {
  userId: string;
  displayName: string;
  email: string;
  outside?: boolean;
  outsideDomain?: string | null;
}

type Kind = 'action' | 'decision' | 'question' | 'risk';

/**
 * A person picker with "Invite by email" for tasks. Returns the body fields for that person. With `projectId`, a typed
 * address outside the organisation shows the invite form's notice (spec 5.2), decided the same way.
 */
export function Assignee({
  label,
  people,
  value,
  onChange,
  email,
  onEmail,
  projectId,
}: {
  label: string;
  people: Person[];
  value: string;
  onChange: (v: string) => void;
  email: string;
  onEmail: (v: string) => void;
  projectId?: string;
}) {
  return (
    <>
      <label>
        {label}
        <select required value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Choose a person</option>
          {people.map((p) => (
            <option key={p.userId} value={p.userId}>
              {personLabel(p)} ({p.email})
            </option>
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

/** An action's optional longer text. */
export function DescriptionField({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <label>
      Description (optional, up to 4,000 characters)
      {hint && <span className="hint">{hint}</span>}
      <textarea rows={4} maxLength={4000} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export { INVITE };
export const who = (value: string, email: string) => (value === INVITE ? { inviteEmail: email } : { assigneeId: value });

/**
 * Authorising turns a proposal into its record. For an action: one accountable person and a due date, and
 * when several people are named, optional subtasks for the others. For a question: the requester. For a
 * risk: severity and an optional responsible person.
 */
export function AuthoriseForm({
  kind,
  text,
  owner,
  due,
  people,
  meId,
  description: proposed = null,
  copiedSubtasks = [],
  plannedStart: proposedStart = null,
  startsAfter: proposedLinks = [],
  effortHours: proposedHours = null,
  isMilestone: proposedMilestone = false,
  offerMilestone = false,
  hoursPerDay,
  tasks,
  projectId,
  repeats = null,
  onSubmit,
  onCancel,
}: {
  kind: Kind;
  text: string;
  owner: string | null;
  due: DueReading | null;
  people: Person[];
  meId: string;
  /** The description a person gave with their proposal; the AI gives none. */
  description?: string | null;
  /** Subtasks carried over with a copied action (D140); each still needs its assignee and due date. */
  copiedSubtasks?: ProposedSubtask[];
  /** The proposer's planned start and the tasks it starts after (ids), as proposed (11a.4). */
  plannedStart?: string | null;
  startsAfter?: string[];
  /** The proposer's estimate in hours (D160), and the hours in a working day for showing it in days. */
  effortHours?: number | null;
  /** Proposed as a milestone (D159): the tick box starts ticked, so authorising keeps the mark unless it is unticked. */
  isMilestone?: boolean;
  /** Offer "This is a milestone" (a person's own proposal, spec §5); an AI proposal is authorised as an ordinary task. */
  offerMilestone?: boolean;
  /** The organisation's hours in a working day (C129), for writing estimates in days. */
  hoursPerDay: number;
  /** The project's tasks, for "Starts after"; without them the proposed links are kept as they are. */
  tasks?: readonly PickerTask[];
  /** The proposal's project, for the outside-address notice of "Invite by email". */
  projectId?: string;
  /** A repeating proposal (D163): its rule in words. Its planned start, starts-after and subtasks are then disabled. */
  repeats?: string | null;
  onSubmit: (body: Record<string, unknown>) => Promise<boolean>;
  onCancel: () => void;
}) {
  const names = splitNames(owner);
  const [lead, setLead] = useState(likelyAssignee(names[0] ?? null, people) ?? '');
  const [leadEmail, setLeadEmail] = useState('');
  const [dueOn, setDueOn] = useState((due && defaultDueOn(due)) ?? '');
  const [split, setSplit] = useState(names.length > 1);
  const [subs, setSubs] = useState([
    ...names.slice(1).map((n) => ({ name: n, copied: false, on: true, title: `${text} (${n})`, description: null as string | null, assignee: likelyAssignee(n, people) ?? '', email: '', dueOn: (due && defaultDueOn(due)) ?? '', estimate: '' })),
    ...copiedSubtasks.map((s) => ({ name: '', copied: true, on: true, title: s.title, description: s.description, assignee: '', email: '', dueOn: s.due ?? '', estimate: estimateText(s.effortHours) })),
  ]);
  const [requester, setRequester] = useState(meId);
  const [severity, setSeverity] = useState<Severity | ''>('');
  const [responsible, setResponsible] = useState('');
  const [description, setDescription] = useState(proposed ?? '');
  const [rationale, setRationale] = useState('');
  const [plannedStart, setPlannedStart] = useState(proposedStart ?? '');
  // Only the proposed links the picker shows are chosen: the count and the boxes agree, and nothing unseen is sent.
  const [links, setLinks] = useState<string[]>(() => (tasks ? shownChoices(proposedLinks, tasks, null) : proposedLinks));
  const [estimate, setEstimate] = useState(estimateText(proposedHours));
  const [ticked, setMilestone] = useState(proposedMilestone);
  const milestone = offerMilestone && ticked;
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    let body: Record<string, unknown> = {};
    if (kind === 'action') {
      const mine = readEstimateBox(estimate, hoursPerDay);
      const theirs = repeats || milestone ? [] : subs.filter((s) => (s.copied ? s.on : split)).map((s) => readEstimateBox(s.estimate, hoursPerDay));
      // The problem is already written next to the box.
      if (mine.error || theirs.some((r) => r.error)) return;
      body = {
        ...who(lead, leadEmail),
        dueOn,
        plannedStart: repeats || milestone ? null : plannedStart || null,
        // Always sent for a one-off action, so the proposal's mark is kept or taken off as the box shows.
        ...(repeats || !offerMilestone ? {} : { isMilestone: milestone }),
        ...(tasks ? { startsAfter: repeats ? [] : links } : {}),
        // Left out when it is as proposed; sent blank, it removes the proposer's.
        ...(description.trim() !== (proposed ?? '') ? { description } : {}),
        // Sent when it differs from the proposal's; null removes the proposer's.
        ...(mine.hours !== proposedHours ? { effortHours: mine.hours } : {}),
        subtasks: repeats || milestone ? [] : subs.filter((s) => (s.copied ? s.on : split)).map((s, i) => ({ title: s.title, ...(theirs[i].hours === null ? {} : { effortHours: theirs[i].hours }), ...(s.description === null ? {} : { description: s.description }), ...who(s.assignee, s.email), dueOn: s.dueOn })),
      };
    } else if (kind === 'question') body = { requesterId: requester };
    else if (kind === 'risk') body = { severity, responsibleId: responsible || null };
    else body = { rationale };
    setBusy(true);
    try {
      await onSubmit(body);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box className="authorise-form"><form className="stack" onSubmit={submit} aria-label="Authorise this proposal">
      <p className="form-box-title">Authorise this proposal</p>
      <p className="meta">Authorising makes it a record on the Work tab. Where the project needs more than one approval, it waits for the others first.</p>
      {kind === 'action' && (
        <>
          {owner && <p className="meta">The notes name: {owner}</p>}
          <Assignee label="Accountable person" people={people} value={lead} onChange={setLead} email={leadEmail} onEmail={setLeadEmail} projectId={projectId} />
          {repeats && (
            <p id="authorise-repeats" className="meta">
              Repeats {repeats}. The due date is the first copy&apos;s. {REPEATING_LIMITS}
            </p>
          )}
          {!repeats && offerMilestone && <MilestoneField checked={milestone} onChange={setMilestone} />}
          {milestone && !repeats ? (
            <NoStartForMilestone />
          ) : (
            <fieldset className="plain-fieldset" disabled={!!repeats} aria-describedby={repeats ? 'authorise-repeats' : undefined}>
              <PlannedStartField value={repeats ? '' : plannedStart} onChange={setPlannedStart} dueOn={dueOn} warnPast={false} />
            </fieldset>
          )}
          <label>
            {repeats ? 'First due date' : 'Due date'}
            <input type="date" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </label>
          <NonWorkingDayNote date={dueOn} />
          {tasks && (
            <fieldset className="plain-fieldset" disabled={!!repeats} aria-describedby={repeats ? 'authorise-repeats' : undefined}>
              <StartsAfterField tasks={tasks} selfId={null} chosen={repeats ? [] : links} onChange={setLinks} />
            </fieldset>
          )}
          <EstimateField value={estimate} onChange={setEstimate} hoursPerDay={hoursPerDay} />
          <DescriptionField value={description} onChange={setDescription} hint={proposed ? "It is optional. Clear it to remove the proposer's description." : 'It is optional.'} />
          {!repeats && milestone && subs.length > 0 && <p className="meta">A milestone has no subtasks, so the subtasks named are not created while it is ticked.</p>}
          {!repeats && !milestone && names.length > 1 && (
            <label className="check">
              <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} /> Split into subtasks for the other people named
            </label>
          )}
          {!repeats && !milestone && subs.map((s, i) =>
            !s.copied && !split ? null : s.copied && !s.on ? (
              <label key={i} className="check">
                <input type="checkbox" checked={false} onChange={() => setSubs(subs.map((x, j) => (j === i ? { ...x, on: true } : x)))} /> Create the subtask “{s.title}”
              </label>
            ) : (
              <fieldset key={i} className="subtask-row">
                <legend>{s.copied ? 'Copied subtask' : `Subtask for ${s.name}`}</legend>
                {s.copied && (
                  <label className="check">
                    <input type="checkbox" checked onChange={() => setSubs(subs.map((x, j) => (j === i ? { ...x, on: false } : x)))} /> Create this subtask
                  </label>
                )}
                <label>
                  Wording
                  <input required value={s.title} onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                </label>
                {s.copied && <DescriptionField value={s.description ?? ''} onChange={(d) => setSubs(subs.map((x, j) => (j === i ? { ...x, description: d } : x)))} />}
                <Assignee
                  label="Assignee"
                  projectId={projectId}
                  people={people}
                  value={s.assignee}
                  onChange={(v) => setSubs(subs.map((x, j) => (j === i ? { ...x, assignee: v } : x)))}
                  email={s.email}
                  onEmail={(v) => setSubs(subs.map((x, j) => (j === i ? { ...x, email: v } : x)))}
                />
                <label>
                  Due date
                  <input type="date" required value={s.dueOn} onChange={(e) => setSubs(subs.map((x, j) => (j === i ? { ...x, dueOn: e.target.value } : x)))} />
                </label>
                <NonWorkingDayNote date={s.dueOn} />
                <EstimateField value={s.estimate} onChange={(v) => setSubs(subs.map((x, j) => (j === i ? { ...x, estimate: v } : x)))} hoursPerDay={hoursPerDay} />
              </fieldset>
            ),
          )}
        </>
      )}
      {kind === 'question' && (
        <label>
          Requester (who needs the answer)
          <select value={requester} onChange={(e) => setRequester(e.target.value)}>
            {people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {personLabel(p)}
              </option>
            ))}
          </select>
        </label>
      )}
      {kind === 'risk' && (
        <>
          <label>
            Severity
            <select required value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
              <option value="">Choose a severity</option>
              {(Object.keys(SEVERITY_LABEL) as Severity[]).map((s) => (
                <option key={s} value={s}>
                  {SEVERITY_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Risk Responsible Person (optional)
            <select value={responsible} onChange={(e) => setResponsible(e.target.value)}>
              <option value="">Not yet</option>
              {people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {kind === 'decision' && (
        <label>
          Rationale (optional)
          <textarea rows={2} maxLength={4000} value={rationale} onChange={(e) => setRationale(e.target.value)} />
        </label>
      )}
      <div className="decision">
        <Button type="submit" variant="main" disabled={busy}>
          Authorise
        </Button>
        <Button type="button" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form></Box>
  );
}
