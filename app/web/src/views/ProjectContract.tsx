import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import {
  type ProjectContractView, type ProjectRelation, type ProposalPrefill, RELATION_CHOICES, STATUS_LABEL, longDay, proposalPrefill, readSectionOpen,
  referenceProblem, relationLabel, requestText, writeSectionOpen,
} from '../contracts.ts';
import { InlineForm, errText } from './ContractForms.tsx';

type Form = 'request' | 'unlink' | null;

/**
 * The project's Contract section (D169, design §12): a button-headed disclosure, open at first, its state remembered for
 * this person on this project. It shows nothing while the register is Off, for an external partner, or while the project
 * is Not required. What it shows is read live from the register: the summary only, never the value or amounts.
 */
export function ProjectContract({ projectId, roles, canPropose, onPropose }: {
  projectId: string;
  roles: string[];
  /** The normal task proposal form can be opened on this project. */
  canPropose: boolean;
  onPropose: (prefill: ProposalPrefill) => void;
}) {
  const [view, setView] = useState<ProjectContractView | null>(null);
  const [open, setOpen] = useState(() => readSectionOpen(projectId));
  const [form, setForm] = useState<Form>(null);
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusStatus, setFocusStatus] = useState(0);
  const status = useRef<HTMLParagraphElement>(null);

  const load = useCallback(() => {
    // 404 (the register is Off, or an external partner) and any other refusal: nothing is shown.
    api.get<ProjectContractView>(`/projects/${projectId}/contract`).then(setView, () => setView(null));
  }, [projectId]);
  useEffect(load, [load]);
  useEffect(() => {
    if (focusStatus > 0) status.current?.focus();
  }, [focusStatus]);

  if (!view || !view.required) return null;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    writeSectionOpen(projectId, next);
  };
  const closed = (n: string) => {
    setForm(null);
    setNotice(n);
    setFocusStatus((x) => x + 1);
    load();
  };
  const cancelled = () => {
    setForm(null);
    setNotice('Nothing was changed.');
    setFocusStatus((x) => x + 1);
  };
  const { section, request } = view;
  const c = section?.contract;
  const isPm = roles.includes('pm');
  const next = c ? proposalPrefill(c.nextObligation) : null;

  async function withdraw() {
    if (!request) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.post(`/projects/${projectId}/contract/requests/${request.id}/withdraw`);
      closed('The link request was withdrawn.');
    } catch (e) {
      setProblem(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="box" aria-labelledby="pc-heading">
      <h2 id="pc-heading" className="box-title">
        <button type="button" className="disclosure" aria-expanded={open} aria-controls="pc-body" onClick={toggle}>Contract</button>
      </h2>
      <div id="pc-body" hidden={!open}>
        <p ref={status} role="status" tabIndex={-1} className="status-line">{notice}</p>
        {problem && <p role="alert" className="error">{problem}</p>}

        {c && section && (
          <>
            <p><strong>{relationLabel(section.relation)}</strong>{section.inherited && <span className="meta"> · From the parent project</span>}</p>
            <dl className="facts">
              <div><dt>Contract</dt><dd>{c.number}{c.canOpen && <> · <a href={`#/contracts/${c.id}`}>Open contract<span className="visually-hidden"> {c.number}</span></a></>}</dd></div>
              <div><dt>Title</dt><dd>{c.title}</dd></div>
              <div><dt>Category</dt><dd>{c.category.name}</dd></div>
              <div><dt>Counterparty</dt><dd>{c.counterparty}</dd></div>
              <div><dt>Status</dt><dd>{STATUS_LABEL[c.status] ?? c.status}</dd></div>
              <div><dt>Starts</dt><dd>{longDay(c.startOn)}</dd></div>
              <div><dt>Ends</dt><dd>{c.endOn ? longDay(c.endOn) : 'No end date'}</dd></div>
              <div><dt>Owner</dt><dd>{c.owner.name}</dd></div>
              <div><dt>PIC</dt><dd>{c.pic.name}</dd></div>
              <div><dt>Next obligation</dt><dd>{c.nextObligation ? `${c.nextObligation.title}, due ${longDay(c.nextObligation.dueOn)}` : 'None open'}</dd></div>
            </dl>
            <div className="inline-form" role="group" aria-label="Contract actions">
              {next && canPropose && <button type="button" onClick={() => onPropose(next)}>Propose as task</button>}
              {!section.inherited && (isPm || c.canOpen) && (
                <button type="button" aria-expanded={form === 'unlink'} onClick={() => { setNotice(''); setForm('unlink'); }}>Unlink</button>
              )}
            </div>
            {form === 'unlink' && (
              <InlineForm
                label="Unlink the contract"
                submitText="Unlink"
                reasonLabel="Reason"
                run={async (reason) => {
                  await api.post(`/projects/${projectId}/contract/unlink`, { reason });
                  return `${c.number} is unlinked from this project.`;
                }}
                onDone={closed}
                onCancel={cancelled}
              />
            )}
          </>
        )}

        {!section && request && (
          <>
            <p><strong>{requestText(request)}</strong></p>
            <p className="meta">You asked for &quot;{request.reference}&quot; as: {relationLabel(request.relation)}, on {longDay(String(request.requestedAt).slice(0, 10))}.</p>
            {view.mayEdit && <button type="button" disabled={busy} onClick={() => void withdraw()}>Withdraw request</button>}
          </>
        )}

        {!section && !request && (
          <>
            <p>No contract linked yet.</p>
            {view.mayEdit && (
              <>
                <button type="button" aria-expanded={form === 'request'} onClick={() => { setNotice(''); setForm('request'); }}>Request link</button>
                {form === 'request' && <RequestForm projectId={projectId} onDone={closed} onCancel={cancelled} />}
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function RequestForm({ projectId, onDone, onCancel }: { projectId: string; onDone: (n: string) => void; onCancel: () => void }) {
  const [reference, setReference] = useState('');
  const [relation, setRelation] = useState<ProjectRelation>('delivers');
  return (
    <InlineForm
      label="Request link"
      submitText="Request link"
      run={async () => {
        const p = referenceProblem(reference);
        if (p) throw new ApiError(p, 400);
        await api.post(`/projects/${projectId}/contract/requests`, { reference: reference.trim(), relation });
        return 'Link requested.';
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      <label>
        Contract number or reference
        <input required maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
        <span className="hint">For example C-0142. Kainow does not say whether such a contract exists; if it does, its handlers are asked to confirm.</span>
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
