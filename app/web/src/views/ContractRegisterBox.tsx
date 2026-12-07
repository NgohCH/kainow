import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { type ContractSettings, type ContractSettingsView, daysText, offWarning, parseDaysList, reasonProblem } from '../contracts.ts';
import type { SettingsPageItem } from '../ui/SettingsPage.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

function RegisterForm({ data, onSaved }: { data: ContractSettingsView; onSaved: () => void }) {
  const s = data.settings;
  const [enabled, setEnabled] = useState(s.enabled);
  const [obligation, setObligation] = useState(daysText(s.obligationDays));
  const [notice, setNotice] = useState(daysText(s.noticeDays));
  const [expiring, setExpiring] = useState(String(s.expiringDays));
  const [overdue, setOverdue] = useState(String(s.overdueHandlerDays));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const turningOff = s.enabled && !enabled;

  function problem(): { values: Partial<ContractSettings> } | { error: string } {
    const o = parseDaysList(obligation);
    if (typeof o === 'string') return { error: `Obligation reminder days: ${o}` };
    const n = parseDaysList(notice);
    if (typeof n === 'string') return { error: `Notice and expiry reminder days: ${n}` };
    const ex = Number(expiring);
    if (!/^\d+$/.test(expiring.trim()) || ex < 7 || ex > 365) return { error: 'The expiring window must be 7 to 365 days.' };
    const ov = Number(overdue);
    if (!/^\d+$/.test(overdue.trim()) || ov < 1 || ov > 60) return { error: 'Overdue days before handlers are told must be 1 to 60.' };
    return { values: { enabled, obligationDays: o, noticeDays: n, expiringDays: ex, overdueHandlerDays: ov } };
  }

  async function send() {
    const p = problem();
    if ('error' in p) return setError(p.error);
    const r = reasonProblem(reason);
    if (r) return setError(r);
    setBusy(true);
    setError(null);
    try {
      await api.put('/admin/contracts/settings', { settings: p.values, reason: reason.trim() });
      onSaved();
    } catch (err) {
      setError(errText(err));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const p = problem();
    if ('error' in p) return setError(p.error);
    const r = reasonProblem(reason);
    if (r) return setError(r);
    if (turningOff && !confirming) return setConfirming(true);
    void send();
  }

  return (
    <form className="stack" onSubmit={submit} aria-label="Contract register settings">
      <fieldset>
        <legend>Contract register</legend>
        <label className="check">
          <input type="radio" name="contract-register" checked={enabled} onChange={() => { setEnabled(true); setConfirming(false); }} />
          On
        </label>
        <label className="check">
          <input type="radio" name="contract-register" checked={!enabled} onChange={() => { setEnabled(false); setConfirming(false); }} />
          Off
        </label>
        <p className="hint">When Off, the Contracts menu item, the report page and every contract page are hidden and no reminders are sent. Contracts, groups and history are kept.</p>
      </fieldset>
      <label>
        Obligation reminder days
        <input value={obligation} onChange={(e) => setObligation(e.target.value)} aria-describedby="cr-obl-hint" required />
      </label>
      <p id="cr-obl-hint" className="hint">Days before an obligation is due. 1 to 3 different numbers from 1 to 365, for example 30, 7, 1. Default {daysText(data.defaults.obligationDays)}.</p>
      <label>
        Notice and expiry reminder days
        <input value={notice} onChange={(e) => setNotice(e.target.value)} aria-describedby="cr-not-hint" required />
      </label>
      <p id="cr-not-hint" className="hint">Days before a notice deadline or the end date. 1 to 3 different numbers from 1 to 365. Default {daysText(data.defaults.noticeDays)}.</p>
      <label>
        Expiring window (days)
        <input type="number" inputMode="numeric" min={7} max={365} step={1} value={expiring} onChange={(e) => setExpiring(e.target.value)} aria-describedby="cr-exp-hint" required />
      </label>
      <p id="cr-exp-hint" className="hint">A contract ending within this many days shows as Expiring. 7 to 365. Default {data.defaults.expiringDays}.</p>
      <label>
        Overdue days before handlers are told
        <input type="number" inputMode="numeric" min={1} max={60} step={1} value={overdue} onChange={(e) => setOverdue(e.target.value)} aria-describedby="cr-ovr-hint" required />
      </label>
      <p id="cr-ovr-hint" className="hint">1 to 60. Default {data.defaults.overdueHandlerDays}.</p>
      <label>
        Reason for the change
        <textarea required rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {confirming && turningOff && (
        <section aria-labelledby="cr-off-confirm" aria-live="polite" className="stack">
          <h4 id="cr-off-confirm">Turn the register Off?</h4>
          <p>{offWarning(data.openCounts)}</p>
          <div className="inline-form">
            <Button type="button" variant="danger" disabled={busy} onClick={() => void send()}>Turn Off</Button>
            <Button type="button" onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </section>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {!confirming && <Button type="submit" variant="main" disabled={busy}>Save</Button>}
    </form>
  );
}

/** The "Contract register" box for the Access settings page (C133-C137, spec section 5). */
export function useContractRegisterItem(onSaved: (text: string) => void): SettingsPageItem {
  const [data, setData] = useState<ContractSettingsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.get<ContractSettingsView>('/admin/contracts/settings').then(
      (r) => {
        setData(r);
        setError(null);
      },
      (e) => setError(errText(e)),
    );
  }, []);
  useEffect(load, [load]);

  if (!data) {
    return {
      key: 'contracts',
      title: 'Contract register',
      opener: 'Details',
      current: error ? (
        <>
          <Notice tone="error">The Contract register setting could not be loaded: {error}</Notice>
          <Button type="button" onClick={load}>Retry</Button>
        </>
      ) : (
        <p className="loading">Loading</p>
      ),
      form: () => <p className="meta">Use Retry, then Change opens here.</p>,
    };
  }
  const s = data.settings;
  return {
    key: 'contracts',
    title: 'Contract register',
    current: (
      <>
        <p>
          The contract register is <strong>{s.enabled ? 'On' : 'Off'}</strong>.
          {s.enabled && <> <a href="#/contract-admin">Set up categories and groups</a></>}
        </p>
        <ul className="plain">
          <li>Obligation reminder days: {daysText(s.obligationDays)}</li>
          <li>Notice and expiry reminder days: {daysText(s.noticeDays)}</li>
          <li>Expiring window: {s.expiringDays} days</li>
          <li>Overdue days before handlers are told: {s.overdueHandlerDays}</li>
        </ul>
      </>
    ),
    form: (close) => (
      <RegisterForm
        data={data}
        onSaved={() => {
          onSaved('Saved.');
          load();
          close();
        }}
      />
    ),
  };
}
