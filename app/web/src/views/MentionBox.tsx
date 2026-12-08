import { type KeyboardEvent, type RefObject, type SyntheticEvent, useEffect, useId, useRef, useState } from 'react';
import { api } from '../api.ts';
import { activeQuery, filterPeople, insertMention, MENTION_HINT, type MentionPerson, type MessagePart, pickerKey, sameNameDetails, splitMentions } from '../mentions.ts';
import type { NamedPerson } from '../person.ts';
import { PersonName } from '../ui/PersonName.tsx';

/** Whom this person may mention in a new message in the thread (D164), loaded once per thread and reply. */
function useMentionable(threadId: string, replyToId: string | null, subProjectId: string | null): MentionPerson[] {
  const [people, setPeople] = useState<MentionPerson[]>([]);
  useEffect(() => {
    let stale = false;
    const q = new URLSearchParams();
    if (replyToId) q.set('replyTo', replyToId);
    if (subProjectId) q.set('subProject', subProjectId);
    const qs = q.toString();
    api.get<{ people: MentionPerson[] }>(`/threads/${threadId}/mentionable${qs ? `?${qs}` : ''}`).then(
      (r) => !stale && setPeople(r.people),
      () => !stale && setPeople([]),
    );
    return () => {
      stale = true;
    };
  }, [threadId, replyToId, subProjectId]);
  return people;
}

/**
 * A message box that offers @mentions (D164). Typing @ at the start of a word lists the people who can read the
 * thread, filtered as you type. The box stays an ordinary text box for screen readers: the list is announced in a
 * live region, the highlighted name is its active descendant, ↑ and ↓ move, Enter or Tab choose, Escape closes. A
 * mouse click on a name chooses it too. The server checks every mention again when the message is saved.
 */
export function MentionBox({
  threadId,
  label,
  value,
  onChange,
  inputRef,
  replyToId = null,
  subProjectId = null,
  hint,
  rows = 4,
  autoFocus = false,
  directory = [],
}: {
  threadId: string;
  label: string;
  value: string;
  onChange: (text: string) => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  replyToId?: string | null;
  subProjectId?: string | null;
  hint?: string;
  rows?: number;
  autoFocus?: boolean;
  /** The project's people with their email addresses: two people with the same name are told apart by them. */
  directory?: ReadonlyArray<{ userId: string; email: string }>;
}) {
  const people = useMentionable(threadId, replyToId, subProjectId);
  const details = sameNameDetails(people, new Map(directory.map((d) => [d.userId, d.email])));
  const own = useRef<HTMLTextAreaElement>(null);
  const box = inputRef ?? own;
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  // Escape closes the list for the @ it was opened at; typing another @ opens it again.
  const [closedAt, setClosedAt] = useState<number | null>(null);
  const id = useId();
  const listId = `${id}-list`;
  const hintId = `${id}-hint`;

  const q = activeQuery(value, caret);
  const matches = q ? filterPeople(people, q.query) : [];
  const open = q !== null && closedAt !== q.start && matches.length > 0;
  const current = Math.min(active, Math.max(matches.length - 1, 0));
  const nobody = q !== null && closedAt !== q.start && q.query !== '' && matches.length === 0;

  // A new @word starts at the top of the list.
  const queryKey = q ? `${q.start}|${q.query}` : '';
  useEffect(() => setActive(0), [queryKey]);

  const track = (e: SyntheticEvent<HTMLTextAreaElement>) => setCaret(e.currentTarget.selectionStart ?? 0);

  function choose(p: MentionPerson) {
    if (!q) return;
    const r = insertMention(value, q.start, caret, p);
    onChange(r.text);
    setCaret(r.caret);
    requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(r.caret, r.caret);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    const next = pickerKey({ open, active: current, count: matches.length }, e.key);
    if (!next.handled) return;
    e.preventDefault();
    if (next.choose) return choose(matches[next.active]);
    if (!next.open && q) setClosedAt(q.start);
    setActive(next.active);
  }

  const announce = open
    ? `${matches.length} ${matches.length === 1 ? 'person matches' : 'people match'}. Use the up and down arrows, then Enter.`
    : nobody
      ? 'No one who can read this thread matches.'
      : '';

  return (
    <div className="mention-box">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        ref={box}
        value={value}
        rows={rows}
        maxLength={10000}
        required
        autoFocus={autoFocus}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${current}` : undefined}
        aria-describedby={hintId}
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart ?? 0);
          if (closedAt !== null && activeQuery(e.target.value, e.target.selectionStart ?? 0)?.start !== closedAt) setClosedAt(null);
        }}
        onSelect={track}
        onClick={track}
        onKeyDown={onKeyDown}
        onBlur={() => setClosedAt(q ? q.start : null)}
        onFocus={() => setClosedAt(null)}
      />
      <span className="hint" id={hintId}>{hint ? `${hint} ${MENTION_HINT}` : MENTION_HINT}</span>
      {open && (
        <ul className="mention-list" role="listbox" id={listId} aria-label="People who can read this thread">
          {matches.map((p, i) => (
            <li
              key={p.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              className={i === current ? 'active' : undefined}
              // Keep focus in the text box while a name is clicked.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(p)}
            >
              <PersonName person={p} />
              {details.has(p.id) && <span className="meta"> · {details.get(p.id)}</span>}
            </li>
          ))}
        </ul>
      )}
      <span className="visually-hidden" role="status" aria-live="polite">{announce}</span>
    </div>
  );
}

/**
 * A message's text with each @mention drawn as the person's name (D164): an external partner carries their label
 * through PersonName. `people` is the server's list of the people the text mentions, with their current names; a
 * token for anyone not in it is shown as the name it was written with.
 */
export function MessageText({ text, people }: { text: string; people: readonly (NamedPerson & { id: string })[] }) {
  const byId = new Map(people.map((p) => [p.id.toLowerCase(), p]));
  const parts: MessagePart[] = splitMentions(text);
  return (
    <>
      {parts.map((part, i) => {
        if (part.kind === 'text') return <span key={i}>{part.text}</span>;
        const p = byId.get(part.id);
        return (
          <span key={i} className="mention">
            @{p ? <PersonName person={p} /> : part.name}
          </span>
        );
      })}
    </>
  );
}
