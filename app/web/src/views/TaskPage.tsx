import { useState } from 'react';
import type { ProjectRole, ProjectStatus } from '../projects.ts';
import { DetailLayout } from '../ui/DetailLayout.tsx';
import type { Person } from './AuthoriseForm.tsx';
import { TaskFacts, TaskMain } from './TaskDetailParts.tsx';
import { TaskLabels } from './Work.tsx';
import { useTaskDetail } from './useTaskDetail.ts';

/**
 * Projects › the project's name › Work, the way back up. The last link opens the Work tab (with this task's row
 * in focus when it is known). The project header above names the project too; this one is the way back up.
 */
function TaskBreadcrumb({ projectId, projectName, taskId }: { projectId: string; projectName: string; taskId: string | null }) {
  return (
    <nav aria-label="Task breadcrumb" className="crumbs task-crumbs no-print">
      <ol>
        <li><a href="#/projects">Projects</a></li>
        <li><a href={`#/projects/${projectId}`}>{projectName}</a></li>
        <li><a href={`#/projects/${projectId}/work${taskId ? `/${taskId}` : ''}`}>Work</a></li>
      </ol>
    </nav>
  );
}

/** One task in full, inside its project with the Work tab open: what it is, what it came from, and the same actions as its row in Work. */
export function TaskPage({
  projectId, projectName, taskId, people, meId, canClear, roles, status, delegated,
}: {
  projectId: string; projectName: string; taskId: string; people: Person[]; meId: string; canClear: boolean;
  roles: ProjectRole[]; status: ProjectStatus; delegated: boolean;
}) {
  const { data, refused, loadError, error, notice, act, propose, changed, actionsHeading, message } = useTaskDetail(projectId, taskId);
  // An opened form is drawn in the main column, though its button is in the panel.
  const [formSlot, setFormSlot] = useState<HTMLElement | null>(null);

  const crumbs = <TaskBreadcrumb projectId={projectId} projectName={projectName} taskId={data ? taskId : null} />;
  const messages = (
    <>
      {error && <p role="alert" className="error">{error}</p>}
      {loadError && <p role="alert" className="error">{loadError}</p>}
      {notice && <p role="status" className="meta" ref={message} tabIndex={-1}>{notice}</p>}
    </>
  );
  if (!data) {
    return (
      <>
        {crumbs}
        {messages}
        {/* Once the person has deleted or reported it themselves, the message above already says why it is gone. */}
        {refused !== null ? notice === null && <p role="alert" className="error">{refused}</p> : !loadError && <p className="loading">Loading</p>}
      </>
    );
  }

  const t = data.reply.task;
  return (
    <div className="task-page">
      <DetailLayout
        panelLabel="Task details"
        main={(
          <>
            {crumbs}
            <div className="task-page-head">
              <h1>{t.title}</h1>
              <TaskLabels t={t} />
            </div>
            {messages}
            <TaskMain
              detail={data}
              projectId={projectId}
              people={people}
              meId={meId}
              roles={roles}
              status={status}
              changed={changed}
              onFormSlot={setFormSlot}
            />
          </>
        )}
        panel={(
          <TaskFacts
            detail={data}
            projectId={projectId}
            people={people}
            meId={meId}
            canClear={canClear}
            roles={roles}
            status={status}
            delegated={delegated}
            act={act}
            propose={propose}
            changed={changed}
            actionsHeading={actionsHeading}
            actionsHeadingId="task-actions-heading"
            formTarget={formSlot}
          />
        )}
      />
    </div>
  );
}
