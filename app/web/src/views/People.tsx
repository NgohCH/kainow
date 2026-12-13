import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, api } from '../api.ts';
import { formatWhen } from '../format.ts';
import { identityWord, lastSignInText, phoneCheckText } from '../signInSettings.ts';
import { reasonProblem } from '../leadership.ts';
import { departmentName, type PersonDepartment } from '../profile.ts';
import type { RecoveryCustodian } from '../custodian.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { SettingsPage } from '../ui/SettingsPage.tsx';
import { StatTile } from '../ui/StatTile.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import type { Meaning } from '../ui/meanings.ts';
import { DepartmentForm } from './DepartmentForm.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { Box } from '../ui/Box.tsx';
import { type AccessFilter, NO_ACCESS_FILTER, accessCounts, filterPeople, projectsText, shownText } from '../peopleAccess.ts';

interface Person {
  id: string;
  email: string;
  displayName: string;
  role: 'enterprise_administrator' | 'member';
  status: 'invited' | 'active' | 'disabled';
  createdAt: string;
  department: PersonDepartment | null;
  outside?: boolean;
  lastSignInAt?: string | null;
  lastSecondCheck?: 'confirmed' | 'not_reported' | null;
  identities?: { provider: string; linkedAt: string }[];
  /** Projects not yet Closed in which they hold an Active role today. */
  projects?: number;
}

type Act = { person: Person; kind: 'mark' } | { person: Person; kind: 'unlink'; provider: string };

/** Changes a person's mark or unlinks a provider account: with a reason, and the server's refusal shown as it words it. */
function ActPanel({ act, onDone, onCancel }: { act: Act; onDone: () => Promise<void>; onCancel: () => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { person } = act;
  const outside = person.outside === true;
  const what = act.kind === 'mark' ? (outside ? `Change ${person.displayName} to organisation member` : `Change ${person.displayName} to external partner`) : `Unlink the ${identityWord(act.provider)} account of ${person.displayName}`;
  async function run(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const p = reasonProblem(reason);
    if (p) return setError(p);
    setBusy(true);
    try {
      if (act.kind === 'mark') await api.put(`/users/${person.id}/outside`, { outside: !outside, reason: reason.trim() });
      else await api.delete(`/users/${person.id}/identities/${act.provider}`, { reason: reason.trim() });
      await onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Box>
      <form className="stack" onSubmit={(e) => void run(e)} aria-label={what}>
        <p>
          {act.kind === 'mark'
            ? 'Changing this signs them out and unlinks their Microsoft and Google accounts. They sign in again under the new rules.'
            : 'Unlinking signs them out. Their next sign-in links again under the usual rules.'}
        </p>
        <label>
          Reason for the change
          <textarea required rows={2} maxLength={1000} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="inline-form">
          <Button variant="main" type="submit" disabled={busy}>{what}</Button>
          <Button type="button" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Box>
  );
}

const ACCOUNT_STATE = { invited: 'Invited', active: 'Active', disabled: 'Disabled' } as const;
const ACCOUNT_MEANING: Record<Person['status'], Meaning> = { invited: 'planned', active: 'active', disabled: 'off' };

export function People({ meId }: { meId: string }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [personId, setPersonId] = useState('');
  const [custodian, setCustodian] = useState<RecoveryCustodian | null>(null);
  useEffect(() => {
    api.get<RecoveryCustodian>('/organisation/recovery-custodian').then(setCustodian, () => setCustodian(null));
  }, []);

  const load = useCallback(async () => {
    try {
      setPeople((await api.get<{ users: Person[] }>('/users')).users);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load people.');
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function add(e: FormEvent, close: () => void) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/users', { email, displayName: name });
      setEmail('');
      setName('');
      await load();
      close();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not add this person.');
    } finally {
      setBusy(false);
    }
  }

  async function disable(p: Person) {
    if (
      !window.confirm(
        `Disable ${p.displayName}? They will be signed out and will not be able to sign in. Their current project memberships go On Hold and each Project Manager is asked to investigate. Enabling the account later does not lift those holds. A disabled person is never deleted, so the audit trail stays complete.`,
      )
    )
      return;
    setError(null);
    try {
      await api.post(`/users/${p.id}/disable`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not disable this person.');
    }
  }

  async function enable(p: Person) {
    setError(null);
    try {
      await api.post(`/users/${p.id}/enable`);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not enable this person.');
    }
  }

  const [act, setAct] = useState<Act | null>(null);
  const [filter, setFilter] = useState<AccessFilter>(NO_ACCESS_FILTER);
  const shown = people ? filterPeople(people, filter) : [];
  const counts = accessCounts(people ?? []);
  const person = people?.find((p) => p.id === personId);
  const active = people?.filter((p) => p.status === 'active' && p.role === 'enterprise_administrator').length ?? 0;
  const keptAdmin = (p: Person) => p.role === 'enterprise_administrator' && active < 2;
  const disabled = people?.filter((p) => p.status === 'disabled').length ?? 0;
  const recorded = custodian?.name && custodian.contact ? { name: custodian.name, contact: custodian.contact } : null;

  const columns: Column<Person>[] = [
    { key: 'name', header: 'Name', sortValue: (p) => p.displayName.toLowerCase(), cell: (p) => <strong>{p.displayName}{p.id === meId ? ' (you)' : ''}</strong> },
    {
      key: 'mark',
      header: 'From',
      sortValue: (p) => (p.outside ? 1 : 0),
      cell: (p) =>
        p.outside ? (
          <>
            <span aria-hidden="true">External Partner · {p.email.split('@')[1]}</span>
            <span className="visually-hidden">External partner, {p.email.split('@')[1]}</span>
          </>
        ) : (
          'Organisation'
        ),
    },
    { key: 'email', header: 'Email', sortValue: (p) => p.email.toLowerCase(), cell: (p) => p.email },
    { key: 'role', header: 'Role', sortValue: (p) => p.role, cell: (p) => (p.role === 'enterprise_administrator' ? 'Administrator' : 'Member') },
    { key: 'department', header: 'Department', sortValue: (p) => p.department?.name.toLowerCase() ?? '', cell: (p) => departmentName(p.department) },
    { key: 'projects', header: 'Projects', note: 'Working in today', sortValue: (p) => p.projects ?? -1, cell: (p) => projectsText(p.projects) },
    { key: 'added', header: 'Added', sortValue: (p) => p.createdAt, cell: (p) => formatWhen(p.createdAt) },
    {
      key: 'signin',
      header: 'Sign-in',
      sortValue: (p) => p.lastSignInAt ?? '',
      cell: (p) => (
        <>
          {lastSignInText(p.lastSignInAt ?? null)}
          {(p.identities ?? []).length > 0 && <span className="hint">Linked: {(p.identities ?? []).map((i) => identityWord(i.provider)).join(', ')}</span>}
          {phoneCheckText(p.lastSecondCheck) && <span className="hint">{phoneCheckText(p.lastSecondCheck)}</span>}
        </>
      ),
    },
    { key: 'status', header: 'Account', sortValue: (p) => p.status, cell: (p) => <StatusLabel meaning={ACCOUNT_MEANING[p.status]} word={ACCOUNT_STATE[p.status]} /> },
    {
      key: 'action',
      header: 'Action',
      cell: (p) => (
        <>
          <Button type="button" onClick={() => setAct({ person: p, kind: 'mark' })}>
            Change<span className="visually-hidden"> whether {p.displayName} is outside the organisation</span>
          </Button>
          {(p.identities ?? []).map((i) => (
            <Button key={i.provider} type="button" onClick={() => setAct({ person: p, kind: 'unlink', provider: i.provider })}>
              Unlink<span className="visually-hidden"> the {identityWord(i.provider)} account of {p.displayName}</span>
            </Button>
          ))}
        {p.status === 'disabled' ? (
          <Button onClick={() => void enable(p)} aria-label={`Enable ${p.displayName}`}>Enable</Button>
        ) : (
          <>
            <Button variant="danger" onClick={() => void disable(p)} disabled={keptAdmin(p)} aria-label={`Disable ${p.displayName}`} aria-describedby={keptAdmin(p) ? `kept-${p.id}` : undefined}>
              Disable
            </Button>
            {keptAdmin(p) && <span id={`kept-${p.id}`} className="hint">Administrators can be disabled only while two or more are active. Add another first.</span>}
          </>
        )}
        </>
      ),
    },
  ];

  const glance = (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {people && active < 2 && (
        <Notice tone="warning" live={false}>Only {active} active administrator. Add a second one now, and agree who holds recovery.</Notice>
      )}
      <div className="stat-grid">
        <StatTile label="From the organisation" value={String(counts.organisation)} onPress={() => setFilter({ ...NO_ACCESS_FILTER, from: filter.from === 'organisation' ? 'all' : 'organisation' })} pressed={filter.from === 'organisation'} />
        <StatTile label="External partners" value={String(counts.outside)} onPress={() => setFilter({ ...NO_ACCESS_FILTER, from: filter.from === 'outside' ? 'all' : 'outside' })} pressed={filter.from === 'outside'} />
        <StatTile label="Active administrators" value={String(active)} meaning={people ? (active < 2 ? 'attention' : 'ok') : undefined} word={active < 2 ? 'Add another' : 'Enough'} note="Keep at least two" />
        <StatTile label="Disabled accounts" value={String(disabled)} />
        <StatTile label="Recovery custodian" value={recorded ? recorded.name : 'Not recorded'} meaning={custodian ? (recorded ? 'ok' : 'attention') : undefined} word={recorded ? 'Recorded' : 'Needs attention'} note={recorded?.contact} href="#/organisation" />
      </div>
      {act && <ActPanel key={`${act.person.id}-${act.kind}`} act={act} onDone={async () => { await load(); setAct(null); }} onCancel={() => setAct(null)} />}
      <form className="table-filters" role="search" aria-label="Filter people" onSubmit={(e) => e.preventDefault()}>
        <label>
          From
          <select value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value as AccessFilter['from'] })}>
            <option value="all">Everyone</option>
            <option value="organisation">The organisation ({counts.organisation})</option>
            <option value="outside">External partners ({counts.outside})</option>
          </select>
        </label>
        <label>
          Account
          <select value={filter.account} onChange={(e) => setFilter({ ...filter, account: e.target.value as AccessFilter['account'] })}>
            <option value="all">Any state</option>
            <option value="active">Active ({counts.active})</option>
            <option value="invited">Invited ({counts.invited})</option>
            <option value="disabled">Disabled ({counts.disabled})</option>
          </select>
        </label>
        <label>
          Search
          <input type="search" value={filter.text} placeholder="Name, email or department" onChange={(e) => setFilter({ ...filter, text: e.target.value })} />
        </label>
        {(filter.from !== 'all' || filter.account !== 'all' || filter.text) && <Button variant="quiet" type="button" onClick={() => setFilter(NO_ACCESS_FILTER)}>Clear filters</Button>}
      </form>
      <StatusRegion>{people && <p className="meta">{shownText(shown.length, people.length)}</p>}</StatusRegion>
      <DataTable caption="Everyone who can use Kainow" columns={columns} rows={shown} rowKey={(p) => p.id} loading={!people && !error} empty={people && people.length > 0 ? 'Nobody matches these filters.' : 'Nobody has an account yet.'} />
    </>
  );

  return (
    <main className="page">
      <SettingsPage
        header={{
          crumbs: [{ text: 'Settings', href: '#/settings' }],
          title: 'People and access',
          intro: 'Everyone who can use Kainow, from the organisation and outside it, in one table: where they are from, their role, how many projects they work in and when they last signed in. Administrators are added here; everyone else joins through a project invitation. Keep at least two active administrators, so one person being locked out does not lock everyone out.',
        }}
        glance={glance}
        settings={[
          {
            key: 'invite',
            title: 'Add an administrator',
            current: <p className="meta">They sign in with a code sent to their work email. Nothing else is sent.</p>,
            form: (close) => (
              <form className="stack" onSubmit={(e) => void add(e, close)} aria-label="Add an administrator">
                <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required /></label>
                <label>Work email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
                <Button variant="main" type="submit" disabled={busy}>Add administrator</Button>
              </form>
            ),
          },
          {
            key: 'department',
            title: 'Department of a person',
            current: <p className="meta">People choose their own on My profile. You can change anyone's here. It is for information only and gives no access.</p>,
            form: (close) => (
              <div className="stack">
                <label>
                  Person
                  <select value={person ? personId : ''} onChange={(e) => setPersonId(e.target.value)}>
                    <option value="">Choose a person</option>
                    {[...(people ?? [])].sort((a, b) => a.displayName.localeCompare(b.displayName)).map((p) => (
                      <option key={p.id} value={p.id}>{p.displayName} ({p.email}{p.status === 'disabled' ? ', disabled' : ''})</option>
                    ))}
                  </select>
                </label>
                {person && (
                  <DepartmentForm
                    key={person.id}
                    held={person.department}
                    label={`Department of ${person.displayName}`}
                    save={async (departmentId) => {
                      await api.put(`/users/${person.id}/department`, { departmentId });
                      await load();
                    }}
                    onDone={() => {
                      setPersonId('');
                      close();
                    }}
                  />
                )}
              </div>
            ),
          },
        ]}
      />
    </main>
  );
}
