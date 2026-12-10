import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.ts';
import {
  type PreviewRow, type RecentUpload, type RowFilter, type Stray, type UploadPreview, type UploadSaved, NOTHING, canSave, hasRowsToFix, notUsedNotice, overdueLine,
  previewSummary, resultText, savedText, shownRows, signedCell, statusLine, uploadHref,
} from '../contractUploads.ts';
import { STATUS_LABEL, shortDay } from '../contracts.ts';
import { formatDay, formatWhen, plural } from '../format.ts';
import { FILE_TOO_LARGE, MAX_IMPORT_BYTES } from '../imports.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { type Column, DataTable } from '../ui/DataTable.tsx';
import type { Meaning } from '../ui/meanings.ts';
import { Notice } from '../ui/Notice.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { InlineForm, errText } from './ContractForms.tsx';
import { saveBlob } from './Contracts.tsx';

const CANT_READ = 'This file can no longer be read. If you have changed it since you chose it, choose it again.';
const FIXES_FILE = 'contracts-to-fix.xlsx';
/** How many obligations that name no contract are listed at first; a file can hold 2,000. */
const FIRST_STRAYS = 5;
const STRAYS_ID = 'upload-strays';

const formOf = (file: File): FormData => {
  const form = new FormData();
  form.append('file', file);
  return form;
};
const Day = ({ text }: { text: string }) => <span className="upload-day">{text}</span>;
const day = (iso: string | null) => <Day text={iso ? shortDay(iso) : NOTHING} />;
const RESULT_MEANING: Record<PreviewRow['result'], Meaning> = { ready: 'ok', warning: 'attention', needs_fixing: 'failing' };
/** What needs the person first. */
const RESULT_ORDER: Record<PreviewRow['result'], number> = { needs_fixing: 0, warning: 1, ready: 2 };

/** The title, and under it what needs fixing, the warnings and what Kainow filled in. */
function TitleCell({ row }: { row: PreviewRow }) {
  const notes = [...row.reasons, ...row.warnings];
  const filled = [...row.filled, ...(row.obligations > 0 ? [plural(row.obligations, 'obligation')] : [])];
  return (
    <div className="upload-title">
      <strong>{row.title || 'No title'}</strong>
      {notes.length > 0 && <ul>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {filled.length > 0 && <span className="meta">{filled.join(' · ')}</span>}
    </div>
  );
}

const COLUMNS: Column<PreviewRow>[] = [
  { key: 'line', header: 'Row', cell: (r) => r.line, sortValue: (r) => r.line },
  { key: 'title', header: 'Title', cell: (r) => <TitleCell row={r} />, sortValue: (r) => r.title.toLowerCase(), wide: true },
  { key: 'category', header: 'Category', cell: (r) => r.category || NOTHING, sortValue: (r) => r.category.toLowerCase() },
  { key: 'owner', header: 'Owner', cell: (r) => r.owner || NOTHING, sortValue: (r) => r.owner.toLowerCase() },
  { key: 'signed', header: 'Signed', cell: (r) => <Day text={signedCell(r)} /> },
  { key: 'start', header: 'Effective', cell: (r) => day(r.startOn), sortValue: (r) => r.startOn },
  { key: 'end', header: 'Ends', cell: (r) => day(r.endOn), sortValue: (r) => r.endOn },
  { key: 'as', header: 'Comes in as', cell: (r) => (r.comesInAs ? STATUS_LABEL[r.comesInAs] : NOTHING) },
  { key: 'result', header: 'Result', cell: (r) => <StatusLabel meaning={RESULT_MEANING[r.result]} word={resultText(r)} />, sortValue: (r) => RESULT_ORDER[r.result] },
];
const EMPTY: Record<RowFilter, string> = { all: 'No contracts in the file.', needs_fixing: 'No contracts need fixing.', warning: 'No contracts have a warning.' };

function Strays({ strays }: { strays: Stray[] }) {
  const [all, setAll] = useState(false);
  return (
    // The summary already announces them.
    <Notice tone="error" live={false} id={STRAYS_ID}>
      <p><strong>Nothing can be saved until every obligation names a contract in the file.</strong> Fix or remove these rows of the Obligations sheet, then choose the file again.</p>
      <ul>
        {(all ? strays : strays.slice(0, FIRST_STRAYS)).map((s) => <li key={s.line}>Row {s.line}{s.contract && `, "${s.contract}"`}: {s.reason}</li>)}
      </ul>
      {strays.length > FIRST_STRAYS && <Button aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${strays.length}`}</Button>}
    </Notice>
  );
}

/** Every row as checked. The buttons come before the table, so they stay in reach when it holds 500 rows. */
function Preview({ fileName, preview, busy, onSave, onFixes, onAnother }: {
  fileName: string;
  preview: UploadPreview;
  busy: Busy;
  onSave: () => void;
  onFixes: () => void;
  onAnother: () => void;
}) {
  const [filter, setFilter] = useState<RowFilter>('all');
  const { ready, needsFixing } = preview.counts;
  const notUsed = notUsedNotice(preview);
  const details = [statusLine(preview), overdueLine(preview)].filter(Boolean);
  const filters: { value: RowFilter; text: string }[] = [
    { value: 'all', text: 'All' },
    { value: 'needs_fixing', text: `Needs fixing ${needsFixing}` },
    { value: 'warning', text: `Warnings ${shownRows(preview.contracts, 'warning').length}` },
  ];
  return (
    <Box labelledBy="upload-preview">
      <h2 id="upload-preview" className="box-title upload-file">{fileName}</h2>
      <div className="stack">
        <div role="status" className="upload-lines">
          <p><strong>{previewSummary(preview)}</strong></p>
          {details.map((d) => <p key={d}>{d}</p>)}
        </div>
        {notUsed && <Notice tone={notUsed.tone}><div className="upload-lines">{notUsed.lines.map((l) => <p key={l}>{l}</p>)}</div></Notice>}
        {preview.strays.length > 0 && <Strays strays={preview.strays} />}
        <div className="inline-form">
          {ready > 0 && (
            <Button variant="main" disabled={busy !== null || !canSave(preview)} aria-describedby={preview.strays.length > 0 ? STRAYS_ID : undefined} onClick={onSave}>
              {busy === 'saving' ? 'Saving' : `Save the ${plural(ready, 'ready contract')}`}
            </Button>
          )}
          {hasRowsToFix(preview) && <Button disabled={busy !== null} onClick={onFixes}>Download the rows to fix</Button>}
          <Button disabled={busy === 'saving'} onClick={onAnother}>Choose another file</Button>
        </div>
        <div className="inline-form" role="group" aria-label="Rows shown">
          {filters.map((f) => (
            <Button key={f.value} aria-pressed={filter === f.value} variant={filter === f.value ? 'main' : 'plain'} onClick={() => setFilter(f.value)}>{f.text}</Button>
          ))}
        </div>
      </div>
      <div className="upload-rows">
        <DataTable caption="Contracts in the file" columns={COLUMNS} rows={shownRows(preview.contracts, filter)} rowKey={(r) => String(r.line)} empty={EMPTY[filter]} />
      </div>
    </Box>
  );
}

/** The person's own uploads, each with Undo until it is undone. `version` changes when the list must be read again. */
function RecentUploads({ version, onUndone }: { version: number; onUndone: (uploadId: string) => void }) {
  const [uploads, setUploads] = useState<RecentUpload[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<RecentUpload | null>(null);
  const [notice, setNotice] = useState('');
  const [again, setAgain] = useState(0);
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    let stale = false;
    api.get<{ uploads: RecentUpload[] }>('/contracts/uploads').then(
      (r) => {
        if (stale) return;
        setUploads(r.uploads);
        setError(null);
      },
      (e) => !stale && setError(errText(e)),
    );
    return () => {
      stale = true;
    };
  }, [version, again]);

  function close(words: string) {
    setUndoing(null);
    setNotice(words);
    setAgain((n) => n + 1);
    setTimeout(() => status.current?.focus(), 0);
  }

  const columns: Column<RecentUpload>[] = [
    { key: 'file', header: 'File', cell: (u) => <span className="upload-file">{u.fileName}</span> },
    { key: 'at', header: 'Uploaded', cell: (u) => formatWhen(u.at) },
    { key: 'contracts', header: 'Contracts', cell: (u) => <a href={uploadHref(u.id)}>{plural(u.contracts, 'contract')}<span className="visually-hidden"> from {u.fileName}</span></a> },
    {
      key: 'undo',
      header: 'Undo',
      cell: (u) =>
        u.undoneAt ? `Undone on ${formatDay(u.undoneAt)}` : (
          <div className="inline-form">
            <Button
              variant="danger"
              aria-expanded={undoing?.id === u.id}
              onClick={() => {
                setNotice('');
                setUndoing(u);
              }}
            >
              Undo<span className="visually-hidden"> the upload of {u.fileName}, {formatWhen(u.at)}</span>
            </Button>
          </div>
        ),
    },
  ];
  return (
    <Box labelledBy="recent-uploads">
      <h2 id="recent-uploads" className="box-title">Your uploads in the last 7 days</h2>
      <p ref={status} role="status" tabIndex={-1}>{notice}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {(uploads || !error) && (
        <DataTable caption="List of uploads" captionHidden columns={columns} rows={uploads ?? []} rowKey={(u) => u.id} loading={!uploads} empty="You have not uploaded any contracts in the last 7 days." />
      )}
      {undoing && (
        <InlineForm
          key={undoing.id}
          label={`Undo the upload of ${undoing.fileName}`}
          submitText="Undo this upload"
          reasonLabel="Reason"
          danger
          run={async (reason) => {
            const { withdrawn } = await api.post<{ withdrawn: number }>(`/contracts/uploads/${undoing.id}/undo`, { reason });
            onUndone(undoing.id);
            return `Upload undone. ${plural(withdrawn, 'contract is', 'contracts are')} now Withdrawn.`;
          }}
          onDone={close}
          onCancel={() => close('Nothing was changed.')}
        >
          <div className="upload-lines upload-undo">
            <p><strong>{undoing.fileName}, {formatWhen(undoing.at)}</strong></p>
            <p>Every contract in this upload will be withdrawn.</p>
          </div>
        </InlineForm>
      )}
    </Box>
  );
}

type Busy = 'checking' | 'fixes' | 'saving' | null;
/** `rowsToFix` is made before saving: afterwards the saved contracts would be in it too, as already in the register. */
type Saved = { result: UploadSaved; needsFixing: number; rowsToFix: Blob | null };

/** `#/contracts/upload`: choose a file, see every row checked, save the ready contracts, and undo an upload (D185). */
export function ContractUpload() {
  const [file, setFile] = useState<File | null>(null);
  /** The preview, and the file as it was when checked: that is what is saved. */
  const [checked, setChecked] = useState<{ file: File; preview: UploadPreview } | null>(null);
  const [changed, setChanged] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [saves, setSaves] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLDivElement>(null);
  /** Goes up with every file chosen and request sent, so the reply to an earlier one is dropped. */
  const turn = useRef(0);
  /** At once, where `busy` waits for the page to be drawn: a second press never sends a second save. */
  const saving = useRef(false);
  // The Save button is gone by then, so focus moves on: to the result, or to the button that checks the file again.
  useEffect(() => {
    if (saved) result.current?.focus();
  }, [saved]);
  useEffect(() => {
    if (changed && busy === null) checkButton.current?.focus();
  }, [changed, busy]);

  function choose(f: File | null) {
    turn.current += 1;
    const tooLarge = f !== null && f.size > MAX_IMPORT_BYTES;
    setFile(tooLarge ? null : f);
    setError(tooLarge ? FILE_TOO_LARGE : null);
    setChecked(null);
    setChanged(false);
    setSaved(null);
    setBusy(null);
  }

  /** Empties the file box too, so the same file can be chosen again. */
  function clear() {
    choose(null);
    if (input.current) input.current.value = '';
  }

  /** Runs one request; its reply counts only while no other file was chosen and nothing else was sent. */
  async function run<T>(kind: Busy, work: () => Promise<T>, done: (r: T) => void, failed: (e: unknown) => void = (e) => setError(errText(e))) {
    const mine = ++turn.current;
    setBusy(kind);
    setError(null);
    try {
      const r = await work();
      if (mine === turn.current) done(r);
    } catch (e) {
      if (mine === turn.current) failed(e);
    } finally {
      if (mine === turn.current) setBusy(null);
    }
  }

  function check(f: File) {
    setChecked(null);
    void run(
      'checking',
      async () => {
        // Read now: the browser refuses a file changed on the disk since it was chosen.
        const bytes = await f.arrayBuffer().catch(() => null);
        if (bytes === null) return null;
        const copy = new File([bytes], f.name);
        return { file: copy, preview: await api.post<UploadPreview>('/contracts/uploads/preview', formOf(copy)) };
      },
      (r) => {
        setChanged(false);
        if (r) return setChecked(r);
        clear();
        setError(CANT_READ);
        input.current?.focus();
      },
    );
  }

  function save({ file: f, preview }: { file: File; preview: UploadPreview }) {
    if (saving.current) return;
    saving.current = true;
    const { needsFixing } = preview.counts;
    void run(
      'saving',
      async () => {
        const rowsToFix = needsFixing > 0 ? await api.postForFile('/contracts/uploads/fixes', formOf(f)) : null;
        return { needsFixing, rowsToFix, result: await api.post<UploadSaved>(`/contracts/uploads?check=${encodeURIComponent(preview.checkId)}`, formOf(f)) };
      },
      (r) => {
        clear();
        setSaved(r);
      },
      (e) => {
        setError(errText(e));
        if (!(e instanceof ApiError) || e.status !== 409) return;
        // The preview no longer holds: the file stays chosen, to be checked again.
        setChecked(null);
        setChanged(true);
      },
    ).then(() => {
      saving.current = false;
      // Even when it failed: the reply may have been lost after saving.
      setSaves((n) => n + 1);
    });
  }

  return (
    <>
      <PageHeader
        crumbs={[{ text: 'Contracts', href: '#/contracts' }]}
        title="Upload contracts"
        intro="Add existing contracts and their obligations from an Excel file. You see every row checked before anything is saved."
      />
      {saved && (
        <div className="upload-notice"><Notice tone="success" focusRef={result}>
          <p><strong>{savedText(saved.result)}</strong> <a href={uploadHref(saved.result.uploadId)}>Show these contracts</a></p>
          {saved.rowsToFix && (
            <>
              <p>{plural(saved.needsFixing, 'contract was', 'contracts were')} not saved. Correct {saved.needsFixing === 1 ? 'it' : 'them'} in the file of rows to fix, and upload that file.</p>
              <Button onClick={() => saved.rowsToFix && saveBlob(saved.rowsToFix, FIXES_FILE)}>Download the rows to fix</Button>
            </>
          )}
        </Notice></div>
      )}
      <Box labelledBy="upload-choose">
        <h2 id="upload-choose" className="box-title">Choose a file</h2>
        <div className="stack">
          <div className="upload-lines">
            <p><a href={api.url('/contracts/uploads/template')} download>Download the template</a>, fill it in and choose it here. A file is .xlsx, up to 2 MB, with at most 500 contracts and 2,000 obligations.</p>
            <p>Owners and PICs need active Kainow accounts before you upload.</p>
          </div>
          <label>
            Contracts file
            <input ref={input} type="file" accept=".xlsx" disabled={busy === 'saving'} onChange={(e) => choose(e.target.files?.[0] ?? null)} />
          </label>
          <div className="inline-form">
            <Button ref={checkButton} variant={checked ? 'plain' : 'main'} disabled={busy !== null || !file} onClick={() => file && check(file)}>
              {busy === 'checking' ? 'Checking' : changed ? 'Check the file again' : 'Check the file'}
            </Button>
          </div>
        </div>
      </Box>
      {error && <div className="upload-notice"><Notice tone="error">{error}</Notice></div>}
      {checked && (
        <Preview
          key={checked.preview.checkId}
          fileName={checked.file.name}
          preview={checked.preview}
          busy={busy}
          onSave={() => save(checked)}
          onFixes={() => void run('fixes', () => api.postForFile('/contracts/uploads/fixes', formOf(checked.file)), (blob) => saveBlob(blob, FIXES_FILE))}
          onAnother={() => {
            clear();
            input.current?.focus();
          }}
        />
      )}
      <RecentUploads version={saves} onUndone={(id) => setSaved((s) => (s?.result.uploadId === id ? null : s))} />
    </>
  );
}
