import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { type Attempt, type Named, type PageLinkRequest, type PageLinkedProject, type ProjectRelation, RELATION_CHOICES, longDay, relationLabel } from '../contracts.ts';
import { InlineForm, errText } from './ContractForms.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Empty } from '../ui/Empty.tsx';

type Form = { kind: 'link' } | { kind: 'unlink'; projectId: string } | { kind: 'confirm' | 'decline'; id: string } | null;

/** A handler's choice of project and relationship: "Link a project". */
function LinkForm({ contractId, linked, onDone, onCancel }: { contractId: string; linked: PageLinkedProject[]; onDone: (n: string) => void; onCancel: (attempt: Attempt) => void }) {
  const [targets, setTargets] = useState<Named[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState('');
  const [relation, setRelation] = useState<ProjectRelation>('delivers');
  useEffect(() => {
    let stale = false;
    api.get<Named[]>('/contracts/link-targets').then(
      (r) => !stale && setTargets(r),
      (e) => !stale && setLoadError(errText(e)),
    );
    return () => {
      stale = true;
    };
  }, []);
  const here = new Set(linked.map((p) => p.projectId));
  return (
    <InlineForm
      label="Link a project"
      submitText="Link project"
      run={async () => {
        await api.post(`/contracts/${contractId}/links`, { projectId, relation });
        return `${targets.find((t) => t.id === projectId)?.name ?? 'The project'} is linked to this contract.`;
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      {loadError && <Notice tone="error">{loadError}</Notice>}
      <label>
        Project
        <select required value={projectId} onChange={(e) => setProjectId(e.target.value)}>
          <option value="">Choose a project</option>
          {targets.filter((t) => !here.has(t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <span className="hint">A project names at most one contract. Linking sets its Contract management to Required.</span>
      </label>
      <label>
        Relationship
        <select value={relation} onChange={(e) => setRelation(e.target.value as ProjectRelation)}>
          {RELATION_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.text}</option>)}
        </select>
      </label>
    </InlineForm>
  );
}

/**
 * The projects linked to this contract, and (for a handler) "Link a project", the open link requests with Confirm and
 * Decline, and Unlink on each project. Every form closes onto the page's status line.
 */
export function ContractLinks({ contractId, projects, requests, canHandle, onDone, onCancel }: {
  contractId: string;
  projects: PageLinkedProject[];
  requests: PageLinkRequest[];
  /** A handler of this contract's category, on a contract that is not closed or withdrawn. */
  canHandle: boolean;
  onDone: (notice: string) => void;
  onCancel: (attempt: Attempt) => void;
}) {
  const [form, setForm] = useState<Form>(null);
  const done = (n: string) => {
    setForm(null);
    onDone(n);
  };
  const cancel = (attempt: Attempt) => {
    setForm(null);
    onCancel(attempt);
  };
  const toggle = (f: Form) => setForm(JSON.stringify(f) === JSON.stringify(form) ? null : f);
  const isOpen = (f: Form) => JSON.stringify(f) === JSON.stringify(form);
  return (
    <Box labelledBy="ct-links">
      <h2 id="ct-links" className="box-title">Linked projects</h2>
      {projects.length === 0 ? (
        <Empty>No project is linked to this contract.</Empty>
      ) : (
        <ul className="plain">
          {projects.map((p) => (
            <li key={p.projectId}>
              <a href={`#/projects/${p.projectId}`}>{p.name}</a>
              {p.relation && <span className="meta"> · {relationLabel(p.relation)}</span>}
              {canHandle && (
                <>
                  {' '}
                  <Button type="button" aria-expanded={isOpen({ kind: 'unlink', projectId: p.projectId })} aria-controls="ct-link-form" onClick={() => toggle({ kind: 'unlink', projectId: p.projectId })}>
                    Unlink<span className="visually-hidden"> {p.name}</span>
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {form?.kind === 'unlink' && (
        <Box id="ct-link-form">
          <InlineForm
            label={`Unlink ${projects.find((p) => p.projectId === form.projectId)?.name ?? 'the project'}`}
            submitText="Unlink"
            reasonLabel="Reason"
            run={async (reason) => {
              await api.post(`/projects/${form.projectId}/contract/unlink`, { reason });
              return `${projects.find((p) => p.projectId === form.projectId)?.name ?? 'The project'} is unlinked from this contract.`;
            }}
            onDone={done}
            onCancel={cancel}
          />
        </Box>
      )}

      {requests.length > 0 && (
        <>
          <h3>Link requests</h3>
          <ul className="plain">
            {requests.map((r) => (
              <li key={r.id}>
                <a href={`#/projects/${r.projectId}`}>{r.projectName}</a>
                <span className="meta"> · {relationLabel(r.relation)} · asked by {r.requestedBy} on {longDay(r.requestedAt.slice(0, 10))} (they wrote &quot;{r.reference}&quot;)</span>{' '}
                {canHandle && (
                  <>
                    <Button type="button" aria-expanded={isOpen({ kind: 'confirm', id: r.id })} aria-controls="ct-link-form" onClick={() => toggle({ kind: 'confirm', id: r.id })}>
                      Confirm<span className="visually-hidden"> link for {r.projectName}</span>
                    </Button>{' '}
                    <Button type="button" aria-expanded={isOpen({ kind: 'decline', id: r.id })} aria-controls="ct-link-form" onClick={() => toggle({ kind: 'decline', id: r.id })}>
                      Decline<span className="visually-hidden"> link for {r.projectName}</span>
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {(form?.kind === 'confirm' || form?.kind === 'decline') && (() => {
        const r = requests.find((x) => x.id === form.id);
        if (!r) return null;
        return (
          <Box id="ct-link-form">
            {form.kind === 'confirm' ? (
              <InlineForm
                label={`Confirm the link for ${r.projectName}`}
                submitText="Confirm link"
                run={async () => {
                  await api.post(`/contracts/link-requests/${r.id}/confirm`);
                  return `${r.projectName} is linked to this contract.`;
                }}
                onDone={done}
                onCancel={cancel}
              >
                <p>Link {r.projectName} to this contract as: {relationLabel(r.relation)}.</p>
              </InlineForm>
            ) : (
              <InlineForm
                label={`Decline the link for ${r.projectName}`}
                submitText="Decline link"
                reasonLabel="Reason"
                run={async (reason) => {
                  await api.post(`/contracts/link-requests/${r.id}/decline`, { reason });
                  return `The request from ${r.projectName} was declined.`;
                }}
                onDone={done}
                onCancel={cancel}
              />
            )}
          </Box>
        );
      })()}

      {canHandle && (
        <p>
          <Button type="button" aria-expanded={form?.kind === 'link'} aria-controls="ct-link-form" onClick={() => toggle({ kind: 'link' })}>Link a project</Button>
        </p>
      )}
      {form?.kind === 'link' && (
        <Box id="ct-link-form">
          <LinkForm contractId={contractId} linked={projects} onDone={done} onCancel={cancel} />
        </Box>
      )}
    </Box>
  );
}
