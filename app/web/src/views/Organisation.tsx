import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { ApiError, api, type Department } from '../api.ts';
import { Box } from '../ui/Box.tsx';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { useOnce } from '../ui/useOnce.ts';
import { domainRemovalEffects } from '../domains.ts';

/** A full page (header, breadcrumb) or, embedded in onboarding, a panel with a heading. */
function Page({ embedded, id, title, intro, children }: { embedded: boolean; id: string; title: string; intro: string; children: ReactNode }) {
  if (embedded) {
    return (
      <Box labelledBy={id}>
        <h2 id={id} className="box-title">{title}</h2>
        <p className="meta">{intro}</p>
        {children}
      </Box>
    );
  }
  return (
    <main className="page">
      <PageHeader crumbs={[{ text: 'Settings', href: '#/settings' }]} title={title} intro={intro} />
      {children}
    </main>
  );
}

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/** Administrator screen: the department list projects choose their owning department from. */
export function Departments({ embedded = false }: { embedded?: boolean } = {}) {
  const [list, setList] = useState<Department[] | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  /** A name refused because a retired department has it: offered back instead of a second department. */
  const [retired, setRetired] = useState<{ id: string; name: string } | null>(null);
  /** The department whose Retire was pressed: asked once more before it is retired. */
  const [retiring, setRetiring] = useState<string | null>(null);
  const { busy, once } = useOnce();

  const load = useCallback(() => {
    api.get<{ departments: Department[] }>('/departments?all=1').then((r) => setList(r.departments), (e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  const run = async (work: () => Promise<unknown>) => {
    let ok = false;
    await once(async () => {
      setError(null);
      setRetired(null);
      try {
        await work();
        load();
        ok = true;
      } catch (e) {
        setError(errText(e));
        const found = e instanceof ApiError ? (e.data as { retiredDepartment?: { id: string; name: string } } | undefined)?.retiredDepartment : undefined;
        if (found) setRetired(found);
      }
    });
    return ok;
  };
  const restore = async (d: { id: string; name: string }) => {
    if (await run(() => api.post(`/departments/${d.id}/restore`))) {
      setName('');
      setRenaming(null);
    }
  };

  async function add(e: FormEvent) {
    e.preventDefault();
    if (await run(() => api.post('/departments', { name }))) setName('');
  }

  const columns: Column<Department>[] = [
    {
      key: 'name',
      header: 'Department',
      sortValue: (d) => d.name.toLowerCase(),
      cell: (d) =>
        renaming?.id === d.id ? (
          <form
            className="inline-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(() => api.post(`/departments/${d.id}/rename`, { name: renaming.name }))) setRenaming(null);
            }}
          >
            <label>
              Name <input required value={renaming.name} onChange={(e) => setRenaming({ id: d.id, name: e.target.value })} />
            </label>
            <Button variant="main" type="submit" disabled={busy}>Save</Button>
            <Button type="button" onClick={() => setRenaming(null)}>Cancel</Button>
          </form>
        ) : d.name,
    },
    { key: 'status', header: 'State', sortValue: (d) => d.status, cell: (d) => <StatusLabel meaning={d.status === 'active' ? 'active' : 'off'} word={d.status === 'active' ? 'In use' : 'Retired'} /> },
    {
      key: 'actions',
      header: 'Actions',
      cell: (d) =>
        renaming?.id === d.id ? null : d.status === 'retired' ? (
          <Button variant="quiet" size="small" disabled={busy} onClick={() => void restore(d)} aria-label={`Bring back ${d.name}`}>Bring back</Button>
        ) : retiring === d.id ? (
          <span role="group" aria-label={`Confirm retiring ${d.name}`}>
            <span className="meta">It stays on existing projects but cannot be chosen for new ones. </span>
            <Button
              variant="danger"
              size="small"
              disabled={busy}
              onClick={async () => {
                if (await run(() => api.post(`/departments/${d.id}/retire`))) setRetiring(null);
              }}
              aria-label={`Yes, retire ${d.name}`}
            >
              Yes, retire
            </Button>{' '}
            <Button size="small" disabled={busy} onClick={() => setRetiring(null)}>Cancel</Button>
          </span>
        ) : (
          <>
            <Button variant="quiet" size="small" onClick={() => setRenaming({ id: d.id, name: d.name })} aria-label={`Rename ${d.name}`}>Rename</Button>{' '}
            <Button variant="danger" size="small" disabled={busy} onClick={() => setRetiring(d.id)} aria-label={`Retire ${d.name}`}>Retire</Button>
          </>
        ),
    },
  ];

  return (
    <Page embedded={embedded} id="departments-heading" title="Departments" intro="Every project has one owning department and may have contributing ones. A retired department stays on existing projects but cannot be chosen for new ones; bring it back to use it again. A name is used once only.">
      <Box title="Add a department" headingLevel={2}>
        <form className="row" onSubmit={add}>
          <label>
            New department <input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <Button variant="main" type="submit" disabled={busy}>Add</Button>
        </form>
        {error && (
          <Notice tone="error">
            {error}
            {retired && <> <Button variant="quiet" size="small" type="button" onClick={() => void restore(retired)}>Bring back {retired.name}</Button></>}
          </Notice>
        )}
      </Box>
      <DataTable caption="Departments" columns={columns} rows={list ?? []} rowKey={(d) => d.id} loading={!list && !error} empty="No departments yet." initialSort={{ key: 'name', dir: 'asc' }} />
    </Page>
  );
}

/** Administrator screen: the organisation email domains invitations may go to. */
export function Domains({ embedded = false }: { embedded?: boolean } = {}) {
  const [list, setList] = useState<Array<{ id: string; domain: string }> | null>(null);
  const [domain, setDomain] = useState('');
  const [error, setError] = useState<string | null>(null);
  /** A removal waiting for the Administrator to confirm it, having read what it stops. */
  const [removing, setRemoving] = useState<{ id: string; domain: string } | null>(null);
  const { busy, once } = useOnce();

  const load = useCallback(() => {
    api.get<{ domains: Array<{ id: string; domain: string }> }>('/domains').then((r) => setList(r.domains), (e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  function add(e: FormEvent) {
    e.preventDefault();
    void once(async () => {
      setError(null);
      try {
        await api.post('/domains', { domain });
        setDomain('');
        load();
      } catch (err) {
        setError(errText(err));
      }
    });
  }

  const remove = (d: { id: string; domain: string }) =>
    once(async () => {
      setError(null);
      try {
        await api.post(`/domains/${d.id}/remove`);
        setRemoving(null);
        load();
      } catch (err) {
        setError(errText(err));
      }
    });
  const columns: Column<{ id: string; domain: string }>[] = [
    { key: 'domain', header: 'Domain', sortValue: (d) => d.domain.toLowerCase(), cell: (d) => d.domain },
    {
      key: 'actions',
      header: 'Actions',
      cell: (d) => (
        <Button variant="danger" size="small" disabled={busy || removing !== null} onClick={() => { setError(null); setRemoving(d); }} aria-label={`Remove ${d.domain}`}>Remove</Button>
      ),
    },
  ];

  return (
    <Page embedded={embedded} id="domains-heading" title="Email domains" intro="People can be invited only at these domains, for example example.com. A domain alone admits nobody: each person still needs an invitation.">
      <Box title="Add a domain" headingLevel={2}>
        <form className="row" onSubmit={add}>
          <label>
            Domain <input required value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.com" />
          </label>
          <Button variant="main" type="submit" disabled={busy}>Add</Button>
        </form>
        {error && <Notice tone="error">{error}</Notice>}
      </Box>
      {removing && (
        <Box meaning="review" labelledBy="domain-remove-heading">
          <h3 id="domain-remove-heading" className="box-title">Remove {removing.domain}?</h3>
          <p>{domainRemovalEffects(removing.domain)}</p>
          <div className="decision">
            <Button variant="danger" disabled={busy} onClick={() => void remove(removing)}>Remove {removing.domain}</Button>
            <Button disabled={busy} onClick={() => setRemoving(null)}>Keep it</Button>
          </div>
        </Box>
      )}
      <DataTable caption="Eligible email domains" columns={columns} rows={list ?? []} rowKey={(d) => d.id} loading={!list && !error} empty="No eligible domains yet, so nobody new can be invited." initialSort={{ key: 'domain', dir: 'asc' }} />
    </Page>
  );
}
