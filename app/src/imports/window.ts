// The import window (D161): a task list can be imported only in the 24 hours after a project is created.
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';

export const IMPORT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const IMPORT_CLOSED = 'Importing tasks is open for 24 hours after a project is created. Propose tasks one at a time instead.';

/** Open while `now` is before the project's creation plus 24 hours; at exactly 24 hours it is closed. */
export function importWindow(project: { createdAt: Date }, now: Date): { open: boolean; closesAt: Date } {
  const closesAt = new Date(project.createdAt.getTime() + IMPORT_WINDOW_MS);
  return { open: now.getTime() < closesAt.getTime(), closesAt };
}

/** Writes "The import window closed." to the project's history, once (a second call changes nothing). */
export async function noteWindowClosed(db: Pool | PoolClient, projectId: string, now: Date): Promise<void> {
  await db.query(
    `INSERT INTO project_events (id, project_id, kind, detail, actor_id, at) VALUES ($1, $2, 'import_window_closed', '{}', NULL, $3)
     ON CONFLICT DO NOTHING`,
    [uuidv7(now.getTime()), projectId, now],
  );
}
