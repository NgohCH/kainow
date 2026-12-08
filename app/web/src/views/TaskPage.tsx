import { useState } from 'react';
import type { ProjectRole, ProjectStatus } from '../projects.ts';
import { DetailLayout } from '../ui/DetailLayout.tsx';
import { PHONE_MEDIA, STACKED_MEDIA, useMedia } from '../ui/useMedia.ts';
import type { Person } from './AuthoriseForm.tsx';
import { TaskFacts, TaskMain } from './TaskDetailParts.tsx';
import { TaskLabels } from './Work.tsx';
import { useTaskDetail } from './useTaskDetail.ts';
import { Notice } from '../ui/Notice.tsx';
import { ProposeTaskButton } from './ProposeTask.tsx';
import { mayProposeTask } from '../proposeTask.ts';

/** One task in full, inside its project with the Work tab open: what it is, what it came from, and the same actions as its row in Work. */
export function TaskPage({
  projectId, taskId, people, meId, canClear, roles, status, delegated,
}: {
  projectId: string; taskId: string; people: Person[]; meId: string; canClear: boolean;
  roles: ProjectRole[]; status: ProjectStatus; delegated: boolean;
}) {
  const { data, refused, loadError, error, notice, act, propose, changed, actionsHeading, message } = useTaskDetail(projectId, taskId);
  // An opened form is drawn in the main column, though its button is in the panel.
  const [formSlot, setFormSlot] = useState<HTMLElement | null>(null);
  // "Propose a follow-up task" (U05) says it was sent here, beside the task's own messages.
  const [proposed, setProposed] = useState<string | null>(null);
  const phone = useMedia(PHONE_MEDIA);
  // Below 900 px the panel sits above the main column: a form opens under the button pressed, not at the foot of the page.
  const stacked = useMedia(STACKED_MEDIA);

  const messages = (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {loadError && <Notice tone="error">{loadError}</Notice>}
      <div ref={message} tabIndex={-1} role="status" className="status-region">{(notice ?? proposed) && <Notice tone="success" live={false}>{notice ?? proposed}</Notice>}</div>
    </>
  );
  if (!data) {
    return (
      <>
        {messages}
        {/* Once the person has deleted or reported it themselves, the message above already says why it is gone. */}
        {refused !== null ? notice === null && <Notice tone="error">{refused}</Notice> : !loadError && <p className="loading">Loading</p>}
      </>
    );
  }

  const t = data.reply.task;
  return (
    <div className="task-page">
      {/* The title leads at every width; below 900 px the facts panel then comes before the rest of the main column, in the page itself. */}
      <div className="task-page-head">
        <h1>{t.title}</h1>
        <TaskLabels t={t} />
        {mayProposeTask(roles, status) && t.status !== 'cancelled' && <ProposeTaskButton label="Propose a follow-up task" variant="quiet" projectId={projectId} people={people} followUpOf={t.title} followUpTo={t.id} onSent={setProposed} />}
      </div>
      {messages}
      <DetailLayout
        panelLabel="Task details"
        main={(
          <>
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
            formTarget={stacked ? null : formSlot}
            actionsFirst={phone}
          />
        )}
      />
    </div>
  );
}
