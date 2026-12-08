import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '../api.ts';
import { type GoOption, KEY_HELP, matches, searchOptions, searchable } from '../goTo.ts';
import { searchPath, type SearchResponse } from '../search.ts';
import { Button } from './Button.tsx';

/** A modal dialog that returns focus to whatever opened it, and closes on Esc (the dialog's own cancel). */
function useModal(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      opener?.focus();
    };
  }, []);
  return { ref, onCancel: (e: React.SyntheticEvent) => { e.preventDefault(); onClose(); } };
}

/**
 * The "Go to" box (D179, U19): type to find a page, a project or a task by name; the arrow keys move through the
 * choices and Enter opens one. Pages come from the person's own menu; projects and tasks from search, which checks
 * access on the server. It only opens pages: nothing here acts on a record.
 */
export function GoToBox({ pages, onClose }: { pages: GoOption[]; onClose: () => void }) {
  const { ref, onCancel } = useModal(onClose);
  const uid = useId();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<GoOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!searchable(query)) {
      setFound([]);
      setSearching(false);
      return;
    }
    let stale = false;
    setSearching(true);
    // A short pause, so a search is not sent for every letter typed.
    const timer = setTimeout(() => {
      api.get<SearchResponse>(searchPath({ q: query.trim(), kinds: ['project', 'task'] })).then(
        (r) => !stale && (setFound(searchOptions(r)), setSearching(false)),
        () => !stale && (setFound([]), setSearching(false)),
      );
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query]);

  const options = useMemo(() => [...pages.filter((p) => matches(p.name, query)), ...found], [pages, query, found]);
  useEffect(() => setActive(0), [options.length, query]);
  const go = (o: GoOption | undefined) => {
    if (!o) return;
    onClose();
    window.location.hash = o.href.slice(1);
  };
  const optionId = (i: number) => `${uid}-opt-${i}`;
  const status = options.length === 0 ? (searching ? 'Searching' : 'Nothing found. Try another word.') : `${options.length} ${options.length === 1 ? 'choice' : 'choices'}${searching ? ', searching for more' : ''}`;

  return (
    <dialog ref={ref} className="goto-box" aria-labelledby={`${uid}-title`} onCancel={onCancel}>
      <h2 id={`${uid}-title`} className="visually-hidden">Go to</h2>
      <label htmlFor={`${uid}-input`} className="goto-label">Go to a page, project or task</label>
      <input
        id={`${uid}-input`}
        type="text"
        role="combobox"
        aria-expanded={options.length > 0}
        aria-controls={`${uid}-list`}
        aria-autocomplete="list"
        aria-activedescendant={options.length > 0 ? optionId(active) : undefined}
        autoComplete="off"
        autoFocus
        value={query}
        placeholder="Type a name"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => (options.length === 0 ? 0 : (a + 1) % options.length));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (options.length === 0 ? 0 : (a - 1 + options.length) % options.length));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            go(options[active]);
          }
        }}
      />
      <p className="meta goto-status" role="status" aria-live="polite">{status}</p>
      <ul id={`${uid}-list`} role="listbox" aria-label="Choices" className="goto-list">
        {options.map((o, i) => (
          <li
            key={o.id}
            id={optionId(i)}
            role="option"
            aria-selected={i === active}
            className={i === active ? 'goto-option active' : 'goto-option'}
            onMouseMove={() => setActive(i)}
            onClick={() => go(o)}
          >
            <span className="goto-kind">{o.kind}</span> <span className="goto-name">{o.name}</span>
            {o.where && <span className="meta"> · {o.where}</span>}
          </li>
        ))}
      </ul>
      <p className="meta goto-foot">
        ↑ ↓ to choose, Enter to open, Esc to close. <Button variant="quiet" size="small" onClick={onClose}>Close</Button>
      </p>
    </dialog>
  );
}

/** The list of keys (`?`), with where to turn them off. */
export function KeyHelp({ onClose }: { onClose: () => void }) {
  const { ref, onCancel } = useModal(onClose);
  const uid = useId();
  return (
    <dialog ref={ref} className="goto-box" aria-labelledby={`${uid}-title`} onCancel={onCancel}>
      <h2 id={`${uid}-title`} className="box-title">Keyboard keys</h2>
      <p className="meta">These keys only move between pages. None of them changes anything. They do nothing while you type in a box.</p>
      <dl className="facts key-help">
        {KEY_HELP.map((k) => (
          <div key={k.keys.join('+') + k.what} className="key-help-row">
            <dt>{k.keys.map((x, i) => <span key={i}>{i > 0 && (k.keys[0] === 'G' ? ' then ' : ' + ')}<kbd>{x}</kbd></span>)}</dt>
            <dd>{k.what}</dd>
          </div>
        ))}
      </dl>
      <p className="meta">You can turn the keys off on <a href="#/me" onClick={onClose}>My profile</a>.</p>
      <Button autoFocus onClick={onClose}>Close</Button>
    </dialog>
  );
}
