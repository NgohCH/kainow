# v0.1 stream 3: @mentions (D164) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People can @mention someone who can read a discussion or meeting thread; the person mentioned gets a bell notification and an action-item email line, and a mention never widens who can read the thread.

**Architecture:** A mention is a token `@[Display name](person:<uuid>)` inside the stored message body. `app/src/discussion/mentions.ts` parses tokens (pure); `ThreadsService.post`/`edit` validate them against the readers of the message (SQL, after the message row exists, so the reply-scope rule of a parent's announcements space applies), record them in `message_mentions` (migration 0060), and fire one `mentioned` trigger per (message, person) through the existing `notification_triggers`/`notifications` path, so `mailDue` puts them in the action-item email under each person's email choice. The web composer gets a keyboard-usable mention list (ARIA combobox/listbox) driven by a pure state module, and messages render tokens with `PersonName`.

**Tech Stack:** NestJS + pg (server), React 19 + Vite (web), node:test on both sides, PostgreSQL 16.

**Spec:** `docs/superpowers/specs/2026-12-05-v01-completeness-design.md` §10 "@mentions", §4, §13 (stream 3), §14 (@mentions tests), §15 (chapters 12, 21, glossary; register D164).

## Global Constraints

- Migration number: **0060 only**.
- Token form: `@[Display name](person:<uuid>)`; a plain "@word" that isn't a token is just text.
- Refusal, word for word: "<name> can't see this thread. Add them to its audience first, or remove the mention."
- At most **20** mentions per message.
- Bell text, word for word: "<author> mentioned you in '<thread title>'", kind `mentioned`, linking to the message.
- Editing notifies only people newly mentioned; hidden or deleted messages send nothing more.
- Notifications page gets a filter **Mentions**. Nothing new on Needs you; no @everyone/@role.
- Mentioned people show through `PersonName` ("Jane Tan · External Partner · partnerco.example").
- No real organisation name or domain anywhere (tests use example.org / partnerco.example).
- WCAG 2.2 AA; the mention list is usable from the keyboard (arrow keys, Enter, Escape).
- Plain language in the user guide's style.

## Calls made while planning (builder's calls)

1. **Who can be mentioned** = people with an Active role in the project who are in the thread's audience (Project-wide: everyone with a role; Restricted: the named people plus PM, Deputies, Owner and Sponsors). In a parent's announcements space: the parent's people with a role plus Active Members of its open sub-projects, further bounded by the reply-scope rule of the message being written. Audit and Oversight grant holders read threads but are not "people in the project", so they are not offered and a token naming one is refused. Deactivated accounts are not offered or accepted.
2. **Validation happens after the message row is written, in the same transaction**, using `audienceVisibleSql` + `replyScopeVisibleSql` on the real message row; a refusal rolls the whole post back.
3. **One trigger per (message, person)**, key `mentioned:<messageId>:<userId>`. That makes "edit notifies only new mentions" structural: a person mentioned in any earlier version is never notified again for that message, even if removed and re-added.
4. **The author mentioning themself** is allowed and sends nothing.
5. **Email relevance**: a new `Relevance` kind `message` (`messageId`, `userId`) is checked by the dispatcher before each attempt: the message is still visible and not held, the thread is not held, and the person can still read the message (audience and reply scope). So a hidden, deleted or held message, or a narrowed audience, sends nothing more.
6. **Link**: `#/projects/<p>/threads/<t>?m=<no>`; in a parent's announcements space (numbers differ per reader) the link opens the thread without `?m=`.
7. **Plain text elsewhere**: reply quotes and the passage index (search, AI) use `mentionsToPlain` (`@Name`), so tokens never leak raw markup into quotes or AI material. The stored body keeps the token.
8. **Message view** gains `mentions: Person[]` (current display name and outside mark of each mentioned person) so the web renders `PersonName`; a token whose person is not in the list renders as plain "@Name".
9. **Bell list kind filter**: `GET /notifications?kind=mentioned`; index `notifications (user_id, kind, created_at DESC)` in 0060.

## Review Focus

1. A token naming a reader of the thread who later loses access (audience narrowed) — the queued email must not go out; covered by the `message` relevance test in Task 2.
2. A malformed or lookalike token (`@[x](person:not-a-uuid)`, nested brackets, newline in name) — just text, never refused, never notified; Task 1 unit tests.
3. The same person mentioned twice in one message — one notification; Task 2 test.
4. A reply inside a sub-project's scope in a parent's announcements space mentioning someone from another sub-project — refused; Task 2 test.
5. Typing `@` in the middle of an email address ("ada@example.org") — the list must not open; Task 4 unit test (`@` must start the text or follow whitespace/opening punctuation).

---

### Task 1: Token parsing (server, pure)

**Files:**
- Create: `app/src/discussion/mentions.ts`
- Test: `app/src/discussion/mentions.test.ts`

**Interfaces:**
- Produces: `MENTION_TOKEN: RegExp` (global, `/@\[([^\[\]\n]{1,200})\]\(person:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/gi`); `parseMentions(text: string): Array<{ id: string; name: string }>` (distinct by lower-cased id, first name wins, in order); `mentionsToPlain(text: string): string`; `MAX_MENTIONS = 20`; `TOO_MANY_MENTIONS = 'A message can mention at most 20 people.'`; `cantSee(name: string): string`.

- [ ] Tests: two tokens parse to two ids; duplicate id → one; `@ada`, `@[Ada](person:nope)`, `@[A\nB](person:<uuid>)` → none; `mentionsToPlain('Hi @[Ada Tan](person:<uuid>)!') === 'Hi @Ada Tan!'`; `cantSee('Ada') === "Ada can't see this thread. Add them to its audience first, or remove the mention."`.
- [ ] Implement; `replyQuote` in `messages.ts` applies `mentionsToPlain` first (test in `messages.test.ts`).
- [ ] Run `npx tsc -p tsconfig.json && node --test dist/discussion/mentions.test.js dist/discussion/messages.test.js`; commit.

### Task 2: Migration, validation, notification, email (server)

**Files:**
- Create: `app/migrations/0060_mentions.sql`
- Modify: `app/src/db/migrate.test.ts` (add `'0060_mentions.sql'`)
- Modify: `app/src/discussion/threads.service.ts` (post, edit, messageViews, indexMessage text, new `mentionable`)
- Modify: `app/src/discussion/threads.controller.ts` (`GET threads/:threadId/mentionable`)
- Modify: `app/src/notifications/fire.ts` (`recordTriggerIn(c, d, now)`; `recordTrigger` wraps it)
- Modify: `app/src/notifications/summaries.ts` (`triggerSummary('mentioned', { author, title })`, `linkFor('message', …)` via a `messageLink(projectId, threadId, no | null)`)
- Modify: `app/src/notifications/recipients.ts` (`RouteKind` gains `'mentioned'`)
- Modify: `app/src/notifications/mailing.ts` (`checkFor` returns `{ kind: 'message', messageId, userId }` for record kind `message`)
- Modify: `app/src/email/relevance.ts` (new kind `message`)
- Modify: `app/src/notifications/notifications.controller.ts` (`?kind=mentioned`)
- Test: `app/src/discussion/mentions.http.test.ts`, `app/src/notifications/summaries.test.ts`

**0060:** `message_mentions (message_id uuid REFERENCES discussion_messages, user_id uuid REFERENCES users, first_version smallint NOT NULL, created_at timestamptz NOT NULL, PRIMARY KEY (message_id, user_id))`; index `message_mentions_user_idx (user_id)`; index `notifications_user_kind_idx ON notifications (user_id, kind, created_at DESC)`.

**Interfaces:**
- `ThreadsService.mentionable(user, threadId, replyToId?: string): Promise<Person[]>` — readers as in call 1, ordered by display name, excluding nobody (the author may pick themself).
- `GET /threads/:threadId/mentionable?replyTo=<id>` → `{ people: Person[] }`.
- `MessageView.mentions: Person[]`.
- Notification: kind `mentioned`, `recordKind 'message'`, `recordId` = message id, `detail { threadId, versionNo }`, not urgent.

- [ ] Tests (`mentions.http.test.ts`): (a) Ada mentions Ben → Ben has one `mentioned` notification "ada mentioned you in 'Site access'" with link `#/projects/<p>/threads/<t>?m=1`; Ada has none for mentioning herself; (b) a Restricted meeting not naming Ben: mentioning Ben → 400 with the exact refusal and no message stored; (c) an auditor (grant only) → refused; (d) external partner (`users.outside = true`, partnerco.example) is mentioned, notified, and `mentions[0]` carries `outside: true, outsideDomain: 'partnerco.example'`; (e) edit v1 mentions Ben, v2 adds Cy and keeps Ben → only Cy notified; removing and re-adding Ben → nothing; (f) 21 distinct tokens → 400 `TOO_MANY_MENTIONS`; (g) same person twice → one notification; (h) `GET /notifications?kind=mentioned` returns only mentions; (i) `mailDue` queues an email whose text has the line `ada mentioned you in 'Site access' — <appUrl>/#/projects/…` (email line test), and after the message is hidden `stillRelevant` for its `message` check is false; (j) `mentionable` lists role holders in the audience and not the auditor; (k) a token with an unknown uuid → refused naming the token's name.
- [ ] Unit test in `summaries.test.ts`: `triggerSummary('mentioned', { author: 'Ada', title: 'Site access' }) === "Ada mentioned you in 'Site access'"`; `emailLine` with a message link.
- [ ] Implement; run `npx tsc -p tsconfig.json` then each touched test file against `KAINOW_TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:55447/kainow_test`, one at a time: `mentions.http.test`, `threads.http.test`, `meetings.http.test`, `announcements.http.test`, `notifications.http.test`, `summaries.test`, `messages.test`, `db/migrate.test`; commit.

### Task 3: Notifications page filter (web)

**Files:** Modify `app/web/src/notifications.ts`, `app/web/src/views/Notifications.tsx`; test `app/web/src/notifications.test.ts`.

**Interfaces:** `notificationsPath(filter: 'all' | 'mentions', before?: string | null): string` → `/notifications`, `/notifications?kind=mentioned`, with `before` appended; `FILTER_LABEL = { all: 'All', mentions: 'Mentions' }`.

- [ ] Test the path builder; implement two toggle buttons (`aria-pressed`) labelled **All** and **Mentions** above the list; empty text "No mentions yet." when filtered; commit.

### Task 4: Mention list and rendering (web)

**Files:** Create `app/web/src/mentions.ts` (pure), `app/web/src/views/MentionBox.tsx`; modify `app/web/src/discussion.ts` (`MessageView.mentions`), `app/web/src/views/Thread.tsx` (composer and edit box use `MentionBox`; message text rendered by `MessageText`); test `app/web/src/mentions.test.ts`.

**Interfaces (`mentions.ts`):**
- `activeQuery(text: string, caret: number): { start: number; query: string } | null` — `@` at start or after whitespace or `(`, query of up to 40 characters with no whitespace-newline… (spaces allowed after the first letter? no: query stops at whitespace).
- `filterPeople(people: Person[], query: string): Person[]` — case-insensitive match at the start of any word of the display name, at most 8.
- `pickerKey(state: { open: boolean; active: number; count: number }, key: string): { open: boolean; active: number; choose: boolean; handled: boolean }` — ArrowDown/ArrowUp wrap, Enter/Tab choose when open, Escape closes.
- `insertMention(text, start, caret, person): { text: string; caret: number }` — token plus one space.
- `splitMentions(text: string): Array<{ kind: 'text'; text: string } | { kind: 'mention'; id: string; name: string }>`.

- [ ] Tests: `activeQuery('Hi @be', 6)` → `{ start: 3, query: 'be' }`; `activeQuery('ada@example.org', 15)` → null; filter matches "Ben" for "be" and "Tan" for "ta"; keyboard: ArrowDown from last wraps to 0, Enter chooses, Escape closes, keys pass through when closed; insert yields `Hi @[Ben Member](person:u-ben) `; split round-trips.
- [ ] `MentionBox`: a `textarea` with `role="combobox"`, `aria-autocomplete="list"`, `aria-expanded`, `aria-controls`, `aria-activedescendant`; a `ul role="listbox"` of `li role="option"` showing `PersonName`; mouse click chooses too; hint "Type @ to mention someone who can read this thread."; people loaded once from `/threads/:id/mentionable`.
- [ ] Message text: tokens render as `<span className="mention">@<PersonName/></span>` using `m.mentions`; unknown → "@Name".
- [ ] `npm test` and `npm run build` in `app/web`; commit.

### Task 5: Documents

**Files:** `docs/user-guide/12-discussion-and-meetings.md` (new section "Mentioning someone", rules), `docs/user-guide/21-reminders-and-emails.md` (mentions in the bell, the Mentions filter, email line), `docs/user-guide/glossary.md` (**Mention**), the decision register row D164 in `docs/Kainow-V1.0-Consolidated-Product-Specification-and-Decision-Register.md` (with the builder's calls above), `docs/user-guide/rules-you-will-meet.md` (the refusal and the 20 limit).

- [ ] Write; check no real organisation name or domain; commit.

### Task 6: Finish

- [ ] Server compile; touched tests; web test and build; push; PR to main (not merged).
