import { formatWhen } from '../format.ts';
import type { Project } from '../api.ts';
import { OUTCOME_LABEL, STATUS_LABEL } from '../projects.ts';
import { STOPPED_LABEL } from '../ui/graphics.ts';
import { DeletionsList, ProjectEventsList } from './HistoryList.tsx';

/**
 * The project's History box: its stages, events, deletions and status changes. It is the History tab (spec 7.1);
 * the Overview still shows it too until the History tab takes it over (Task 8).
 */
export function ProjectHistory({ project }: { project: Project }) {
  return (
    <section aria-labelledby="history-heading" className="box">
      <h2 id="history-heading" className="box-title">History</h2>
      <h3>Stages</h3>
      <ul className="plain">
        {project.stagePeriods.map((s, i) => (
          <li key={i}>
            {s.stage}
            {s.substage ? `: ${s.substage}` : ''} — from {formatWhen(s.startedAt)}
            {s.endedAt ? ` to ${formatWhen(s.endedAt)}` : ' (current)'}
            {s.stopped ? ` (${STOPPED_LABEL[s.stopped].toLowerCase()})` : ''}
            {s.reason ? ` — ${s.reason}` : ''}
          </li>
        ))}
      </ul>
      <ProjectEventsList projectId={project.id} />
      <DeletionsList projectId={project.id} />
      <h3>Status changes</h3>
      {project.transitions.length === 0 ? (
        <p className="meta">None yet. The project was created as a Draft.</p>
      ) : (
        <ul className="plain">
          {project.transitions.map((t, i) => (
            <li key={i}>
              {formatWhen(t.at)}: {STATUS_LABEL[t.from]} → {STATUS_LABEL[t.to]}
              {t.fastTrack ? ' (fast track)' : ''}
              {t.outcome ? `, ${OUTCOME_LABEL[t.outcome]}` : ''} by {t.actor}
              {t.reason ? ` — ${t.reason}` : ''}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
