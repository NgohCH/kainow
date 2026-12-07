/** Sorting for DataTable (pure). */
export type SortDir = 'asc' | 'desc';

const compare = (a: string | number, b: string | number): number =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

/** A sorted copy. Rows with equal values keep their original order in both directions; rows with no value (null or undefined) come last in both directions; a column with no sortValue keeps the order. */
export function sortRows<T>(rows: T[], column: { sortValue?: (row: T) => string | number | null | undefined }, dir: SortDir): T[] {
  const get = column.sortValue;
  if (!get) return rows.slice();
  const sign = dir === 'asc' ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: get(row) }))
    .sort((x, y) => {
      const nx = x.v === null || x.v === undefined;
      const ny = y.v === null || y.v === undefined;
      if (nx || ny) return nx === ny ? x.i - y.i : nx ? 1 : -1;
      return sign * compare(x.v as string | number, y.v as string | number) || x.i - y.i;
    })
    .map((x) => x.row);
}

/** The rows split by a key, groups in the order their key first appears, rows in the order given. */
export function groupRows<T>(rows: T[], key: (r: T) => string): { key: string; rows: T[] }[] {
  const out: { key: string; rows: T[] }[] = [];
  const at = new Map<string, { key: string; rows: T[] }>();
  for (const row of rows) {
    const k = key(row);
    let g = at.get(k);
    if (!g) { g = { key: k, rows: [] }; at.set(k, g); out.push(g); }
    g.rows.push(row);
  }
  return out;
}
