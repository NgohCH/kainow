/**
 * A project's contract (D169, contract register design §12, §15, §22.5, §22.6): the per-project "Contract management"
 * setting, the project's Contract section, links, link requests and the handlers' pickers.
 *
 * - The project holds only the link; every detail shown is read live from the register, and only the summary of
 *   §22.1: never the value, amounts, notes, document reference, terms or other obligations (anti-goal "Contracts
 *   leaking through projects").
 * - Register Off answers 404 everywhere; external partners get 404 everywhere and never see the section.
 * - A link request answers the same whether or not the reference matched (§22.5): nothing is given away.
 */
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readReason } from '../common/reason';
import { UUID, uuidv7 } from '../common/uuid7';
import { APP_CONFIG, type AppConfig } from '../config';
import { PG_POOL } from '../db/database.module';
import { refuseSecrets } from '../discussion/messages';
import { writeOutbox } from '../email/outbox';
import { type ProjectContext, ProjectAccess, canReadContent } from '../projects/access.service';
import { decide } from '../projects/matrix';
import { loadResourceSettings } from '../resources/settings.service';
import { handles, loadViewer, type Viewer } from './access';
import { writeContractEvent } from './events';
import { HANDLER_ONLY, NOT_FOUND } from './contracts.service';
import { handleHolders, writeContractNotice } from './notices';
import { CONTRACT_SETTING, contractVisibility, projectContractRequired, writeProjectContractNotice, writeProjectContractSetting } from './project-contract';
import { contractNo } from './rules';
import { requireRegisterOn } from './settings';

export { initProjectContract, onProjectClosed } from './project-contract';

const REASON = 'Give a reason for the change (up to 1,000 characters).';
export const ALREADY = 'This project already has a contract or a request.';
export const ALREADY_LINKED = 'This project already has a linked contract.';
const NOTHING = 'Nothing to change.';
const REFERENCE = 'Enter the contract number or reference (up to 100 characters).';
const RELATION = 'Choose whether the project delivers the contract or is a prerequisite for it.';
const PROJECT = 'Choose a project from the list.';
const NOT_OPEN = 'This request is no longer open.';
const CLOSED_CONTRACT = "A closed or withdrawn contract can't be changed.";
const CLOSED_PROJECT = "A closed project's contract can't be changed.";
const DRAFT_PROJECT = 'A Draft project cannot be linked to a contract yet; confirm the request once the project is Planned.';
/** The projects a contract may be linked to: the handler's picker set (design §22.5). */
const LINKABLE: readonly string[] = ['planned', 'active', 'deferred'];
const NO_LINK = 'This project has no linked contract.';
const UNLINK_REFUSAL = "Only the Project Manager or a handler of the contract's category can unlink it.";
const OTHER_LINKED = 'Another contract was linked to the project.';
const RELATIONS = ['delivers', 'prerequisite'] as const;
type Relation = (typeof RELATIONS)[number];
/** An open request unmatched for this long shows "Not found yet" (design §22.5). */
const NOT_FOUND_YET_DAYS = 30;

interface Named {
  id: string;
  name: string;
}

/** The project's Contract section summary (design §22.1): exactly these keys. */
export interface ProjectContractSummary {
  id: string;
  number: string;
  title: string;
  category: Named;
  counterparty: string;
  relation: Relation;
  status: string;
  startOn: string;
  endOn: string | null;
  owner: Named;
  pic: Named;
  nextObligation: { title: string; dueOn: string } | null;
  canOpen: boolean;
}

export interface ProjectContractView {
  required: boolean;
  mayEdit: boolean;
  /** A live link of the project's own, the project not Closed, and the viewer its PM or a handler of the contract's category. */
  mayUnlink: boolean;
  /** No live link of its own, the project not Closed, and the viewer handles at least one contract still open to linking. */
  mayLink: boolean;
  section: null | { inherited: boolean; relation: Relation; contract: ProjectContractSummary };
  request: null | { id: string; reference: string; relation: Relation; requestedAt: Date; notFoundYet: boolean };
}

interface LockedContract {
  id: string;
  number: number;
  title: string;
  categoryId: string;
  ownerId: string;
  picId: string;
  status: string;
}

const obj = (b: unknown): Record<string, unknown> => (b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {});
const relationOf = (v: unknown): Relation => {
  if (typeof v !== 'string' || !(RELATIONS as readonly string[]).includes(v)) throw new BadRequestException(RELATION);
  return v as Relation;
};

@Injectable()
export class ProjectContractService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly access: ProjectAccess,
  ) {}

  /** One transaction; the register must be On (404 before anything else is looked at). */
  private async tx<T>(work: (c: PoolClient, at: Date) => Promise<T>): Promise<T> {
    const at = this.now();
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await requireRegisterOn(c);
      const out = await work(c, at);
      await c.query('COMMIT');
      return out;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  /** The viewer, refusing an external partner or an account that is not Active as if nothing existed (404). */
  private async viewer(db: Pool | PoolClient, user: AuthUser): Promise<Viewer> {
    const viewer = await loadViewer(db, user.id);
    if (!viewer.active || viewer.outside || user.outside) throw new NotFoundException(NOT_FOUND);
    return viewer;
  }

  /** The project as this person may know it: 404 for a malformed id or a non-participant. */
  private async project(db: Pool | PoolClient, user: AuthUser, projectId: string, lock = false): Promise<ProjectContext> {
    if (!UUID.test(projectId)) throw new NotFoundException(NOT_FOUND);
    return this.access.context(user, projectId, db, lock);
  }

  /** A project-side write: the Project Manager or a Deputy, while the project is open (the matrix row). */
  private async manager(c: PoolClient, user: AuthUser, projectId: string): Promise<ProjectContext> {
    await this.viewer(c, user);
    const ctx = await this.project(c, user, projectId, true);
    return this.access.allow(ctx, 'contract.settings');
  }

  private async projectName(db: Pool | PoolClient, projectId: string): Promise<string> {
    return (await db.query<{ name: string }>(`SELECT name FROM projects WHERE id = $1`, [projectId])).rows[0].name;
  }

  // ---- The project's side ----

  /**
   * The project's Contract section (design §12): to anyone who can read the project, except external partners (404).
   * `section` is null while Not required; a sub-project with no live link of its own shows its parent's (§22.6).
   */
  async get(user: AuthUser, projectId: string): Promise<ProjectContractView> {
    await requireRegisterOn(this.pool);
    const viewer = await this.viewer(this.pool, user);
    const ctx = await this.project(this.pool, user, projectId);
    const required = await projectContractRequired(this.pool, projectId);
    const mayEdit = decide({ action: 'contract.settings', roles: ctx.roles, status: ctx.project.status }).allowed;
    // The Administrator without a role or grant reads no project content, so no contract either.
    if (!canReadContent(ctx)) return { required, mayEdit: false, mayUnlink: false, mayLink: false, section: null, request: null };

    // What this viewer may do with the project's own link (the buttons the page shows; each route checks again).
    const own = (await this.pool.query<{ categoryId: string }>(
      `SELECT k.category_id AS "categoryId" FROM contract_project_links l JOIN contracts k ON k.id = l.contract_id
        WHERE l.project_id = $1 AND l.unlinked_at IS NULL`,
      [projectId],
    )).rows[0];
    const notClosed = ctx.project.status !== 'closed';
    const mayUnlink = !!own && notClosed && (ctx.roles.includes('pm') || handles(viewer, own.categoryId));
    const handled = this.handledIds(viewer);
    // Linking reaches the picker's projects only (Planned, Active, Deferred), as the link route checks.
    const mayLink =
      !own && LINKABLE.includes(ctx.project.status) && handled.length > 0 &&
      ((await this.pool.query(`SELECT 1 FROM contracts WHERE category_id = ANY($1::uuid[]) AND status NOT IN ('closed', 'withdrawn') LIMIT 1`, [handled])).rowCount ?? 0) > 0;

    let section: ProjectContractView['section'] = null;
    if (required) {
      const live = async (pid: string) =>
        (await this.pool.query<{ contractId: string; relation: Relation }>(
          `SELECT contract_id AS "contractId", relation FROM contract_project_links WHERE project_id = $1 AND unlinked_at IS NULL`,
          [pid],
        )).rows[0];
      let found = await live(projectId);
      let inherited = false;
      if (!found && ctx.parentId) {
        found = await live(ctx.parentId);
        inherited = !!found;
      }
      if (found) section = { inherited, relation: found.relation, contract: await this.summary(viewer, found.contractId, found.relation) };
    }

    const open = (await this.pool.query(
      `SELECT id, reference, relation, requested_at AS "requestedAt", contract_id IS NULL AND requested_at <= $2::timestamptz - make_interval(days => $3) AS "notFoundYet"
         FROM contract_link_requests WHERE project_id = $1 AND status = 'open'`,
      [projectId, this.now(), NOT_FOUND_YET_DAYS],
    )).rows[0];
    const request = open ? { id: open.id, reference: open.reference, relation: open.relation, requestedAt: open.requestedAt, notFoundYet: open.notFoundYet === true } : null;
    return { required, mayEdit, mayUnlink, mayLink, section, request };
  }

  /** The summary of §22.1, read live, with the next open obligation's title and date only. */
  private async summary(viewer: Viewer, contractId: string, relation: Relation): Promise<ProjectContractSummary> {
    const k = (await this.pool.query(
      `SELECT k.id, k.number, k.title, k.category_id AS "categoryId", cat.name AS "categoryName", k.counterparty, k.status,
              k.start_on::text AS "startOn", k.end_on::text AS "endOn", k.owner_id AS "ownerId", ow.display_name AS "ownerName",
              k.pic_id AS "picId", pi.display_name AS "picName", nx.title AS "nextTitle", nx.due_on::text AS "nextDue"
         FROM contracts k
         JOIN contract_categories cat ON cat.id = k.category_id
         JOIN users ow ON ow.id = k.owner_id
         JOIN users pi ON pi.id = k.pic_id
         LEFT JOIN LATERAL (
           SELECT o.title, o.due_on FROM contract_obligations o WHERE o.contract_id = k.id AND o.status = 'open' ORDER BY o.due_on, o.id LIMIT 1
         ) nx ON true
        WHERE k.id = $1`,
      [contractId],
    )).rows[0];
    const vis = await contractVisibility(this.pool, viewer, k);
    return {
      id: k.id,
      number: contractNo(k.number),
      title: k.title,
      category: { id: k.categoryId, name: k.categoryName },
      counterparty: k.counterparty,
      relation,
      status: k.status,
      startOn: k.startOn,
      endOn: k.endOn,
      owner: { id: k.ownerId, name: k.ownerName },
      pic: { id: k.picId, name: k.picName },
      nextObligation: k.nextTitle !== null ? { title: k.nextTitle, dueOn: k.nextDue } : null,
      canOpen: vis?.kind === 'full',
    };
  }

  /** `{ required, reason }`: the Project Manager or a Deputy, on an open project; recorded with the reason. */
  async setSetting(user: AuthUser, projectId: string, body: unknown): Promise<{ required: boolean }> {
    return this.tx(async (c, at) => {
      await this.manager(c, user, projectId);
      const b = obj(body);
      if (typeof b.required !== 'boolean') throw new BadRequestException(CONTRACT_SETTING);
      const reason = readReason(b.reason, 'a reason', { refusal: REASON });
      const previous = await projectContractRequired(c, projectId, true);
      if (previous === b.required) throw new BadRequestException(NOTHING);
      await writeProjectContractSetting(c, projectId, previous, b.required, user.id, reason, at);
      return { required: b.required };
    });
  }

  /**
   * `{ reference, relation }`: a link request by the Project Manager or a Deputy (design §12, §22.5). Matched now against
   * contract numbers (C-0001 or digits) and references; when matched, the category's handlers are told by bell and
   * email. The answer is the same either way.
   */
  async request(user: AuthUser, projectId: string, body: unknown): Promise<{ status: 'requested' }> {
    await this.tx(async (c, at) => {
      await this.manager(c, user, projectId);
      const b = obj(body);
      const reference = typeof b.reference === 'string' ? b.reference.trim() : '';
      if (reference === '' || reference.length > 100) throw new BadRequestException(REFERENCE);
      refuseSecrets(reference);
      const relation = relationOf(b.relation);
      const taken = await c.query(
        `SELECT 1 FROM contract_project_links WHERE project_id = $1 AND unlinked_at IS NULL
         UNION ALL SELECT 1 FROM contract_link_requests WHERE project_id = $1 AND status = 'open'`,
        [projectId],
      );
      if (taken.rowCount) throw new ConflictException(ALREADY);

      const digits = /^(?:c-?)?0*(\d{1,9})$/i.exec(reference);
      const number = digits ? Number(digits[1]) : null;
      const match = (await c.query<{ id: string; number: number; title: string; categoryId: string }>(
        `SELECT id, number, title, category_id AS "categoryId" FROM contracts
          WHERE status NOT IN ('closed', 'withdrawn') AND (number = $1 OR lower(reference) = lower($2))
          ORDER BY (number IS NOT DISTINCT FROM $1) DESC, id LIMIT 1`,
        [number, reference],
      )).rows[0];
      const id = uuidv7(at.getTime());
      await c.query(
        `INSERT INTO contract_link_requests (id, project_id, reference, relation, contract_id, requested_by, requested_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, projectId, reference, relation, match?.id ?? null, user.id, at],
      );
      if (!match) return;
      await writeContractEvent(c, at, { contractId: match.id, kind: 'link_requested', actorId: user.id, detail: { projectId, requestId: id, relation } });
      const summary = `Link requested: ${await this.projectName(c, projectId)} asks to link ${contractNo(match.number)} ${match.title}`;
      const holders = await handleHolders(c, match.categoryId);
      const emails = (await c.query<{ id: string; email: string }>(`SELECT id, email FROM users WHERE id = ANY($1::uuid[]) ORDER BY id`, [holders])).rows;
      for (const h of emails) {
        await writeContractNotice(c, { userId: h.id, kind: 'contract_reminder', urgent: false, summary, contractId: match.id, obligationId: null }, at);
        if (!h.email) continue;
        await writeOutbox(c, {
          toUserId: h.id,
          toAddress: h.email,
          subject: summary,
          body: `${summary}\n\nConfirm or decline it on the contract page:\n${this.config.appUrl}/#/contracts/${match.id}`,
          kind: 'contract_link_request',
          projectId: null,
          initiatedBy: 'person',
          initiatedByUser: user.id,
          // Dropped when sent if the request is no longer open, the register is Off, or the person no longer handles it.
          relevance: { kind: 'contract_link_request', requestId: id, userId: h.id, scope: 'account' },
          now: at,
        });
      }
    });
    return { status: 'requested' };
  }

  /** The Project Manager or a Deputy withdraws the project's open request. */
  async withdraw(user: AuthUser, projectId: string, requestId: string): Promise<{ status: 'withdrawn' }> {
    return this.tx(async (c, at) => {
      await this.manager(c, user, projectId);
      if (!UUID.test(requestId)) throw new NotFoundException(NOT_FOUND);
      const r = (await c.query(`SELECT status FROM contract_link_requests WHERE id = $1 AND project_id = $2 FOR UPDATE`, [requestId, projectId])).rows[0];
      if (!r) throw new NotFoundException(NOT_FOUND);
      if (r.status !== 'open') throw new ConflictException(NOT_OPEN);
      await c.query(`UPDATE contract_link_requests SET status = 'withdrawn', decided_by = $2, decided_at = $3 WHERE id = $1`, [requestId, user.id, at]);
      return { status: 'withdrawn' as const };
    });
  }

  /**
   * `{ reason }`: the project's Project Manager, or a handler of the linked contract's category (who need not be on the
   * project), unlinks it. Someone who reads the project but is neither gets 403; anyone else 404.
   */
  async unlink(user: AuthUser, projectId: string, body: unknown): Promise<{ status: 'unlinked' }> {
    return this.tx(async (c, at) => {
      const viewer = await this.viewer(c, user);
      if (!UUID.test(projectId)) throw new NotFoundException(NOT_FOUND);
      let ctx: ProjectContext | null = null;
      try {
        ctx = await this.access.context(user, projectId, c, true);
      } catch (err) {
        if (!(err instanceof NotFoundException)) throw err;
      }
      const link = (await c.query(
        `SELECT l.id, l.relation, k.id AS "contractId", k.category_id AS "categoryId", k.owner_id AS "ownerId", k.pic_id AS "picId"
           FROM contract_project_links l JOIN contracts k ON k.id = l.contract_id
          WHERE l.project_id = $1 AND l.unlinked_at IS NULL FOR UPDATE OF l`,
        [projectId],
      )).rows[0];
      const isPm = !!ctx && ctx.roles.includes('pm');
      let isHandler = false;
      if (link) {
        const vis = await contractVisibility(c, viewer, { id: link.contractId, categoryId: link.categoryId, ownerId: link.ownerId, picId: link.picId });
        isHandler = vis?.kind === 'full' && handles(viewer, link.categoryId);
      }
      if (!isPm && !isHandler) {
        if (canReadContent(ctx)) throw new ForbiddenException(UNLINK_REFUSAL);
        throw new NotFoundException(NOT_FOUND);
      }
      if (!link) throw new ConflictException(NO_LINK);
      const status = (await c.query<{ status: string }>(`SELECT status FROM projects WHERE id = $1`, [projectId])).rows[0].status;
      if (status === 'closed') throw new ConflictException(CLOSED_PROJECT);
      const reason = readReason(obj(body).reason, 'a reason', { refusal: REASON });
      await c.query(`UPDATE contract_project_links SET unlinked_by = $2, unlinked_at = $3, unlink_reason = $4 WHERE id = $1`, [link.id, user.id, at, reason]);
      await writeContractEvent(c, at, { contractId: link.contractId, kind: 'unlinked', actorId: user.id, reason, detail: { projectId, relation: link.relation } });
      return { status: 'unlinked' as const };
    });
  }

  // ---- The register's side ----

  /** The contract, locked, for a handler: 404 when not seen in full, 403 without Handle on its category. */
  private async handledContract(c: PoolClient, viewer: Viewer, contractId: string): Promise<LockedContract> {
    if (!UUID.test(contractId)) throw new NotFoundException(NOT_FOUND);
    const k = (await c.query<LockedContract>(
      `SELECT id, number, title, category_id AS "categoryId", owner_id AS "ownerId", pic_id AS "picId", status FROM contracts WHERE id = $1 FOR UPDATE`,
      [contractId],
    )).rows[0];
    if (!k) throw new NotFoundException(NOT_FOUND);
    const vis = await contractVisibility(c, viewer, k);
    if (vis?.kind !== 'full') throw new NotFoundException(NOT_FOUND);
    if (!handles(viewer, k.categoryId)) throw new ForbiddenException(HANDLER_ONLY);
    return k;
  }

  /**
   * Links the project (locked here) to the contract, setting the project to Required if it was not (design §22.5), and
   * closes any other open request of the project: confirmed when it named this contract, otherwise declined.
   */
  private async linkProject(c: PoolClient, at: Date, actorId: string, k: LockedContract, projectId: string, relation: Relation, direct: boolean): Promise<string> {
    const p = (await c.query<{ status: string }>(`SELECT status FROM projects WHERE id = $1 FOR UPDATE`, [projectId])).rows[0];
    // A direct link reaches only the picker's projects (Planned, Active, Deferred); any other id, missing or not, gets the
    // same answer, so the handler learns nothing about projects outside the list.
    if (direct && (!p || !LINKABLE.includes(p.status))) throw new BadRequestException(PROJECT);
    if (!p) throw new BadRequestException(PROJECT);
    if (p.status === 'closed') throw new ConflictException(CLOSED_PROJECT);
    // A request made while the project was a Draft waits until it is Planned.
    if (!LINKABLE.includes(p.status)) throw new ConflictException(DRAFT_PROJECT);
    if ((await c.query(`SELECT 1 FROM contract_project_links WHERE project_id = $1 AND unlinked_at IS NULL`, [projectId])).rowCount) {
      throw new ConflictException(ALREADY_LINKED);
    }
    const id = uuidv7(at.getTime());
    await c.query(
      `INSERT INTO contract_project_links (id, project_id, contract_id, relation, linked_by, linked_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, projectId, k.id, relation, actorId, at],
    );
    const open = (await c.query<{ id: string; contractId: string | null }>(
      `SELECT id, contract_id AS "contractId" FROM contract_link_requests WHERE project_id = $1 AND status = 'open' FOR UPDATE`,
      [projectId],
    )).rows[0];
    if (open) {
      const same = open.contractId === k.id;
      await c.query(`UPDATE contract_link_requests SET status = $2, decided_by = $3, decided_at = $4, reason = $5 WHERE id = $1`, [
        open.id, same ? 'confirmed' : 'declined', actorId, at, same ? null : OTHER_LINKED,
      ]);
      if (same) await writeContractEvent(c, at, { contractId: k.id, kind: 'link_confirmed', actorId, detail: { projectId, requestId: open.id, relation } });
    }
    if (!(await projectContractRequired(c, projectId, true))) {
      await writeProjectContractSetting(c, projectId, false, true, actorId, `Linked to ${contractNo(k.number)}`, at);
    }
    await writeContractEvent(c, at, { contractId: k.id, kind: 'linked', actorId, detail: { projectId, relation } });
    return id;
  }

  /** `{ projectId, relation }`: a handler links a project from the contract page or the project's Contract section. */
  async link(user: AuthUser, contractId: string, body: unknown): Promise<{ id: string }> {
    return this.tx(async (c, at) => {
      const viewer = await this.viewer(c, user);
      const k = await this.handledContract(c, viewer, contractId);
      if (k.status === 'closed' || k.status === 'withdrawn') throw new ConflictException(CLOSED_CONTRACT);
      const b = obj(body);
      if (typeof b.projectId !== 'string' || !UUID.test(b.projectId)) throw new BadRequestException(PROJECT);
      const relation = relationOf(b.relation);
      return { id: await this.linkProject(c, at, user.id, k, b.projectId, relation, true) };
    });
  }

  /** A matched open request, with its contract locked for a handler (404 when unmatched or not visible, 403 for a reader). */
  private async openRequest(c: PoolClient, viewer: Viewer, requestId: string) {
    if (!UUID.test(requestId)) throw new NotFoundException(NOT_FOUND);
    const r = (await c.query<{ id: string; projectId: string; relation: Relation; contractId: string | null; status: string; requestedBy: string }>(
      `SELECT id, project_id AS "projectId", relation, contract_id AS "contractId", status, requested_by AS "requestedBy"
         FROM contract_link_requests WHERE id = $1 FOR UPDATE`,
      [requestId],
    )).rows[0];
    if (!r || r.contractId === null) throw new NotFoundException(NOT_FOUND);
    const k = await this.handledContract(c, viewer, r.contractId);
    if (r.status !== 'open') throw new ConflictException(NOT_OPEN);
    return { r, k };
  }

  /** A handler confirms a request: the project is linked as requested. */
  async confirm(user: AuthUser, requestId: string): Promise<{ id: string }> {
    return this.tx(async (c, at) => {
      const viewer = await this.viewer(c, user);
      const { r, k } = await this.openRequest(c, viewer, requestId);
      if (k.status === 'closed' || k.status === 'withdrawn') throw new ConflictException(CLOSED_CONTRACT);
      await c.query(`UPDATE contract_link_requests SET status = 'confirmed', decided_by = $2, decided_at = $3 WHERE id = $1`, [r.id, user.id, at]);
      await writeContractEvent(c, at, { contractId: k.id, kind: 'link_confirmed', actorId: user.id, detail: { projectId: r.projectId, requestId: r.id, relation: r.relation } });
      return { id: await this.linkProject(c, at, user.id, k, r.projectId, r.relation, false) };
    });
  }

  /** `{ reason }`: a handler declines a request; the requester is told, without the reason, which stays on the request. */
  async decline(user: AuthUser, requestId: string, body: unknown): Promise<{ status: 'declined' }> {
    return this.tx(async (c, at) => {
      const viewer = await this.viewer(c, user);
      const { r, k } = await this.openRequest(c, viewer, requestId);
      const reason = readReason(obj(body).reason, 'a reason', { refusal: REASON });
      await c.query(`UPDATE contract_link_requests SET status = 'declined', decided_by = $2, decided_at = $3, reason = $4 WHERE id = $1`, [r.id, user.id, at, reason]);
      await writeContractEvent(c, at, { contractId: k.id, kind: 'link_declined', actorId: user.id, reason, detail: { projectId: r.projectId, requestId: r.id } });
      const requester = (await c.query(`SELECT 1 FROM users WHERE id = $1 AND status = 'active' AND NOT outside`, [r.requestedBy])).rowCount;
      if (requester) {
        const name = await this.projectName(c, r.projectId);
        await writeProjectContractNotice(c, r.requestedBy, r.projectId, `Your request to link a contract to ${name} was declined.`, at);
      }
      return { status: 'declined' as const };
    });
  }

  /** The viewer for a handler's read: 404 while Off or for an outside or inactive account. */
  private async reader(user: AuthUser): Promise<Viewer> {
    await requireRegisterOn(this.pool);
    return this.viewer(this.pool, user);
  }

  private handledIds(viewer: Viewer): string[] {
    return [...viewer.levels].filter(([, level]) => level === 'handle').map(([id]) => id);
  }

  /** The handler's project picker (design §22.5): Planned, Active and Deferred projects, by name only. */
  async linkTargets(user: AuthUser): Promise<Named[]> {
    const viewer = await this.reader(user);
    if (this.handledIds(viewer).length === 0) throw new ForbiddenException(HANDLER_ONLY);
    return (await this.pool.query<Named>(
      `SELECT id, name FROM projects WHERE status = ANY($1::text[]) ORDER BY lower(name), id`,
      [LINKABLE],
    )).rows;
  }

  /** The contracts this viewer handles and may still link (not closed or withdrawn), for the project-side picker. */
  async handled(user: AuthUser): Promise<Array<{ id: string; number: string; title: string }>> {
    const viewer = await this.reader(user);
    const ids = this.handledIds(viewer);
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<{ id: string; number: number; title: string }>(
      `SELECT id, number, title FROM contracts WHERE category_id = ANY($1::uuid[]) AND status NOT IN ('closed', 'withdrawn') ORDER BY number`,
      [ids],
    );
    return rows.map((r) => ({ id: r.id, number: contractNo(r.number), title: r.title }));
  }

  /**
   * The choices for the contract form: the active categories this viewer handles, active people from the organisation,
   * active departments and the enabled currencies.
   */
  async lookups(user: AuthUser) {
    const viewer = await this.reader(user);
    const ids = this.handledIds(viewer);
    // Only handlers create or edit contracts: nobody else gets the lists.
    if (ids.length === 0) return { categories: [], people: [], departments: [], currencies: [] as string[] };
    const categories = (await this.pool.query<{ id: string; name: string; financial: boolean }>(
      `SELECT id, name, financial FROM contract_categories WHERE id = ANY($1::uuid[]) AND status = 'active' ORDER BY lower(name), id`,
      [ids],
    )).rows;
    const people = (await this.pool.query<Named>(`SELECT id, display_name AS name FROM users WHERE status = 'active' AND NOT outside ORDER BY lower(display_name), id`)).rows;
    const departments = (await this.pool.query<Named>(`SELECT id, name FROM departments WHERE status = 'active' ORDER BY lower(name), id`)).rows;
    const { enabledCurrencies } = await loadResourceSettings(this.pool);
    return { categories, people, departments, currencies: [...enabledCurrencies] };
  }
}
