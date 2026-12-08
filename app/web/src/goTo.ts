/**
 * The "Go to" box and the navigation keys (D179, U19). Keys only move between pages: no key acts on a record (no
 * approve key, no complete key). They are off while typing in a text box, and the person can turn them off on My profile.
 */
import type { MenuGroup } from './ui/menu.ts';
import type { SearchResponse } from './search.ts';

/** `G` then one of these letters goes to that page. */
export const GO_KEYS: Readonly<Record<string, { href: string; name: string }>> = {
  h: { href: '#/', name: 'Home' },
  t: { href: '#/my-tasks', name: 'My tasks' },
  n: { href: '#/needs-you', name: 'Needs you' },
  r: { href: '#/reviews', name: 'Reviews' },
};

/** The keys as the help lists them, in order. */
export const KEY_HELP: ReadonlyArray<{ keys: string[]; what: string }> = [
  { keys: ['Ctrl', 'K'], what: 'Open the Go to box' },
  { keys: ['/'], what: 'Open the Go to box' },
  ...Object.values(GO_KEYS).map((g, i) => ({ keys: ['G', Object.keys(GO_KEYS)[i].toUpperCase()], what: `Go to ${g.name}` })),
  { keys: ['?'], what: 'Show these keys' },
];

/** How long after `G` the second letter still counts. */
export const SECOND_KEY_MS = 1500;

export type KeyStep = { do: 'nothing' } | { do: 'wait' } | { do: 'go'; href: string } | { do: 'palette' } | { do: 'help' };

export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** The key went to a text box, a select or editable text. */
  typing: boolean;
}

/** Whether the element takes typed text, where single-letter keys must type, not navigate. */
export function isTypingTarget(el: { tagName?: string; isContentEditable?: boolean; type?: string } | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes((el.type ?? 'text').toLowerCase());
}

/**
 * What one key press does. `waiting` is true just after `G`. Ctrl+K (Cmd+K on a Mac) works anywhere, typing included;
 * every other key does nothing while typing or with Ctrl, Cmd or Alt held.
 */
export function readKey(e: KeyPress, waiting: boolean): KeyStep {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') return { do: 'palette' };
  if (e.typing || e.ctrlKey || e.metaKey || e.altKey) return { do: 'nothing' };
  const k = e.key.toLowerCase();
  if (waiting) return GO_KEYS[k] ? { do: 'go', href: GO_KEYS[k].href } : { do: 'nothing' };
  if (k === 'g') return { do: 'wait' };
  if (e.key === '/') return { do: 'palette' };
  if (e.key === '?') return { do: 'help' };
  return { do: 'nothing' };
}

export interface GoOption {
  id: string;
  kind: 'Page' | 'Project' | 'Task';
  name: string;
  /** Where the task is, said after its name. */
  where?: string;
  href: string;
}

/** The pages a person can open: their side menu (only what applies to them), Notifications and My profile. */
export function pageOptions(groups: readonly MenuGroup[]): GoOption[] {
  const out: GoOption[] = [];
  for (const g of groups) {
    if (g.heading === 'Your projects') continue;
    for (const i of g.items) if (i.href && !out.some((o) => o.href === i.href)) out.push({ id: `page:${i.href}`, kind: 'Page', name: i.text, href: i.href });
  }
  out.push({ id: 'page:#/notifications', kind: 'Page', name: 'Notifications', href: '#/notifications' });
  out.push({ id: 'page:#/me', kind: 'Page', name: 'My profile', href: '#/me' });
  return out;
}

/** Every word of the query starts a word of the name (case ignored); an empty query matches everything. */
export function matches(name: string, query: string): boolean {
  const words = name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((q) => words.some((w) => w.startsWith(q)));
}

/** The server's search needs a word of 3 or more letters (search spec): below that, only pages are offered. */
export const searchable = (query: string): boolean => query.trim().split(/\s+/).some((w) => w.length >= 3);

/** Projects and tasks from a search reply, projects first, at most `limit` of each. Search checks access itself. */
export function searchOptions(r: SearchResponse, limit = 6): GoOption[] {
  const projects: GoOption[] = [];
  const tasks: GoOption[] = [];
  for (const p of r.projects) {
    for (const hit of p.results) {
      if (hit.kind === 'project' && projects.length < limit) projects.push({ id: `project:${hit.id}`, kind: 'Project', name: hit.title, href: hit.href });
      if (hit.kind === 'task' && tasks.length < limit) tasks.push({ id: `task:${hit.id}`, kind: 'Task', name: hit.title, where: p.name, href: hit.href });
    }
  }
  return [...projects, ...tasks];
}
