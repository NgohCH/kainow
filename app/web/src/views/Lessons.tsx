import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, type Project } from '../api.ts';
import { formatWhen } from '../format.ts';
import { KIND_HINT, KIND_LABEL, type Lesson, type LessonKind, type LessonLinkKind, type LessonsView, historyLine, linkHref, passOnConfirmation } from '../lessons.ts';
import { PersonName } from '../ui/PersonName.tsx';
import { StatusLabel } from '../ui/StatusLabel.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Box } from '../ui/Box.tsx';
import { StatusRegion } from '../ui/StatusRegion.tsx';
import { Empty } from '../ui/Empty.tsx';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Try again.');

interface Records {
  tasks: Array<{ id: string; title: string; depth: number }>;
  risks: Array<{ id: string; description: string }>;
  decisions: Array<{ id: string; statement: string }>;
}

/**
 * The project's lessons learned (D165): on the Overview under its own heading, and as the Closing page's step. Anyone
 * with a role adds; authors change or delete their own; the Project Manager and Deputies delete any, with a reason;
 * the Project Manager, Owner or a Sponsor passes chosen lessons on.
 */
export function LessonsSection({ project, headingLevel = 2, intro, onCount, onLoadFailed }: {
  project: Project; headingLevel?: 2 | 3; intro?: string; onCount?: (n: number) => void; onLoadFailed?: () => void;
}) {
  const [view, setView] = useState<LessonsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const H = `h${headingLevel}` as 'h2' | 'h3';
  const heading = `lessons-heading-${headingLevel}`;

  const load = useCallback(() => {
    api.get<LessonsView>(`/projects/${project.id}/lessons`).then(
      (v) => {
        setView(v);
        onCount?.(v.lessons.length);
      },
      (e) => {
        setError(errText(e));
        onLoadFailed?.();
      },
    );
  }, [project.id, onCount, onLoadFailed]);
  useEffect(load, [load]);

  // One change at a time: a second click while a lesson is being sent does nothing (no second lesson).
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  async function run(work: () => Promise<unknown>, done: string): Promise<boolean> {
    if (sending.current) return false;
    sending.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      setNotice(done);
      load();
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const passable = (view?.lessons ?? []).filter((l) => l.passedOn === null);
  async function passOn() {
    if (await run(() => api.post(`/projects/${project.id}/lessons/pass-on`, { lessonIds: chosen }), chosen.length === 1 ? 'The lesson was passed on.' : 'The lessons were passed on.')) {
      setChosen([]);
      setConfirming(false);
    }
  }

  return (
    <Box labelledBy={heading}>
      <H id={heading} className="box-title">Lessons learned</H>
      {intro && <p>{intro}</p>}
      {error && <Notice tone="error">{error}</Notice>}
      {error && !view && (
        <p>
          <Button onClick={() => { setError(null); load(); }}>Try again</Button>
        </p>
      )}
      <StatusRegion>{notice && <Notice tone="success" live={false}>{notice}</Notice>}</StatusRegion>
      {!view && !error && <p className="loading">Loading</p>}
      {view && (
        <>
          {view.openUntil && <p className="meta">Lessons can be added and changed until {formatWhen(view.openUntil)}. After that they are read-only.</p>}
          {!view.open && view.closedReason && <p className="meta">{view.closedReason}</p>}
          {view.lessons.length === 0 ? (
            <Empty>No lessons yet.</Empty>
          ) : (
            <ul className="plain stack">
              {view.lessons.map((l) => (
                <LessonItem
                  key={l.id}
                  lesson={l}
                  project={project}
                  view={view}
                  run={run}
                  busy={busy}
                  chosen={chosen.includes(l.id)}
                  onChoose={(on) => setChosen((c) => (on ? [...c, l.id] : c.filter((x) => x !== l.id)))}
                />
              ))}
            </ul>
          )}
          {view.may.passOn && passable.length > 0 && view.typeName && (
            <div className="stack">
              {!confirming ? (
                <Button disabled={chosen.length === 0} onClick={() => setConfirming(true)}>
                  Pass on to future projects{chosen.length > 0 ? ` (${chosen.length})` : ''}
                </Button>
              ) : (
                <Box meaning="attention">
                <div role="group" aria-label="Confirm passing lessons on" className="stack">
                  <p>{passOnConfirmation(view.typeName)}</p>
                  <div className="decision">
                    <Button variant="main" disabled={busy} onClick={() => void passOn()}>Pass on</Button>
                    <Button onClick={() => setConfirming(false)}>Cancel</Button>
                  </div>
                </div>
                </Box>
              )}
              {chosen.length === 0 && <p className="hint">Tick the lessons to pass on.</p>}
            </div>
          )}
          {view.may.add && (adding ? <AddLesson project={project} run={run} busy={busy} onDone={() => setAdding(false)} /> : <Button onClick={() => setAdding(true)}>Add a lesson</Button>)}
          {view.history.length > 0 && (
            <details>
              <summary>Lessons history ({view.history.length})</summary>
              <ul className="plain">
                {view.history.map((e, i) => (
                  <li key={i}>
                    {formatWhen(e.at)}: {historyLine(e)} by <PersonName person={e.actor} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </Box>
  );
}

type Run = (work: () => Promise<unknown>, done: string) => Promise<boolean>;
/** True while a change is being sent: its buttons are disabled so a double click sends it once. */
type Busy = boolean;

function LessonItem({ lesson, project, view, run, busy, chosen, onChoose }: { lesson: Lesson; project: Project; view: LessonsView; run: Run; busy: Busy; chosen: boolean; onChoose: (on: boolean) => void }) {
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const canEdit = view.open && lesson.mine;
  const canDelete = view.open && (lesson.mine || view.may.deleteAny);
  const tick = `lesson-pick-${lesson.id}`;
  return (
    <li className="stack">
      <p>
        {view.may.passOn && lesson.passedOn === null && view.typeName && (
          <>
            <input id={tick} type="checkbox" checked={chosen} onChange={(e) => onChoose(e.target.checked)} />{' '}
            <label htmlFor={tick} className="visually-hidden">Choose to pass on: {lesson.text}</label>
          </>
        )}
        <StatusLabel meaning={lesson.kind === 'repeat' ? 'ok' : 'attention'} word={KIND_LABEL[lesson.kind]} /> {lesson.text}
      </p>
      <p className="meta">
        Added by <PersonName person={lesson.addedBy} />, {formatWhen(lesson.addedAt)}
        {lesson.editedAt ? ` (changed ${formatWhen(lesson.editedAt)})` : ''}
        {lesson.link && (
          <>
            {' · '}About <a href={linkHref(project.id, lesson.link)}>{lesson.link.title}</a>
          </>
        )}
        {lesson.passedOn && ` · Passed on by ${lesson.passedOn.by}, ${formatWhen(lesson.passedOn.at)}`}
      </p>
      {mode === 'view' && (canEdit || canDelete || (view.may.passOn && lesson.passedOn)) && (
        <div className="decision">
          {canEdit && <Button onClick={() => setMode('edit')}>Change</Button>}
          {canDelete && <Button variant="danger" onClick={() => setMode('delete')}>Delete</Button>}
          {view.may.passOn && lesson.passedOn && (
            <Button disabled={busy} onClick={() => void run(() => api.post(`/projects/${project.id}/lessons/withdraw`, { lessonIds: [lesson.id] }), 'The lesson is no longer passed on.')}>
              Stop passing on
            </Button>
          )}
        </div>
      )}
      {mode === 'edit' && <EditLesson lesson={lesson} project={project} run={run} busy={busy} onDone={() => setMode('view')} />}
      {mode === 'delete' && <DeleteLesson lesson={lesson} project={project} run={run} busy={busy} onDone={() => setMode('view')} />}
    </li>
  );
}

function KindChoice({ kind, setKind }: { kind: LessonKind | ''; setKind: (k: LessonKind) => void }) {
  return (
    <fieldset>
      <legend>What should the next project do?</legend>
      {(['repeat', 'avoid'] as const).map((k) => (
        <label key={k} className="choice">
          <input type="radio" name="lesson-kind" value={k} required checked={kind === k} onChange={() => setKind(k)} /> {KIND_HINT[k]}
        </label>
      ))}
    </fieldset>
  );
}

function AddLesson({ project, run, busy, onDone }: { project: Project; run: Run; busy: Busy; onDone: () => void }) {
  const [kind, setKind] = useState<LessonKind | ''>('');
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [records, setRecords] = useState<Records | null>(null);
  useEffect(() => {
    api.get<Records>(`/projects/${project.id}/records`).then(setRecords, () => setRecords(null));
  }, [project.id]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const [linkKind, linkId] = link ? (link.split(':') as [LessonLinkKind, string]) : [undefined, undefined];
    if (await run(() => api.post(`/projects/${project.id}/lessons`, { kind, text, ...(linkKind ? { linkKind, linkId } : {}) }), 'The lesson was added.')) onDone();
  }
  return (
    <form className="change-form stack" onSubmit={submit} aria-label="Add a lesson">
      <KindChoice kind={kind} setKind={setKind} />
      <label>
        Lesson
        <textarea required rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {records && (records.tasks.length + records.risks.length + records.decisions.length > 0) && (
        <label>
          About (optional)
          <select value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">Nothing in particular</option>
            {records.tasks.length > 0 && (
              <optgroup label="Tasks">
                {records.tasks.filter((t) => t.depth === 0).map((t) => <option key={t.id} value={`task:${t.id}`}>{t.title}</option>)}
              </optgroup>
            )}
            {records.risks.length > 0 && (
              <optgroup label="Risks">
                {records.risks.map((r) => <option key={r.id} value={`risk:${r.id}`}>{r.description}</option>)}
              </optgroup>
            )}
            {records.decisions.length > 0 && (
              <optgroup label="Decisions">
                {records.decisions.map((d) => <option key={d.id} value={`decision:${d.id}`}>{d.statement}</option>)}
              </optgroup>
            )}
          </select>
          <span className="hint">The link shows only here. Passing a lesson on never shares it.</span>
        </label>
      )}
      <div className="decision">
        <Button variant="main" type="submit" disabled={busy}>Add the lesson</Button>
        <Button type="button" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

function EditLesson({ lesson, project, run, busy, onDone }: { lesson: Lesson; project: Project; run: Run; busy: Busy; onDone: () => void }) {
  const [kind, setKind] = useState<LessonKind | ''>(lesson.kind);
  const [text, setText] = useState(lesson.text);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const done = lesson.passedOn ? 'Saved. It is no longer passed on: pass it on again if it should be.' : 'Saved.';
    if (await run(() => api.post(`/projects/${project.id}/lessons/${lesson.id}/edit`, { kind, text }), done)) onDone();
  }
  return (
    <form className="change-form stack" onSubmit={submit} aria-label="Change the lesson">
      <KindChoice kind={kind} setKind={setKind} />
      <label>
        Lesson
        <textarea required rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {lesson.passedOn && <p className="meta">This lesson has been passed on. Changing it stops passing it on until it is passed on again.</p>}
      <div className="decision">
        <Button variant="main" type="submit" disabled={busy}>Save</Button>
        <Button type="button" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

function DeleteLesson({ lesson, project, run, busy, onDone }: { lesson: Lesson; project: Project; run: Run; busy: Busy; onDone: () => void }) {
  const [reason, setReason] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await run(() => api.post(`/projects/${project.id}/lessons/${lesson.id}/delete`, reason.trim() ? { reason } : {}), 'The lesson was deleted.')) onDone();
  }
  return (
    <form className="change-form stack" onSubmit={submit} aria-label="Delete the lesson">
      <label>
        {lesson.mine ? 'Reason (optional)' : 'Reason'}
        <textarea required={!lesson.mine} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="decision">
        <Button variant="danger" type="submit" disabled={busy}>Delete the lesson</Button>
        <Button type="button" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
