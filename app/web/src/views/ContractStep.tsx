import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { type ProjectRelation, RELATION_CHOICES, newLinkFor, newProjectContractBody, subProjectDefault } from '../contracts.ts';
import { errText } from './ContractForms.tsx';

interface Handled {
  id: string;
  number: string;
  title: string;
}

/**
 * The optional Contract step of a new project or sub-project (D169): its state, and what to do once the project exists.
 * Nothing shows while the register is Off. `parentId` sets the starting choice to the parent's setting.
 */
export function useContractStep(parentId?: string) {
  const [enabled, setEnabled] = useState(false);
  const [required, setRequired] = useState(false);
  const [handled, setHandled] = useState<Handled[]>([]);
  const [contractId, setContractId] = useState('');
  const [reference, setReference] = useState('');
  const [relation, setRelation] = useState<ProjectRelation>('delivers');

  useEffect(() => {
    let stale = false;
    api.get<{ enabled: boolean }>('/contracts/me').then(
      (r) => {
        if (stale) return;
        setEnabled(r.enabled === true);
        if (r.enabled !== true) return;
        api.get<Handled[]>('/contracts/handled').then((h) => !stale && setHandled(h), () => undefined);
        // The parent's contract is asked only while the register is On: it answers 404 when the register is Off.
        if (parentId) api.get<{ required: boolean }>(`/projects/${parentId}/contract`).then((p) => !stale && setRequired(subProjectDefault(p)), () => undefined);
      },
      () => !stale && setEnabled(false),
    );
    return () => {
      stale = true;
    };
  }, [parentId]);

  return {
    enabled, required, setRequired, handled, contractId, setContractId, reference, setReference, relation, setRelation,
    /** The part of the create body. */
    body: newProjectContractBody(enabled, required),
    /** After the project exists: link the chosen contract (a handler) or request the typed reference. Returns words when it failed. */
    async after(projectId: string): Promise<string | null> {
      const link = newLinkFor(enabled && required, handled.length > 0, contractId, reference, relation);
      try {
        if (link.kind === 'link') await api.post(`/contracts/${link.contractId}/links`, { projectId, relation: link.relation });
        else if (link.kind === 'request') await api.post(`/projects/${projectId}/contract/requests`, { reference: link.reference, relation: link.relation });
        return null;
      } catch (e) {
        return `The project was created, but its contract was not linked: ${errText(e)} Link it from the project's Contract section.`;
      }
    },
  };
}

export type ContractStepState = ReturnType<typeof useContractStep>;

/** The step's fields. A handler picks a contract they handle; anyone else types a number or reference to request. */
export function ContractStep({ step }: { step: ContractStepState }) {
  if (!step.enabled) return null;
  const handler = step.handled.length > 0;
  return (
    <fieldset aria-label="Contract management">
      <label>
        Contract management
        <select value={step.required ? 'required' : 'not_required'} onChange={(e) => step.setRequired(e.target.value === 'required')}>
          <option value="not_required">Not required</option>
          <option value="required">Required</option>
        </select>
      </label>
      {step.required && (
        <>
          {handler ? (
            <label>
              Contract (optional)
              <select value={step.contractId} onChange={(e) => step.setContractId(e.target.value)}>
                <option value="">Link one later</option>
                {step.handled.map((h) => <option key={h.id} value={h.id}>{h.number} {h.title}</option>)}
              </select>
            </label>
          ) : (
            <label>
              Contract number or reference (optional)
              <input maxLength={100} value={step.reference} onChange={(e) => step.setReference(e.target.value)} />
              <span className="hint">For example C-0142. Its handlers are asked to confirm the link. Leave it empty to request one later.</span>
            </label>
          )}
          <label>
            Relationship
            <select value={step.relation} onChange={(e) => step.setRelation(e.target.value as ProjectRelation)}>
              {RELATION_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.text}</option>)}
            </select>
          </label>
        </>
      )}
    </fieldset>
  );
}
