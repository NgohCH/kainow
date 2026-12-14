import { useEffect, useState } from 'react';
import { aiTabPath, getConnections } from '../ai.ts';

/** Whether this person may manage the project's AI connections (and so gets the Settings › AI link). */
export const mayManageAi = (projectId: string): Promise<boolean> => getConnections(projectId).then((l) => l.editable);

/** The Settings › AI line itself, for a screen that already knows the person may manage the project's AI connections. */
export function AiSettingsLine({ projectId }: { projectId: string }) {
  return (
    <p className="meta">
      <a href={aiTabPath(projectId)}>Open Settings › AI</a> to set up connections and limits.
    </p>
  );
}

/** Fetches only once mounted, so a screen mounts it just when something is blocked. */
function ManagerLink({ projectId }: { projectId: string }) {
  const [manager, setManager] = useState(false);
  useEffect(() => {
    let stale = false;
    mayManageAi(projectId).then(
      (m) => !stale && setManager(m),
      () => !stale && setManager(false),
    );
    return () => {
      stale = true;
    };
  }, [projectId]);
  if (!manager) return null;
  return <AiSettingsLine projectId={projectId} />;
}

/** Under a blocked AI status: a person who may manage the project's AI connections gets a link to Settings › AI. */
export function AiSettingsLink({ projectId, show }: { projectId: string; show: boolean }) {
  return show ? <ManagerLink projectId={projectId} /> : null;
}
