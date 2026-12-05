import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { AuthUser } from '../auth/tokens';
import { UUID } from '../common/uuid7';
import { activeManagerSql, audienceVisibleSql, replyScopeVisibleSql, viewerMessageNoSql } from '../discussion/audience';
import { PG_POOL } from '../db/database.module';
import { summaryShownSql } from '../assist/material';
import { loadOutputAccessRow, outputListedSql, readsOutput } from '../outputs/readers';
import { liveSourceSql, unheldRecordRefSql } from '../history/deleted-sql';
import { loadProjectContexts } from '../dashboards/project-contexts';
import { type ProjectContext, ProjectAccess, canReadContent } from '../projects/access.service';
import { loadArchiveStates } from '../projects/archive';
import type { GrantKind } from '../projects/grants';
import { type ProjectRole, membershipState } from '../projects/membership';
import { type ProjectStatus, ROLE_LABEL } from '../projects/matrix';
import { KIND_ORDER, type SearchKind, hrefFor, parseKinds, parseOffset, parsePhrase } from './query';

export interface SearchResult {
  kind: SearchKind;
  id: string;
  title: string;
  snippet: string | null;
  matchNote: string | null;
  status: string | null;
  href: string;
  /** Only on an output: where it lives, and which. */
  projectId?: string;
  outputId?: string;
}

export interface SearchProject {
  id: string;
  name: string;
  status: ProjectStatus;
  archived: boolean;
  myAccess: { roles: ProjectRole[]; grant: GrantKind | null };
  total: number;
  results: SearchResult[];
}

export interface SearchResponse {
  searched: number;
  projects: SearchProject[];
}

/** Results per project in the cross-project view, and per page inside one project. */
const FIRST = 10;
const PAGE = 50;
const MAX_PROJECTS = 30;
const SNIPPET = 160;
const BEFORE = 60;
const TIMED_OUT = 'Search took too long. Try more specific words.';

/** Kind rank as SQL, built from KIND_ORDER (constants only, never input). */
const KIND_RANK = `CASE kind ${Object.entries(KIND_ORDER)
  .map(([k, n]) => `WHEN '${k}' THEN ${n}`)
  .join(' ')} END`;

export interface SearchStatementInput {
  ids: string[];
  kinds: SearchKind[];
  patterns: string[];
  today: string;
  first: string;
  scoped: boolean;
  offset: number;
  userId: string;
  /**
   * Parents among `ids` that the person reaches only through an open sub-project (D144, spec §10): there only the
   * announcements space's messages are searched (never the parent's notes, records, people or name), within the
   * reply-scope rule.
   */
  announcementsOnly?: string[];
}

/**
 * The one statement over search_documents. $1 readable project ids, $2 kinds, $3 today, $4 first word, $5 whether
 * one project is asked for, $6 offset within it, then one parameter per pattern from $7, then the viewer's id. Each pattern is its own
 * `ILIKE` condition, ANDed: a GIN trigram index can serve `text ILIKE $n` but not `ILIKE ALL` over an array.
 * Only placeholders are generated here; every word stays a bound parameter.
 */
export function buildSearchStatement(input: SearchStatementInput): { text: string; values: unknown[] } {
  const match = input.patterns.map((_, i) => `d.text ILIKE $${7 + i}::text`).join(' AND ');
  const user = `$${7 + input.patterns.length}`;
  const announcementsOnly = `$${8 + input.patterns.length}`;
  const text = `
WITH hits AS (
  SELECT d.* FROM (SELECT * FROM search_documents UNION ALL SELECT * FROM search_output_documents) d
   WHERE d.project_id = ANY($1::uuid[])
     AND d.kind = ANY($2::text[])
     AND ${match}
     AND (NOT (d.project_id = ANY(${announcementsOnly}::uuid[]))
          OR (d.kind = 'message' AND EXISTS (SELECT 1 FROM audiences pa WHERE pa.id = d.audience_id AND pa.mode = 'parent_wide')))
     -- The one place that decides whether this person may read content bound to an audience. Rows of notes,
     -- minutes, their versions and proposals, and of discussion messages carry the audience_id of their source or
     -- thread; the project's read access was settled by the caller ($1 holds only readable projects), which is what
     -- audienceVisibleSql needs. Transcripts and hidden or deleted messages never reach this view.
     AND (d.audience_id IS NULL OR EXISTS (SELECT 1 FROM audiences au WHERE au.id = d.audience_id AND ${audienceVisibleSql('au', user, '$3')}))
     -- A submission or returned note is seen by its submitter and the managers only, whatever audience is intended.
     AND (d.publication IS NULL OR d.publication = 'published' OR d.submitted_by = ${user}::uuid
          OR ${activeManagerSql('d.project_id', user, '$3')})
     -- A Deleted or held note's title, text and proposals are hidden (history spec 4.2, 7.2): every note and ai_proposal
     -- branch of the view carries its source in source_id, so this one condition covers them all.
     -- An approved shareable summary is found as a note by its own audience; a hidden one only by people also in the
     -- original's audience; a draft or withdrawn one by nobody.
     AND (d.kind NOT IN ('note', 'ai_proposal') OR EXISTS (SELECT 1 FROM sources s WHERE s.id = d.source_id AND ${liveSourceSql('s')} AND (d.kind <> 'note' OR s.kind <> 'discussion')
          AND ${summaryShownSql('s', { user, today: '$3' })}))
     AND (d.kind <> 'person' OR d.ends_on IS NULL OR d.ends_on >= $3::date)
     -- A Deleted or held record (and a question's answers with it) is not found (history spec 4.3): item_id is the record.
     AND ${unheldRecordRefSql('d.kind', 'd.item_id')}
     -- A held message, a message of a held thread, and a held proposal are not found (history spec 7.2); the view
     -- already leaves out hidden and deleted messages. A reply in a parent's announcements space is found only by the
     -- parent's leadership and its own sub-project's Members (D144, the reply-scope rule).
     AND (d.kind <> 'message' OR EXISTS (SELECT 1 FROM discussion_messages hm JOIN discussion_threads ht ON ht.id = hm.thread_id
                                          WHERE hm.id = d.item_id AND hm.held_case_id IS NULL AND ht.held_case_id IS NULL
                                            AND ${replyScopeVisibleSql('hm', 'ht.project_id', user, '$3')}))
     AND (d.kind <> 'ai_proposal' OR EXISTS (SELECT 1 FROM extraction_items hx WHERE hx.id = d.item_id AND hx.held_case_id IS NULL))
     -- A register entry (title, report type, categories; never file content) is found by those who may read it (spec 4.7):
     -- not Deleted, held or Withdrawn, and within its audience. An output in access review is confirmed again below.
     AND (d.kind <> 'output' OR EXISTS (SELECT 1 FROM outputs ho WHERE ho.id = d.item_id AND ${outputListedSql('ho', user, '$3')}))
     AND (d.kind <> 'human_proposal' OR EXISTS (SELECT 1 FROM human_proposals hh WHERE hh.id = d.item_id AND hh.held_case_id IS NULL AND hh.review_status <> 'withdrawn'))
), best AS (
  SELECT DISTINCT ON (project_id, kind, item_id) * FROM hits
   -- Current wording first; among it, the item's own row (no match note) before a title or an answer row; then a
   -- note's newest version, and the newest earlier wording.
   ORDER BY project_id, kind, item_id, is_current DESC, (match_note IS NULL) DESC, version_no DESC NULLS LAST, at DESC
), ranked AS (
  SELECT b.*,
         row_number() OVER (PARTITION BY project_id ORDER BY ${KIND_RANK}, at DESC, item_id) AS rn,
         count(*) OVER (PARTITION BY project_id) AS total
    FROM best b
), chosen AS (
  SELECT r.*, greatest(strpos(lower(r.text), lower($4::text)) - ${BEFORE}, 1) AS start
    FROM ranked r
   WHERE CASE WHEN $5::boolean THEN r.rn > $6::bigint AND r.rn <= $6::bigint + ${PAGE} ELSE r.rn <= ${FIRST} END
)
SELECT c.project_id AS "projectId", p.name AS "projectName", c.kind, c.item_id AS "itemId", c.run_id AS "runId", c.version_no AS "versionNo",
       c.version_count AS "versionCount", c.is_current AS "isCurrent", c.source_id AS "threadId",
       -- A message's number as this person sees it: per reader in a parent's announcements space (D144).
       CASE WHEN c.kind = 'message'
            THEN (SELECT ${viewerMessageNoSql('vm', 'vt.project_id', 'va.mode', user, '$3')}
                    FROM discussion_messages vm JOIN discussion_threads vt ON vt.id = vm.thread_id JOIN audiences va ON va.id = vt.audience_id
                   WHERE vm.id = c.item_id)
            ELSE c.message_no END AS "messageNo", c.match_note AS "matchNote", c.ref_title AS title,
       c.status, c.total::int AS total,
       regexp_replace(
         (CASE WHEN c.start > 1 THEN '…' ELSE '' END) || substr(c.text, c.start, ${SNIPPET})
           || (CASE WHEN c.start + ${SNIPPET} <= length(c.text) THEN '…' ELSE '' END),
         '\\s+', ' ', 'g') AS snippet
  FROM chosen c JOIN projects p ON p.id = c.project_id
 ORDER BY lower(p.name), p.id, c.rn`;
  const { ids, kinds, today, first, scoped, offset, patterns, userId } = input;
  return { text, values: [ids, kinds, today, first, scoped, offset, ...patterns, userId, input.announcementsOnly ?? []] };
}

/**
 * Settings for the search's read-only transaction; must run inside it (SET LOCAL).
 *
 * enable_seqscan is off on purpose: note text lives in TOAST, so source_versions looks like a few heap pages and a
 * sequential scan looks cheap to the planner, while really it reads every note (about 1.2 s at 1,000 notes against
 * under 1 ms through search_source_versions_trgm). Do not remove it without measuring at scale (spec §12).
 */
export async function applySearchSettings(client: PoolClient, timeoutMs: number): Promise<void> {
  await client.query(`SET LOCAL statement_timeout = ${Math.max(1, Math.floor(timeoutMs))}`);
  await client.query('SET LOCAL enable_seqscan = off');
}

interface Row {
  projectId: string;
  projectName: string;
  kind: SearchKind;
  itemId: string;
  runId: string | null;
  versionNo: number | null;
  versionCount: number | null;
  isCurrent: boolean;
  threadId: string | null;
  messageNo: number | null;
  matchNote: string | null;
  title: string;
  status: string | null;
  total: number;
  snippet: string;
}

interface Readable {
  ctx: ProjectContext;
  archived: boolean;
}

/** Search across the projects a person can read right now (V1.0 search design §3–§8). */
@Injectable()
export class SearchService {
  /** Statement timeout for one search, in milliseconds. Public so tests may lower it. */
  timeoutMs = 10_000;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly access: ProjectAccess,
  ) {}

  async search(user: AuthUser, query: Record<string, unknown>): Promise<SearchResponse> {
    const { words, patterns } = parsePhrase(query.q);
    const kinds = parseKinds(query.kinds);
    const offset = parseOffset(query.offset);
    const withArchived = query.archived === '1';
    const project = query.project === undefined || query.project === '' ? null : query.project;

    const readable = await this.readable(user, withArchived);
    const searched = readable.size;
    if (project !== null && (typeof project !== 'string' || !UUID.test(project) || !readable.has(project))) {
      return { searched, projects: [] };
    }
    const ids = project !== null ? [project as string] : [...readable.keys()];
    if (ids.length === 0) return { searched, projects: [] };

    const today = this.access.today();
    const announcementsOnly = ids.filter((id) => !canReadContent((readable.get(id) as Readable).ctx));
    const rows = await this.run(
      buildSearchStatement({ ids, kinds, patterns, today, first: words.find((w) => [...w].length >= 3) as string, scoped: project !== null, offset, userId: user.id, announcementsOnly }),
    );
    return { searched, projects: this.build(rows, readable, await this.unreadableOutputs(rows, readable)) };
  }

  /**
   * The outputs among the hits the person may not read after all (spec 4.6). The SQL settled audience, status, deletion
   * and holds, and every searched project is one the viewer reads the content of; what is left is the remaining-material
   * rule of an output in access review.
   */
  private async unreadableOutputs(rows: Row[], readable: Map<string, Readable>): Promise<Set<string>> {
    const out = new Set<string>();
    const outputs = rows.filter((r) => r.kind === 'output');
    if (outputs.length === 0) return out;
    const inReview = new Set(
      (await this.pool.query(`SELECT id FROM outputs WHERE id = ANY($1::uuid[]) AND review_state = 'review_required'`, [outputs.map((r) => r.itemId)])).rows.map((r) => r.id as string),
    );
    for (const r of outputs) {
      const { ctx } = readable.get(r.projectId) as Readable;
      if (inReview.has(r.itemId)) {
        const access = await loadOutputAccessRow(this.pool, r.itemId);
        if (!access || !(await readsOutput(this.pool, ctx, access))) out.add(r.itemId);
      }
    }
    return out;
  }

  /**
   * Projects where the person holds a role Active today or a grant giving access today, archived ones on request. A
   * fixed number of queries however many projects (a parent's leadership holds a role in each sub-project). A parent that
   * a sub-project's Member reaches only through an open sub-project (D144) is searched for its announcements alone.
   */
  private async readable(user: AuthUser, withArchived: boolean): Promise<Map<string, Readable>> {
    const out = new Map<string, Readable>();
    const today = this.access.today();
    const ids = await this.access.visibleProjectIds(user.id);
    const contexts = await loadProjectContexts(this.pool, user, ids, today);
    // A parent reached only through an open sub-project is searched for its announcements alone (D144, spec §10).
    const reads = ids
      .map((id) => contexts.get(id)?.ctx)
      .filter((ctx): ctx is ProjectContext => canReadContent(ctx ?? null) || (!!ctx?.project.isParent && (ctx.openChildMemberOf?.length ?? 0) > 0));
    const archive = await loadArchiveStates(this.pool, reads.map((ctx) => ctx.project.id), today);
    for (const ctx of reads) {
      const archived = archive.get(ctx.project.id)?.archived ?? false;
      if (archived && !withArchived) continue;
      out.set(ctx.project.id, { ctx, archived });
    }
    return out;
  }

  private async run(statement: { text: string; values: unknown[] }): Promise<Row[]> {
    const client = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('BEGIN READ ONLY');
      await applySearchSettings(client, this.timeoutMs);
      const { rows } = await client.query(statement.text, statement.values);
      await client.query('COMMIT');
      return rows as Row[];
    } catch (err) {
      // A connection that cannot even roll back is discarded rather than returned to the pool.
      await client.query('ROLLBACK').catch((e: Error) => {
        broken = e;
      });
      // Query cancelled by the statement timeout. The phrase never goes into the message.
      if ((err as { code?: string }).code === '57014') throw new ServiceUnavailableException(TIMED_OUT);
      throw err;
    } finally {
      client.release(broken);
    }
  }

  private build(rows: Row[], readable: Map<string, Readable>, unreadable: Set<string>): SearchProject[] {
    const projects: SearchProject[] = [];
    const byId = new Map<string, SearchProject>();
    for (const row of rows) {
      let p = byId.get(row.projectId);
      if (!p) {
        if (projects.length >= MAX_PROJECTS) continue;
        const { ctx, archived } = readable.get(row.projectId) as Readable;
        p = {
          id: row.projectId,
          name: row.projectName,
          status: ctx.project.status,
          archived,
          myAccess: { roles: inRoleOrder(ctx.roles), grant: ctx.roles.length === 0 ? (ctx.grantKinds[0] ?? null) : null },
          total: row.total,
          results: [],
        };
        byId.set(row.projectId, p);
        projects.push(p);
      }
      const result = row.kind === 'output' && unreadable.has(row.itemId) ? null : this.result(row, (readable.get(row.projectId) as Readable).ctx);
      if (result) p.results.push(result);
      else p.total -= 1;
    }
    // A project whose only hit was a person with no current place left is not shown.
    return projects.filter((p) => p.total > 0);
  }

  private result(row: Row, ctx: ProjectContext): SearchResult | null {
    let snippet: string | null = row.snippet;
    let matchNote = row.matchNote;
    if (row.kind === 'person') {
      snippet = this.personLine(row.itemId, ctx);
      if (snippet === null) return null;
    }
    if (row.kind === 'note' && !row.isCurrent && row.versionNo !== null) {
      matchNote = `Matched version ${row.versionNo} of ${row.versionCount}`;
    }
    const output = row.kind === 'output' ? { projectId: row.projectId, outputId: row.itemId } : {};
    return {
      ...output,
      kind: row.kind,
      id: row.itemId,
      title: row.title,
      snippet,
      matchNote,
      status: row.status,
      href: hrefFor({ kind: row.kind, projectId: row.projectId, itemId: row.itemId, runId: row.runId, versionNo: row.versionNo, isCurrent: row.isCurrent, threadId: row.threadId, messageNo: row.messageNo }),
    };
  }

  /** "Owner, Sponsor · Active": the person's Active or Scheduled roles here; null when none is left. */
  private personLine(userId: string, ctx: ProjectContext): string | null {
    const held = ctx.rows
      .filter((r) => r.userId === userId)
      .map((r) => ({ role: r.role, state: membershipState(r, ctx.today) }))
      .filter((r) => r.state === 'active' || r.state === 'scheduled');
    if (held.length === 0) return null;
    const roles = inRoleOrder([...new Set(held.map((r) => r.role))]).map((r) => ROLE_LABEL[r]).join(', ');
    return `${roles} · ${held.some((r) => r.state === 'active') ? 'Active' : 'Scheduled'}`;
  }
}

/** Fixed role order (Project Manager, Deputy, Owner, Sponsor, Member), not the order the membership rows came back in. */
function inRoleOrder(roles: readonly ProjectRole[]): ProjectRole[] {
  const order = Object.keys(ROLE_LABEL);
  return [...roles].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}
