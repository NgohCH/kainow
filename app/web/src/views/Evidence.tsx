import { type FormEvent, useEffect, useState } from 'react';
import { ApiError, api, type VersionSummary } from '../api.ts';
import { listDiscussion } from '../discussion.ts';
import { formatWhen } from '../format.ts';
import type { OutputSummary } from '../outputs.ts';
import { Empty } from '../ui/Empty.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

/** One evidence line as the task page reads it: what it opens, or nothing when the reader may not open its source. */
export interface EvidenceLine { id: string; label: string | null; readable: boolean; href: string | null }

/** The words of a line the reader may not open (the server's EVIDENCE_UNREADABLE). */
export const EVIDENCE_UNREADABLE = 'Evidence you cannot open';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

type Mode = 'upload' | 'source' | 'output' | null;

/**
 * A task's Evidence list (D144, spec §7): each line opens a version of one of the project's notes, minutes or uploaded
 * documents, or one of its approved outputs. "Add evidence" uploads a file (it becomes an Evidence source of the project,
 * through the usual checks) or links one already there. Removing a line keeps the file; the history records it. The
 * server decides who may (the assignee or the managing roles, while the project is Active) and says why not.
 */
export function TaskEvidence({ projectId, taskId, lines, mayAdd, onChanged }: {
  projectId: string; taskId: string; lines: EvidenceLine[]; mayAdd: boolean; onChanged: (message: string) => void;
}) {
  const [mode, setMode] = useState<Mode>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await work();
      setMode(null);
      setRemoving(null);
      onChanged(done);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {lines.length === 0 ? (
        <Empty>No evidence yet.</Empty>
      ) : (
        <ul className="plain task-evidence">
          {lines.map((l) => (
            <li key={l.id}>
              {l.readable && l.href ? <a href={l.href}>{l.label}</a> : <span className="meta">{EVIDENCE_UNREADABLE}</span>}
              {mayAdd && removing !== l.id && (
                <>
                  {' '}
                  <Button type="button" variant="danger" size="small" onClick={() => setRemoving(l.id)}>
                    Remove<span className="visually-hidden"> {l.label ?? 'this evidence line'}</span>
                  </Button>
                </>
              )}
              {removing === l.id && (
                <div className="inline-form">
                  <p className="meta">Remove this line from the task? The file stays in the project; the task&apos;s history records the removal.</p>
                  <div className="decision">
                    <Button type="button" variant="danger" disabled={busy} onClick={() => void send(() => api.post(`/records/tasks/${taskId}/evidence/${l.id}/remove`, {}), 'The evidence line was removed.')}>
                      Remove line
                    </Button>
                    <Button type="button" onClick={() => setRemoving(null)}>Cancel</Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {mayAdd && mode === null && (
        <div className="decision">
          <Button type="button" onClick={() => setMode('upload')}>Add evidence</Button>
          <Button type="button" variant="quiet" size="small" onClick={() => setMode('source')}>Link a note or document</Button>
          <Button type="button" variant="quiet" size="small" onClick={() => setMode('output')}>Link an approved output</Button>
        </div>
      )}
      {mode === 'upload' && <UploadEvidence taskId={taskId} busy={busy} send={send} onCancel={() => setMode(null)} />}
      {mode === 'source' && <LinkSource projectId={projectId} taskId={taskId} busy={busy} send={send} onCancel={() => setMode(null)} />}
      {mode === 'output' && <LinkOutput projectId={projectId} taskId={taskId} busy={busy} send={send} onCancel={() => setMode(null)} />}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

type Send = (work: () => Promise<unknown>, done: string) => Promise<void>;

/** Uploads a file as evidence: it becomes a source of kind Evidence, read by the project's people, then is linked. */
function UploadEvidence({ taskId, busy, send, onCancel }: { taskId: string; busy: boolean; send: Send; onCancel: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    if (title.trim()) form.append('title', title.trim());
    void send(() => api.post(`/records/tasks/${taskId}/evidence/upload`, form), 'The file was added as evidence.');
  }
  return (
    <form className="inline-form stack change-form" onSubmit={submit} aria-label="Add evidence: upload a file">
      <label>
        File
        <input type="file" required accept=".txt,.md,.markdown,.docx,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <span className="hint">Text, Markdown, Word or PDF, up to 10 MB. Do not upload passwords or keys.</span>
      </label>
      <label>
        Title <span className="hint">(optional, the file name is used if empty)</span>
        <input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="decision">
        <Button type="submit" variant="main" disabled={busy || !file}>Upload and add</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** Links a version of one of the project's notes, minutes or uploaded documents. */
function LinkSource({ projectId, taskId, busy, send, onCancel }: { projectId: string; taskId: string; busy: boolean; send: Send; onCancel: () => void }) {
  const [sources, setSources] = useState<Array<{ id: string; title: string }> | null>(null);
  const [sourceId, setSourceId] = useState('');
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [versionId, setVersionId] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    listDiscussion(projectId).then(
      (items) => setSources(items.filter((i) => i.kind === 'notes' || i.kind === 'minutes').map((i) => ({ id: i.id, title: i.title }))),
      (e) => setError(errText(e)),
    );
  }, [projectId]);
  useEffect(() => {
    if (!sourceId) return setVersions(null);
    api.get<{ versions: VersionSummary[] }>(`/notes/${sourceId}`).then(
      (d) => {
        setVersions(d.versions);
        setVersionId(d.versions[d.versions.length - 1]?.id ?? '');
      },
      (e) => setError(errText(e)),
    );
  }, [sourceId]);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (versionId) void send(() => api.post(`/records/tasks/${taskId}/evidence`, { sourceVersionId: versionId }), 'The note was linked as evidence.');
  }
  return (
    <form className="inline-form stack change-form" onSubmit={submit} aria-label="Add evidence: link a note or document">
      {sources === null && !error && <p className="loading">Loading</p>}
      {sources && sources.length === 0 && <p className="meta">The project has no notes, minutes or documents you can open yet. Upload a file instead.</p>}
      {sources && sources.length > 0 && (
        <label>
          Note or document
          <select required value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
            <option value="">Choose one</option>
            {sources.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </label>
      )}
      {versions && versions.length > 0 && (
        <label>
          Version
          <select required value={versionId} onChange={(e) => setVersionId(e.target.value)}>
            {versions.map((v) => <option key={v.id} value={v.id}>Version {v.versionNo}, {formatWhen(v.createdAt)}</option>)}
          </select>
        </label>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="decision">
        <Button type="submit" variant="main" disabled={busy || !versionId}>Link as evidence</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

/** Links one of the project's approved (registered) outputs. */
function LinkOutput({ projectId, taskId, busy, send, onCancel }: { projectId: string; taskId: string; busy: boolean; send: Send; onCancel: () => void }) {
  const [outputs, setOutputs] = useState<OutputSummary[] | null>(null);
  const [outputId, setOutputId] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ outputs: OutputSummary[] }>(`/projects/${projectId}/outputs?status=registered`).then((r) => setOutputs(r.outputs), (e) => setError(errText(e)));
  }, [projectId]);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (outputId) void send(() => api.post(`/records/tasks/${taskId}/evidence`, { outputId }), 'The output was linked as evidence.');
  }
  return (
    <form className="inline-form stack change-form" onSubmit={submit} aria-label="Add evidence: link an approved output">
      {outputs === null && !error && <p className="loading">Loading</p>}
      {outputs && outputs.length === 0 && <p className="meta">The project has no approved outputs yet.</p>}
      {outputs && outputs.length > 0 && (
        <label>
          Approved output
          <select required value={outputId} onChange={(e) => setOutputId(e.target.value)}>
            <option value="">Choose one</option>
            {outputs.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
          </select>
        </label>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div className="decision">
        <Button type="submit" variant="main" disabled={busy || !outputId}>Link as evidence</Button>
        <Button type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
