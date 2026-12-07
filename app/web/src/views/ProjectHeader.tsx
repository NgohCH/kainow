import { Fragment, type Ref } from 'react';
import type { Project } from '../api.ts';
import { plural } from '../format.ts';
import { STATUS_LABEL, accessLabel, roleLabel } from '../projects.ts';
import { stageTiming } from '../ui/stages.ts';
import { Button, ButtonLink } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { PersonName } from '../ui/PersonName.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { projectMeaning } from '../ui/meanings.ts';
import { CopiedFromLabel } from './CopiedFromLabel.tsx';
import { EscalationFlags } from './DigestSend.tsx';

/**
 * The project's header, the same on every tab and on the task page: name, status, action buttons, the facts line
 * (not on the Overview, where the facts panel carries the same facts) and the warnings.
 * `titleIsHeading` is false on a task page: the task's title is the page's h1 there, and the project's name is a link.
 */
export function ProjectHeader({
  project, base, titleRef, showFacts, titleIsHeading, compact, workHref, contentAllowed, isParent, leadsFromParent, notesLabel, asking, askButton, onAsk, onNotes,
}: {
  project: Project;
  base: string;
  /** The project's name, focused when the setup guide leaves a notice for this page (D172). */
  titleRef?: Ref<HTMLHeadingElement>;
  showFacts: boolean;
  titleIsHeading: boolean;
  /**
   * On a phone's task page (5.1, U09): the header is the breadcrumb and one line, with a "Tabs" button that shows the
   * project's tabs (the element `controls` names), its buttons and its facts. Undefined elsewhere.
   */
  compact?: { open: boolean; controls: string; onToggle: () => void };
  /** On a task page: the Work tab's address. The breadcrumb then reads Projects › the project › Work, and the name line is plain text (the link is in the breadcrumb). */
  workHref?: string;
  contentAllowed: boolean;
  isParent: boolean;
  leadsFromParent: boolean;
  /** 'Add notes', 'Submit notes' or null when the person may do neither. */
  notesLabel: string | null;
  asking: boolean;
  askButton: Ref<HTMLButtonElement>;
  onAsk: () => void;
  onNotes: () => void;
}) {
  const roles = project.myRoles;
  // Folded on a phone's task page: the facts and buttons show only once "Tabs" is open.
  const folded = compact !== undefined && !compact.open;
  const pms = project.memberships.filter((m) => m.role === 'pm' && (m.state === 'active' || m.state === 'on_hold'));
  return (
    <header className="page-header project-header">
      <nav aria-label="Breadcrumb" className="crumbs no-print">
        <ol>
          <li><a href="#/projects">Projects</a></li>
          {workHref && <li><a href={base}>{project.name}</a></li>}
          {workHref && <li><a href={workHref}>Work</a></li>}
        </ol>
      </nav>
      <div className="page-header-row">
        <div className="project-title">
          {/* On a task page the name stays beside its state, so someone arriving from search sees which project the task is in. */}
          {titleIsHeading ? <h1 ref={titleRef} tabIndex={-1}>{project.name}</h1> : <p className="t-page-sub">{workHref ? project.name : <a href={base}>{project.name}</a>}</p>}
          <StatusLabel meaning={projectMeaning(project.status)} word={STATUS_LABEL[project.status]} />
          {project.archived && <StatusLabel meaning="off" word="Archived" />}
          {compact && (
            <Button variant="plain" size="small" className="tabs-toggle no-print" aria-expanded={compact.open} aria-controls={compact.controls} onClick={compact.onToggle}>
              Tabs<span className="visually-hidden"> and project details</span> <span aria-hidden="true">{compact.open ? '▴' : '›'}</span>
            </Button>
          )}
        </div>
        {contentAllowed && !folded && (
          <div className="page-action decision no-print">
            {roles.includes('pm') && !isParent && !project.parent && <ButtonLink variant="plain" href={`${base}/duplicate`}>Duplicate project</ButtonLink>}
            <Button variant="plain" ref={askButton} aria-expanded={asking} onClick={onAsk}>Ask about this project</Button>
            {notesLabel && <Button variant="plain" onClick={onNotes}>{notesLabel}</Button>}
          </div>
        )}
      </div>
      {showFacts && !folded && (
        <dl className="project-facts">
          <div><dt>Owning department</dt><dd>{project.owningDepartment.name}</dd></div>
          {project.contributingDepartments.length > 0 && (
            <div><dt>Participating departments</dt><dd>{project.contributingDepartments.map((d) => d.name).join(', ')}</dd></div>
          )}
          <div><dt>Project Manager</dt><dd>{pms.length > 0 ? pms.map((m, i) => <Fragment key={m.id}>{i > 0 && ', '}<PersonName person={m} /></Fragment>) : 'Not appointed'}</dd></div>
          {isParent && <div><dt>Sub-projects</dt><dd>{contentAllowed ? <a href={`${base}/sub-projects`}>{plural(project.subProjectCount ?? 0, 'sub-project')}</a> : plural(project.subProjectCount ?? 0, 'sub-project')}</dd></div>}
          {project.parent && (
            <div>
              <dt>Part of</dt>
              <dd>
                {leadsFromParent ? <a href={`#/projects/${project.parent.id}`}>{project.parent.name}</a> : project.parent.name}
                {!leadsFromParent && roles.length > 0 && <> · <a href={`#/projects/${project.parent.id}/announcements`}>Its announcements</a></>}
              </dd>
            </div>
          )}
          {project.parent && project.lead !== undefined && (
            <div>
              <dt>Sub-project lead</dt>
              <dd>{project.lead ? (project.lead.marked ? <PersonName person={project.lead} /> : <>No lead — <PersonName person={project.lead} /> stands in</>) : 'No lead'}</dd>
            </div>
          )}
          {project.copiedFrom && <div><dt>Origin</dt><dd><CopiedFromLabel from={project.copiedFrom} /></dd></div>}
          {project.stageTemplate && <div><dt>Stages</dt><dd>{project.stageTemplate.name}</dd></div>}
          {project.stage && (
            <div><dt>Stage</dt><dd>{`${project.stage.stage}${project.stage.substage ? `: ${project.stage.substage}` : ''} (${stageTiming(project.stage, new Date())})`}</dd></div>
          )}
          {(roles.length > 0 || project.access || project.isAdmin) && (
            <div>
              <dt>You</dt>
              <dd>
                {roles.length > 0
                  ? roles.map(roleLabel).join(', ')
                  : project.access
                    ? `${accessLabel(project.access)} (read-only)`
                    : 'You manage appointments as an administrator'}
              </dd>
            </div>
          )}
        </dl>
      )}
      {project.onHold && (
        <Notice tone="warning" live={false}>
          A member is On Hold — investigation needed. <a href={`#/projects/${project.id}/people`}>Open People</a>
        </Notice>
      )}
      {project.missingAccountability && (
        <Notice tone="warning" live={false}>
          This project is missing {project.missingRoles.join(' and ')}. Existing work continues, but proposals cannot be approved until the role is filled.
        </Notice>
      )}
      <EscalationFlags projectId={project.id} />
    </header>
  );
}
