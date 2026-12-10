import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, replyLost } from '../api.ts';
import {
  type Attempt, type ProjectContractView, type ProjectRelation, type ProposalPrefill, RELATION_CHOICES, STATUS_LABEL, cancelledText, longDay, proposalPrefill, readSectionOpen,
  referenceProblem, relationLabel, sectionControls, requestText, startLabel, writeSectionOpen,
} from '../contracts.ts';
import { InlineForm, errText } from './ContractForms.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

/**
 * A project's contract, or null while the register is Off (or for an external partner). The register is asked first,
 * because the project's own address answers 404 then, and the browser would log that as an error on every project page.
 */
export async function loadProjectContract(projectId: string): Promise<ProjectContractView | null> {
  const me = await api.get<{ enabled: boolean }>('/contracts/me');
  return me.enabled === true ? api.get<ProjectContractView>(`/projects/${projectId}/contract`) : null;
}

type Form = 'request' | 'link' | 'unlink' | null;

/**
 * The project's Contract section (D169, design §12): a button-headed disclosure, open at first, its state remembered for
 * this person on this project. It shows nothing while the register is Off, for an external partner, or while the project
 * is Not required. What it shows is read live from the register: the summary only, never the value or amounts.
 */
export function ProjectContract({ projectId, canPropose, onPropose }: {
  projectId: string;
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

  /** `afterLost`: read again after a change without an answer. If this gets none either, what is shown stays, with its warning. */
  const load = useCallback((afterLost = false) => {
    // 404 (the register is Off, or an external partner) and any other refusal: nothing is shown.
    loadProjectContract(projectId).then(setView, (e) => {
      if (!(afterLost && replyLost(e))) setView(null);
    });
  }, [projectId]);
  useEffect(() => load(), [load]);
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
  const cancelled = (attempt: Attempt) => {
    setForm(null);
    setNotice(cancelledText(attempt));
    setFocusStatus((x) => x + 1);
    if (attempt === 'lost') load(true);
  };
  const { section, request } = view;
  const c = section?.contract;
  const next = c ? proposalPrefill(c.nextObligation) : null;
  const ctl = sectionControls(view);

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
    <Box labelledBy="pc-heading">
      <h2 id="pc-heading" className="box-title">
        <button type="button" className="disclosure" aria-expanded={open} aria-controls="pc-body" onClick={toggle}>Contract</button>
      </h2>
      <div id="pc-body" hidden={!open}>
        <p ref={status} role="status" tabIndex={-1} className="status-line">{notice}</p>
        {problem && <Notice tone="error">{problem}</Notice>}

        {c && section && (
          <>
            <p><strong>{relationLabel(section.relation)}</strong>{section.inherited && <span className="meta"> · From the parent project</span>}</p>
            <dl className="facts">
              <div><dt>Contract</dt><dd>{c.number}{c.canOpen && <> · <a href={`#/contracts/${c.id}`}>Open contract<span className="visually-hidden"> {c.number}</span></a></>}</dd></div>
              <div><dt>Title</dt><dd>{c.title}</dd></div>
              <div><dt>Category</dt><dd>{c.category.name}</dd></div>
              <div><dt>Counterparty</dt><dd>{c.counterparty}</dd></div>
              <div><dt>Status</dt><dd>{STATUS_LABEL[c.status] ?? c.status}</dd></div>
              <div><dt>{startLabel(c.oneOff)}</dt><dd>{longDay(c.startOn)}</dd></div>
              <div><dt>Ends</dt><dd>{c.endOn ? longDay(c.endOn) : 'No end date'}</dd></div>
              <div><dt>Owner</dt><dd>{c.owner.name}</dd></div>
              <div><dt>PIC</dt><dd>{c.pic.name}</dd></div>
              <div><dt>Next obligation</dt><dd>{c.nextObligation ? `${c.nextObligation.title}, due ${longDay(c.nextObligation.dueOn)}` : 'None open'}</dd></div>
            </dl>
            <div className="inline-form contract-actions" role="group" aria-label="Contract actions">
              {next && canPropose && <Button type="button" onClick={() => onPropose(next)}>Propose as task</Button>}
              {ctl.unlink && (
                <Button type="button" aria-expanded={form === 'unlink'} aria-controls="pc-form" onClick={() => { setNotice(''); setForm('unlink'); }}>Unlink</Button>
              )}
            </div>
            {form === 'unlink' && (
              <div id="pc-form"><InlineForm
                label="Unlink the contract"
                submitText="Unlink"
                reasonLabel="Reason"
                run={async (reason) => {
                  await api.post(`/projects/${projectId}/contract/unlink`, { reason });
                  return `${c.number} is unlinked from this project.`;
                }}
                onDone={closed}
                onCancel={cancelled}
              /></div>
            )}
          </>
        )}

        {request && (!section || section.inherited) && (
          <>
            <p><strong>{requestText(request)}</strong></p>
            <p className="meta">You asked for &quot;{request.reference}&quot; as: {relationLabel(request.relation)}, on {longDay(String(request.requestedAt).slice(0, 10))}.</p>
            {ctl.withdraw && <Button variant="danger" type="button" disabled={busy} onClick={() => void withdraw()}>Withdraw request</Button>}
          </>
        )}

        {(!section || section.inherited) && !request && (
          <>
            {!section && <p>No contract linked yet.</p>}
            {section?.inherited && <p className="meta">This project may name its own contract instead of its parent&apos;s.</p>}
            <div className="inline-form" role="group" aria-label="Link a contract">
              {ctl.link && (
                <Button type="button" aria-expanded={form === 'link'} aria-controls="pc-form" onClick={() => { setNotice(''); setForm(form === 'link' ? null : 'link'); }}>Link contract</Button>
              )}
              {ctl.requestLink && (
                <Button type="button" aria-expanded={form === 'request'} aria-controls="pc-form" onClick={() => { setNotice(''); setForm(form === 'request' ? null : 'request'); }}>Request link</Button>
              )}
            </div>
            <div id="pc-form">
              {form === 'link' && ctl.link && <LinkContractForm projectId={projectId} onDone={closed} onCancel={cancelled} />}
              {form === 'request' && ctl.requestLink && <RequestForm projectId={projectId} onDone={closed} onCancel={cancelled} />}
            </div>
          </>
        )}
      </div>
    </Box>
  );
}

/** A handler links one of the contracts they handle straight to this project. */
function LinkContractForm({ projectId, onDone, onCancel }: { projectId: string; onDone: (n: string) => void; onCancel: (attempt: Attempt) => void }) {
  const [contracts, setContracts] = useState<Array<{ id: string; number: string; title: string }>>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [contractId, setContractId] = useState('');
  const [relation, setRelation] = useState<ProjectRelation>('delivers');
  useEffect(() => {
    let stale = false;
    api.get<Array<{ id: string; number: string; title: string }>>('/contracts/handled').then((r) => !stale && setContracts(r), (e) => !stale && setLoadError(errText(e)));
    return () => {
      stale = true;
    };
  }, []);
  return (
    <InlineForm
      label="Link contract"
      submitText="Link contract"
      run={async () => {
        await api.post(`/contracts/${contractId}/links`, { projectId, relation });
        return `${contracts.find((c) => c.id === contractId)?.number ?? 'The contract'} is linked to this project.`;
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      {loadError && <Notice tone="error">{loadError}</Notice>}
      <label>
        Contract
        <select required value={contractId} onChange={(e) => setContractId(e.target.value)}>
          <option value="">Choose a contract</option>
          {contracts.map((c) => <option key={c.id} value={c.id}>{c.number} {c.title}</option>)}
        </select>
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

function RequestForm({ projectId, onDone, onCancel }: { projectId: string; onDone: (n: string) => void; onCancel: (attempt: Attempt) => void }) {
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
