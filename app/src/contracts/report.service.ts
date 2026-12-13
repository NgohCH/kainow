/**
 * The report page, the contract page, the CSV export and the menu flag (D167, design §11, §22.1). Every answer is built
 * from what this viewer may see now (`loadViewer`, `visibilityFor`): full for a right on the category or for the owner or
 * PIC, the summary for an obligation's PIC, nothing otherwise. A summary never carries the value, amounts, notes,
 * document reference, terms, notice period or department, and a summary viewer sees only their own obligations.
 * Register Off, an external partner, and a contract the viewer can't see all answer 404, as if absent.
 */
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool } from 'pg';
import { toCsv } from '../analytics/csv';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { PG_POOL } from '../db/database.module';
import { todayUtc8 } from '../projects/membership';
import { handles, loadViewer, type Viewer, visibilityFor } from './access';
import { isUuid } from './admin.service';
import { NOT_FOUND } from './contracts.service';
import { OPEN_FOR_REMINDERS, contractNo, daysBetween, isContractReview, noticeDeadline } from './rules';
import { loadContractSettings, requireRegisterOn } from './settings';

export const EXPORT_REFUSED = 'Only members of a contract access group can export the register.';
const BAD_FILTER = "That filter isn't one of the choices.";

const VIEWS = ['all', 'expiring', 'overdue', 'pending', 'closed'] as const;
const STATUSES = ['draft', 'pending_conditions', 'active', 'expired', 'terminated', 'closed', 'withdrawn'] as const;
const ENDED = new Set(['closed', 'withdrawn']);
const REMINDED = new Set<string>(OPEN_FOR_REMINDERS);
const STATUS_TEXT: Record<string, string> = {
  draft: 'Draft',
  pending_conditions: 'Pending conditions',
  active: 'Active',
  expired: 'Expired',
  terminated: 'Terminated',
  closed: 'Closed',
  withdrawn: 'Withdrawn',
};

export const CSV_COLUMNS = ['No.', 'Title', 'Category', 'Counterparty', 'Owner', 'PIC', 'Next action', 'Due', 'Ends', 'Notice deadline', 'Status', 'Value'];

export interface Named {
  id: string;
  name: string;
}

export interface ReportFilters {
  view: (typeof VIEWS)[number];
  status: string;
  category: string | null;
  owner: string | null;
  pic: string | null;
  department: string | null;
  upload: string | null;
  q: string | null;
}

export interface NextAction {
  title: string;
  dueOn: string;
  overdueDays: number;
}

/** A row of the report. `value` and `department` are present only on full rows. */
export interface ReportRow {
  id: string;
  number: string;
  title: string;
  category: Named;
  counterparty: string;
  owner: Named;
  pic: Named;
  department?: Named | null;
  nextAction: NextAction | null;
  /** The start date: part of the summary (§22.1), so on summary rows too. */
  startOn: string;
  endOn: string | null;
  noticeDeadline: string | null;
  status: string;
  expiring: boolean;
  startsLater: boolean;
  access: 'full' | 'summary';
  value?: { amount: string; currency: string } | null;
}

export interface ReportList {
  counts: { open: number; expiring: number; overdue: number; pending: number };
  rows: ReportRow[];
  categories: Named[];
  people: Named[];
  departments: Named[];
  expiringDays: number;
}

export interface ContractsMe {
  enabled: boolean;
  show: boolean;
  mayExport: boolean;
  handles: string[];
}

/** One visible contract as the query returns it; full-only columns are null on summary rows. */
interface VisibleRow {
  id: string;
  number: number;
  reference: string | null;
  title: string;
  categoryId: string;
  categoryName: string;
  counterparty: string;
  ownerId: string;
  ownerName: string;
  picId: string;
  picName: string;
  departmentId: string | null;
  departmentName: string | null;
  uploadId: string | null;
  startOn: string;
  endOn: string | null;
  noticeDays: number | null;
  status: string;
  valueAmount: string | null;
  valueCurrency: string | null;
  full: boolean;
  nextTitle: string | null;
  nextDue: string | null;
  overdue: number;
}

const one = (v: unknown, allowed: readonly string[], fallback: string): string => {
  if (v === undefined || v === '') return fallback;
  if (typeof v !== 'string' || !allowed.includes(v)) throw new BadRequestException(BAD_FILTER);
  return v;
};
/** An id in lower case, as the database gives ids. */
const anId = (v: unknown): string | null => {
  if (v === undefined || v === '') return null;
  if (!isUuid(v)) throw new BadRequestException(BAD_FILTER);
  return v.toLowerCase();
};

/** The report's filters from the query string; anything not offered is refused (400). */
export function readFilters(q: Record<string, unknown>): ReportFilters {
  const search = q.q;
  if (search !== undefined && (typeof search !== 'string' || search.length > 200)) throw new BadRequestException(BAD_FILTER);
  return {
    view: one(q.view, VIEWS, 'all') as ReportFilters['view'],
    status: one(q.status, ['open', 'all', ...STATUSES], 'open'),
    category: anId(q.category),
    owner: anId(q.owner),
    pic: anId(q.pic),
    department: anId(q.department),
    upload: anId(q.upload),
    q: typeof search === 'string' && search.trim() !== '' ? search.trim().toLowerCase() : null,
  };
}

/**
 * Every contract this viewer may see, with its next action and overdue count, in one query. The `visible` CTE is the
 * viewer's access: categories they hold a right on, contracts they own or are PIC of (full), and contracts with an
 * obligation they are PIC of (summary). Full-only columns are blanked in SQL for summary rows.
 */
const VISIBLE_SQL = `
WITH visible AS (
  SELECT id, bool_or(full_access) AS full_access FROM (
    SELECT c.id, true AS full_access FROM contracts c WHERE c.category_id = ANY($2::uuid[])
    UNION ALL SELECT c.id, true FROM contracts c WHERE c.owner_id = $1
    UNION ALL SELECT c.id, true FROM contracts c WHERE c.pic_id = $1
    UNION ALL SELECT o.contract_id, false FROM contract_obligations o WHERE o.pic_id = $1
  ) v GROUP BY id
)
SELECT c.id, c.number, CASE WHEN v.full_access THEN c.reference END AS reference, c.title,
       c.category_id AS "categoryId", cat.name AS "categoryName", c.counterparty,
       c.owner_id AS "ownerId", ow.display_name AS "ownerName", c.pic_id AS "picId", pi.display_name AS "picName",
       CASE WHEN v.full_access THEN c.department_id END AS "departmentId", CASE WHEN v.full_access THEN d.name END AS "departmentName",
       CASE WHEN v.full_access THEN c.upload_id END AS "uploadId",
       c.start_on::text AS "startOn", c.end_on::text AS "endOn", CASE WHEN v.full_access THEN c.notice_days END AS "noticeDays",
       c.status, CASE WHEN v.full_access THEN c.value_amount::text END AS "valueAmount",
       CASE WHEN v.full_access THEN c.value_currency END AS "valueCurrency", v.full_access AS full,
       na.title AS "nextTitle", na.due_on::text AS "nextDue", coalesce(ov.n, 0) AS overdue
  FROM visible v
  JOIN contracts c ON c.id = v.id
  JOIN contract_categories cat ON cat.id = c.category_id
  JOIN users ow ON ow.id = c.owner_id
  JOIN users pi ON pi.id = c.pic_id
  LEFT JOIN departments d ON d.id = c.department_id
  LEFT JOIN LATERAL (
    SELECT o.title, o.due_on FROM contract_obligations o
     WHERE o.contract_id = c.id AND o.status = 'open' AND (v.full_access OR o.pic_id = $1)
     ORDER BY o.due_on, o.id LIMIT 1
  ) na ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS n FROM contract_obligations o
     WHERE o.contract_id = c.id AND o.status = 'open' AND o.due_on < $3::date AND (v.full_access OR o.pic_id = $1)
  ) ov ON true`;

@Injectable()
export class ContractReportService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /**
   * The menu flag (design §11). Answers while Off (`enabled: false`); all false for an external partner. `show` for
   * anyone holding a right, the owner or PIC of a contract not closed or withdrawn, or the PIC of an open obligation on
   * such a contract.
   */
  async me(user: AuthUser): Promise<ContractsMe> {
    const off: ContractsMe = { enabled: false, show: false, mayExport: false, handles: [] };
    const settings = await loadContractSettings(this.pool);
    if (!settings.enabled) return off;
    const viewer = await loadViewer(this.pool, user.id);
    if (!viewer.active || viewer.outside) return off;
    let show = viewer.anyRight;
    if (!show) {
      const { rows } = await this.pool.query(
        `SELECT EXISTS (SELECT 1 FROM contracts WHERE (owner_id = $1 OR pic_id = $1) AND status NOT IN ('closed', 'withdrawn'))
             OR EXISTS (SELECT 1 FROM contract_obligations o JOIN contracts c ON c.id = o.contract_id
                         WHERE o.pic_id = $1 AND o.status = 'open' AND c.status NOT IN ('closed', 'withdrawn')) AS show`,
        [user.id],
      );
      show = rows[0].show === true;
    }
    const handled = [...viewer.levels].filter(([, level]) => level === 'handle').map(([id]) => id);
    let active: string[] = [];
    if (handled.length > 0) {
      active = (await this.pool.query<{ id: string }>(`SELECT id FROM contract_categories WHERE id = ANY($1::uuid[]) AND status = 'active' ORDER BY lower(name), id`, [handled])).rows.map((r) => r.id);
    }
    return { enabled: true, show, mayExport: viewer.anyRight, handles: active };
  }

  /** The viewer for a contract read: 404 while Off, or for an external partner or an account that is not Active. */
  private async reader(user: AuthUser): Promise<{ viewer: Viewer; expiringDays: number }> {
    const settings = await requireRegisterOn(this.pool);
    const viewer = await loadViewer(this.pool, user.id);
    if (!viewer.active || viewer.outside) throw new NotFoundException(NOT_FOUND);
    return { viewer, expiringDays: settings.expiringDays };
  }

  /** The report (design §11): counts over everything visible, rows under the filters, sorted by next action due then number. */
  async list(user: AuthUser, query: Record<string, unknown>): Promise<ReportList> {
    const { viewer, expiringDays } = await this.reader(user);
    const filters = readFilters(query);
    return this.build(viewer, expiringDays, filters);
  }

  private async build(viewer: Viewer, expiringDays: number, f: ReportFilters): Promise<ReportList> {
    const today = todayUtc8(this.now());
    const { rows: raw } = await this.pool.query<VisibleRow>(VISIBLE_SQL, [viewer.userId, [...viewer.levels.keys()], today]);
    const inWindow = (d: string | null) => d !== null && d >= today && daysBetween(today, d) <= expiringDays;

    const all = raw.map((r) => {
      const deadline = r.full ? noticeDeadline(r.endOn, r.noticeDays) : null;
      const row: ReportRow = {
        id: r.id,
        number: contractNo(r.number),
        title: r.title,
        category: { id: r.categoryId, name: r.categoryName },
        counterparty: r.counterparty,
        owner: { id: r.ownerId, name: r.ownerName },
        pic: { id: r.picId, name: r.picName },
        // Overdue only on a contract still followed up (OPEN_FOR_REMINDERS), as in the counts and the Overdue view.
        nextAction:
          r.nextTitle !== null && r.nextDue !== null
            ? { title: r.nextTitle, dueOn: r.nextDue, overdueDays: REMINDED.has(r.status) ? Math.max(0, daysBetween(r.nextDue, today)) : 0 }
            : null,
        startOn: r.startOn,
        endOn: r.endOn,
        noticeDeadline: deadline,
        status: r.status,
        expiring: r.status === 'active' && (inWindow(r.endOn) || inWindow(deadline)),
        startsLater: r.status === 'active' && r.startOn > today,
        access: r.full ? 'full' : 'summary',
      };
      if (r.full) {
        row.department = r.departmentId && r.departmentName ? { id: r.departmentId, name: r.departmentName } : null;
        row.value = r.valueAmount !== null && r.valueCurrency !== null ? { amount: r.valueAmount, currency: r.valueCurrency } : null;
      }
      return { row, raw: r };
    });

    const counts = { open: 0, expiring: 0, overdue: 0, pending: 0 };
    for (const { row, raw: r } of all) {
      if (!ENDED.has(row.status)) counts.open += 1;
      if (row.expiring) counts.expiring += 1;
      if (REMINDED.has(row.status)) counts.overdue += r.overdue;
      if (row.status === 'pending_conditions') counts.pending += 1;
    }

    const statusOk = (s: string): boolean => {
      if (f.view === 'closed') return ENDED.has(s);
      if (f.view === 'pending') return s === 'pending_conditions';
      if (f.status === 'open') return !ENDED.has(s);
      if (f.status === 'all') return true;
      return s === f.status;
    };
    const matches = ({ row, raw: r }: (typeof all)[number]): boolean => {
      if (!statusOk(row.status)) return false;
      if (f.view === 'expiring' && !row.expiring) return false;
      if (f.view === 'overdue' && !(REMINDED.has(row.status) && r.overdue > 0)) return false;
      if (f.category && r.categoryId !== f.category) return false;
      if (f.owner && r.ownerId !== f.owner) return false;
      if (f.pic && r.picId !== f.pic) return false;
      if (f.department && r.departmentId !== f.department) return false; // null on summary rows: never matches
      if (f.upload && r.uploadId !== f.upload) return false; // null on summary rows, like the department
      if (f.q) {
        const hay = [row.number, row.title, row.counterparty, r.reference ?? ''].join('\n').toLowerCase();
        if (!hay.includes(f.q)) return false;
      }
      return true;
    };
    const rows = all
      .filter(matches)
      .map((x) => x.row)
      .sort((a, b) => {
        const da = a.nextAction?.dueOn ?? '9999-12-31';
        const db = b.nextAction?.dueOn ?? '9999-12-31';
        return da < db ? -1 : da > db ? 1 : a.number.localeCompare(b.number, 'en', { numeric: true });
      });

    const uniq = (items: Named[]) => [...new Map(items.map((i) => [i.id, i])).values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return {
      counts,
      rows,
      categories: uniq(all.map((x) => x.row.category)),
      people: uniq(all.flatMap((x) => [x.row.owner, x.row.pic])),
      departments: uniq(all.flatMap((x) => (x.row.department ? [x.row.department] : []))),
      expiringDays,
    };
  }

  /**
   * The CSV of exactly the rows and columns on screen (design §11), refused to people whose only access is as an owner
   * or PIC. Recorded as `contracts.exported` with the filters (the search text itself is not kept) and the row count.
   */
  async exportCsv(user: AuthUser, query: Record<string, unknown>): Promise<{ text: string; filename: string }> {
    const { viewer, expiringDays } = await this.reader(user);
    if (!viewer.anyRight) throw new ForbiddenException(EXPORT_REFUSED);
    const filters = readFilters(query);
    const { rows } = await this.build(viewer, expiringDays, filters);
    const at = this.now();
    const today = todayUtc8(at);
    const status = (r: ReportRow) => (r.expiring ? 'Expiring' : (STATUS_TEXT[r.status] ?? r.status));
    const next = (r: ReportRow) => (r.nextAction ? `${r.nextAction.title}${r.nextAction.overdueDays > 0 ? ` (overdue ${r.nextAction.overdueDays} d)` : ''}` : null);
    const text = toCsv(
      { 'Contract register': 'the contracts you may see, under the filters chosen', Exported: today },
      CSV_COLUMNS,
      rows.map((r) => [
        r.number, r.title, r.category.name, r.counterparty, r.owner.name, r.pic.name, next(r), r.nextAction?.dueOn ?? null, r.endOn, r.noticeDeadline, status(r),
        r.access === 'full' && r.value ? `${r.value.currency} ${r.value.amount}` : null,
      ]),
    );
    const { q, ...kept } = filters;
    await writeAudit(this.pool, {
      at,
      action: 'contracts.exported',
      actorUserId: user.id,
      subjectType: 'contracts',
      detail: { filters: { ...kept, search: q !== null }, rows: rows.length },
    });
    return { text, filename: `kainow-contracts-${today}.csv` };
  }

  /**
   * The contract page (design §11, §22.1). Full: every field, terms, obligations (open first, then by due), linked
   * projects, open link requests (handlers only), history with names, and what the viewer may do. Summary: the summary
   * and the viewer's own obligations only, without amounts. Otherwise 404. The controller has checked that `id` is a UUID.
   */
  async page(user: AuthUser, id: string): Promise<Record<string, unknown>> {
    const { viewer, expiringDays } = await this.reader(user);
    const c = (await this.pool.query(
      `SELECT c.id, c.number, c.reference, c.title, c.category_id AS "categoryId", cat.name AS "categoryName", cat.financial, c.counterparty,
              c.department_id AS "departmentId", d.name AS "departmentName", c.owner_id AS "ownerId", ow.display_name AS "ownerName",
              c.pic_id AS "picId", pi.display_name AS "picName", c.term_kind AS "termKind", c.start_on::text AS "startOn", c.end_on::text AS "endOn",
              c.review_on::text AS "reviewOn", c.signed_on::text AS "signedOn", c.renewal, c.notice_days AS "noticeDays", c.conditional,
              c.value_amount::text AS "valueAmount", c.value_currency AS "valueCurrency", c.document_ref AS "documentRef", c.notes, c.status,
              c.status_reason AS "statusReason", c.closing_note AS "closingNote", c.term_no AS "termNo", c.created_at AS "createdAt", c.updated_at AS "updatedAt"
         FROM contracts c
         JOIN contract_categories cat ON cat.id = c.category_id
         JOIN users ow ON ow.id = c.owner_id
         JOIN users pi ON pi.id = c.pic_id
         LEFT JOIN departments d ON d.id = c.department_id
        WHERE c.id = $1`,
      [id],
    )).rows[0];
    if (!c) throw new NotFoundException(NOT_FOUND);
    const pics = (await this.pool.query<{ picId: string }>(`SELECT DISTINCT pic_id AS "picId" FROM contract_obligations WHERE contract_id = $1`, [id])).rows;
    const vis = visibilityFor(viewer, { categoryId: c.categoryId, ownerId: c.ownerId, picId: c.picId, obligationPicIds: pics.map((p) => p.picId) });
    if (!vis) throw new NotFoundException(NOT_FOUND);

    const mayHandle = vis.kind === 'full' && handles(viewer, c.categoryId);
    const open = !ENDED.has(c.status);
    const obligations = (await this.pool.query(
      `SELECT o.id, o.type, o.title, o.due_on::text AS "dueOn", o.pic_id AS "picId", u.display_name AS "picName", o.amount::text AS amount, o.currency,
              o.repeat, o.status, o.series_id AS "seriesId", o.occurrence_no AS "occurrenceNo", o.auto, o.term_no AS "termNo", o.done_on::text AS "doneOn",
              o.note, o.evidence_ref AS "evidenceRef", o.reason
         FROM contract_obligations o JOIN users u ON u.id = o.pic_id
        WHERE o.contract_id = $1 AND ($2::uuid IS NULL OR o.pic_id = $2)
        ORDER BY (o.status <> 'open'), o.due_on, o.occurrence_no, o.id`,
      [id, vis.kind === 'full' ? null : user.id],
    )).rows.map(({ picId, picName, amount, currency, ...o }) => {
      const mayMarkDone = open && o.status === 'open' && (mayHandle || c.ownerId === user.id || picId === user.id);
      // Marking this one done, or waiving it, offers the next review date (D186).
      const contractReview = o.status === 'open' && isContractReview(c, o);
      const base = { ...o, pic: { id: picId, name: picName }, mayMarkDone, contractReview };
      return vis.kind === 'full' ? { ...base, amount, currency } : base;
    });

    const named = (i: string, n: string): Named => ({ id: i, name: n });
    if (vis.kind === 'summary') {
      return {
        id: c.id,
        number: contractNo(c.number),
        title: c.title,
        category: named(c.categoryId, c.categoryName),
        counterparty: c.counterparty,
        status: c.status,
        startOn: c.startOn,
        // Only what the date's label needs, not the term kind.
        oneOff: c.termKind === 'one_off',
        endOn: c.endOn,
        owner: named(c.ownerId, c.ownerName),
        pic: named(c.picId, c.picName),
        access: 'summary',
        obligations,
      };
    }

    const today = todayUtc8(this.now());
    const deadline = noticeDeadline(c.endOn, c.noticeDays);
    const inWindow = (d: string | null) => d !== null && d >= today && daysBetween(today, d) <= expiringDays;
    const terms = (await this.pool.query(
      `SELECT t.term_no AS "termNo", t.kind, t.start_on::text AS "startOn", t.end_on::text AS "endOn", t.value_amount::text AS "valueAmount",
              t.value_currency AS "valueCurrency", t.document_ref AS "documentRef", u.display_name AS actor, t.at, t.reason
         FROM contract_terms t LEFT JOIN users u ON u.id = t.actor_id
        WHERE t.contract_id = $1 ORDER BY t.term_no`,
      [id],
    )).rows.map(({ valueAmount, valueCurrency, ...t }) => ({ ...t, value: valueAmount !== null ? { amount: valueAmount, currency: valueCurrency } : null }));
    const projects = (await this.pool.query(
      `SELECT l.project_id AS "projectId", p.name, l.relation
         FROM contract_project_links l JOIN projects p ON p.id = l.project_id
        WHERE l.contract_id = $1 AND l.unlinked_at IS NULL ORDER BY l.linked_at, l.id`,
      [id],
    )).rows;
    const linkRequests = mayHandle
      ? (await this.pool.query(
          `SELECT r.id, r.project_id AS "projectId", p.name AS "projectName", r.reference, r.relation, u.display_name AS "requestedBy", r.requested_at AS "requestedAt"
             FROM contract_link_requests r JOIN projects p ON p.id = r.project_id JOIN users u ON u.id = r.requested_by
            WHERE r.contract_id = $1 AND r.status = 'open' ORDER BY r.requested_at, r.id`,
          [id],
        )).rows
      : [];
    const events = (await this.pool.query(
      `SELECT e.id, e.kind, e.at, u.display_name AS actor, e.reason, e.detail, e.obligation_id AS "obligationId"
         FROM contract_events e LEFT JOIN users u ON u.id = e.actor_id
        WHERE e.contract_id = $1 ORDER BY e.seq`,
      [id],
    )).rows;

    return {
      id: c.id,
      number: contractNo(c.number),
      reference: c.reference,
      title: c.title,
      category: { id: c.categoryId, name: c.categoryName, financial: c.financial },
      counterparty: c.counterparty,
      department: c.departmentId ? named(c.departmentId, c.departmentName) : null,
      owner: named(c.ownerId, c.ownerName),
      pic: named(c.picId, c.picName),
      termKind: c.termKind,
      startOn: c.startOn,
      endOn: c.endOn,
      reviewOn: c.reviewOn,
      signedOn: c.signedOn,
      renewal: c.renewal,
      noticeDays: c.noticeDays,
      noticeDeadline: deadline,
      conditional: c.conditional,
      value: c.valueAmount !== null ? { amount: c.valueAmount, currency: c.valueCurrency } : null,
      documentRef: c.documentRef,
      notes: c.notes,
      status: c.status,
      statusReason: c.statusReason,
      closingNote: c.closingNote,
      termNo: c.termNo,
      expiring: c.status === 'active' && (inWindow(c.endOn) || inWindow(deadline)),
      startsLater: c.status === 'active' && c.startOn > today,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      access: 'full',
      level: vis.level,
      mayHandle,
      terms,
      obligations,
      projects,
      linkRequests,
      events,
    };
  }
}
