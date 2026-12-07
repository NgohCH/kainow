import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { FILE_TOO_LARGE, MAX_IMPORT_BYTES, windowLine } from '../imports.ts';
import { plural } from '../format.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

interface CheckedRow { line: number; ref: string | null; title: string; status: 'ready' | 'needs_fixing'; reasons: string[]; note: string | null; isMilestone: boolean }
interface Preview { rows: CheckedRow[]; ready: number; needsFixing: number; summary: string }
interface Made { batchId: string; created: number; skipped: CheckedRow[] }

const message = (e: unknown): string => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

/** The rows as a table: the line is the row header. */
function RowsTable({ file, rows }: { file: string; rows: CheckedRow[] }) {
  const columns: Column<CheckedRow>[] = [
    { key: 'line', header: 'Line', cell: (r) => r.line },
    { key: 'task', header: 'Task', cell: (r) => <>{r.isMilestone ? <><strong>Milestone</strong>: </> : null}{r.title}</> },
    { key: 'status', header: 'Status', cell: (r) => (r.status === 'ready' ? 'Ready' : 'Needs fixing') },
    { key: 'reason', header: 'Reason', cell: (r) => (r.reasons.length > 0 ? r.reasons.join('; ') : r.note ?? '') },
  ];
  return <DataTable caption={`Rows in ${file}`} columns={columns} rows={rows} rowKey={(r) => String(r.line)} empty="No rows." />;
}

/** Upload a task list, see every row checked, then import the ready rows as one batch for the Owner or a Sponsor to authorise (D161). */
export function ImportTasks({ projectId, closeLine, onDone, onClose }: { projectId: string; closeLine: string; onDone: () => void; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [made, setMade] = useState<Made | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);

  const body = (f: File) => {
    const form = new FormData();
    form.append('file', f);
    return form;
  };

  function choose(f: File | null) {
    setPreview(null);
    setMade(null);
    setError(null);
    if (f && f.size > MAX_IMPORT_BYTES) {
      setFile(null);
      setError(FILE_TOO_LARGE);
      return;
    }
    setFile(f);
  }

  async function check() {
    if (!file) return setError('Choose a file to import.');
    setBusy(true);
    setError(null);
    try {
      setPreview(await api.post<Preview>(`/projects/${projectId}/imports/preview`, body(file)));
    } catch (e) {
      setPreview(null);
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<Made>(`/projects/${projectId}/imports`, body(file));
      setMade(r);
      setPreview(null);
      onDone();
      setTimeout(() => result.current?.focus(), 0);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  function another() {
    setPreview(null);
    setMade(null);
    setFile(null);
    setError(null);
    if (input.current) input.current.value = '';
    input.current?.focus();
  }

  return (
    <Box labelledBy="import-heading">
      <h3 id="import-heading" className="box-title">Import tasks</h3>
      <p className="meta">{closeLine}</p>
      <p className="meta">Imported tasks join the project's proposal and are approved together, in one batch, by the Owner or a Sponsor.</p>
      <p><a href={api.url(`/projects/${projectId}/imports/template`)} download>Download the template</a> (a spreadsheet with the columns Kainow reads). A file can be .xlsx or .csv, up to 2 MB.</p>
      {!made && (
        <div className="stack">
          <label>
            Task list file
            <input ref={input} type="file" accept=".xlsx,.csv" onChange={(e) => choose(e.target.files?.[0] ?? null)} />
          </label>
          <div className="decision">
            <Button type="button" disabled={busy || !file} onClick={() => void check()}>{busy && !preview ? 'Checking' : 'Check the file'}</Button>
            <Button type="button" onClick={onClose}>Close</Button>
          </div>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {preview && file && (
        <div className="stack">
          <p role="status"><strong>{preview.summary}</strong> Rows that need fixing are left out of the import; fix them in the file and import it again within the window.</p>
          <RowsTable file={file.name} rows={preview.rows} />
          <div className="decision">
            <Button type="button" variant="main" disabled={busy || preview.ready === 0} onClick={() => void run()}>
              {busy ? 'Working' : `Import the ${preview.ready} ready ${preview.ready === 1 ? 'row' : 'rows'}`}
            </Button>
            <Button type="button" disabled={busy} onClick={another}>Choose another file</Button>
          </div>
        </div>
      )}
      {made && file && (
        <div ref={result} tabIndex={-1} role="status" className="stack">
          <p><strong>Imported {plural(made.created, 'task')} as one batch.</strong> The Owner or a Sponsor reviews it on the Proposals tab.</p>
          {made.skipped.length > 0 && (
            <>
              <p>{plural(made.skipped.length, 'row')} {made.skipped.length === 1 ? 'was' : 'were'} left out because {made.skipped.length === 1 ? 'it needs' : 'they need'} fixing.</p>
              <RowsTable file={file.name} rows={made.skipped} />
            </>
          )}
          <div className="decision">
            <a href={`#/projects/${projectId}/proposals`}>Open the Proposals tab</a>
            <Button type="button" onClick={another}>Choose another file</Button>
            <Button type="button" onClick={onClose}>Close</Button>
          </div>
        </div>
      )}
    </Box>
  );
}

/**
 * The Work tab's entry to importing: the closing line and an "Import tasks" button, for the Project Manager and Deputies
 * while the 24-hour window is open. Nothing shows once it has closed, or to anyone the server does not allow.
 */
export function ImportEntry({ projectId, roles }: { projectId: string; roles: string[] }) {
  const [win, setWin] = useState<{ open: boolean; closesAt: string; mayImport: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const manages = roles.some((r) => r === 'pm' || r === 'deputy_pm');
  useEffect(() => {
    if (!manages) return;
    let stale = false;
    api.get<{ open: boolean; closesAt: string; mayImport: boolean }>(`/projects/${projectId}/imports/window`).then(
      (w) => !stale && setWin(w),
      () => !stale && setWin(null),
    );
    return () => {
      stale = true;
    };
  }, [projectId, manages]);
  if (!manages || !win || !win.open || !win.mayImport) return null;
  const line = windowLine(new Date(win.closesAt), new Date());
  const close = () => {
    setOpen(false);
    setTimeout(() => button.current?.focus(), 0);
  };
  return (
    <div className="stack">
      <p className="meta">{line}</p>
      <div>
        <Button ref={button} type="button" variant="quiet" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
          {open ? 'Close importing' : 'Import tasks'}
        </Button>
      </div>
      {open && <ImportTasks projectId={projectId} closeLine={line} onDone={() => undefined} onClose={close} />}
    </div>
  );
}
