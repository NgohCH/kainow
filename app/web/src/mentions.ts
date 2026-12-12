/**
 * @mentions in discussion and meeting messages (D164). Pure: the text box draws a list from these. A chosen person is
 * written into the message as `@[Display name](person:<id>)`; the server checks each one can read the thread.
 */
import type { NamedPerson } from './person.ts';

export type MentionPerson = NamedPerson & { id: string };

export const MENTION_HINT = 'Type @ to mention someone who can read this thread.';
/** Most names the list shows at once. */
const SHOWN = 8;
/** Longest text after @ that still opens the list. */
const MAX_QUERY = 40;

/** The token the server reads (the same pattern as app/src/discussion/mentions.ts, without the uuid shape check). */
const TOKEN = /@\[([^[\]\n]{1,200})\]\(person:([0-9a-z-]{1,64})\)/gi;

/**
 * The word being typed after an @ just before the caret, or null. The @ must start the text or follow a space, a new
 * line or an opening bracket, so an email address never opens the list.
 */
export function activeQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|[\s(])@([^\s@()[\]]*)$/.exec(before);
  if (!m || m[2].length > MAX_QUERY) return null;
  return { start: before.length - m[2].length - 1, query: m[2] };
}

/**
 * A name or query folded for matching: any case, accents dropped ("José" as "jose") and apostrophes and full stops
 * dropped ("O'Brien" as "obrien", "St. John" as "st john").
 */
export function foldName(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['‘’`.]/g, '');
}

/**
 * People whose name has a word starting with the query, in the order given, at most 8. Case, accents and apostrophes
 * are ignored, and a hyphenated name's parts count as words ("@jane" finds "Mary-Jane"), as does the whole name
 * written without spaces ("@maryjane" finds "Mary Jane").
 */
export function filterPeople<P extends MentionPerson>(people: readonly P[], query: string): P[] {
  const q = foldName(query.trim());
  return people
    .filter((p) => {
      if (q === '') return true;
      const name = foldName(p.displayName);
      return name.split(/[\s-]+/).some((w) => w.startsWith(q)) || name.replace(/[\s-]+/g, '').startsWith(q);
    })
    .slice(0, SHOWN);
}

/**
 * What tells apart people in the list who share a name (any case or accents): their email address where the page
 * knows it (from the project's people), else "another person with this name" (an outside person's name already
 * carries their domain). People with a name of their own get nothing.
 */
export function sameNameDetails(people: readonly MentionPerson[], emails: ReadonlyMap<string, string>): Map<string, string> {
  const count = new Map<string, number>();
  for (const p of people) count.set(foldName(p.displayName), (count.get(foldName(p.displayName)) ?? 0) + 1);
  const out = new Map<string, string>();
  for (const p of people) {
    if ((count.get(foldName(p.displayName)) ?? 0) < 2) continue;
    const email = emails.get(p.id);
    out.set(p.id, email ?? 'another person with this name');
  }
  return out;
}

/**
 * One key pressed in the text box while the list may be open. `handled`: the box must not act on the key itself.
 * ArrowDown and ArrowUp move (wrapping), Enter or Tab choose the highlighted person, Escape closes the list.
 */
export function pickerKey(
  s: { open: boolean; active: number; count: number },
  key: string,
): { open: boolean; active: number; choose: boolean; handled: boolean } {
  const pass = { open: s.open, active: s.active, choose: false, handled: false };
  if (!s.open) return pass;
  if (key === 'Escape') return { open: false, active: s.active, choose: false, handled: true };
  if (s.count === 0) return pass;
  if (key === 'ArrowDown') return { open: true, active: (s.active + 1) % s.count, choose: false, handled: true };
  if (key === 'ArrowUp') return { open: true, active: (s.active - 1 + s.count) % s.count, choose: false, handled: true };
  if (key === 'Enter' || key === 'Tab') return { open: false, active: s.active, choose: true, handled: true };
  return pass;
}

/** Replaces the @word from `start` to the caret with the person's token and a space; the caret goes after the space. */
export function insertMention(text: string, start: number, caret: number, p: MentionPerson): { text: string; caret: number } {
  const token = `@[${p.displayName.replace(/[[\]\n]/g, ' ')}](person:${p.id})`;
  const after = text.slice(caret);
  const spacer = after.startsWith(' ') ? '' : ' ';
  return { text: `${text.slice(0, start)}${token}${spacer}${after}`, caret: start + token.length + 1 };
}

export type MessagePart = { kind: 'text'; text: string } | { kind: 'mention'; id: string; name: string };

/** A message's text as plain parts and mentions, in order, for drawing each mention with the person's name. */
export function splitMentions(text: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    const i = m.index ?? 0;
    if (i > at) parts.push({ kind: 'text', text: text.slice(at, i) });
    parts.push({ kind: 'mention', id: m[2].toLowerCase(), name: m[1] });
    at = i + m[0].length;
  }
  if (at < text.length) parts.push({ kind: 'text', text: text.slice(at) });
  return parts;
}

export type NotificationFilter = 'all' | 'mentions';

/** The Notifications list's address for a filter and an optional "Show more" cursor. */
export function notificationsPath(filter: NotificationFilter, before?: string | null): string {
  const q: string[] = [];
  if (filter === 'mentions') q.push('kind=mentioned');
  if (before) q.push(`before=${encodeURIComponent(before)}`);
  return q.length === 0 ? '/notifications' : `/notifications?${q.join('&')}`;
}
