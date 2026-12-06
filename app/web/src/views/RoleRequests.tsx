import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, type Project, type RoleRequestView } from '../api.ts';
import { formatWhen } from '../format.ts';
import { canManage, type ProjectRole } from '../projects.ts';
import { ROLE_BOTH, ROLE_EXPLAINED, askableRoles, requestStateText } from '../projectSetup.ts';
import type { Act } from './ProjectAccessPanels.tsx';

export type InvitePrefill = { email: string; displayName: string; role: ProjectRole };

const ROLE_WORD = { owner: 'Owner', sponsor: 'Sponsor' } as const;

/**
 * Owner and Sponsor explained, the open requests for either, and (for a PM or Deputy who cannot invite them) the ask form.
 * `level` 3 puts it under a page's own h2 (the setup guide's step heading); its inner headings follow one level down.
 */
export function RoleRequests({ project, act, onInvite, meId, level = 2 }: { project: Project; act: Act; onInvite?: (p: InvitePrefill) => void; meId?: string; level?: 2 | 3 }) {
  const H = level === 3 ? 'h3' : 'h2';
  const Sub = level === 3 ? 'h4' : 'h3';
  const requests = project.roleRequests ?? [];
  const isPm = project.myRoles.includes('pm');
  const list = useRef<HTMLUListElement>(null);
  // Set when a request is raised: the count then. The project reloads afterwards, so focus waits for the new request to arrive.
  const raisedAt = useRef<number | null>(null);
  useEffect(() => {
    if (raisedAt.current === null || requests.length <= raisedAt.current) return;
    raisedAt.current = null;
    (list.current?.lastElementChild as HTMLElement | null)?.focus();
  }, [requests.length]);
  return (
    <section aria-labelledby="owner-sponsor-heading" className="box">
      <H id="owner-sponsor-heading" className="box-title">Owner and Sponsor</H>
      <ul className="plain stack">
        {ROLE_EXPLAINED.map((e) => (
          <li key={e.role}>
            <strong>{e.word}</strong> {e.text}
          </li>
        ))}
      </ul>
      <p className="meta">{ROLE_BOTH}</p>
      {requests.length > 0 && (
        <>
          <Sub className="box-title">Requests for an Owner or Sponsor</Sub>
          <ul ref={list} className="plain stack">
            {requests.map((r) => (
              <RequestItem
                key={r.id}
                r={r}
                act={act}
                canInvite={!!onInvite && canManage(r.role, project.myRoles, project.isAdmin, project.status, 'invitation')}
                canWithdraw={isPm || (!!meId && r.requestedBy.id === meId)}
                onInvite={onInvite}
              />
            ))}
          </ul>
        </>
      )}
      <AskForRole project={project} act={act} level={level} onRaised={() => { raisedAt.current = requests.length; }} />
    </section>
  );
}

function RequestItem({ r, act, canInvite, canWithdraw, onInvite }: { r: RoleRequestView; act: Act; canInvite: boolean; canWithdraw: boolean; onInvite?: (p: InvitePrefill) => void }) {
  const who = [r.suggestedName, r.suggestedEmail].filter(Boolean).join(', ');
  return (
    <li className="stack" tabIndex={-1}>
      <p>
        <strong>{ROLE_WORD[r.role]}</strong> requested by {r.requestedBy.displayName}, {formatWhen(r.createdAt)}. {requestStateText(r.role, r.state)}.
      </p>
      {who && <p className="meta">Suggested: {who}</p>}
      {r.note && <p className="meta">Note: {r.note}</p>}
      <div className="row">
        {canInvite && r.state === 'waiting' && onInvite && (
          <button type="button" className="primary" onClick={() => onInvite({ email: r.suggestedEmail ?? '', displayName: r.suggestedName ?? '', role: r.role })}>
            Invite them<span className="visually-hidden"> as {ROLE_WORD[r.role]}</span>
          </button>
        )}
        {canWithdraw && (
          <button type="button" aria-label={`Withdraw the request for ${ROLE_WORD[r.role]}`} onClick={() => void act(() => api.post(`/role-requests/${r.id}/withdraw`, {}), 'Request withdrawn.')}>
            Withdraw
          </button>
        )}
      </div>
    </li>
  );
}

/** The form a Project Manager or Deputy uses to ask the Administrators (or the Owner) for an Owner or Sponsor. Nothing when they cannot. */
export function AskForRole({ project, act, onRaised, level = 2 }: { project: Project; act: Act; onRaised?: () => void; level?: 2 | 3 }) {
  const Sub = level === 3 ? 'h4' : 'h3';
  const hasOwner =
    project.memberships.some((m) => m.role === 'owner' && ['active', 'scheduled', 'on_hold'].includes(m.state)) ||
    project.invitations.some((i) => i.role === 'owner' && i.status === 'invited' && Date.parse(i.expiresAt) > Date.now());
  const requested = (project.roleRequests ?? []).filter((q) => q.state === 'waiting' || q.state === 'invited').map((q) => q.role);
  const roles = askableRoles({ roles: project.myRoles, isAdmin: project.isAdmin, status: project.status, isSubProject: !!project.parent, hasOwner, requested });
  const [role, setRole] = useState<'owner' | 'sponsor'>(roles[0] ?? 'owner');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  if (roles.length === 0) return null;
  const chosen = roles.includes(role) ? role : roles[0];
  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await act(
      () => api.post(`/projects/${project.id}/role-requests`, { role: chosen, suggestedName: name || undefined, suggestedEmail: email || undefined, note: note || undefined }),
      `Your request for ${ROLE_WORD[chosen]} is waiting.`,
    );
    if (ok) {
      setName('');
      setEmail('');
      setNote('');
      onRaised?.();
    }
  }
  return (
    <form className="stack" onSubmit={submit} aria-label="Ask for an Owner or Sponsor">
      <Sub className="box-title">Ask for an Owner or Sponsor</Sub>
      <div className="grid-2">
        <label>
          Role
          <select value={chosen} onChange={(e) => setRole(e.target.value as 'owner' | 'sponsor')}>
            {roles.map((r) => (
              <option key={r} value={r}>{ROLE_WORD[r]}</option>
            ))}
          </select>
        </label>
        <label>
          Suggested person's name (optional)
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Their work email (optional)
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          Note (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      <button className="primary">Ask for {ROLE_WORD[chosen]}</button>
    </form>
  );
}
