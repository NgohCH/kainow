import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import {
  type ContractFilters, type ContractsMe, type ReportList, type ReportRow, REPORT_STATUSES, STATUS_LABEL, VIEW_BUTTONS,
  endsText, filtersFromHash, hasValueColumn, hashFromFilters, nextActionText, queryFromFilters, shortDay, statusText, valueText,
} from '../contracts.ts';
import { plural } from '../format.ts';
import { filenameFromDisposition } from '../outputs.ts';
import { type Column, DataTable } from '../ui/DataTable.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { ContractEditor, errText, useLookups } from './ContractForms.tsx';
import { Box } from '../ui/Box.tsx';
import { Button, ButtonLink } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

const STATUS_CHOICES: { value: string; text: string }[] = REPORT_STATUSES.map((s) => ({ value: s, text: s === 'open' ? 'Open' : s === 'all' ? 'Any status' : STATUS_LABEL[s] }));

/** Gives the person a file already fetched, as a download. */
export function saveBlob(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 0);
}

/** The end date and the notice deadline, each kept on one line: "1 Dec 26 / 30 Jan 27" breaks only between them. */
function endsCell(r: ReportRow) {
  if (!r.endOn) return endsText(r);
  return r.noticeDeadline ? <><span className="nowrap">{shortDay(r.endOn)}</span> / <span className="nowrap">{shortDay(r.noticeDeadline)}</span></> : <span className="nowrap">{shortDay(r.endOn)}</span>;
}

/** `#/contracts`: the report. Its filters live in the address, so a link keeps them. */
export function Contracts({ hash, me, meId = '', meName = '' }: { hash: string; me: ContractsMe; meId?: string; meName?: string }) {
  const filters = useMemo(() => filtersFromHash(hash), [hash]);
  const query = queryFromFilters(filters);
  const [data, setData] = useState<ReportList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState(filters.q);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const mayAdd = me.handles.length > 0;

  useEffect(() => setSearch(filters.q), [filters.q]);
  useEffect(() => {
    let stale = false;
    setError(null);
    api.get<ReportList>(`/contracts${query ? `?${query}` : ''}`).then(
      (r) => !stale && setData(r),
      (e) => !stale && setError(errText(e)),
    );
    return () => {
      stale = true;
    };
  }, [query]);

  const lookups = useLookups({ categories: data?.categories ?? [], people: data?.people ?? [] }, meId ? { id: meId, name: meName } : null);
  const go = (next: ContractFilters) => {
    window.location.hash = hashFromFilters(next);
  };
  const set = (k: keyof ContractFilters, v: string) => go({ ...filters, [k]: v });

  async function download() {
    setExporting(true);
    setExportError(null);
    try {
      const res = await fetch(api.url(`/contracts/export.csv${query ? `?${query}` : ''}`), { credentials: 'same-origin' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
        const m = body?.message;
        setExportError((Array.isArray(m) ? m.join(' ') : m) || 'The export could not be made. Try again.');
        return;
      }
      saveBlob(await res.blob(), filenameFromDisposition(res.headers.get('Content-Disposition'), 'kainow-contracts.csv'));
    } catch {
      setExportError('Cannot reach the Kainow server. Check that it is running, then try again.');
    } finally {
      setExporting(false);
    }
  }

  const rows = data?.rows ?? [];
  const showValue = hasValueColumn(rows);
  const columns: Column<ReportRow>[] = [
    { key: 'no', header: 'No.', nowrap: true, cell: (r) => r.number, sortValue: (r) => r.number },
    { key: 'title', header: 'Title', cell: (r) => <a href={`#/contracts/${r.id}`}>{r.title}<span className="visually-hidden"> ({r.number})</span></a>, sortValue: (r) => r.title.toLowerCase() },
    { key: 'category', header: 'Category', cell: (r) => r.category.name, sortValue: (r) => r.category.name.toLowerCase() },
    { key: 'counterparty', header: 'Counterparty', cell: (r) => r.counterparty, sortValue: (r) => r.counterparty.toLowerCase() },
    { key: 'owner', header: 'Owner', cell: (r) => r.owner.name },
    { key: 'pic', header: 'PIC', cell: (r) => r.pic.name },
    { key: 'next', header: 'Next action', cell: (r) => nextActionText(r) },
    { key: 'due', header: 'Due', nowrap: true, cell: (r) => (r.nextAction ? shortDay(r.nextAction.dueOn) : 'None'), sortValue: (r) => r.nextAction?.dueOn ?? '9999-12-31' },
    { key: 'ends', header: 'Ends / notice', cell: (r) => endsCell(r), sortValue: (r) => r.endOn ?? '9999-12-31' },
    { key: 'status', header: 'Status', cell: (r) => statusText(r), sortValue: (r) => statusText(r) },
    ...(showValue ? [{ key: 'value', header: 'Value', cell: (r: ReportRow) => (r.access === 'full' ? valueText(r.value) : 'Not shown') }] : []),
  ];

  const expiringDays = data?.expiringDays ?? 90;
  const select = (label: string, key: 'category' | 'owner' | 'pic' | 'department', any: string, list: { id: string; name: string }[]) => (
    <label>
      {label}
      <select value={filters[key]} onChange={(e) => set(key, e.target.value)}>
        <option value="">{any}</option>
        {list.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
      </select>
    </label>
  );
  const counts = data?.counts;

  return (
    <>
      <PageHeader
        title="Contracts"
        action={
          <div className="inline-form">
            {mayAdd && <Button type="button" variant="main" aria-expanded={adding} onClick={() => setAdding((v) => !v)}>Add contract</Button>}
            {mayAdd && <ButtonLink href="#/contracts/upload">Upload contracts</ButtonLink>}
            {me.mayExport && <Button type="button" disabled={exporting} onClick={() => void download()}>Export CSV</Button>}
          </div>
        }
      />
      {exportError && <Notice tone="error">{exportError}</Notice>}
      {adding && (
        <Box>
          <ContractEditor
            categoryIds={me.handles}
            lookups={lookups}
            meId={meId}
            onDone={(_notice, id) => {
              setAdding(false);
              window.location.hash = `#/contracts/${id}`;
            }}
            onCancel={() => setAdding(false)}
          />
        </Box>
      )}
      {filters.upload && <div className="upload-notice"><Notice tone="info">Showing one upload. <a href="#/contracts">Show all contracts</a></Notice></div>}
      <div className="inline-form" role="group" aria-label="View">
        {VIEW_BUTTONS(expiringDays).map((b) => (
          <Button key={b.view} aria-pressed={filters.view === b.view} variant={filters.view === b.view ? 'main' : 'plain'} onClick={() => go({ ...filters, view: b.view })}>
            {b.text}
          </Button>
        ))}
      </div>
      <form
        className="inline-form search-filters"
        aria-label="Filter contracts"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          set('q', search.trim());
        }}
      >
        {select('Category', 'category', 'All', data?.categories ?? [])}
        <label>
          Status
          <select value={filters.status} onChange={(e) => set('status', e.target.value)}>
            {STATUS_CHOICES.map((s) => <option key={s.value} value={s.value}>{s.text}</option>)}
          </select>
        </label>
        {select('Owner', 'owner', 'Any', data?.people ?? [])}
        {select('PIC', 'pic', 'Any', data?.people ?? [])}
        {select('Department', 'department', 'Any', data?.departments ?? [])}
        <label>
          Search
          <input type="search" maxLength={200} value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <Button type="submit">Search</Button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
      {counts && (
        <p role="status" className="meta">
          {plural(counts.open, 'open contract')}, {counts.expiring} expiring, {plural(counts.overdue, 'obligation')} overdue, {counts.pending} pending conditions.
        </p>
      )}
      <DataTable caption="Contracts" columns={columns} rows={rows} rowKey={(r) => r.id} loading={!data && !error} empty={data ? 'No contracts match these filters.' : 'Loading contracts…'} />
    </>
  );
}
