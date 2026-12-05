import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { SHARING_NOTICE, showSharingNotice } from '../person.ts';

const seen = new Map<string, { at: number; includes: boolean }>();
const FRESH_MS = 15_000;

/**
 * The calm reminder above a sharing confirm button while the project includes external partners (spec 4.6). It states a
 * fact and asks for nothing. Pass `includesOutsideMembers` when the page already has the project; otherwise it is read once.
 */
export function SharingNotice({ projectId, includesOutsideMembers }: { projectId: string; includesOutsideMembers?: boolean }) {
  const [includes, setIncludes] = useState<boolean>(includesOutsideMembers ?? false);
  useEffect(() => {
    if (includesOutsideMembers !== undefined) {
      setIncludes(includesOutsideMembers);
      return;
    }
    const hit = seen.get(projectId);
    if (hit && Date.now() - hit.at < FRESH_MS) {
      setIncludes(hit.includes);
      return;
    }
    let stale = false;
    api.get<{ project?: { includesOutsideMembers?: boolean } }>(`/projects/${projectId}`).then(
      (r) => {
        const value = showSharingNotice(r.project);
        seen.set(projectId, { at: Date.now(), includes: value });
        if (!stale) setIncludes(value);
      },
      // A reminder only: when it cannot be read the screen stays as it is.
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [projectId, includesOutsideMembers]);
  if (!includes) return null;
  return (
    <p className="sharing-notice" role="status">
      <strong>{SHARING_NOTICE.lead}</strong> {SHARING_NOTICE.body}
    </p>
  );
}
