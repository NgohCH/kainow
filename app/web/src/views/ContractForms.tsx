import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { ApiError, api, replyLost } from '../api.ts';
import {
  type Attempt, type ContractForm, type FullPage, type Named, type PageObligation, type RepeatForm, NO_REPEAT, OBLIGATION_TYPES, WITH_AMOUNT,
  AMOUNT_BOTH, cancelHint, changedFields, contractBody, hasContractDate, isSigned, mergeNamed, nextReviewBody, nextReviewHint, noticeProblem, pairProblem, reasonNeeded, reasonProblem, repeatBody, repeatForm, startLabel, todayText,
  longDay,
} from '../contracts.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { DateField } from '../ui/DateField.tsx';

/** The server's own words on a refusal (400, 403, 409, 404); a plain line for anything else. */
export const errText = (e: unknown): string => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/** The people, categories, departments and currencies the pickers offer (`GET /contracts/lookups`). */
export interface Lookups {
  categories: Named[];
  people: Named[];
  departments: Named[];
  currencies: string[];
}
export const NO_LOOKUPS: Lookups = { categories: [], people: [], departments: [], currencies: [] };

/**
 * The pickers' lists, from the one lookups route: the categories this person handles, the organisation's active people,
 * the central departments and the enabled currencies. What the page already shows (the contract's own category, owner and
 * PIC, this person) stays in the lists even if the route has not answered or no longer names them.
 */
export function useLookups(seen: { categories: Named[]; people: Named[] }, me: { id: string; name: string } | null): Lookups {
  const [extra, setExtra] = useState<Lookups>(NO_LOOKUPS);
  useEffect(() => {
    let stale = false;
    api.get<Partial<Lookups>>('/contracts/lookups').then(
      (r) => !stale && setExtra({ categories: r.categories ?? [], people: r.people ?? [], departments: r.departments ?? [], currencies: r.currencies ?? [] }),
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, []);
  return {
    categories: mergeNamed(seen.categories, extra.categories),
    people: mergeNamed(seen.people, extra.people, me ? [{ id: me.id, name: me.name }] : []),
    departments: extra.departments,
    currencies: extra.currencies,
  };
}

/**
 * An inline form: its fields, an optional reason, a submit button and Cancel. Errors stay inside it in words. When it
 * closes, the page moves focus to its status line (`onDone` and `onCancel`). Cancel waits while the change is being sent.
 */
export function InlineForm({ label, submitText, reasonLabel, reasonRequired = true, danger = false, run, onDone, onCancel, children }: {
  label: string;
  submitText: string;
  /** The confirm step of a destructive action (terminate, withdraw, cancel): the danger button instead of the main one. */
  danger?: boolean;
  /** Left out: no reason box. */
  reasonLabel?: string;
  reasonRequired?: boolean;
  /** Sends the change; returns the words for the status line. */
  run: (reason: string) => Promise<string>;
  onDone: (notice: string) => void;
  onCancel: (attempt: Attempt) => void;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const attempt = useRef<Attempt>('none');
  const first = useRef<HTMLFormElement>(null);
  const send = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea')?.focus();
  }, []);
  // The button loses focus while it is disabled.
  useEffect(() => {
    if (error && !busy && document.activeElement === document.body) send.current?.focus();
  }, [error, busy]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (reasonLabel && (reasonRequired || reason.trim() !== '')) {
      const p = reasonProblem(reason);
      if (p) return setError(p);
    }
    setBusy(true);
    try {
      onDone(await run(reason.trim()));
    } catch (err) {
      // Once an answer was lost, a later refusal does not tell what the first attempt did.
      if (attempt.current !== 'lost') attempt.current = replyLost(err) ? 'lost' : 'refused';
      setError(errText(err));
      setBusy(false);
    }
  }
  return (
    <form ref={first} className="stack" aria-label={label} onSubmit={(e) => void submit(e)}>
      {children}
      {reasonLabel && (
        <label>
          {reasonLabel}
          <textarea required={reasonRequired} rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="inline-form">
        <Button ref={send} type="submit" variant={danger ? 'danger' : 'main'} disabled={busy}>{submitText}</Button>
        <Button type="button" disabled={busy} onClick={() => onCancel(attempt.current)}>Cancel</Button>
      </div>
    </form>
  );
}

function PersonSelect({ label, value, onChange, people }: { label: string; value: string; onChange: (v: string) => void; people: Named[] }) {
  return (
    <label>
      {label}
      <select required value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a person</option>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  );
}

function MoneyFields({ amount, currency, currencies, onAmount, onCurrency, amountLabel, optionalHint }: {
  currencies: string[]; amount: string; currency: string; onAmount: (v: string) => void; onCurrency: (v: string) => void; amountLabel: string; optionalHint?: string;
}) {
  const choices = currencies.includes(currency) || !currency ? currencies : [currency, ...currencies];
  return (
    <div className="inline-form">
      <label>
        {amountLabel}
        <input inputMode="decimal" value={amount} onChange={(e) => onAmount(e.target.value)} />
      </label>
      <label>
        Currency
        <select value={currency} onChange={(e) => onCurrency(e.target.value)}>
          <option value="">None</option>
          {choices.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      {optionalHint && <span className="hint">{optionalHint}</span>}
    </div>
  );
}

const EMPTY_FORM = (me: string): ContractForm => ({
  reference: '', title: '', categoryId: '', counterparty: '', departmentId: '', ownerId: me, picId: me, termKind: 'fixed', startOn: '', endOn: '', reviewOn: '',
  renewal: 'none', noticeDays: '', conditional: false, valueAmount: '', valueCurrency: '', documentRef: '', notes: '',
});

/** The form of a stored contract. */
export function formFromPage(c: FullPage): ContractForm {
  return {
    reference: c.reference ?? '', title: c.title, categoryId: c.category.id, counterparty: c.counterparty, departmentId: c.department?.id ?? '', ownerId: c.owner.id,
    picId: c.pic.id, termKind: c.termKind, startOn: c.startOn, endOn: c.endOn ?? '', reviewOn: c.reviewOn ?? '', renewal: c.renewal ?? 'none',
    noticeDays: c.noticeDays === null ? '' : String(c.noticeDays), conditional: c.conditional, valueAmount: c.value?.amount ?? '', valueCurrency: c.value?.currency ?? '',
    documentRef: c.documentRef ?? '', notes: c.notes ?? '',
  };
}

/**
 * A new contract (it starts as a Draft) or the edit of one. Signing is "Mark signed"; the edit offers the signed date only
 * for a contract signed without one, to add it.
 * Changing the owner, PIC, dates or value after the Draft asks for a reason.
 */
export function ContractEditor({ page, categoryIds, lookups, meId, onDone, onCancel }: {
  page?: FullPage;
  /** The categories this person handles (new contract: the choice). */
  categoryIds: string[];
  lookups: Lookups;
  meId: string;
  onDone: (notice: string, id: string) => void;
  onCancel: (attempt: Attempt) => void;
}) {
  const [f, setF] = useState<ContractForm>(page ? formFromPage(page) : EMPTY_FORM(meId));
  const set = <K extends keyof ContractForm>(k: K, v: ContractForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const text = (k: 'reference' | 'title' | 'counterparty' | 'startOn' | 'endOn' | 'reviewOn' | 'noticeDays' | 'documentRef' | 'notes') => ({
    value: f[k],
    onChange: (e: { target: { value: string } }) => set(k, e.target.value),
  });
  const categories = page ? lookups.categories : lookups.categories.filter((c) => categoryIds.includes(c.id));
  const [signedOn, setSignedOn] = useState('');
  const body = signedOn ? { ...contractBody(f), signedOn } : contractBody(f);
  const changed = page ? changedFields(contractBody(formFromPage(page)), body) : [];
  const needsReason = page ? reasonNeeded(changed, page.status) : false;
  const fixed = f.termKind === 'fixed';
  return (
    <InlineForm
      label={page ? `Edit ${page.number}` : 'Add a contract'}
      submitText={page ? 'Save changes' : 'Add contract'}
      reasonLabel={needsReason ? 'Reason for the change' : undefined}
      run={async (reason) => {
        const problem = pairProblem(f.valueAmount, f.valueCurrency) ?? noticeProblem(fixed ? f.noticeDays : '');
        if (problem) throw new ApiError(problem, 400);
        if (page) {
          if (changed.length === 0) throw new ApiError('Nothing to change.', 400);
          await api.patch(`/contracts/${page.id}`, needsReason ? { ...body, reason } : body);
          onDone('Changes saved.', page.id);
          return 'Changes saved.';
        }
        const r = await api.post<{ id: string; number: string }>('/contracts', body);
        onDone(`${r.number} added as a draft.`, r.id);
        return `${r.number} added as a draft.`;
      }}
      onDone={() => undefined}
      onCancel={onCancel}
    >
      <label>
        Title
        <input required maxLength={200} {...text('title')} />
      </label>
      <label>
        Category
        <select required value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
          <option value="">Choose a category</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          {page && !categories.some((c) => c.id === page.category.id) && <option value={page.category.id}>{page.category.name}</option>}
        </select>
      </label>
      <label>
        Counterparty
        <input required maxLength={200} {...text('counterparty')} />
      </label>
      <label>
        Reference (optional)
        <input maxLength={100} {...text('reference')} />
        <span className="hint">The organisation's own number for the contract. It must be different on every contract.</span>
      </label>
      <label>
        Department (optional)
        <select value={f.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
          <option value="">None</option>
          {lookups.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>
      <PersonSelect label="Owner" value={f.ownerId} onChange={(v) => set('ownerId', v)} people={lookups.people} />
      <PersonSelect label="PIC (follows it up day to day)" value={f.picId} onChange={(v) => set('picId', v)} people={lookups.people} />
      <label>
        Term
        <select value={f.termKind} onChange={(e) => set('termKind', e.target.value as ContractForm['termKind'])}>
          <option value="fixed">Fixed period</option>
          <option value="open">Open-ended</option>
          <option value="one_off">One-off</option>
        </select>
      </label>
      <DateField label={startLabel(f.termKind === 'one_off')} required {...text('startOn')} />
      {fixed && (
        <>
          <DateField label="End date" required {...text('endOn')} />
          <label>
            Renewal
            <select value={f.renewal} onChange={(e) => set('renewal', e.target.value)}>
              <option value="none">Does not renew</option>
              <option value="auto">Renews automatically</option>
              <option value="decision">Renewal by decision</option>
            </select>
          </label>
          <label>
            Notice period in days (optional)
            <input inputMode="numeric" {...text('noticeDays')} />
            <span className="hint">Kainow shows the notice deadline: the end date less this many days.</span>
          </label>
        </>
      )}
      {f.termKind === 'open' && (
        <DateField label="Review date (recommended)" {...text('reviewOn')} hint={<span className="hint">Kainow reminds the PIC and owner before this date.</span>} />
      )}
      {page && isSigned(page) && !page.signedOn && (
        <DateField label="Signed on (optional, not recorded yet)" max={todayText()} value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
      )}
      <label className="check">
        <input type="checkbox" checked={f.conditional} onChange={(e) => set('conditional', e.target.checked)} />
        Conditional: it waits in Pending conditions until its conditions are done or waived
      </label>
      <MoneyFields currencies={lookups.currencies} amountLabel="Value (optional)" amount={f.valueAmount} currency={f.valueCurrency} onAmount={(v) => set('valueAmount', v)} onCurrency={(v) => set('valueCurrency', v)} optionalHint="Give both the value and its currency, or neither." />
      <label>
        Document reference (optional)
        <input maxLength={300} {...text('documentRef')} />
        <span className="hint">Where the signed copy is kept, for example "Legal vault, LV-2026-031". Kainow never stores the file.</span>
      </label>
      <label>
        Notes (optional)
        <textarea rows={3} maxLength={2000} {...text('notes')} />
      </label>
    </InlineForm>
  );
}

/** Mark signed: needs the signing date, or that it isn't known. */
export function SignForm({ page, onDone, onCancel }: { page: FullPage; onDone: (n: string) => void; onCancel: (attempt: Attempt) => void }) {
  const [signedOn, setSignedOn] = useState('');
  const [notKnown, setNotKnown] = useState(false);
  return (
    <InlineForm
      label={`Mark ${page.number} signed`}
      submitText="Mark signed"
      run={async () => {
        const r = await api.post<{ status: string }>(`/contracts/${page.id}/sign`, notKnown ? { dateNotKnown: true } : { signedOn });
        return r.status === 'pending_conditions' ? 'Marked signed. It is waiting for its conditions.' : 'Marked signed. It is now active.';
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      <DateField label="Signed on" required={!notKnown} disabled={notKnown} max={todayText()} value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
      <label className="check">
        <input
          type="checkbox"
          checked={notKnown}
          onChange={(e) => {
            setNotKnown(e.target.checked);
            if (e.target.checked) setSignedOn('');
          }}
        />
        Signing date not known
      </label>
      {page.conditional && <p className="hint">A conditional contract needs its conditions added before it can be marked signed.</p>}
    </InlineForm>
  );
}

export function RenewForm({ page, currencies, onDone, onCancel }: { page: FullPage; currencies: string[]; onDone: (n: string) => void; onCancel: (attempt: Attempt) => void }) {
  const [endOn, setEndOn] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('');
  const [documentRef, setDocumentRef] = useState('');
  return (
    <InlineForm
      label={`Renew ${page.number}`}
      submitText="Renew"
      reasonLabel="Reason for the renewal"
      run={async (reason) => {
        const problem = pairProblem(amount, currency);
        if (problem) throw new ApiError(problem, 400);
        const money = amount.replace(/,/g, '').trim() !== '' && currency !== '';
        await api.post(`/contracts/${page.id}/renew`, {
          endOn,
          reason,
          ...(money ? { valueAmount: amount.replace(/,/g, '').trim(), valueCurrency: currency } : {}),
          ...(documentRef.trim() ? { documentRef: documentRef.trim() } : {}),
        });
        return 'Renewed. The new term is in the term history.';
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      <DateField label="New end date" required value={endOn} onChange={(e) => setEndOn(e.target.value)} hint={<span className="hint">Now ends on {page.endOn ? longDay(page.endOn) : 'no set date'}.</span>} />
      <MoneyFields currencies={currencies} amountLabel="New value (optional)" amount={amount} currency={currency} onAmount={setAmount} onCurrency={setCurrency} optionalHint="Leave empty to keep the current value." />
      <label>
        New document reference (optional)
        <input maxLength={300} value={documentRef} onChange={(e) => setDocumentRef(e.target.value)} />
      </label>
    </InlineForm>
  );
}

const END_WORDS = {
  terminate: { submit: 'Terminate', done: 'Terminated.', reason: 'Reason for ending it early' },
  close: { submit: 'Close', done: 'Closed.', reason: 'Reason for closing it' },
  withdraw: { submit: 'Withdraw', done: 'Withdrawn.', reason: 'Reason for withdrawing it' },
} as const;

/** Terminate, Close or Withdraw: a reason, and for Close an optional closing note. */
export function EndForm({ page, kind, onDone, onCancel }: { page: FullPage; kind: keyof typeof END_WORDS; onDone: (n: string) => void; onCancel: (attempt: Attempt) => void }) {
  const w = END_WORDS[kind];
  const [note, setNote] = useState('');
  return (
    <InlineForm
      label={`${w.submit} ${page.number}`}
      submitText={w.submit}
      reasonLabel={w.reason}
      danger={kind === 'terminate' || kind === 'withdraw'}
      run={async (reason) => {
        await api.post(`/contracts/${page.id}/${kind}`, kind === 'close' && note.trim() ? { reason, closingNote: note.trim() } : { reason });
        return w.done;
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      {kind === 'close' && (
        <label>
          Closing note (optional)
          <textarea rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
    </InlineForm>
  );
}

/**
 * Add or edit an obligation. The type of one made by Kainow can't change, nor can the due date and repeat of its review:
 * they follow the contract's Review date.
 */
export function ObligationEditor({ page, obligation, people, currencies, onDone, onCancel }: {
  page: FullPage;
  currencies: string[];
  obligation?: PageObligation;
  people: Named[];
  onDone: (n: string) => void;
  onCancel: (attempt: Attempt) => void;
}) {
  const [type, setType] = useState(obligation?.type ?? 'payment');
  const [title, setTitle] = useState(obligation?.title ?? '');
  const [dueOn, setDueOn] = useState(obligation?.dueOn ?? '');
  const [picId, setPicId] = useState(obligation?.pic.id ?? page.pic.id);
  const [amount, setAmount] = useState(obligation?.amount ?? '');
  const [currency, setCurrency] = useState(obligation?.currency ?? '');
  const [repeat, setRepeat] = useState<RepeatForm>(obligation ? repeatForm(obligation.repeat) : NO_REPEAT);
  const withAmount = WITH_AMOUNT.has(type);
  const dateOnContract = hasContractDate(obligation);
  const choices = people.some((p) => p.id === picId) ? people : [...people, obligation?.pic ?? page.pic];
  const types = obligation?.auto ? OBLIGATION_TYPES : OBLIGATION_TYPES.filter((t) => t.value !== 'renewal_decision' || obligation?.type === 'renewal_decision');
  return (
    <InlineForm
      label={obligation ? `Edit obligation ${obligation.title}` : 'Add an obligation'}
      submitText={obligation ? 'Save changes' : 'Add obligation'}
      run={async () => {
        const problem = withAmount ? pairProblem(amount, currency, AMOUNT_BOTH) : null;
        if (problem) throw new ApiError(problem, 400);
        const money = withAmount && amount.replace(/,/g, '').trim() !== '' && currency !== '';
        const body = {
          type,
          title: title.trim(),
          dueOn,
          picId,
          amount: money ? amount.replace(/,/g, '').trim() : null,
          currency: money ? currency : null,
          repeat: type === 'condition' ? null : repeatBody(repeat),
        };
        if (obligation) await api.patch(`/contracts/${page.id}/obligations/${obligation.id}`, body);
        else await api.post(`/contracts/${page.id}/obligations`, body);
        return obligation ? 'Obligation saved.' : 'Obligation added.';
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      <label>
        Type
        <select value={type} disabled={obligation?.auto === true} onChange={(e) => setType(e.target.value)}>
          {types.map((t) => <option key={t.value} value={t.value}>{t.text}</option>)}
        </select>
      </label>
      <label>
        Title
        <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      {dateOnContract ? (
        <p className="hint">Due on {longDay(dueOn)}. Change the Review date on the contract instead.</p>
      ) : (
        <DateField label="Due date" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
      )}
      <PersonSelect label="PIC" value={picId} onChange={setPicId} people={choices} />
      {withAmount && <MoneyFields currencies={currencies} amountLabel="Amount (optional)" amount={amount} currency={currency} onAmount={setAmount} onCurrency={setCurrency} />}
      {type !== 'condition' && !dateOnContract && (
        <fieldset>
          <legend>Repeats</legend>
          <div className="inline-form">
            <label>
              How often
              <select value={repeat.every} onChange={(e) => setRepeat({ ...repeat, every: e.target.value as RepeatForm['every'] })}>
                <option value="">Does not repeat</option>
                <option value="week">Every week</option>
                <option value="month">Every month</option>
                <option value="year">Every year</option>
              </select>
            </label>
            {repeat.every === 'month' && (
              <label>
                On day
                <select value={repeat.day} onChange={(e) => setRepeat({ ...repeat, day: e.target.value })}>
                  {Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}</option>)}
                  <option value="last">The last day</option>
                </select>
              </label>
            )}
            {repeat.every !== '' && (
              <label>
                Ends
                <select value={repeat.end} onChange={(e) => setRepeat({ ...repeat, end: e.target.value as RepeatForm['end'] })}>
                  <option value="never">Never</option>
                  <option value="until">On a date</option>
                  <option value="count">After a number of times</option>
                </select>
              </label>
            )}
            {repeat.every !== '' && repeat.end === 'until' && (
              <DateField label="Last due date" required value={repeat.until} onChange={(e) => setRepeat({ ...repeat, until: e.target.value })} />
            )}
            {repeat.every !== '' && repeat.end === 'count' && (
              <label>
                Times (1 to 104)
                <input required inputMode="numeric" value={repeat.count} onChange={(e) => setRepeat({ ...repeat, count: e.target.value })} />
              </label>
            )}
          </div>
        </fieldset>
      )}
    </InlineForm>
  );
}

/** The next review date, for the contract's review only; from tomorrow on. */
function NextReviewField({ obligation, value, onChange }: { obligation: PageObligation; value: string; onChange: (v: string) => void }) {
  if (!obligation.contractReview) return null;
  return (
    <DateField
      label="Next review date (optional)"
      min={todayText(Date.now() + 86_400_000)}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      hint={<span className="hint">{nextReviewHint(obligation)}</span>}
    />
  );
}

/** Mark done: the date it was done, and optionally a note and where the evidence is kept. */
export function DoneForm({ page, obligation, currencies, onDone, onCancel }: { page: { id: string }; currencies: string[]; obligation: PageObligation; onDone: (n: string) => void; onCancel: (attempt: Attempt) => void }) {
  const [doneOn, setDoneOn] = useState('');
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState('');
  const [nextReviewOn, setNextReviewOn] = useState('');
  return (
    <InlineForm
      label={`Mark ${obligation.title} done`}
      submitText="Mark done"
      run={async () => {
        await api.post(`/contracts/${page.id}/obligations/${obligation.id}/done`, {
          doneOn,
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(evidence.trim() ? { evidenceRef: evidence.trim() } : {}),
          ...nextReviewBody(obligation, nextReviewOn),
        });
        return `${obligation.title} marked done.`;
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      <DateField label="Done on" required max={todayText()} value={doneOn} onChange={(e) => setDoneOn(e.target.value)} />
      <NextReviewField obligation={obligation} value={nextReviewOn} onChange={setNextReviewOn} />
      <label>
        Note (optional)
        <textarea rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label>
        Evidence reference (optional)
        <input maxLength={300} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
      </label>
    </InlineForm>
  );
}

/**
 * Waive or Cancel an obligation: a reason. Waiving the contract's review also offers the next review date; cancelling the
 * one made by Kainow says that it clears the Review date.
 */
export function ObligationReasonForm({ page, obligation, kind, onDone, onCancel }: {
  page: { id: string };
  obligation: PageObligation;
  kind: 'waive' | 'cancel';
  onDone: (n: string) => void;
  onCancel: (attempt: Attempt) => void;
}) {
  const word = kind === 'waive' ? 'Waive' : 'Confirm cancel';
  const [nextReviewOn, setNextReviewOn] = useState('');
  const hint = kind === 'cancel' ? cancelHint(obligation) : null;
  return (
    <InlineForm
      label={`${kind === 'waive' ? 'Waive' : 'Cancel'} ${obligation.title}`}
      submitText={word}
      reasonLabel={kind === 'waive' ? 'Reason for waiving it' : 'Reason for cancelling it'}
      danger={kind === 'cancel'}
      run={async (reason) => {
        await api.post(`/contracts/${page.id}/obligations/${obligation.id}/${kind}`, kind === 'waive' ? { reason, ...nextReviewBody(obligation, nextReviewOn) } : { reason });
        return kind === 'waive' ? `${obligation.title} waived.` : `${obligation.title} cancelled.`;
      }}
      onDone={onDone}
      onCancel={onCancel}
    >
      {hint && <p className="hint">{hint}</p>}
      {kind === 'waive' && <NextReviewField obligation={obligation} value={nextReviewOn} onChange={setNextReviewOn} />}
    </InlineForm>
  );
}
