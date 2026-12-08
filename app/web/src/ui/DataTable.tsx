import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { groupRows, sortRows, type SortDir } from './table.ts';

/**
 * `wide` marks a cell that holds forms or long text: on narrow screens its label sits above it instead of beside it.
 * `nowrap` keeps a short value (a number such as C-0001, a date) on one line, so it never breaks in the middle.
 */
export interface Column<T> { key: string; header: string; cell: (row: T) => ReactNode; sortValue?: (row: T) => string | number | null | undefined; wide?: boolean; nowrap?: boolean; /** Words shown under the heading, as visible text. */ note?: string;
  /** The column that names each row (its cells are row headers). Without one, the first column does. */ rowHeader?: boolean;
  /** A CSS length for the column. When any column has one the table lays out on fixed widths. */ width?: string }

const cellClass = (c: { wide?: boolean; nowrap?: boolean }): string | undefined =>
  [c.wide ? 'cell-wide' : '', c.nowrap ? 'nowrap' : ''].filter(Boolean).join(' ') || undefined;

/** Whether the element's content is wider than the element, kept up to date as either changes size. */
function useOverflows() {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A box clipped to nothing (a table kept for screen readers only) is not something a keyboard user can scroll.
    const measure = () => setOverflows(el.clientWidth > 1 && el.scrollWidth > el.clientWidth);
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    for (const child of el.children) watch.observe(child);
    measure();
    return () => watch.disconnect();
  }, []);
  return [ref, overflows] as const;
}

/**
 * A semantic table: caption, column headers (a button when sortable, with aria-sort), empty and loading rows. Narrow
 * screens stack each row into labelled pairs (data-label). `rowId` gives each row an id (and makes it focusable) so a
 * link can open the page at that row. A table wider than its place scrolls inside its own box, which then takes the
 * keyboard focus so the arrow keys can scroll it.
 */
export function DataTable<T>({ caption, captionHidden, columns, rows, rowKey, rowId, empty, loading, initialSort, groupBy }: {
  caption: string;
  /** Keeps the caption for screen readers only, when a title beside the table already says it. */ captionHidden?: boolean;
  /** A full-width row (a row group header) before each new key; rows stay in their given or sorted order inside a group. */
  groupBy?: { key: (row: T) => string; label: (key: string) => ReactNode };
  columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string; rowId?: (row: T) => string; empty: string; loading?: boolean;
  initialSort?: { key: string; dir: SortDir };
}) {
  const [sort, setSort] = useState<{ key: string; dir: SortDir } | null>(initialSort ?? null);
  const shown = useMemo(() => {
    const col = sort && columns.find((c) => c.key === sort.key);
    return col ? sortRows(rows, col, sort!.dir) : rows;
  }, [rows, columns, sort]);
  const toggle = (key: string) => setSort((s) => (s && s.key === key && s.dir === 'asc' ? { key, dir: 'desc' } : { key, dir: 'asc' }));
  const sortable = columns.filter((c) => c.sortValue);
  const uid = useId();
  const headerAt = Math.max(0, columns.findIndex((c) => c.rowHeader));
  const [box, overflows] = useOverflows();
  const fixed = columns.some((c) => c.width);
  const rowOf = (row: T) => (
    <tr key={rowKey(row)} {...(rowId ? { id: rowId(row), tabIndex: -1 } : {})}>
      {columns.map((c, i) => (
        i === headerAt
          ? <th key={c.key} scope="row" data-label={c.header} className={cellClass(c)}>{c.cell(row)}</th>
          : <td key={c.key} data-label={c.header} className={cellClass(c)}>{c.cell(row)}</td>
      ))}
    </tr>
  );
  return (
    <div className="data-table-wrap">
    {sortable.length > 0 && (
      <div className="table-sort-select">
        <label htmlFor={`${uid}-by`}>Sort by</label>
        <select id={`${uid}-by`} value={sort?.key ?? ''} onChange={(e) => setSort(e.target.value ? { key: e.target.value, dir: sort?.dir ?? 'asc' } : null)}>
          <option value="">Original order</option>
          {sortable.map((c) => <option key={c.key} value={c.key}>{c.header}</option>)}
        </select>
        <label htmlFor={`${uid}-dir`} className="visually-hidden">Sort direction</label>
        <select id={`${uid}-dir`} value={sort?.dir ?? 'asc'} disabled={!sort} onChange={(e) => sort && setSort({ key: sort.key, dir: e.target.value as SortDir })}>
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </div>
    )}
    <div ref={box} className="data-table-scroll" {...(overflows ? { role: 'region', tabIndex: 0, 'aria-labelledby': `${uid}-caption` } : {})}>
    <table className={fixed ? 'data-table fixed' : 'data-table'} aria-busy={loading || undefined}>
      <caption id={`${uid}-caption`} className={captionHidden ? 'visually-hidden' : undefined}>{caption}</caption>
      {fixed && <colgroup>{columns.map((c) => <col key={c.key} style={c.width ? { width: c.width } : undefined} />)}</colgroup>}
      <thead>
        <tr>
          {columns.map((c) => {
            const active = sort?.key === c.key;
            return (
              <th key={c.key} scope="col" aria-sort={c.sortValue ? (active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}>
                {c.sortValue ? (
                  <button type="button" className="sort-button" onClick={() => toggle(c.key)}>
                    {c.header}
                    <span aria-hidden="true" className="sort-mark">{active ? (sort!.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                  </button>
                ) : c.header}
                {c.note && <span className="meta work-parent">{c.note}</span>}
              </th>
            );
          })}
        </tr>
      </thead>
      {loading || shown.length === 0 ? (
        <tbody>
          {loading
            ? <tr className="table-note"><td colSpan={columns.length}><span role="status">Loading…</span></td></tr>
            : <tr className="table-note"><td colSpan={columns.length}>{empty}</td></tr>}
        </tbody>
      ) : groupBy ? (
        // One tbody per group, so a group's header covers only its own rows.
        groupRows(shown, groupBy.key).map((g) => (
          <tbody key={`group-${g.key}`}>
            <tr className="group-row"><th scope="rowgroup" colSpan={columns.length}>{groupBy.label(g.key)}</th></tr>
            {g.rows.map(rowOf)}
          </tbody>
        ))
      ) : (
        <tbody>{shown.map(rowOf)}</tbody>
      )}
    </table>
    </div>
    </div>
  );
}

/** The shared table, under the name the design spec uses. */
export { DataTable as Table };
