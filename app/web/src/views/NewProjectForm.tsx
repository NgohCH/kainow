import { type FormEvent, useEffect, useRef, useState } from 'react';
import { IMPORT_NOTICE_NEW } from '../imports.ts';
import { ApiError, api, type Department, type Project } from '../api.ts';
import { ContractStep, useContractStep } from './ContractStep.tsx';
import { NewProjectLessons } from './NewProjectLessons.tsx';
import { projectsChanged } from '../ui/menu.ts';
import type { StageTemplate } from '../ui/stages.ts';
import { StageList } from './StageTemplates.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { DateField } from '../ui/DateField.tsx';
import { Notice } from '../ui/Notice.tsx';

export function NewProjectForm({ onCreated, guided = false, offerGuide = true, focusName = false }: { onCreated: (p: Project) => void; guided?: boolean; /** False for the organisation's first project, which is set up from this form (D172). */ offerGuide?: boolean; /** Opened from the guide's "Skip the guide": focus goes to the form's first field (D172). */ focusName?: boolean }) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [owning, setOwning] = useState('');
  const [contributing, setContributing] = useState<string[]>([]);
  const [plannedEnd, setPlannedEnd] = useState('');
  const [templates, setTemplates] = useState<StageTemplate[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [isParent, setIsParent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const contract = useContractStep();
  const [madeId, setMadeId] = useState<string | null>(null);
  // Focus goes to the outcome: a refusal (or the contract warning) is read out where it is shown.
  const alertLine = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusName) nameField.current?.focus();
  }, [focusName]);
  useEffect(() => {
    if (error) alertLine.current?.focus();
  }, [error]);

  useEffect(() => {
    api.get<{ departments: Department[] }>('/departments').then((r) => setDepartments(r.departments), () => setDepartments([]));
    api.get<{ templates: StageTemplate[] }>('/stage-templates').then(
      (r) => {
        setTemplates(r.templates);
        setTemplateId((cur) => cur || (r.templates.find((t) => t.name === 'General') ?? r.templates[0])?.id || '');
      },
      () => setTemplates([]),
    );
  }, []);
  const chosen = templates.find((t) => t.id === templateId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ project: Project }>('/projects', {
        name,
        purpose,
        owningDepartmentId: owning,
        contributingDepartmentIds: contributing,
        plannedEnd: plannedEnd || null,
        ...(templateId ? { stageTemplateId: templateId } : {}),
        ...(isParent ? { isParent: true } : {}),
        ...(guided ? { guided: true } : {}),
        ...(isParent ? {} : contract.body),
      });
      projectsChanged();
      const warning = isParent ? null : await contract.after(r.project.id);
      if (warning) {
        // The project exists; stay here so it is not created twice, and say what did not happen.
        setMadeId(r.project.id);
        setError(warning);
      } else onCreated(r.project);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The project was not created. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box label="New project">
      <form className="stack" onSubmit={submit}>
        <label>
          Name
          <input ref={nameField} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          Purpose
          <textarea required rows={3} maxLength={4000} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </label>
        <label>
          Owning department
          <select
            required
            value={owning}
            onChange={(e) => {
              const next = e.target.value;
              setOwning(next);
              // The owning department is not also a contributor: drop it if it was ticked before (its box is hidden now).
              setContributing((c) => c.filter((x) => x !== next));
            }}
          >
            <option value="">Choose a department</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        {departments.length > 1 && (
          <fieldset>
            <legend>Contributing departments (optional)</legend>
            {departments
              .filter((d) => d.id !== owning)
              .map((d) => (
                <label key={d.id} className="check">
                  <input
                    type="checkbox"
                    checked={contributing.includes(d.id)}
                    onChange={(e) => setContributing((c) => (e.target.checked ? [...c, d.id] : c.filter((x) => x !== d.id)))}
                  />{' '}
                  {d.name}
                </label>
              ))}
          </fieldset>
        )}
        {templates.length > 0 && (
          <div>
            <label>
              Type of project
              <select required value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </label>
            {chosen && (
              <div className="template-preview" aria-live="polite">
                <p className="meta">{chosen.description ? `${chosen.description} ` : ''}It starts in {chosen.stages[0]?.name}. Stages, in order:</p>
                <StageList stages={chosen.stages} />
              </div>
            )}
            <NewProjectLessons typeId={templateId} typeName={chosen?.name} />
          </div>
        )}
        <DateField label="Planned end (optional)" value={plannedEnd} onChange={(e) => setPlannedEnd(e.target.value)} />
        {guided ? (
          <p className="meta">
            Setting up a parent of sub-projects? <a href="#/projects?new=plain">Use the plain form</a>.
          </p>
        ) : (
          <div>
            <label className="check">
              <input type="checkbox" checked={isParent} onChange={(e) => setIsParent(e.target.checked)} /> Parent of sub-projects
            </label>
            <p className="hint">
              For work that repeats the same checklist across many teams, such as programmes or branches. The work happens in its sub-projects; it shares its leadership and items with each. This cannot be changed later.
            </p>
          </div>
        )}
        {!isParent && <ContractStep step={contract} />}
        {departments.length === 0 && <Notice tone="warning" live={false}>No departments yet. An administrator adds them under Departments.</Notice>}
        {error && <Notice tone="error" focusRef={alertLine}>{error}</Notice>}
        {madeId && <p><a href={`#/projects/${madeId}`}>Open the new project</a></p>}
        {!isParent && <p><strong>Importing tasks.</strong> {IMPORT_NOTICE_NEW}</p>}
        <Button variant="main" type="submit" disabled={busy || madeId !== null}>{guided ? 'Save and continue' : 'Create project'}</Button>
        <p className="meta">
          {isParent
            ? 'You become its Project Manager. It starts as a Draft; appoint an Owner or Sponsor before making it Planned, then create its sub-projects.'
            : 'You become its Project Manager. It starts as a Draft; appoint an Owner or Sponsor and a Member before making it Planned.'}
        </p>
        {!guided && offerGuide && (
          <p className="meta">
            New to running a Kainow project? <a href="#/projects/new/setup">Use the setup guide</a>.
          </p>
        )}
      </form>
    </Box>
  );
}
