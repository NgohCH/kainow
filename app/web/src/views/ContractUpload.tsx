import { type DragEvent, type Ref, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, replyLost } from '../api.ts';
import {
  type PreviewRow, type RecentUpload, type RowFilter, type Stray, type UploadPreview, type UploadSaved, NOTHING, UNDO_LOST, canSave, hasRowsToFix, notUsedNotice, overdueLine,
  previewSummary, resultText, rowNotes, saveFailure, savedText, shownRows, signedCell, statusLine, undoCancelledText, undoneText, uploadHref,
} from '../contractUploads.ts';
import { type Attempt, STATUS_LABEL, longDay } from '../contracts.ts';
import { formatDay, formatWhen, plural } from '../format.ts';
import { FILE_TOO_LARGE, MAX_IMPORT_BYTES } from '../imports.ts';
import { Box } from '../ui/Box.tsx';
import { Button } from '../ui/Button.tsx';
import { type Column, DataTable } from '../ui/DataTable.tsx';
import type { Meaning } from '../ui/meanings.ts';
import { Notice } from '../ui/Notice.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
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
const day = (iso: string | null) => <Day text={iso ? longDay(iso) : NOTHING} />;
const RESULT_MEANING: Record<PreviewRow['result'], Meaning> = { ready: 'ok', warning: 'attention', needs_fixing: 'failing' };
/** What needs the person first. */
const RESULT_ORDER: Record<PreviewRow['result'], number> = { needs_fixing: 0, warning: 1, ready: 2 };

/** The title, and under it what needs fixing, the warnings, what Kainow filled in, and the obligations. */
function TitleCell({ row }: { row: PreviewRow }) {
  const notes = [...row.reasons, ...row.warnings];
  return (
    <div className="upload-title">
      <strong>{row.title || 'No title'}</strong>
      {notes.length > 0 && <ul>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      {rowNotes(row).map((n) => <span key={n} className="meta">{n}</span>)}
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

/**
 * The result of a check. The status region stays on the page and is empty until then, so that screen readers announce the
 * summary; focus moves to the heading, which says something else.
 */
function Preview({ checked, headingRef, ...rest }: { checked: Checked | null; headingRef: Ref<HTMLHeadingElement> } & PreviewActions) {
  const preview = checked?.preview;
  const notUsed = preview && notUsedNotice(preview);
  return (
    <Box bare={!checked} labelledBy={checked ? 'upload-preview' : undefined}>
      {checked && <h2 id="upload-preview" ref={headingRef} tabIndex={-1} className="box-title upload-file">{checked.file.name}</h2>}
      <StatusRegion>
        {preview && (
          <div className="stack upload-summary">
            <div className="upload-lines">
              <p><strong>{previewSummary(preview)}</strong></p>
              {[statusLine(preview), overdueLine(preview)].filter(Boolean).map((d) => <p key={d}>{d}</p>)}
            </div>
            {notUsed && <Notice tone={notUsed.tone} live={false}><div className="upload-lines">{notUsed.lines.map((l) => <p key={l}>{l}</p>)}</div></Notice>}
          </div>
        )}
      </StatusRegion>
      {preview && <PreviewRows key={preview.checkId} preview={preview} {...rest} />}
    </Box>
  );
}

type PreviewActions = {
  busy: Busy;
  saveRef: Ref<HTMLButtonElement>;
  fixesRef: Ref<HTMLButtonElement>;
  onSave: () => void;
  onFixes: () => void;
  onAnother: () => void;
};

/** Every row as checked. The buttons come before the table, so they stay in reach when it holds 500 rows. */
function PreviewRows({ preview, busy, saveRef, fixesRef, onSave, onFixes, onAnother }: { preview: UploadPreview } & PreviewActions) {
  const [filter, setFilter] = useState<RowFilter>('all');
  const { ready, needsFixing } = preview.counts;
  const filters: { value: RowFilter; text: string }[] = [
    { value: 'all', text: 'All' },
    { value: 'needs_fixing', text: `Needs fixing ${needsFixing}` },
    { value: 'warning', text: `Warnings ${shownRows(preview.contracts, 'warning').length}` },
  ];
  return (
    <>
      <div className="stack">
        {preview.strays.length > 0 && <Strays strays={preview.strays} />}
        <div className="inline-form">
          {ready > 0 && (
            <Button ref={saveRef} variant="main" disabled={busy !== null || !canSave(preview)} aria-describedby={preview.strays.length > 0 ? STRAYS_ID : undefined} onClick={onSave}>
              {busy === 'saving' ? 'Saving' : `Save the ${plural(ready, 'ready contract')}`}
            </Button>
          )}
          {hasRowsToFix(preview) && <Button ref={fixesRef} disabled={busy !== null} onClick={onFixes}>Download the rows to fix</Button>}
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
    </>
  );
}

/** The person's own uploads, each with Undo until it is undone. `version` changes when the list must be read again. */
function RecentUploads({ version, onUndone }: { version: number; onUndone: (uploadId: string) => void }) {
  const [uploads, setUploads] = useState<RecentUpload[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<RecentUpload | null>(null);
  const [notice, setNotice] = useState('');
  /** An undo is being sent: no other one can be opened, or its answer would close that one's form. */
  const [running, setRunning] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  /** Goes up with every read, so an earlier list never replaces a later one. */
  const reads = useRef(0);
  /** Reads the list again, and gives back the day the upload asked about was undone, if the list says so. */
  const read = useCallback(async (uploadId?: string): Promise<string | null> => {
    const mine = ++reads.current;
    try {
      const r = await api.get<{ uploads: RecentUpload[] }>('/contracts/uploads');
      if (mine === reads.current) {
        setUploads(r.uploads);
        setError(null);
      }
      return r.uploads.find((u) => u.id === uploadId)?.undoneAt ?? null;
    } catch (e) {
      if (mine === reads.current) setError(errText(e));
      return null;
    }
  }, []);
  useEffect(() => {
    void read();
  }, [version, read]);

  function close(words: string) {
    setUndoing(null);
    setNotice(words);
    setTimeout(() => status.current?.focus(), 0);
  }

  async function undo(u: RecentUpload, reason: string): Promise<string> {
    setRunning(true);
    try {
      const { withdrawn } = await api.post<{ withdrawn: number }>(`/contracts/uploads/${u.id}/undo`, { reason });
      onUndone(u.id);
      void read();
      return `Upload undone. ${plural(withdrawn, 'contract is', 'contracts are')} now Withdrawn.`;
    } catch (e) {
      // It may have been undone all the same: the list tells.
      const undoneAt = await read(u.id);
      if (undoneAt) {
        onUndone(u.id);
        return undoneText(undoneAt);
      }
      throw replyLost(e) ? new ApiError(UNDO_LOST, 0) : e;
    } finally {
      setRunning(false);
    }
  }

  function cancel(u: RecentUpload, attempt: Attempt) {
    const words = undoCancelledText(attempt);
    close(words);
    if (attempt === 'none') return;
    void read(u.id).then((undoneAt) => {
      if (!undoneAt) return;
      onUndone(u.id);
      setNotice((n) => (n === words ? undoneText(undoneAt) : n));
    });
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
              disabled={running}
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
          run={(reason) => undo(undoing, reason)}
          onDone={close}
          onCancel={(attempt) => cancel(undoing, attempt)}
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
/** The preview, and the file as it was when checked: that is what is saved. */
type Checked = { file: File; preview: UploadPreview };
/** `rowsToFix` is made before saving: afterwards the saved contracts would be in it too, as already in the register. */
type Saved = { result: UploadSaved; needsFixing: number; rowsToFix: Blob | null };

/** `#/contracts/upload`: choose a file, see every row checked, save the ready contracts, and undo an upload (D185). */
export function ContractUpload() {
  const [file, setFile] = useState<File | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);
  const [changed, setChanged] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  /** Goes up when the list of uploads must be read again. */
  const [listVersion, setListVersion] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const fixesButton = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLDivElement>(null);
  /** Goes up with every file chosen and request sent, so the reply to an earlier one is dropped. */
  const turn = useRef(0);
  /** At once, where `busy` waits for the page to be drawn: a second press never sends a second save. */
  const saving = useRef(false);
  /** Where focus goes when the request ends: the button pressed was disabled meanwhile, which takes focus from it. */
  const focusNext = useRef<RefObject<HTMLElement | null> | null>(null);
  const pressed = useRef<Element | null>(null);
  useEffect(() => {
    if (busy !== null || !focusNext.current) return;
    const at = document.activeElement;
    // Not when the person has moved on to something else.
    if (at === null || at === document.body || at === pressed.current) focusNext.current.current?.focus();
    focusNext.current = null;
  }, [busy]);

  // Choosing the same file again, after correcting it, is no change to the browser. So the box is emptied when it is opened,
  // and gets its file back when nothing was chosen. (React has no cancel event for a file box.)
  /** The same as `file`, for the cancel listener. */
  const chosen = useRef<File | null>(null);
  function fillBox(f: File | null) {
    const box = new DataTransfer();
    if (f) box.items.add(f);
    if (input.current) input.current.files = box.files;
  }
  useEffect(() => {
    const box = input.current;
    const back = () => fillBox(chosen.current);
    box?.addEventListener('cancel', back);
    return () => box?.removeEventListener('cancel', back);
  }, []);
  /** A file dropped on the box: the same one again is no change either. */
  function dropped(e: DragEvent<HTMLInputElement>) {
    e.preventDefault();
    if (busy === 'saving' || e.dataTransfer.files.length !== 1) return;
    fillBox(e.dataTransfer.files[0]);
    choose(e.dataTransfer.files[0]);
  }

  function choose(f: File | null) {
    turn.current += 1;
    const tooLarge = f !== null && f.size > MAX_IMPORT_BYTES;
    chosen.current = tooLarge ? null : f;
    setFile(chosen.current);
    if (chosen.current === null) fillBox(null);
    setError(tooLarge ? FILE_TOO_LARGE : null);
    setChecked(null);
    setChanged(false);
    setSaved(null);
    setBusy(null);
  }

  /**
   * Runs one request; its reply counts only while no other file was chosen and nothing else was sent. `done` and `failed`
   * say where focus goes.
   */
  async function run<T>(kind: Busy, work: () => Promise<T>, done: (r: T) => RefObject<HTMLElement | null>, failed: (e: unknown) => RefObject<HTMLElement | null>) {
    const mine = ++turn.current;
    pressed.current = document.activeElement;
    setBusy(kind);
    setError(null);
    try {
      const r = await work();
      if (mine === turn.current) focusNext.current = done(r);
    } catch (e) {
      if (mine === turn.current) focusNext.current = failed(e);
    } finally {
      if (mine === turn.current) setBusy(null);
    }
  }

  /** Says what went wrong, and gives focus back to the button. */
  const refused = (button: RefObject<HTMLElement | null>) => (e: unknown) => {
    setError(errText(e));
    return button;
  };

  function check(f: File) {
    setChecked(null);
    // After a save without an answer, the list may by now show what was saved.
    if (changed) setListVersion((n) => n + 1);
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
        if (r) {
          setChecked(r);
          return heading;
        }
        choose(null);
        setError(CANT_READ);
        return input;
      },
      refused(checkButton),
    );
  }

  function save({ file: f, preview }: Checked) {
    if (saving.current) return;
    saving.current = true;
    const { needsFixing } = preview.counts;
    let sent = false;
    void run(
      'saving',
      async () => {
        const rowsToFix = needsFixing > 0 ? await api.postForFile('/contracts/uploads/fixes', formOf(f)) : null;
        sent = true;
        return { needsFixing, rowsToFix, result: await api.post<UploadSaved>(`/contracts/uploads?check=${encodeURIComponent(preview.checkId)}`, formOf(f)) };
      },
      (r) => {
        choose(null);
        setSaved(r);
        return result;
      },
      (e) => {
        const { message, checkAgain } = saveFailure(e, sent, errText(e));
        setError(message);
        if (!checkAgain) return saveButton;
        // The preview no longer holds: the file stays chosen, to be checked again.
        setChecked(null);
        setChanged(true);
        return checkButton;
      },
    ).then(() => {
      saving.current = false;
      // Even when it failed: the reply may have been lost after saving.
      setListVersion((n) => n + 1);
    });
  }

  function downloadFixes(f: File) {
    void run(
      'fixes',
      () => api.postForFile('/contracts/uploads/fixes', formOf(f)),
      (blob) => {
        saveBlob(blob, FIXES_FILE);
        return fixesButton;
      },
      refused(fixesButton),
    );
  }

  const showSaved = saved && <a href={uploadHref(saved.result.uploadId)}>Show these contracts</a>;

  return (
    <>
      <PageHeader
        crumbs={[{ text: 'Contracts', href: '#/contracts' }]}
        title="Upload contracts"
        intro="Add existing contracts and their obligations from an Excel file. You see every row checked before anything is saved."
      />
      {saved && (
        <div className="upload-notice">{/* Focus moves here, which reads it out: no live region as well. */}
        <Notice tone="success" focusRef={result} live={false}>
          <p><strong>{savedText(saved.result)}</strong> {!saved.rowsToFix && showSaved}</p>
          {saved.rowsToFix && (
            <>
              <p>{plural(saved.needsFixing, 'contract was', 'contracts were')} not saved. Download the rows to fix before you leave this page or choose another file. Correct them in that file, and upload it.</p>
              <div className="inline-form">
                <Button onClick={() => saved.rowsToFix && saveBlob(saved.rowsToFix, FIXES_FILE)}>Download the rows to fix</Button>
                {showSaved}
              </div>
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
            <input ref={input} type="file" accept=".xlsx" disabled={busy === 'saving'} onClick={() => fillBox(null)} onChange={(e) => choose(e.target.files?.[0] ?? null)} onDrop={dropped} />
          </label>
          <div className="inline-form">
            <Button ref={checkButton} variant={checked ? 'plain' : 'main'} disabled={busy !== null || !file} onClick={() => file && check(file)}>
              {busy === 'checking' ? 'Checking' : changed ? 'Check the file again' : 'Check the file'}
            </Button>
          </div>
        </div>
      </Box>
      {error && <div className="upload-notice"><Notice tone="error">{error}</Notice></div>}
      <Preview
        checked={checked}
        headingRef={heading}
        busy={busy}
        saveRef={saveButton}
        fixesRef={fixesButton}
        onSave={() => checked && save(checked)}
        onFixes={() => checked && downloadFixes(checked.file)}
        onAnother={() => {
          choose(null);
          input.current?.focus();
        }}
      />
      <RecentUploads version={listVersion} onUndone={(id) => setSaved((s) => (s?.result.uploadId === id ? null : s))} />
    </>
  );
}
