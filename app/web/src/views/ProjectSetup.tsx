import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, isChildMemberView, type ChildMemberParent, type Project } from '../api.ts';
import { go } from '../App.tsx';
import {
  SETUP_STEPS,
  type SetupStep,
  beforePlanned,
  finishedNotice,
  leaveSetupNotice,
  mayUseGuide,
  pendingProposals,
  setupHref,
} from '../projectSetup.ts';
import { projectsChanged } from '../ui/menu.ts';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { NewProjectForm } from './NewProjectForm.tsx';
import type { Act } from './ProjectAccessPanels.tsx';
import { type SetupProposal, StepCommitments, StepResponsibility, StepReview } from './setup/SetupSteps.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

const TITLE = 'Set up your project';

/**
 * `#/projects/new/setup` (step 1) and `#/projects/<id>/setup?step=2..4` (D172): the setup guide for a new Project
 * Manager. App keys it by the address, so each step is a fresh mount whose heading takes focus.
 */
export function ProjectSetup({ projectId, step, meId, outside }: { projectId: string | null; step: SetupStep; meId: string; outside: boolean }) {
  return projectId === null ? <NewProjectStep outside={outside} /> : <ProjectSteps projectId={projectId} step={step} meId={meId} />;
}

/** Shown while loading, or to someone who cannot use the guide here. */
function Plain({ children }: { children: ReactNode }) {
  return (
    <main className="page narrow">
      <PageHeader crumbs={[{ text: 'Projects', href: '#/projects' }]} title={TITLE} />
      {children}
    </main>
  );
}

/** Step 1: the New project form in guided mode; on success the guide moves to step 2 of the new project. */
function NewProjectStep({ outside }: { outside: boolean }) {
  const [may, setMay] = useState<boolean | null>(outside ? false : null);
  useEffect(() => {
    if (outside) return;
    let stale = false;
    api.get<{ mayCreateProject?: boolean }>('/projects').then(
      (r) => !stale && setMay(r.mayCreateProject === true),
      () => !stale && setMay(false),
    );
    return () => {
      stale = true;
    };
  }, [outside]);
  if (may === null) return <Plain><p className="loading" role="status">Loading</p></Plain>;
  if (!may) {
    return (
      <Plain>
        <p>You cannot create a project now.</p>
        <p><a href="#/projects">Back to Projects</a></p>
      </Plain>
    );
  }
  return (
    <Shell project={null} step={1} error={null} notice={null}>
      <NewProjectForm guided onCreated={(p) => go(setupHref(p.id, 2), { replace: true })} />
      <p><a href="#/projects?new=plain">Skip the guide and use the plain form</a></p>
    </Shell>
  );
}

function ProjectSteps({ projectId, step, meId }: { projectId: string; step: SetupStep; meId: string }) {
  const [loaded, setLoaded] = useState<Project | ChildMemberParent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [proposals, setProposals] = useState<SetupProposal[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.get<{ project: Project | ChildMemberParent }>(`/projects/${projectId}`).then(
      (r) => setLoaded(r.project),
      (e) => setLoadError(errText(e)),
    );
  }, [projectId]);
  useEffect(load, [load]);
  const loadProposals = useCallback(() => {
    api.get<{ proposals: SetupProposal[] }>(`/projects/${projectId}/proposals`).then(
      (r) => setProposals(pendingProposals(r.proposals)),
      (e) => {
        setProposals([]);
        setError({ text: errText(e) });
      },
    );
  }, [projectId]);
  useEffect(() => {
    if (step >= 3) loadProposals();
  }, [step, loadProposals]);

  /** Runs one change: the server's reason if refused, otherwise the notice and the project read again. */
  const act = useCallback<Act>(
    async (work, done) => {
      setError(null);
      setNotice(null);
      try {
        const result = await work();
        setNotice(typeof done === 'function' ? done(result) : done);
        load();
        projectsChanged();
        return true;
      } catch (e) {
        setError({ text: errText(e) });
        return false;
      }
    },
    [load],
  );

  const project = loaded && !isChildMemberView(loaded) ? loaded : null;
  if (!loaded) {
    return <Plain>{loadError ? <Notice tone="error">{loadError}</Notice> : <p className="loading" role="status">Loading</p>}</Plain>;
  }
  if (!project || !mayUseGuide(project)) {
    return (
      <Plain>
        <p>This project's setup is done from its own pages.</p>
        <p><a href={`#/projects/${projectId}`}>Open the project</a></p>
      </Plain>
    );
  }
  if (step >= 3 && proposals === null) return <Plain><p className="loading" role="status">Loading</p></Plain>;

  /** Finish or hide: marks the setup closed, then opens the Overview with a notice and focus on its heading. */
  async function close(how: 'finished' | 'hidden') {
    if (!project) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/projects/${project.id}/setup`, { how });
      leaveSetupNotice(
        project.id,
        how === 'finished' ? finishedNotice(beforePlanned(project.memberships, project.invitations)) : 'The setup guide is hidden for this project. Nothing you saved in it was undone.',
      );
      go(`#/projects/${project.id}`);
    } catch (e) {
      setError({ text: errText(e) });
      setBusy(false);
    }
  }

  const base = `#/projects/${project.id}`;
  return (
    <Shell project={project} step={step} error={error} notice={notice}>
      {step === 2 && <StepResponsibility project={project} act={act} meId={meId} />}
      {step === 3 && <StepCommitments project={project} act={act} proposals={proposals ?? []} onProposed={loadProposals} />}
      {step === 4 && <StepReview project={project} proposals={proposals ?? []} />}
      <nav aria-label="Setup" className="decision">
        {step > 2 && <a href={setupHref(project.id, (step - 1) as SetupStep)}>Back</a>}
        {step < 4 ? (
          <Button variant="main" onClick={() => go(setupHref(project.id, (step + 1) as SetupStep))}>Continue</Button>
        ) : (
          <Button variant="main" disabled={busy} onClick={() => void close('finished')}>Finish setup</Button>
        )}
        <a href={base}>Finish later</a>
        {project.setup.closed === null && (
          <Button disabled={busy} onClick={() => void close('hidden')}>Hide setup for this project</Button>
        )}
      </nav>
    </Shell>
  );
}

/** One main: the page title, the step list, the step's own heading (focused on arrival), its outcome lines and content. */
function Shell({ project, step, error, notice, children }: { project: Project | null; step: SetupStep; error: { text: string } | null; notice: string | null; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  // A new object each time, so the same refusal twice still takes focus.
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  const name = SETUP_STEPS.find((s) => s.step === step)?.name ?? '';
  return (
    <main className="page narrow">
      <PageHeader
        crumbs={project ? [{ text: 'Projects', href: '#/projects' }, { text: project.name, href: `#/projects/${project.id}` }] : [{ text: 'Projects', href: '#/projects' }]}
        title={TITLE}
        intro="Four steps: each saves as you go, so you can leave and come back from the project's Overview."
      />
      <ol aria-label="Setup steps">
        {SETUP_STEPS.map((s) => (
          <li key={s.step} aria-current={s.step === step ? 'step' : undefined}>
            {s.step === step ? (
              <strong>{s.name}</strong>
            ) : project && s.step > 1 ? (
              <a href={setupHref(project.id, s.step)}>{s.name}</a>
            ) : (
              s.name
            )}
            {project && s.step === 1 && <span className="meta"> (done)</span>}
          </li>
        ))}
      </ol>
      <h2 ref={heading} tabIndex={-1}>
        Step {step}: {name}
      </h2>
      {error && <Notice tone="error" focusRef={alert}>{error.text}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {children}
    </main>
  );
}
