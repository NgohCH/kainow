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

/** People whose name has a word starting with the query (any case), in the order given, at most 8. */
export function filterPeople<P extends MentionPerson>(people: readonly P[], query: string): P[] {
  const q = query.trim().toLowerCase();
  return people.filter((p) => q === '' || p.displayName.toLowerCase().split(/\s+/).some((w) => w.startsWith(q))).slice(0, SHOWN);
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
