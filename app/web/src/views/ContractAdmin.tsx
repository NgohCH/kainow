import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import {
  type ContractAdminEvent, type ContractAdminView, type ContractCategory, type ContractGroup, type ContractLevel, type ContractScope,
  historyLine, levelLabel, reasonProblem, scopeLabel,
} from '../contracts.ts';
import { formatWhen } from '../format.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';
import { Empty } from '../ui/Empty.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

interface Person {
  id: string;
  displayName: string;
  email: string;
  status: string;
  outside?: boolean;
}

/** A small form with its own fields, a reason, Save and Cancel. Every change to the setup asks for a reason. */
function ReasonForm({ label, submitText = 'Save', danger = false, onCancel, onDone, send, children }: {
  label: string;
  submitText?: string;
  danger?: boolean;
  onCancel: () => void;
  onDone: (notice: string) => void;
  send: (reason: string) => Promise<string>;
  children?: ReactNode;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const p = reasonProblem(reason);
    if (p) return setError(p);
    setBusy(true);
    try {
      onDone(await send(reason.trim()));
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack" aria-label={label} onSubmit={(e) => void submit(e)}>
      {children}
      <label>
        Reason for the change
        <textarea required rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="inline-form">
        <Button variant={danger ? 'danger' : 'main'} type="submit" disabled={busy}>{submitText}</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function CategoryForm({ category, onCancel, onDone }: { category: ContractCategory | null; onCancel: () => void; onDone: (n: string) => void }) {
  const [name, setName] = useState(category?.name ?? '');
  const [description, setDescription] = useState(category?.description ?? '');
  const [financial, setFinancial] = useState(category?.financial ?? false);
  return (
    <ReasonForm
      label={category ? `Change category ${category.name}` : 'Add a category'}
      onCancel={onCancel}
      onDone={onDone}
      send={async (reason) => {
        const body = { name: name.trim(), description: description.trim() || null, financial, reason };
        if (category) await api.patch(`/admin/contracts/categories/${category.id}`, body);
        else await api.post('/admin/contracts/categories', body);
        return category ? 'Category saved.' : 'Category added.';
      }}
    >
      <label>
        Category name
        <input required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Description (optional)
        <input maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={financial} onChange={(e) => setFinancial(e.target.checked)} />
        Financial
      </label>
      <p className="hint">Anyone whose group holds a right on all Financial categories gets, or loses, this category at once when the mark changes.</p>
    </ReasonForm>
  );
}

function Categories({ cats, open, setOpen, done }: { cats: ContractCategory[]; open: string | null; setOpen: (k: string | null) => void; done: (n: string) => void }) {
  const finish = (n: string) => {
    setOpen(null);
    done(n);
  };
  return (
    <Box labelledBy="ca-cats">
      <h2 id="ca-cats" className="box-title">Categories</h2>
      <p className="hint">Contracts are filed under a category. Retiring a category stops new contracts using it; existing contracts keep it.</p>
      {cats.length === 0 ? (
        <Empty>No categories yet.</Empty>
      ) : (
        <ul className="plain">
          {cats.map((c) => (
            <li key={c.id}>
              <p>
                <strong>{c.name}</strong>
                <span className="meta"> · {c.financial ? 'Financial' : 'Not Financial'} · {c.status === 'active' ? 'Active' : 'Retired'}</span>
                {c.description && <span className="meta"> · {c.description}</span>}
              </p>
              {open === `cat-edit-${c.id}` ? (
                <CategoryForm category={c} onCancel={() => setOpen(null)} onDone={finish} />
              ) : open === `cat-status-${c.id}` ? (
                <ReasonForm
                  label={`${c.status === 'active' ? 'Retire' : 'Restore'} category ${c.name}`}
                  submitText={c.status === 'active' ? 'Retire' : 'Restore'}
                  danger={c.status === 'active'}
                  onCancel={() => setOpen(null)}
                  onDone={finish}
                  send={async (reason) => {
                    await api.patch(`/admin/contracts/categories/${c.id}`, { status: c.status === 'active' ? 'retired' : 'active', reason });
                    return c.status === 'active' ? 'Category retired.' : 'Category restored.';
                  }}
                />
              ) : (
                <div className="inline-form">
                  <Button type="button" onClick={() => setOpen(`cat-edit-${c.id}`)}>Change<span className="visually-hidden"> category {c.name}</span></Button>
                  <Button variant={c.status === 'active' ? 'danger' : undefined} type="button" onClick={() => setOpen(`cat-status-${c.id}`)}>{c.status === 'active' ? 'Retire' : 'Restore'}<span className="visually-hidden"> category {c.name}</span></Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {open === 'cat-add' ? (
        <CategoryForm category={null} onCancel={() => setOpen(null)} onDone={finish} />
      ) : (
        <Button type="button" onClick={() => setOpen('cat-add')}>Add a category</Button>
      )}
    </Box>
  );
}

function GroupBox({ g, cats, people, open, setOpen, done }: {
  g: ContractGroup; cats: ContractCategory[]; people: Person[]; open: string | null; setOpen: (k: string | null) => void; done: (n: string) => void;
}) {
  const finish = (n: string) => {
    setOpen(null);
    done(n);
  };
  const [name, setName] = useState(g.name);
  const [userId, setUserId] = useState('');
  const [scope, setScope] = useState<ContractScope>('category');
  const [categoryId, setCategoryId] = useState('');
  const [level, setLevel] = useState<ContractLevel>('read');
  const catName = (id: string | null) => cats.find((c) => c.id === id)?.name ?? null;
  const inGroup = new Set(g.members.map((m) => m.userId));
  const choices = people.filter((p) => !inGroup.has(p.id));
  const activeCats = cats.filter((c) => c.status === 'active');
  const hid = `ca-g-${g.id}`;
  return (
    <Box labelledBy={hid}>
      <h3 id={hid} className="box-title">{g.name}</h3>
      {open === `g-rename-${g.id}` ? (
        <ReasonForm label={`Rename group ${g.name}`} onCancel={() => setOpen(null)} onDone={finish} send={async (reason) => {
          await api.patch(`/admin/contracts/groups/${g.id}`, { name: name.trim(), reason });
          return 'Group renamed.';
        }}>
          <label>
            Group name
            <input required autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </ReasonForm>
      ) : (
        <Button type="button" onClick={() => { setName(g.name); setOpen(`g-rename-${g.id}`); }}>Rename<span className="visually-hidden"> group {g.name}</span></Button>
      )}

      <h4>Members</h4>
      {g.members.length === 0 ? (
        <Empty>No members yet.</Empty>
      ) : (
        <ul className="plain">
          {g.members.map((m) => (
            <li key={m.userId}>
              <p>
                {m.name} <span className="meta">({m.email})</span>
                {m.accountDisabled && <span className="meta"> · Account disabled</span>}
              </p>
              {open === `m-remove-${g.id}-${m.userId}` ? (
                <ReasonForm label={`Remove ${m.name} from ${g.name}`} submitText="Remove" danger onCancel={() => setOpen(null)} onDone={finish} send={async (reason) => {
                  await api.post(`/admin/contracts/groups/${g.id}/members/${m.userId}/remove`, { reason });
                  return 'Member removed.';
                }} />
              ) : (
                <Button variant="danger" type="button" onClick={() => setOpen(`m-remove-${g.id}-${m.userId}`)}>Remove<span className="visually-hidden"> {m.name} from {g.name}</span></Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {open === `m-add-${g.id}` ? (
        <ReasonForm label={`Add a member to ${g.name}`} submitText="Add" onCancel={() => setOpen(null)} onDone={finish} send={async (reason) => {
          await api.post(`/admin/contracts/groups/${g.id}/members`, { userId, reason });
          setUserId('');
          return 'Member added.';
        }}>
          <label>
            Person
            <select required autoFocus value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">Choose a person</option>
              {choices.map((p) => <option key={p.id} value={p.id}>{p.displayName} ({p.email})</option>)}
            </select>
          </label>
          <p className="hint">Active people in the organisation only. External partners can't hold contract access.</p>
        </ReasonForm>
      ) : (
        <Button type="button" onClick={() => setOpen(`m-add-${g.id}`)}>Add a member<span className="visually-hidden"> to {g.name}</span></Button>
      )}

      <h4>Rights</h4>
      {g.rights.length === 0 ? (
        <Empty>No rights yet. Members of this group see no contracts.</Empty>
      ) : (
        <ul className="plain">
          {g.rights.map((r) => {
            const what = `${levelLabel(r.level)} on ${scopeLabel(r.scope, catName(r.categoryId))}`;
            return (
              <li key={r.id}>
                <p>{what}</p>
                {open === `r-remove-${g.id}-${r.id}` ? (
                  <ReasonForm label={`Remove the right ${what} from ${g.name}`} submitText="Remove" danger onCancel={() => setOpen(null)} onDone={finish} send={async (reason) => {
                    await api.post(`/admin/contracts/groups/${g.id}/rights/${r.id}/remove`, { reason });
                    return 'Right removed.';
                  }} />
                ) : (
                  <Button variant="danger" type="button" onClick={() => setOpen(`r-remove-${g.id}-${r.id}`)}>Remove<span className="visually-hidden"> the right {what} from {g.name}</span></Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open === `r-add-${g.id}` ? (
        <ReasonForm label={`Add a right to ${g.name}`} submitText="Add" onCancel={() => setOpen(null)} onDone={finish} send={async (reason) => {
          await api.post(`/admin/contracts/groups/${g.id}/rights`, { scope, level, ...(scope === 'category' ? { categoryId } : {}), reason });
          return 'Right added.';
        }}>
          <label>
            Covers
            <select autoFocus value={scope} onChange={(e) => setScope(e.target.value as ContractScope)}>
              <option value="category">One category</option>
              <option value="financial">All Financial categories</option>
              <option value="all">All categories</option>
            </select>
          </label>
          {scope === 'category' && (
            <label>
              Category
              <select required value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Choose a category</option>
                {activeCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          <label>
            Level
            <select value={level} onChange={(e) => setLevel(e.target.value as ContractLevel)}>
              <option value="read">Read: see everything in scope, and export it</option>
              <option value="handle">Handle: create, edit, renew, end and close contracts, and manage obligations</option>
            </select>
          </label>
          <p className="hint">Giving the same scope a different level replaces the old right.</p>
        </ReasonForm>
      ) : (
        <Button type="button" onClick={() => setOpen(`r-add-${g.id}`)}>Add a right<span className="visually-hidden"> to {g.name}</span></Button>
      )}
    </Box>
  );
}

/** Settings › Contract access: categories, groups, members, rights and history (spec sections 6, 7, 13). */
export function ContractAdmin() {
  const [data, setData] = useState<ContractAdminView | null>(null);
  const [off, setOff] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [groupName, setGroupName] = useState('');

  const load = useCallback(() => {
    api.get<ContractAdminView>('/admin/contracts').then(
      (r) => {
        setData(r);
        setOff(false);
        setError(null);
      },
      (e) => {
        if (e instanceof ApiError && e.status === 404) setOff(true);
        else setError(errText(e));
      },
    );
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    api.get<{ users: Person[] }>('/users').then(
      (r) => setPeople(r.users.filter((u) => u.status === 'active' && !u.outside).sort((a, b) => a.displayName.localeCompare(b.displayName))),
      () => setPeople([]),
    );
  }, []);

  const done = (n: string) => {
    if (open !== null) saved.current = true;
    setNotice(n);
    load();
  };
  // When a form closes, the button that opened it is often gone or moved: focus the status line instead, so keyboard and
  // screen-reader users land on the outcome rather than at the top of the page (as on the contract page).
  const status = useRef<HTMLDivElement>(null);
  const saved = useRef(false);
  const wasOpen = useRef<string | null>(null);
  useEffect(() => {
    if (wasOpen.current !== null && open === null) {
      if (!saved.current) setNotice('Nothing was changed.');
      status.current?.focus();
    }
    saved.current = false;
    wasOpen.current = open;
  }, [open]);
  const names = useMemo(() => {
    const cats = new Map((data?.categories ?? []).map((c) => [c.id, c.name]));
    const groups = new Map((data?.groups ?? []).map((g) => [g.id, g.name]));
    const persons = new Map<string, string>();
    for (const p of people) persons.set(p.id, p.displayName);
    for (const g of data?.groups ?? []) for (const m of g.members) persons.set(m.userId, m.name);
    return { category: (id: string) => cats.get(id) ?? 'a category', group: (id: string) => groups.get(id) ?? 'a group', person: (id: string) => persons.get(id) ?? 'a person' };
  }, [data, people]);

  const header = {
    crumbs: [{ text: 'Settings', href: '#/settings' }, { text: 'Access and records', href: '#/access-settings' }],
    title: 'Contract access',
    intro: 'Who can see and handle contracts. Every change asks for a reason and is kept in the history below.',
  };
  if (off) {
    return (
      <main className="page">
        <PageHeader {...header} />
        <p role="status">The contract register is Off. Turn it On in <a href="#/access-settings">Access and records</a> to set up categories and groups.</p>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="page">
        <PageHeader {...header} />
        {error ? <Notice tone="error">{error}</Notice> : <p className="loading">Loading</p>}
      </main>
    );
  }

  const columns: Column<ContractAdminEvent>[] = [
    { key: 'when', header: 'When', sortValue: (e) => e.at, cell: (e) => formatWhen(e.at) },
    { key: 'who', header: 'Who', sortValue: (e) => e.actor.toLowerCase(), cell: (e) => e.actor },
    { key: 'what', header: 'What changed', cell: (e) => historyLine(e, names) },
    { key: 'reason', header: 'Reason', cell: (e) => e.reason },
  ];

  return (
    <main className="page">
      <PageHeader {...header} />
      {error && <Notice tone="error">{error}</Notice>}
      <div ref={status} tabIndex={-1}>{notice && <Notice tone="success">{notice}</Notice>}</div>
      <Categories cats={data.categories} open={open} setOpen={setOpen} done={done} />
      <section aria-labelledby="ca-groups" className="stack">
        <h2 id="ca-groups">Groups</h2>
        <p className="hint">A person's right is the strongest one any of their groups gives for a category. You see no contract yourself unless your own groups give you a right.</p>
        {data.groups.length === 0 && <p className="meta">No groups yet.</p>}
        {data.groups.map((g) => (
          <GroupBox key={g.id} g={g} cats={data.categories} people={people} open={open} setOpen={setOpen} done={done} />
        ))}
        {open === 'g-add' ? (
          <ReasonForm label="Add a group" onCancel={() => setOpen(null)} onDone={(n) => { setOpen(null); setGroupName(''); done(n); }} send={async (reason) => {
            await api.post('/admin/contracts/groups', { name: groupName.trim(), reason });
            return 'Group added.';
          }}>
            <label>
              Group name
              <input required autoFocus maxLength={100} value={groupName} onChange={(e) => setGroupName(e.target.value)} />
            </label>
          </ReasonForm>
        ) : (
          <Button type="button" onClick={() => setOpen('g-add')}>Add a group</Button>
        )}
      </section>
      <DataTable caption="History" columns={columns} rows={data.history} rowKey={(e) => e.id} empty="No changes yet." />
    </main>
  );
}
