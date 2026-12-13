import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { formatWhen } from '../format.ts';
import {
  CASE_STATE_TEXT,
  DISCLOSURES_HEADING,
  GRANT_STATUS_TEXT,
  type Grant,
  type ItemKind,
  type ProtectedKeyStatus,
  protectedKeyLines,
  REVEAL_CONFIRMATION,
  type Revealed,
  type Reviewer,
  type SecurityCase,
  WAITING_FOR_KEY_LABEL,
  decideGrant,
  copiesText,
  designateReviewer,
  extendGrant,
  grantActions,
  kindNoun,
  listAdminCases,
  listGrants,
  listReviewers,
  listSecurityCases,
  reasonProblem,
  releaseUnchanged,
  requestGrant,
  revealLines,
  revealOriginal,
  revokeGrant,
  undesignateReviewer,
} from '../quarantine.ts';
import { ReasonDialog } from './DeleteRestore.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import type { Meaning } from '../ui/meanings.ts';
import { rowActionTitle } from '../ui/rowForm.ts';
import { useRowForm } from '../ui/useRowForm.ts';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { Empty } from '../ui/Empty.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/** A button that opens a reason box below it and gives focus back to the button when it closes. */
function ReasonButton({
  label,
  ariaLabel,
  title,
  confirm,
  variant = 'plain',
  onConfirm,
  children,
}: {
  label: string;
  ariaLabel?: string;
  title: string;
  confirm: string;
  variant?: 'plain' | 'danger';
  onConfirm: (reason: string) => Promise<void>;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !open) button.current?.focus();
    was.current = open;
  }, [open]);
  return (
    <>
      <Button ref={button} size="small" variant={variant} aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen((o) => !o)}>
        {label}
      </Button>
      {open && (
        <ReasonDialog
          title={title}
          confirm={confirm}
          danger={variant === 'danger'}
          onClose={() => setOpen(false)}
          onConfirm={async (reason) => {
            await onConfirm(reason);
            setOpen(false);
          }}
        >
          {children}
        </ReasonDialog>
      )}
    </>
  );
}

const caseName = (c: SecurityCase) => `A ${kindNoun(c.kind)} in ${c.project}`;

/** The Known disclosures block of a case: AI requests, emails sent and the audience size. Its heading is one level below the heading it stands under. */
function Disclosures({ c, headingLevel }: { c: SecurityCase; headingLevel: 3 | 4 }) {
  const d = c.disclosures;
  const H = `h${headingLevel}` as 'h3' | 'h4';
  return (
    <div>
      <H>{DISCLOSURES_HEADING}</H>
      <ul className="plain">
        <li>
          {d.aiRequests.length === 0
            ? 'No AI requests sent it.'
            : `${d.aiRequests.length} AI ${d.aiRequests.length === 1 ? 'request' : 'requests'}: ${d.aiRequests.map((r) => `${formatWhen(r.at)}, ${r.provider} ${r.model}`).join('; ')}`}
        </li>
        <li>
          {d.emails.length === 0
            ? 'No emails sent containing it.'
            : `${d.emails.length} ${d.emails.length === 1 ? 'email' : 'emails'} sent: ${d.emails.map((e) => `${formatWhen(e.at)}, ${e.recipients} ${e.recipients === 1 ? 'recipient' : 'recipients'}`).join('; ')}`}
        </li>
        <li>{d.audienceSize} {d.audienceSize === 1 ? 'person' : 'people'} could read the item.</li>
      </ul>
    </div>
  );
}

function CaseLine({ c }: { c: SecurityCase }) {
  const copies = copiesText(c.copiedTo, c.copiedFrom);
  return (
    <>
      <strong>{caseName(c)}</strong>
      <span className="meta">
        {' '}
        Reported by {c.reporter ?? 'Kainow'}, {formatWhen(c.reportedAt)} · {CASE_STATE_TEXT[c.state] ?? c.state}
        {c.closedAt ? `, closed ${formatWhen(c.closedAt)}` : ''}
      </span>
      {c.waitingForKey && <StatusLabel meaning="attention" word={c.label ?? WAITING_FOR_KEY_LABEL} />}
      {copies !== null && <p>{copies}</p>}
      {c.changedSinceCleaning.length > 0 && (
        <ul className="plain">
          {c.changedSinceCleaning.map((x, i) => (
            <li key={i}>{x.table}: {x.label}</li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Reveal original
// ---------------------------------------------------------------------------------------------------------------

/**
 * Reveal original: the holder of a current grant confirms, then sees the item's original text with the secret marked.
 * No copy, download, export, email or AI action is offered. The original lives only in this component's state: it is not
 * written to any storage, and it is dropped when it is hidden, when the page is hidden and when the screen is left.
 */
function RevealOriginal({ c, item }: { c: SecurityCase; item: { kind: ItemKind; id: string; role: string } }) {
  const what = `${item.role === 'reported' ? 'the reported' : 'a confirmed copy,'} ${kindNoun(item.kind)}`;
  const uid = useId();
  const [asking, setAsking] = useState(false);
  const [ticked, setTicked] = useState(false);
  const [shown, setShown] = useState<Revealed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const tick = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const was = useRef(false);

  const hide = useCallback(() => {
    setShown(null);
    setAsking(false);
    setTicked(false);
    setError(null);
  }, []);
  useEffect(() => {
    const away = () => document.visibilityState === 'hidden' && hide();
    document.addEventListener('visibilitychange', away);
    window.addEventListener('hashchange', hide);
    return () => {
      document.removeEventListener('visibilitychange', away);
      window.removeEventListener('hashchange', hide);
    };
  }, [hide]);
  useEffect(() => {
    if (asking) tick.current?.focus();
    else if (was.current && !shown) button.current?.focus();
    was.current = asking || shown !== null;
  }, [asking, shown]);
  useEffect(() => {
    if (shown) heading.current?.focus();
  }, [shown]);

  async function show(e: FormEvent) {
    e.preventDefault();
    if (!ticked || busy) return;
    setBusy(true);
    setError(null);
    try {
      setShown(await revealOriginal(c.caseId, item.kind, item.id));
      setAsking(false);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }

  const lines = shown ? revealLines(shown.kind, shown.values) : [];
  return (
    <div>
      {!shown && (
        <Button type="button" ref={button} aria-expanded={asking} aria-label={`Reveal original of ${what} in ${c.project}`} onClick={() => (asking ? hide() : setAsking(true))}>
          Reveal original{(c.items?.length ?? 0) > 1 ? ` (${what})` : ''}
        </Button>
      )}
      {asking && !shown && (
        <Box className="delete-dialog" role="dialog" aria-modal="false" labelledBy={`${uid}-t`}><form
          className="stack"
          onSubmit={show}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              hide();
            }
          }}
        >
          <h4 id={`${uid}-t`}>Reveal the original</h4>
          <p className="meta">This opens the real credential on screen. Every reveal is recorded with your name. No copy, download, email or AI action is offered.</p>
          <label className="check">
            <input ref={tick} type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} /> {REVEAL_CONFIRMATION}
          </label>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="decision">
            <Button type="submit" variant="main" disabled={!ticked || busy} aria-disabled={!ticked || busy} aria-describedby={ticked ? undefined : `${uid}-why`}>Show the original</Button>
            <Button type="button" onClick={hide}>Cancel</Button>
            {!ticked && <span id={`${uid}-why`} className="hint">Tick the box above first.</span>}
          </div>
        </form></Box>
      )}
      {shown && (
        <Box className="stack" labelledBy={`${uid}-r`}>
          <h4 id={`${uid}-r`} tabIndex={-1} ref={heading}>Original — {what} in {c.project}</h4>
          <Notice tone="warning" live={false}>{shown.notice}</Notice>
          {lines.length === 0 && <Empty>No original text is stored for this item.</Empty>}
          {lines.map((l, i) => (
            <div key={i}>
              <p className="meta">{l.heading}</p>
              <p className="cleaned-text">
                {l.segments.map((s, j) =>
                  s.removed ? (
                    <mark key={j} className="credential-removed" title="the removed credential">
                      <span className="visually-hidden">credential: </span>
                      {s.text}
                    </mark>
                  ) : (
                    <span key={j}>{s.text}</span>
                  ),
                )}
              </p>
            </div>
          ))}
          <div className="decision">
            <Button type="button" onClick={hide}>Hide the original</Button>
          </div>
        </Box>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The security reviewer's view
// ---------------------------------------------------------------------------------------------------------------

/** Request form: pick cases (by reference, never content), a purpose and a duration (default 24 hours). */
function RequestForm({ cases, onSent }: { cases: SecurityCase[]; onSent: () => void }) {
  const uid = useId();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [purpose, setPurpose] = useState('');
  const [hours, setHours] = useState('24');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setSent(false);
    const h = Number(hours);
    if (picked.size === 0) return setError('Pick at least one case.');
    const p = reasonProblem(purpose);
    if (p) return setError(p.replace('reason', 'purpose'));
    if (!Number.isFinite(h) || h < 1) return setError('Ask for at least 1 hour.');
    setBusy(true);
    try {
      await requestGrant([...picked], purpose.trim(), Math.floor(h));
      setPicked(new Set());
      setPurpose('');
      setSent(true);
      onSent();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={submit} noValidate aria-labelledby={`${uid}-h`}>
      <h2 id={`${uid}-h`} className="box-title">Ask to open originals</h2>
      <p className="meta">Another Administrator must approve. Until then nothing opens. Cases are listed by reference only.</p>
      <fieldset className="stack">
        <legend>Cases</legend>
        {cases.length === 0 && <p className="meta">There are no cases.</p>}
        {cases.map((c) => (
          <label key={c.caseId} className="check">
            <input
              type="checkbox"
              checked={picked.has(c.caseId)}
              onChange={() =>
                setPicked((s) => {
                  const n = new Set(s);
                  if (!n.delete(c.caseId)) n.add(c.caseId);
                  return n;
                })
              }
            />{' '}
            {caseName(c)}, reported {formatWhen(c.reportedAt)} ({CASE_STATE_TEXT[c.state] ?? c.state})
          </label>
        ))}
      </fieldset>
      <label htmlFor={`${uid}-p`}>Purpose (1 to 1,000 characters)</label>
      <textarea id={`${uid}-p`} rows={2} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
      <label htmlFor={`${uid}-d`}>Hours of access</label>
      <input id={`${uid}-d`} type="number" min={1} step={1} value={hours} onChange={(e) => setHours(e.target.value)} />
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{sent && <Notice tone="success" live={false}>Asked. The Administrators have been told; you will be told when it is decided.</Notice>}</StatusRegion>
      <div className="decision"><Button type="submit" variant="main" disabled={busy} aria-disabled={busy}>Send the request</Button></div>
    </form>
  );
}

const CASE_MEANING: Record<string, Meaning> = { held: 'attention', cleaned: 'review', released: 'ok', released_unchanged: 'off' };
const GRANT_MEANING: Record<Grant['status'], Meaning> = { waiting: 'review', declined: 'off', revoked: 'off', expired: 'off', current: 'active' };

const grantColumns: Column<Grant>[] = [
  { key: 'purpose', header: 'Purpose', sortValue: (g) => g.purpose.toLowerCase(), cell: (g) => <strong>{g.purpose}</strong> },
  { key: 'status', header: 'Status', sortValue: (g) => g.status, cell: (g) => <StatusLabel meaning={GRANT_MEANING[g.status]} word={GRANT_STATUS_TEXT[g.status]} /> },
  { key: 'cases', header: 'Cases', sortValue: (g) => g.caseIds.length, cell: (g) => `${g.caseIds.length} ${g.caseIds.length === 1 ? 'case' : 'cases'}` },
  { key: 'asked', header: 'Asked', sortValue: (g) => g.requestedAt, cell: (g) => `${formatWhen(g.requestedAt)} for ${g.hours} ${g.hours === 1 ? 'hour' : 'hours'}` },
  {
    key: 'notes',
    header: 'Notes',
    cell: (g) =>
      [
        g.expiresAt && g.status === 'current' ? `Ends ${formatWhen(g.expiresAt)}` : '',
        g.decisionReason ?? '',
        g.revokeReason ? `Revoked: ${g.revokeReason}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
  },
];

const caseColumns: Column<SecurityCase>[] = [
  {
    key: 'case',
    header: 'Case',
    sortValue: (c) => caseName(c).toLowerCase(),
    cell: (c) => (
      <>
        <strong>{caseName(c)}</strong>
        {c.waitingForKey && <>{' '}<StatusLabel meaning="attention" word={c.label ?? WAITING_FOR_KEY_LABEL} /></>}
      </>
    ),
  },
  { key: 'reporter', header: 'Reported by', sortValue: (c) => (c.reporter ?? 'Kainow').toLowerCase(), cell: (c) => c.reporter ?? 'Kainow' },
  { key: 'reported', header: 'Reported', sortValue: (c) => c.reportedAt, cell: (c) => formatWhen(c.reportedAt) },
  {
    key: 'state',
    header: 'State',
    sortValue: (c) => c.state,
    cell: (c) => (
      <>
        <StatusLabel meaning={CASE_MEANING[c.state] ?? 'draft'} word={CASE_STATE_TEXT[c.state] ?? c.state} />
        {c.closedAt && <span className="meta"> Closed {formatWhen(c.closedAt)}</span>}
      </>
    ),
  },
  { key: 'grant', header: 'Your access', sortValue: (c) => (c.currentGrant ? 0 : 1), cell: (c) => (c.currentGrant ? 'Current grant' : 'No current grant') },
];

/** The security reviewer's page: grants and cases as tables, the request form, and each case's actions (Reveal original, Release unchanged) in boxes. */
export function SecurityReviewPage({ meId }: { meId: string }) {
  const [cases, setCases] = useState<SecurityCase[] | null>(null);
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([listSecurityCases(), listGrants()]).then(
      ([c, g]) => {
        setCases(c);
        setGrants(g);
        setError(null);
      },
      (e) => setError(errText(e)),
    );
  }, []);
  useEffect(load, [load]);
  const openCases = cases?.filter((c) => c.state === 'held' || c.state === 'cleaned').length ?? 0;
  // An Administrator who is also a reviewer is sent every request; this page is about their own (the rest are on the organisation page).
  const mine = grants?.filter((g) => g.requesterId === meId) ?? null;
  const currentGrants = mine?.filter((g) => g.status === 'current').length ?? 0;
  const waitingGrants = mine?.filter((g) => g.status === 'waiting').length ?? 0;
  return (
    <main className="page">
      <PageHeader
        title="Security review"
        intro="For designated security reviewers. Originals open only under a current grant naming the case, and every opening is recorded."
      />
      {error && <Notice tone="error">{error}</Notice>}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {cases && grants && (
        <div className="stat-grid">
          <StatTile label="Open cases" value={String(openCases)} meaning={openCases > 0 ? 'review' : 'ok'} word={openCases > 0 ? 'Needs review' : 'None open'} />
          <StatTile label="Current grants" value={String(currentGrants)} />
          <StatTile label="Requests waiting" value={String(waitingGrants)} />
        </div>
      )}
      {mine && (
        <section aria-labelledby="my-grants-heading" className="settings-area">
          <h2 id="my-grants-heading">My grants</h2>
          <DataTable caption="Requests to open originals" columns={grantColumns} rows={mine} rowKey={(g) => g.id} empty="You have not asked for any." initialSort={{ key: 'asked', dir: 'desc' }} />
        </section>
      )}
      {cases && (
        <section aria-labelledby="security-cases-heading" className="settings-area">
          <h2 id="security-cases-heading">Cases</h2>
          <DataTable caption="Quarantine cases" captionHidden columns={caseColumns} rows={cases} rowKey={(c) => c.caseId} empty="There are no quarantine cases." initialSort={{ key: 'reported', dir: 'desc' }} />
        </section>
      )}
      {cases && (
        <Box>
          <RequestForm cases={cases} onSent={load} />
        </Box>
      )}
      {cases && cases.length > 0 && (
        <section aria-labelledby="case-actions-heading" className="settings-area">
          <h2 id="case-actions-heading">Case details and actions</h2>
          {cases.map((c) => {
            const open = c.state === 'held' || c.state === 'cleaned';
            return (
              <Box key={c.caseId} title={caseName(c)} headingLevel={3} meaning={CASE_MEANING[c.state] ?? 'draft'}>
                <div className="stack">
                  <CaseLine c={c} />
                  <Disclosures c={c} headingLevel={4} />
                  {c.currentGrant ? (
                    <div className="decision">
                      {(c.items && c.items.length > 0 ? c.items : [{ kind: c.kind, id: c.itemId, role: 'reported' }]).map((it) => (
                        <RevealOriginal key={`${it.kind}:${it.id}`} c={c} item={it} />
                      ))}
                      {open && (
                        <ReasonButton
                          label="Release unchanged"
                          ariaLabel={`Release unchanged ${caseName(c)}`}
                          title="Release unchanged (false alarm)"
                          confirm="Release unchanged"
                          onConfirm={async (reason) => {
                            const r = await releaseUnchanged(c.caseId, reason);
                            setNotice(
                              `Released unchanged. ${r.restored} stored ${r.restored === 1 ? 'value' : 'values'} restored${r.changed.length > 0 ? `; ${r.changed.length} changed since cleaning and ${r.changed.length === 1 ? 'was' : 'were'} not restored` : ''}. The Administrators are told.`,
                            );
                            load();
                          }}
                        >
                          <p className="meta">Use this when the text was not a secret. Every original goes back where it was, except anything changed since it was cleaned, which is kept and listed.</p>
                        </ReasonButton>
                      )}
                    </div>
                  ) : (
                    <p className="meta">You do not hold a current grant for this case.</p>
                  )}
                </div>
              </Box>
            );
          })}
        </section>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The Organisation page's sections (Administrators)
// ---------------------------------------------------------------------------------------------------------------

/** The persistent warning while the protected key is missing or cases are waiting for it. */
export function ProtectedKeyWarning({ status }: { status: ProtectedKeyStatus | undefined }) {
  if (!status || !status.warning) return null;
  return (
    <Box labelledBy="key-warning-heading">
      <h2 id="key-warning-heading">{status.warning}</h2>
      {protectedKeyLines(status).map((l) => (
        <Notice key={l} tone="warning">{l}</Notice>
      ))}
      <p className="meta">Put the key file back at the configured path; waiting cases are cleaned in the order they were reported.</p>
    </Box>
  );
}

interface UserRow {
  id: string;
  email: string;
  displayName: string;
  status: string;
}

/** The designated security reviewers and the people who could be designated, kept up to date after each change. */
export function useSecurityReviewers(meId: string) {
  const [reviewers, setReviewers] = useState<Reviewer[] | null>(null);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    listReviewers().then(
      (r) => {
        setReviewers(r);
        setError(null);
      },
      (e) => setError(errText(e)),
    );
    api.get<{ users: UserRow[] }>('/users').then((r) => setUsers(r.users), () => setUsers([]));
  }, []);
  useEffect(load, [load]);
  const taken = new Set((reviewers ?? []).map((r) => r.id));
  const options = users.filter((u) => u.status === 'active' && u.id !== meId && !taken.has(u.id));
  return { reviewers, options, error, load };
}

/** What the Security reviewers setting shows: who is designated, and when. */
export function ReviewersCurrent({ reviewers, error }: { reviewers: Reviewer[] | null; error: string | null }) {
  return (
    <>
      <p className="meta">A security reviewer can ask to open quarantined originals; another Administrator must approve each request. Nobody can designate themselves.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {reviewers && reviewers.length === 0 && <Empty>No one is designated.</Empty>}
      {reviewers && reviewers.length > 0 && (
        <ul className="list">
          {reviewers.map((r) => (
            <li key={r.id}>
              {r.name} <span className="meta">{r.email}{r.designatedAt ? ` · designated ${formatWhen(r.designatedAt)}${r.designatedBy ? ` by ${r.designatedBy}` : ''}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Security reviewers: designate and undesignate, each with a reason; nobody designates themselves. */
export function ReviewersForm({ meId, reviewers, options, load }: { meId: string; reviewers: Reviewer[] | null; options: UserRow[]; load: () => void }) {
  const uid = useId();
  const [pick, setPick] = useState('');
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !adding) addButton.current?.focus();
    was.current = adding;
  }, [adding]);
  return (
    <div className="stack">
      <div className="row">
        <label htmlFor={`${uid}-who`}>Person</label>
        <select id={`${uid}-who`} value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Choose a person</option>
          {options.map((u) => (
            <option key={u.id} value={u.id}>{u.displayName} ({u.email})</option>
          ))}
        </select>
        <Button ref={addButton} aria-expanded={adding} disabled={pick === ''} aria-disabled={pick === ''} aria-describedby={pick === '' ? `${uid}-why` : undefined} onClick={() => setAdding((a) => !a)}>
          Designate
        </Button>
        {pick === '' && <span id={`${uid}-why`} className="hint">Choose a person first.</span>}
      </div>
      {reviewers && reviewers.length > 0 && (
        <ul className="list">
          {reviewers.map((r) => (
            <li key={r.id} className="row">
              <span>{r.name}</span>
              {r.id !== meId && (
                <ReasonButton
                  label="Remove"
                  variant="danger"
                  ariaLabel={`Remove ${r.name} as a security reviewer`}
                  title={`Remove ${r.name} as a security reviewer`}
                  confirm="Remove"
                  onConfirm={async (reason) => {
                    await undesignateReviewer(r.id, reason);
                    load();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && pick !== '' && (
        <ReasonDialog
          title="Designate a security reviewer"
          confirm="Designate"
          onClose={() => setAdding(false)}
          onConfirm={async (reason) => {
            await designateReviewer(pick, reason);
            setAdding(false);
            setPick('');
            load();
          }}
        />
      )}
    </div>
  );
}

/** One case's Details: who reported it, where it was copied, what changed since cleaning, and the known disclosures. */
function CaseDetails({ c }: { c: SecurityCase }) {
  const copies = copiesText(c.copiedTo, c.copiedFrom);
  return (
    <details className="case-details">
      <summary>Details<span className="visually-hidden"> of {caseName(c)}</span></summary>
      <div className="stack">
        <p className="meta">Reported by {c.reporter ?? 'Kainow'}, {formatWhen(c.reportedAt)}</p>
        {copies !== null && <p>{copies}</p>}
        {c.changedSinceCleaning.length > 0 && (
          <ul className="plain">
            {c.changedSinceCleaning.map((x, i) => (
              <li key={i}>{x.table}: {x.label}</li>
            ))}
          </ul>
        )}
        <Disclosures c={c} headingLevel={3} />
      </div>
    </details>
  );
}

const adminCaseColumns: Column<SecurityCase>[] = [
  {
    key: 'case',
    header: 'Case',
    rowHeader: true,
    wide: true,
    sortValue: (c) => caseName(c).toLowerCase(),
    cell: (c) => (
      <>
        <strong>{caseName(c)}</strong>
        {c.waitingForKey && <>{' '}<StatusLabel meaning="attention" word={c.label ?? WAITING_FOR_KEY_LABEL} /></>}
        <CaseDetails c={c} />
      </>
    ),
  },
  {
    key: 'state',
    header: 'State',
    sortValue: (c) => c.state,
    cell: (c) => (
      <>
        <StatusLabel meaning={CASE_MEANING[c.state] ?? 'draft'} word={CASE_STATE_TEXT[c.state] ?? c.state} />
        {c.closedAt && <span className="meta"> Closed {formatWhen(c.closedAt)}</span>}
      </>
    ),
  },
  { key: 'reported', header: 'Reported', sortValue: (c) => c.reportedAt, cell: (c) => formatWhen(c.reportedAt) },
];

/** Quarantine cases (no content): a table of cases with their state; each case's Details hold the known disclosures. Cases have no row actions here. */
export function QuarantineCasesSection() {
  const [cases, setCases] = useState<SecurityCase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listAdminCases().then(setCases, (e) => setError(errText(e)));
  }, []);
  return (
    <Box title="Quarantine cases">
      <p className="meta">Cases are shown by reference only: no item text, and never the secret.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {cases && (
        <DataTable caption="Quarantine cases" captionHidden columns={adminCaseColumns} rows={cases} rowKey={(c) => c.caseId} empty="No cases have been reported." initialSort={{ key: 'reported', dir: 'desc' }} />
      )}
    </Box>
  );
}

/** Extend: the Administrator chooses the hours (default 24); it is a fresh approval, from now. */
function ExtendForm({ g, onClose, onDone }: { g: Grant; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const [hours, setHours] = useState('24');
  const n = Number(hours);
  return (
    <ReasonDialog
      title={rowActionTitle('Extend', `Request by ${g.requester}`)}
      confirm="Extend"
      onClose={onClose}
      onConfirm={async (r) => {
        if (!Number.isFinite(n) || n < 1) throw new ApiError('Give at least 1 hour.', 0);
        await extendGrant(g.id, Math.floor(n), r);
        onDone();
      }}
    >
      <label htmlFor={`${id}-h`}>Hours from now</label>
      <input id={`${id}-h`} type="number" min={1} step={1} value={hours} onChange={(e) => setHours(e.target.value)} />
      <p className="meta">Extend this access (a fresh approval).</p>
      <p className="meta">Another Administrator must approve an extension.</p>
    </ReasonDialog>
  );
}

const GRANT_ACTION_WORD = { approve: 'Approve', decline: 'Decline', extend: 'Extend', revoke: 'Revoke' } as const;
type GrantAction = keyof typeof GRANT_ACTION_WORD;

/** Requests to open quarantined originals: approve or decline (not your own), extend or revoke. A reason form opens under the table. */
export function GrantRequestsSection({ meId }: { meId: string }) {
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = useRowForm();
  const load = useCallback(() => {
    listGrants().then(
      (g) => {
        setGrants(g);
        setError(null);
      },
      (e) => setError(errText(e)),
    );
  }, []);
  useEffect(load, [load]);

  const expanded = (kind: GrantAction, id: string) => rows.form?.kind === kind && rows.form.id === id;
  const columns: Column<Grant>[] = [
    { key: 'by', header: 'Requested by', rowHeader: true, sortValue: (g) => g.requester.toLowerCase(), cell: (g) => <strong>{g.requester}</strong> },
    {
      key: 'for',
      header: 'For',
      wide: true,
      sortValue: (g) => g.purpose.toLowerCase(),
      cell: (g) => (
        <>
          <strong>{g.purpose}</strong>
          <span className="meta"> {g.caseIds.length} {g.caseIds.length === 1 ? 'case' : 'cases'} · for {g.hours} {g.hours === 1 ? 'hour' : 'hours'}</span>
        </>
      ),
    },
    {
      key: 'when',
      header: 'When',
      sortValue: (g) => g.requestedAt,
      cell: (g) => (
        <>
          Asked {formatWhen(g.requestedAt)}
          {g.expiresAt && g.status === 'current' ? <span className="meta"> · ends {formatWhen(g.expiresAt)}</span> : null}
        </>
      ),
    },
    {
      key: 'state',
      header: 'State',
      sortValue: (g) => g.status,
      wide: true,
      cell: (g) => (
        <>
          <StatusLabel meaning={GRANT_MEANING[g.status]} word={GRANT_STATUS_TEXT[g.status]} />
          {g.decisionReason ? <span className="meta"> · {g.decisionReason}</span> : null}
          {g.revokeReason ? <span className="meta"> · revoked: {g.revokeReason}</span> : null}
        </>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      wide: true,
      cell: (g) => {
        const can = grantActions(g, meId);
        return (
          <div className="decision">
            {can.decide && (
              <>
                <Button id={`approve-${g.id}`} size="small" aria-expanded={expanded('approve', g.id)} aria-label={`Approve the request by ${g.requester}`} onClick={() => rows.open('approve', g.id)}>Approve</Button>
                <Button id={`decline-${g.id}`} size="small" variant="danger" aria-expanded={expanded('decline', g.id)} aria-label={`Decline the request by ${g.requester}`} onClick={() => rows.open('decline', g.id)}>Decline</Button>
              </>
            )}
            {can.ownWaiting && <span className="meta">Another Administrator must decide your own request.</span>}
            {can.extend && <Button id={`extend-${g.id}`} size="small" aria-expanded={expanded('extend', g.id)} aria-label={`Extend the access of ${g.requester}`} onClick={() => rows.open('extend', g.id)}>Extend</Button>}
            {can.revoke && <Button id={`revoke-${g.id}`} size="small" variant="danger" aria-expanded={expanded('revoke', g.id)} aria-label={`Revoke the access of ${g.requester}`} onClick={() => rows.open('revoke', g.id)}>Revoke</Button>}
          </div>
        );
      },
    },
  ];

  const row = rows.form && grants ? grants.find((g) => g.id === rows.form!.id) : undefined;
  const kind = rows.form?.kind as GrantAction | undefined;
  // A form shows only while its action is still offered: the same conditions as the buttons.
  const can = row ? grantActions(row, meId) : null;
  const allowed = !!can && !!kind && (kind === 'approve' || kind === 'decline' ? can.decide : kind === 'extend' ? can.extend : can.revoke);
  useEffect(() => {
    // A form whose action is no longer offered is closed, not left open behind the table.
    if (rows.form && grants && !allowed) rows.close(rows.form.kind, rows.form.id, 'done');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, grants, rows.form]);
  const done = () => {
    if (row && kind) rows.close(kind, row.id, 'done');
    load();
  };
  const cancel = () => {
    if (row && kind) rows.close(kind, row.id, 'cancel');
  };
  return (
    <Box title="Quarantined-original grant requests">
      {error && <Notice tone="error">{error}</Notice>}
      {grants && (
        <DataTable caption="Quarantined-original grant requests" captionHidden columns={columns} rows={grants} rowKey={(g) => g.id} rowId={(g) => `item-${g.id}`} empty="No one has asked." initialSort={{ key: 'when', dir: 'desc' }} />
      )}
      {row && kind && allowed && (
        <div className="row-forms">
          <div key={`${kind}-${row.id}`} className="row-form-box">
            {kind === 'extend' ? (
              <ExtendForm g={row} onClose={cancel} onDone={done} />
            ) : (
              <ReasonDialog
                title={rowActionTitle(GRANT_ACTION_WORD[kind], `Request by ${row.requester}`)}
                confirm={GRANT_ACTION_WORD[kind]}
                danger={kind === 'revoke' || kind === 'decline'}
                onClose={cancel}
                onConfirm={async (r) => {
                  if (kind === 'approve') await decideGrant(row.id, 'approved', r);
                  else if (kind === 'decline') await decideGrant(row.id, 'declined', r);
                  else await revokeGrant(row.id, r);
                  done();
                }}
              />
            )}
          </div>
        </div>
      )}
    </Box>
  );
}
