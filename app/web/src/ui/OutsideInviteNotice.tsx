import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { OUTSIDE_INVITE_NOTICE, OUTSIDE_NOT_ALLOWED, askableAddress, outsideInviteNotice, type AddressCheck } from '../person.ts';
import { Notice } from './Notice.tsx';

/**
 * Whether a typed address is outside the organisation (spec 5.2), asked of the server once it looks like an address,
 * for the project's invite form and every "Invite by email" task picker. Null while there is nothing to say: no
 * project, not yet an address, no answer (the send is checked again by the server; without an answer the form simply
 * says nothing extra).
 */
export function useAddressCheck(projectId: string | undefined, email: string): AddressCheck | null {
  const [check, setCheck] = useState<({ email: string; projectId: string } & AddressCheck) | null>(null);
  const typed = email.trim().toLowerCase();
  useEffect(() => {
    if (!projectId || !askableAddress(typed)) {
      setCheck(null);
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      api.post<AddressCheck>(`/projects/${projectId}/invitations/check`, { email: typed }).then(
        (r) => !stale && setCheck({ email: typed, projectId, ...r }),
        () => !stale && setCheck(null),
      );
    }, 400);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [typed, projectId]);
  return check && check.email === typed && check.projectId === projectId ? { outside: check.outside, allowed: check.allowed } : null;
}

/** "This person is outside your organisation." before sending, or why an outside address is refused (spec 5.2). */
export function OutsideInviteNotice({ check }: { check: AddressCheck | null }) {
  const which = outsideInviteNotice(check);
  if (which === 'notice') return <p className="sharing-notice" role="status"><strong>{OUTSIDE_INVITE_NOTICE.lead}</strong> {OUTSIDE_INVITE_NOTICE.body}</p>;
  if (which === 'not_allowed') return <Notice tone="warning">{OUTSIDE_NOT_ALLOWED}</Notice>;
  return null;
}

/** The notice for an address typed into an "Invite by email" field of the project `projectId`. */
export function OutsideAddressNotice({ projectId, email }: { projectId: string | undefined; email: string }) {
  return <OutsideInviteNotice check={useAddressCheck(projectId, email)} />;
}
