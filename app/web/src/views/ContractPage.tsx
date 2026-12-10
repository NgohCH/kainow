import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, replyLost } from '../api.ts';
import {
  type Attempt, type ContractPageData, type ContractsMe, type FullPage, type PageObligation, OBLIGATION_STATUS_LABEL, RENEWAL_LABEL, STATUS_LABEL,
  amountText, cancelledText, eventText, isSigned, longDay, repeatText, signedText, startLabel, statusText, termNoText, termText, typeLabel, valueText,
} from '../contracts.ts';
import { formatWhen } from '../format.ts';
import { type Column, DataTable } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { ContractEditor, DoneForm, EndForm, ObligationEditor, ObligationReasonForm, RenewForm, SignForm, useLookups } from './ContractForms.tsx';
import { ContractLinks } from './ContractLinks.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Empty } from '../ui/Empty.tsx';

/** What is open on the page: a form for the contract itself, or one for an obligation. */
type Open = { kind: 'edit' | 'sign' | 'renew' | 'terminate' | 'close' | 'withdraw' | 'add-obligation' } | { kind: 'done' | 'waive' | 'cancel' | 'edit-obligation'; id: string } | null;

const when = (iso: string) => formatWhen(iso);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** `#/contracts/<id>`: every field, the actions this person may take, obligations (open first), terms, links and history. */
export function ContractPage({ contractId, meId, meName, me }: { contractId: string; meId: string; meName: string; me: ContractsMe }) {
  const [data, setData] = useState<ContractPageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState('');
  const status = useRef<HTMLParagraphElement>(null);
  const [focusStatus, setFocusStatus] = useState(0);

  /** `afterLost`: read again after a change without an answer. If this gets none either, what is shown stays, with its warning. */
  const load = useCallback((afterLost = false) => {
    api.get<ContractPageData>(`/contracts/${contractId}`).then(
      (r) => {
        setData(r);
        setError(null);
      },
      (e) => {
        if (afterLost && replyLost(e)) return;
        if (e instanceof ApiError && e.status === 404) setGone(true);
        else setError(e instanceof ApiError ? e.message : 'The contract could not be read. Try again.');
      },
    );
  }, [contractId]);
  useEffect(() => load(), [load]);
  // Focus moves to the status line when an inline form has closed.
  useEffect(() => {
    if (focusStatus > 0) status.current?.focus();
  }, [focusStatus]);

  const lookups = useLookups({ categories: data?.access === 'full' ? [data.category] : [], people: data ? [data.owner, data.pic] : [] }, { id: meId, name: meName });
  const people = lookups.people;

  if (gone) return <><PageHeader crumbs={[{ text: 'Contracts', href: '#/contracts' }]} title="Contract not found" /><p>There is no contract here that you may see.</p></>;
  if (error) return <><PageHeader crumbs={[{ text: 'Contracts', href: '#/contracts' }]} title="Contract" /><Notice tone="error">{error}</Notice></>;
  if (!data) return <><PageHeader crumbs={[{ text: 'Contracts', href: '#/contracts' }]} title="Contract" /><p className="meta" role="status">Loading the contract…</p></>;

  const closeForm = (n: string) => {
    setOpen(null);
    setNotice(n);
    setFocusStatus((x) => x + 1);
    load();
  };
  const cancelForm = (attempt: Attempt) => {
    setOpen(null);
    setNotice(cancelledText(attempt));
    setFocusStatus((x) => x + 1);
    if (attempt === 'lost') load(true);
  };
  const header = (action?: ReactNode) => (
    <PageHeader crumbs={[{ text: 'Contracts', href: '#/contracts' }]} title={`${data.number} ${data.title}`} action={action} />
  );
  const statusLine = (text: string) => (
    <p ref={status} role="status" tabIndex={-1} className="status-line">
      <strong>Status: {text}.</strong> {notice}
    </p>
  );

  if (data.access === 'summary') {
    return (
      <>
        {header()}
        {statusLine(STATUS_LABEL[data.status] ?? data.status)}
        <Box labelledBy="ct-sum">
          <h2 id="ct-sum" className="box-title">Summary</h2>
          <dl className="facts">
            <Row label="Category">{data.category.name}</Row>
            <Row label="Counterparty">{data.counterparty}</Row>
            <Row label={startLabel(data.oneOff)}>{longDay(data.startOn)}</Row>
            <Row label="Ends">{data.endOn ? longDay(data.endOn) : 'No end date'}</Row>
            <Row label="Owner">{data.owner.name}</Row>
            <Row label="PIC">{data.pic.name}</Row>
          </dl>
          <p className="hint">You can see the summary and the obligations that are yours.</p>
        </Box>
        <Obligations
          page={null}
          contractId={data.id}
          obligations={data.obligations}
          open={open}
          setOpen={setOpen}
          people={people}
          currencies={lookups.currencies}
          onDone={closeForm}
          onCancel={cancelForm}
          heading="Your obligations"
        />
      </>
    );
  }

  const c: FullPage = data;
  const canHandle = c.mayHandle;
  const ended = c.status === 'closed' || c.status === 'withdrawn';
  const act = (kind: NonNullable<Open>['kind'], text: string) => (
    <Button type="button" key={kind} variant={kind === 'terminate' || kind === 'withdraw' ? 'danger' : 'plain'} aria-expanded={open?.kind === kind} onClick={() => { setNotice(''); setOpen({ kind } as Open); }}>{text}</Button>
  );
  const actions: ReactNode[] = [];
  if (canHandle && !ended) {
    actions.push(act('edit', 'Edit'));
    if (c.status === 'draft') actions.push(act('sign', 'Mark signed'));
    if (c.termKind === 'fixed' && (c.status === 'active' || c.status === 'pending_conditions' || c.status === 'expired')) actions.push(act('renew', 'Renew'));
    if (c.status === 'active' || c.status === 'pending_conditions') actions.push(act('terminate', 'Terminate'));
    if (c.status === 'expired' || c.status === 'terminated' || (c.termKind === 'one_off' && (c.status === 'active' || c.status === 'pending_conditions'))) actions.push(act('close', 'Close'));
    if (c.status === 'draft') actions.push(act('withdraw', 'Withdraw'));
    actions.push(act('add-obligation', 'Add obligation'));
  }
  const statusWords = statusText(c, c.startOn);

  return (
    <>
      {header()}
      {statusLine(statusWords)}
      {actions.length > 0 && <div className="inline-form contract-actions" role="group" aria-label="Contract actions">{actions}</div>}
      {open?.kind === 'edit' && <Box><ContractEditor page={c} categoryIds={me.handles} lookups={{ ...lookups, people }} meId={meId} onDone={(n) => closeForm(n)} onCancel={cancelForm} /></Box>}
      {open?.kind === 'sign' && <Box><SignForm page={c} onDone={closeForm} onCancel={cancelForm} /></Box>}
      {open?.kind === 'renew' && <Box><RenewForm page={c} currencies={lookups.currencies} onDone={closeForm} onCancel={cancelForm} /></Box>}
      {(open?.kind === 'terminate' || open?.kind === 'close' || open?.kind === 'withdraw') && (
        <Box><EndForm page={c} kind={open.kind} onDone={closeForm} onCancel={cancelForm} /></Box>
      )}
      {open?.kind === 'add-obligation' && <Box><ObligationEditor page={c} people={people} currencies={lookups.currencies} onDone={closeForm} onCancel={cancelForm} /></Box>}

      <Box labelledBy="ct-fields">
        <h2 id="ct-fields" className="box-title">Details</h2>
        <dl className="facts">
          <Row label="Status">{statusWords}</Row>
          {c.statusReason && <Row label="Reason">{c.statusReason}</Row>}
          {c.closingNote && <Row label="Closing note">{c.closingNote}</Row>}
          <Row label="Category">{c.category.name}{c.category.financial ? ' (Financial)' : ''}</Row>
          <Row label="Counterparty">{c.counterparty}</Row>
          {c.reference && <Row label="Reference">{c.reference}</Row>}
          <Row label="Department">{c.department?.name ?? 'None'}</Row>
          <Row label="Owner">{c.owner.name}</Row>
          <Row label="PIC">{c.pic.name}</Row>
          <Row label="Term">{termText(c)}</Row>
          {c.termKind === 'fixed' && <Row label="Renewal">{c.renewal ? RENEWAL_LABEL[c.renewal] : 'None'}</Row>}
          {c.termKind === 'fixed' && <Row label="Notice period">{c.noticeDays === null ? 'None' : `${c.noticeDays} days`}</Row>}
          {c.noticeDeadline && <Row label="Notice deadline">{longDay(c.noticeDeadline)}</Row>}
          <Row label="Signed on">{signedText({ signedOn: c.signedOn, signed: isSigned(c) })}</Row>
          <Row label="Conditional">{c.conditional ? 'Yes' : 'No'}</Row>
          <Row label="Value">{valueText(c.value)}</Row>
          <Row label="Document reference">{c.documentRef ?? 'None'}</Row>
          <Row label="Notes">{c.notes ?? 'None'}</Row>
          <Row label="Current term">Term {c.termNo}</Row>
          <Row label="Your access">{c.level === 'handle' ? 'Handle' : c.level === 'read' ? 'Read' : 'Owner or PIC'}</Row>
        </dl>
      </Box>

      <Obligations
        page={c}
        contractId={c.id}
        obligations={c.obligations}
        open={open}
        setOpen={setOpen}
        people={people}
        currencies={lookups.currencies}
        onDone={closeForm}
        onCancel={cancelForm}
        heading="Obligations"
      />

      <Box labelledBy="ct-terms">
        <h2 id="ct-terms" className="box-title">Terms and renewals</h2>
        {c.terms.length === 0 ? (
          <p className="meta">The first term is recorded when the contract is marked signed.</p>
        ) : (
          <DataTable
            caption="List of terms"
            captionHidden
            rows={c.terms}
            rowKey={(t) => String(t.termNo)}
            empty="No terms yet."
            columns={[
              { key: 'no', header: 'Term', cell: termNoText },
              { key: 'start', header: 'Starts', cell: (t) => longDay(t.startOn) },
              { key: 'end', header: 'Ends', cell: (t) => (t.endOn ? longDay(t.endOn) : 'No end date') },
              { key: 'value', header: 'Value', cell: (t) => valueText(t.value) },
              { key: 'doc', header: 'Document reference', cell: (t) => t.documentRef ?? 'None' },
              { key: 'by', header: 'Recorded', cell: (t) => `${when(t.at)}${t.actor ? ` by ${t.actor}` : ''}${t.reason ? `: ${t.reason}` : ''}`, wide: true },
            ]}
          />
        )}
      </Box>

      <ContractLinks contractId={c.id} projects={c.projects} requests={c.linkRequests} canHandle={canHandle && !ended} onDone={closeForm} onCancel={cancelForm} />

      <Box labelledBy="ct-history">
        <h2 id="ct-history" className="box-title">History</h2>
        {c.events.length === 0 ? (
          <Empty>Nothing recorded yet.</Empty>
        ) : (
          <ol className="plain">
            {[...c.events].reverse().map((e) => (
              <li key={e.id}>
                <strong>{eventText(e.kind, e.detail)}</strong>
                <span className="meta"> · {when(e.at)} · {e.actor ?? 'Kainow'}</span>
                {e.reason && <span> · {e.reason}</span>}
              </li>
            ))}
          </ol>
        )}
      </Box>
    </>
  );
}

function Obligations({ page, contractId, obligations, open, setOpen, people, currencies, onDone, onCancel, heading }: {
  page: FullPage | null;
  contractId: string;
  obligations: PageObligation[];
  open: Open;
  setOpen: (o: Open) => void;
  people: { id: string; name: string }[];
  currencies: string[];
  onDone: (n: string) => void;
  onCancel: (attempt: Attempt) => void;
  heading: string;
}) {
  const mayHandle = page?.mayHandle === true && page.status !== 'closed' && page.status !== 'withdrawn';
  const full = page !== null;
  const button = (kind: 'done' | 'waive' | 'cancel' | 'edit-obligation', text: string, o: PageObligation) => (
    <Button type="button" key={kind} variant={kind === 'cancel' ? 'danger' : 'plain'} aria-expanded={open !== null && 'id' in open && open.id === o.id && open.kind === kind} onClick={() => setOpen({ kind, id: o.id })}>
      {text}<span className="visually-hidden"> {o.title}</span>
    </Button>
  );
  const columns: Column<PageObligation>[] = [
    { key: 'type', header: 'Type', cell: (o) => typeLabel(o.type) },
    { key: 'title', header: 'Obligation', cell: (o) => <span>{o.title}{o.auto && <span className="meta"> (made by Kainow)</span>}</span> },
    { key: 'due', header: 'Due', cell: (o) => longDay(o.dueOn), sortValue: (o) => o.dueOn },
    { key: 'pic', header: 'PIC', cell: (o) => o.pic.name },
    ...(full ? [{ key: 'amount', header: 'Amount', cell: (o: PageObligation) => amountText(o.amount, o.currency) }] : []),
    { key: 'repeat', header: 'Repeats', cell: (o) => repeatText(o.repeat) },
    {
      key: 'status',
      header: 'Status',
      cell: (o) => (
        <span>
          {OBLIGATION_STATUS_LABEL[o.status] ?? o.status}
          {o.status === 'done' && o.doneOn ? ` on ${longDay(o.doneOn)}` : ''}
          {o.reason ? <span className="meta"> · {o.reason}</span> : null}
          {o.note ? <span className="meta"> · {o.note}</span> : null}
          {o.evidenceRef ? <span className="meta"> · Evidence: {o.evidenceRef}</span> : null}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      wide: true,
      cell: (o) =>
        o.status !== 'open' ? null : (
          <div className="inline-form">
            {o.mayMarkDone && button('done', 'Mark done', o)}
            {mayHandle && button('waive', 'Waive', o)}
            {mayHandle && button('cancel', 'Cancel obligation', o)}
            {mayHandle && button('edit-obligation', 'Edit', o)}
          </div>
        ),
    },
  ];
  const target = open && 'id' in open ? obligations.find((o) => o.id === open.id) : undefined;
  const form = open && 'id' in open && target ? (
    open.kind === 'done' ? <DoneForm page={{ id: contractId }} currencies={currencies} obligation={target} onDone={onDone} onCancel={onCancel} />
    : open.kind === 'edit-obligation' && page ? <ObligationEditor page={page} obligation={target} people={people} currencies={currencies} onDone={onDone} onCancel={onCancel} />
    : open.kind === 'waive' || open.kind === 'cancel' ? <ObligationReasonForm page={{ id: contractId }} obligation={target} kind={open.kind} onDone={onDone} onCancel={onCancel} />
    : null
  ) : null;
  return (
    <Box labelledBy="ct-obl">
      <h2 id="ct-obl" className="box-title">{heading}</h2>
      {obligations.length === 0 ? (
        <Empty>No obligations yet.</Empty>
      ) : (
        <DataTable caption="List of obligations" captionHidden rows={obligations} rowKey={(o) => o.id} empty="No obligations yet." columns={columns} />
      )}
      {form && <Box className="contract-form">{form}</Box>}
    </Box>
  );
}
