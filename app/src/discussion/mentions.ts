// @mentions in discussion and meeting messages (D164, v0.1 completeness design §10). Pure: no database.
// A chosen person is stored in the body as `@[Display name](person:<uuid>)`; anything else that starts with @ is text.

/** One mention token. Global: reset `lastIndex` or use the helpers below. */
export const MENTION_TOKEN = /@\[([^[\]\n]{1,200})\]\(person:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi;

/** Most people one message may mention. */
export const MAX_MENTIONS = 20;
export const TOO_MANY_MENTIONS = `A message can mention at most ${MAX_MENTIONS} people.`;

/** The refusal for a mention of someone who can't read the thread (word for word from the design). */
export const cantSee = (name: string): string => `${name} can't see this thread. Add them to its audience first, or remove the mention.`;

export interface MentionToken {
  /** The person's id, lower case. */
  id: string;
  /** The name written in the token (the first, when a person is mentioned twice). */
  name: string;
}

/** The people a text mentions, each once, in the order first mentioned. */
export function parseMentions(text: string): MentionToken[] {
  const seen = new Map<string, MentionToken>();
  for (const m of text.matchAll(MENTION_TOKEN)) {
    const id = m[2].toLowerCase();
    if (!seen.has(id)) seen.set(id, { id, name: m[1].trim() || m[1] });
  }
  return [...seen.values()];
}

/** The text with each token written as "@Name": for reply quotes, search and AI material. */
export function mentionsToPlain(text: string): string {
  return text.replace(MENTION_TOKEN, (_all, name: string) => `@${name}`);
}
