import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, type Project } from '../../api.ts';
import type { ProjectContractView } from '../../contracts.ts';
import { roleLabel } from '../../projects.ts';
import { beforePlanned, inviteRoles, requestStateText, setupHref } from '../../projectSetup.ts';
import type { Act } from '../ProjectAccessPanels.tsx';
import { InviteForm } from '../ProjectPage.tsx';
import { type InvitePrefill, RoleRequests } from '../RoleRequests.tsx';

/** A proposal as the guide shows it: the fields of `GET /projects/:id/proposals` it reads. */
export interface SetupProposal {
  id: string;
  text: string;
  owner: string | null;
  due: string | null;
  reviewStatus: 'pending' | 'approved' | 'rejected';
  importBatchId?: string | null;
  isMilestone?: boolean;
}

const ROLE_WORD = { owner: 'Owner', sponsor: 'Sponsor' } as const;

const holders = (project: Project) => project.memberships.filter((m) => m.state !== 'revoked');
const waitingInvitations = (project: Project) => project.invitations.filter((i) => i.status === 'invited');

/** Who holds a role and who is invited: read-only, shared by steps 2 and 4. */
function PeopleSummary({ project, level = 3 }: { project: Project; level?: 3 | 4 }) {
  const H = level === 4 ? 'h4' : 'h3';
  const held = holders(project);
  const waiting = waitingInvitations(project);
  return (
    <>
      <H className="box-title">Who holds a role now</H>
      <ul className="plain">
        {held.map((m) => (
          <li key={m.id}>{m.displayName}, {roleLabel(m.role)}</li>
        ))}
      </ul>
      <H className="box-title">Invitations waiting</H>
      {waiting.length === 0 ? (
        <p className="meta">None.</p>
      ) : (
        <ul className="plain">
          {waiting.map((i) => (
            <li key={i.id}>{i.email}, {roleLabel(i.role)}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Step 2: invite a Deputy and Members, and ask for (or, as an Administrator, invite) the Owner and Sponsor. */
export function StepResponsibility({ project, act, meId }: { project: Project; act: Act; meId: string }) {
  const roles = inviteRoles(project);
  const [prefill, setPrefill] = useState<InvitePrefill | undefined>(undefined);
  return (
    <>
      <section className="box" aria-label="People">
        <PeopleSummary project={project} />
      </section>
      {roles.length > 0 && (
        <section aria-labelledby="setup-invite-heading" className="box">
          <h3 id="setup-invite-heading" className="box-title">Invite someone</h3>
          <p className="meta">Each invitation is sent when you press Send invitation.</p>
          <InviteForm project={project} roles={roles} act={act} prefill={prefill} />
        </section>
      )}
      <RoleRequests project={project} act={act} meId={meId} level={3} onInvite={roles.length > 0 ? (p) => setPrefill({ ...p }) : undefined} />
      <p className="meta">You can continue with nothing done here; the last step says what is still missing.</p>
    </>
  );
}

const STEP3_EXPLAINED = 'These become proposals. Nothing is a task until the Owner or a Sponsor authorises it, and that can happen only once the project is Planned or Active.';

/** Step 3: each commitment is filed as a proposal when it is added. */
export function StepCommitments({ project, act, proposals, onProposed }: { project: Project; act: Act; proposals: SetupProposal[]; onProposed: () => void }) {
  const [text, setText] = useState('');
  const [owner, setOwner] = useState('');
  const [due, setDue] = useState('');
  const [milestone, setMilestone] = useState(false);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const [added, setAdded] = useState(0);
  useEffect(() => {
    if (added > 0) listHeading.current?.focus();
  }, [added]);
  // People with a role or an invitation, offered as a list; anything else may be typed.
  const people = [...new Set([...holders(project).map((m) => m.displayName), ...waitingInvitations(project).map((i) => i.email)])];

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = { kind: 'action', text, owner, due, ...(milestone ? { isMilestone: true } : {}) };
    if (await act(() => api.post(`/projects/${project.id}/proposals`, body), 'Proposed. The Owner or a Sponsor reviews it.')) {
      setText('');
      setOwner('');
      setDue('');
      setMilestone(false);
      onProposed();
      setAdded((n) => n + 1);
    }
  }

  return (
    <>
      <p>{STEP3_EXPLAINED}</p>
      <form className="stack box" onSubmit={submit} aria-label="Add a commitment">
        <label>
          What
          <textarea required rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="grid-2">
          <label>
            Who (optional)
            <input list="setup-people" maxLength={200} value={owner} onChange={(e) => setOwner(e.target.value)} />
          </label>
          <datalist id="setup-people">
            {people.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <label>
            By when (optional)
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={milestone} onChange={(e) => setMilestone(e.target.checked)} /> This is a milestone
        </label>
        <button className="primary">Add</button>
      </form>
      <h3 ref={listHeading} tabIndex={-1} className="box-title">Proposals waiting</h3>
      <ProposalList proposals={proposals} />
      <p className="meta">
        For estimates, dependencies and repeating tasks, use the <a href={`#/projects/${project.id}/proposals`}>Proposals tab</a>.
      </p>
    </>
  );
}

function ProposalList({ proposals }: { proposals: SetupProposal[] }) {
  if (proposals.length === 0) return <p className="meta">None yet.</p>;
  return (
    <ul className="plain">
      {proposals.map((p) => (
        <li key={p.id}>
          {p.isMilestone && <span className="meta"><span aria-hidden="true">◆ </span>Milestone: </span>}
          <strong>{p.text}</strong>
          {p.owner && <span className="meta"> · {p.owner}</span>}
          {p.due && <span className="meta"> · by {p.due}</span>}
        </li>
      ))}
    </ul>
  );
}

/** The contract line of the facts: nothing when the register is Off or cannot be read by this person. */
function contractText(v: ProjectContractView | null): string | null {
  if (!v) return null;
  if (!v.required) return 'Not required';
  if (v.section) return `${v.section.contract.number} ${v.section.contract.title}`;
  if (v.request) return `Link requested: ${v.request.reference}`;
  return 'Not linked yet';
}

/** Step 4: what the project has, what is waiting and what is still missing before it can be Planned. */
export function StepReview({ project, proposals }: { project: Project; proposals: SetupProposal[] }) {
  const [contract, setContract] = useState<ProjectContractView | null>(null);
  useEffect(() => {
    let stale = false;
    api.get<ProjectContractView>(`/projects/${project.id}/contract`).then((v) => !stale && setContract(v), () => !stale && setContract(null));
    return () => {
      stale = true;
    };
  }, [project.id]);
  const firstStage = project.stage?.stage ?? project.stages.find((s) => s.status === 'active')?.name;
  const requests = project.roleRequests ?? [];
  const checklist = beforePlanned(project.memberships, project.invitations);
  const contractLine = contractText(contract);
  return (
    <>
      <section aria-labelledby="setup-facts-heading" className="box">
        <h3 id="setup-facts-heading" className="box-title">The project</h3>
        <dl className="facts">
          <dt>Name</dt>
          <dd>{project.name}</dd>
          <dt>Purpose</dt>
          <dd>{project.purpose}</dd>
          <dt>Owning department</dt>
          <dd>{project.owningDepartment.name}</dd>
          {project.contributingDepartments.length > 0 && (
            <>
              <dt>Contributing departments</dt>
              <dd>{project.contributingDepartments.map((d) => d.name).join(', ')}</dd>
            </>
          )}
          <dt>Type of project</dt>
          <dd>{project.stageTemplate?.name ?? 'None'}{firstStage ? `, starting in ${firstStage}` : ''}</dd>
          <dt>Planned end</dt>
          <dd>{project.plannedEnd ?? 'Not set'}</dd>
          {contractLine && (
            <>
              <dt>Contract</dt>
              <dd>{contractLine}</dd>
            </>
          )}
        </dl>
        <p><a href={`#/projects/${project.id}`}>Edit details on the Overview</a></p>
      </section>
      <section aria-labelledby="setup-people-heading" className="box">
        <h3 id="setup-people-heading" className="box-title">People</h3>
        <PeopleSummary project={project} level={4} />
        {requests.length > 0 && (
          <>
            <h4 className="box-title">Requests for an Owner or Sponsor</h4>
            <ul className="plain">
              {requests.map((r) => (
                <li key={r.id}>
                  <strong>{ROLE_WORD[r.role]}</strong>: {requestStateText(r.role, r.state)}
                </li>
              ))}
            </ul>
          </>
        )}
        <p><a href={setupHref(project.id, 2)}>Change who is invited or asked for</a></p>
      </section>
      <section aria-labelledby="setup-proposals-heading" className="box">
        <h3 id="setup-proposals-heading" className="box-title">Proposals waiting</h3>
        <ProposalList proposals={proposals} />
        <p><a href={setupHref(project.id, 3)}>Add commitments</a></p>
      </section>
      <section aria-labelledby="setup-planned-heading" className="box">
        <h3 id="setup-planned-heading" className="box-title">Before this project can be Planned</h3>
        <ul className="plain">
          {checklist.map((c) => (
            <li key={c.label}>
              <strong>{c.done ? 'Done' : 'Not yet'}:</strong> {c.label}{c.note ? ` (${c.note})` : ''}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
