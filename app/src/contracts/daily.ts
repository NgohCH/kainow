/**
 * The contract register's daily run (D167, design §10 and §22.3), at 08:45 UTC+8 on `contracts.daily`; the worker skips
 * it whole in protective mode, and nothing runs while the register is Off. One transaction under an advisory lock:
 *
 * 1. status changes: a fixed-period contract past its end date renews automatically or becomes Expired;
 * 2. obligations coming due (C134 days before), and 3. overdue ones (the day after, then every 7 days);
 * 4. notice deadlines, expiry and automatic renewal coming (C135 days before);
 * 5. categories with contracts followed up and no active handler (the Administrators, once per episode);
 * 6. one "Contracts" email per person for everything sent this run.
 *
 * Each reminder has a key in `contract_notice_keys` and goes at most once, on the first run on or after its day. One
 * more than 7 days late is skipped (recorded as not sent); overdue and expired notices always go. Days are calendar
 * days. The wording carries only the number, title, obligation title and dates (never value, amount, counterparty,
 * notes or document reference).
 */
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { notifyAdmins } from '../ops/notify';
import { todayUtc8 } from '../projects/membership';
import { dayWords } from '../series/rules';
import { type Viewer, loadViewer, visibilityFor } from './access';
import { currentTermStart, makeRenewalDecision, writeContractEvent } from './contracts.service';
import { type ContractNotice, fireOnce, handleHolders, sendContractEmails, writeContractNotice } from './notices';
import { OPEN_FOR_REMINDERS, addDays, contractNo, daysBetween, noticeDeadline, renewedEnd } from './rules';
import { type ContractSettings, loadContractSettings } from './settings';

export interface ContractsDailyDeps {
  pool: Pool;
  /** The base of the links in the emails. */
  appUrl: string;
}

/** An advance reminder more than this many days late is skipped (design §22.3). */
const LATE_DAYS = 7;
/** Overdue reminders repeat every this many days. */
const OVERDUE_CYCLE = 7;
/** Automatic renewals made in one run for one contract, at most (a register Off for years, or a very short term). */
const MAX_RENEWALS = 1000;
const LOCK = `SELECT pg_try_advisory_xact_lock(hashtext('kainow.contracts-daily')) AS ok`;
export const HANDLER_GAP_LINK = '#/contract-admin';
export const handlerGapText = (category: string) => `Contracts in ${category} have no active handler.`;

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

interface ContractRow {
  id: string;
  number: number;
  title: string;
  categoryId: string;
  ownerId: string;
  picId: string;
  termKind: string;
  endOn: string | null;
  renewal: string | null;
  noticeDays: number | null;
  status: string;
  termNo: number;
}

const CONTRACT_COLUMNS = `id, number, title, category_id AS "categoryId", owner_id AS "ownerId", pic_id AS "picId", term_kind AS "termKind",
  end_on::text AS "endOn", renewal, notice_days AS "noticeDays", status, term_no AS "termNo"`;

/** One run's state: who has been told what, and the people each contract can be shown to. */
class Run {
  readonly byUser = new Map<string, ContractNotice[]>();
  written = 0;
  private readonly viewers = new Map<string, Viewer>();
  private readonly obligationPics = new Map<string, string[]>();
  private readonly holders = new Map<string, string[]>();

  constructor(
    readonly c: PoolClient,
    readonly settings: ContractSettings,
    readonly now: Date,
    readonly today: string,
  ) {}

  async handlers(categoryId: string): Promise<string[]> {
    let h = this.holders.get(categoryId);
    if (!h) {
      h = await handleHolders(this.c, categoryId);
      this.holders.set(categoryId, h);
    }
    return h;
  }

  /** Whether this person may see the contract now (disabled, invited and outside accounts never may). */
  private async canSee(userId: string, k: ContractRow): Promise<boolean> {
    let v = this.viewers.get(userId);
    if (!v) {
      v = await loadViewer(this.c, userId);
      this.viewers.set(userId, v);
    }
    let pics = this.obligationPics.get(k.id);
    if (!pics) {
      pics = (await this.c.query<{ picId: string }>(`SELECT DISTINCT pic_id AS "picId" FROM contract_obligations WHERE contract_id = $1`, [k.id])).rows.map((r) => r.picId);
      this.obligationPics.set(k.id, pics);
    }
    return visibilityFor(v, { categoryId: k.categoryId, ownerId: k.ownerId, picId: k.picId, obligationPicIds: pics }) !== null;
  }

  /** A bell notice to each of these people who may see the contract, once each; returns who was told. */
  async tell(people: string[], k: ContractRow, n: Omit<ContractNotice, 'userId' | 'contractId'>): Promise<string[]> {
    const told: string[] = [];
    for (const userId of [...new Set(people)]) {
      if (!(await this.canSee(userId, k))) continue;
      const notice: ContractNotice = { ...n, userId, contractId: k.id };
      await writeContractNotice(this.c, notice, this.now);
      this.written += 1;
      const list = this.byUser.get(userId) ?? [];
      list.push(notice);
      this.byUser.set(userId, list);
      told.push(userId);
    }
    return told;
  }

  /**
   * An advance reminder `daysLeft` days before its date, with reminder days `thresholds`: the smallest threshold not
   * below `daysLeft` is the one due now. It goes when it is at most 7 days late, else it is recorded as skipped; any
   * larger threshold not yet recorded is recorded as skipped (no backlog). True when it goes now.
   */
  async advance(thresholds: number[], daysLeft: number, key: (n: number) => string): Promise<boolean> {
    if (daysLeft < 1) return false;
    const due = [...thresholds].sort((a, b) => a - b).filter((n) => n >= daysLeft);
    if (due.length === 0) return false;
    const [n, ...larger] = due;
    for (const m of larger) await fireOnce(this.c, key(m), false, this.now);
    const late = n - daysLeft;
    if (late > LATE_DAYS) {
      await fireOnce(this.c, key(n), false, this.now);
      return false;
    }
    return fireOnce(this.c, key(n), true, this.now);
  }
}

/** 1. A fixed-period contract past its end date: a new term when it renews automatically, otherwise Expired. */
async function statusChanges(run: Run): Promise<void> {
  const { c, now, today } = run;
  const due = (
    await c.query<ContractRow>(
      `SELECT ${CONTRACT_COLUMNS} FROM contracts
        WHERE term_kind = 'fixed' AND status IN ('active', 'pending_conditions') AND end_on < $1 ORDER BY number FOR UPDATE`,
      [today],
    )
  ).rows;
  for (const k of due) {
    const endOn = k.endOn as string;
    if (k.renewal === 'auto') {
      // The open Kainow-made Renewal decision of the term that ended is replaced by the next term's.
      const cancelled = (
        await c.query<{ id: string }>(
          `UPDATE contract_obligations SET status = 'cancelled', reason = $2, closed_by = NULL, closed_at = $3
            WHERE contract_id = $1 AND status = 'open' AND auto RETURNING id`,
          [k.id, 'Replaced by the automatic renewal', now],
        )
      ).rows;
      for (const o of cancelled) {
        await writeContractEvent(c, now, { contractId: k.id, obligationId: o.id, kind: 'obligation_cancelled', actorId: null, reason: 'Replaced by the automatic renewal' });
      }
      let start = (await currentTermStart(c, k.id)) as string;
      let end = endOn;
      let termNo = k.termNo;
      for (let i = 0; end < today && i < MAX_RENEWALS; i++) {
        const nextStart = addDays(end, 1);
        const nextEnd = renewedEnd(start, end);
        termNo += 1;
        await c.query(
          `INSERT INTO contract_terms (id, contract_id, term_no, start_on, end_on, value_amount, value_currency, document_ref, kind, actor_id, at)
           SELECT $1, id, $2, $3, $4, value_amount, value_currency, document_ref, 'automatic', NULL, $5 FROM contracts WHERE id = $6`,
          [uuidv7(now.getTime()), termNo, nextStart, nextEnd, now, k.id],
        );
        await writeContractEvent(c, now, {
          contractId: k.id,
          kind: 'renewed_automatically',
          actorId: null,
          detail: { termNo, previous: { startOn: start, endOn: end }, next: { startOn: nextStart, endOn: nextEnd } },
        });
        start = nextStart;
        end = nextEnd;
      }
      await c.query(`UPDATE contracts SET end_on = $2, term_no = $3, updated_at = $4 WHERE id = $1`, [k.id, end, termNo, now]);
      await makeRenewalDecision(c, now, { ...k, endOn: end }, termNo);
      continue;
    }
    await c.query(`UPDATE contracts SET status = 'expired', updated_at = $2 WHERE id = $1`, [k.id, now]);
    await writeContractEvent(c, now, { contractId: k.id, kind: 'expired', actorId: null, detail: { previous: k.status, next: 'expired', endOn } });
    if (await fireOnce(c, `c:${k.id}:expired:${k.termNo}`, true, now)) {
      await run.tell([k.ownerId, k.picId, ...(await run.handlers(k.categoryId))], k, {
        kind: 'contract_reminder',
        urgent: false,
        summary: `${contractNo(k.number)} ${k.title}: ended on ${dayWords(endOn)}, now Expired`,
        obligationId: null,
      });
    }
  }
}

/** 2 and 3. Open obligations of contracts still followed up: coming due, and overdue. */
async function obligations(run: Run, contracts: Map<string, ContractRow>): Promise<void> {
  const { c, settings, today } = run;
  const open = (
    await c.query<{ id: string; contractId: string; title: string; dueOn: string; picId: string }>(
      `SELECT o.id, o.contract_id AS "contractId", o.title, o.due_on::text AS "dueOn", o.pic_id AS "picId"
         FROM contract_obligations o JOIN contracts k ON k.id = o.contract_id
        WHERE o.status = 'open' AND k.status = ANY($1::text[]) ORDER BY k.number, o.due_on, o.id`,
      [[...OPEN_FOR_REMINDERS]],
    )
  ).rows;
  for (const ob of open) {
    const k = contracts.get(ob.contractId);
    if (!k) continue;
    const head = `${contractNo(k.number)} ${k.title}: ${ob.title}`;
    const left = daysBetween(today, ob.dueOn);
    if (left >= 1) {
      if (await run.advance(settings.obligationDays, left, (n) => `ob:${ob.id}:due:${n}`)) {
        await run.tell([ob.picId, k.ownerId], k, {
          kind: 'contract_reminder',
          urgent: false,
          summary: `${head} due in ${days(left)} (${dayWords(ob.dueOn)})`,
          obligationId: ob.id,
        });
      }
      continue;
    }
    const over = -left;
    if (over < 1) continue;
    const cycle = Math.floor((over - 1) / OVERDUE_CYCLE);
    const notice = { kind: 'contract_overdue' as const, urgent: true, summary: `${head} overdue by ${days(over)} (due ${dayWords(ob.dueOn)})`, obligationId: ob.id };
    let told: string[] = [];
    if (await fireOnce(c, `ob:${ob.id}:overdue:${cycle}`, true, run.now)) told = await run.tell([ob.picId, k.ownerId], k, notice);
    if (over >= settings.overdueHandlerDays && (await fireOnce(c, `ob:${ob.id}:overdue:${cycle}:h`, true, run.now))) {
      // A handler who is also the PIC or owner is told once.
      await run.tell((await run.handlers(k.categoryId)).filter((h) => !told.includes(h)), k, notice);
    }
  }
}

/** 4. A fixed-period contract's notice deadline, and its end: expiry, or an automatic renewal coming. */
async function contractDates(run: Run, contracts: Map<string, ContractRow>): Promise<void> {
  const { settings, today } = run;
  for (const k of contracts.values()) {
    if (k.termKind !== 'fixed' || k.endOn === null || (k.status !== 'active' && k.status !== 'pending_conditions')) continue;
    const head = `${contractNo(k.number)} ${k.title}`;
    const deadline = noticeDeadline(k.endOn, k.noticeDays);
    if (deadline !== null) {
      const left = daysBetween(today, deadline);
      if (await run.advance(settings.noticeDays, left, (n) => `c:${k.id}:notice:${k.termNo}:${n}`)) {
        await run.tell([k.ownerId, k.picId, ...(await run.handlers(k.categoryId))], k, {
          kind: 'contract_reminder',
          urgent: false,
          summary: `${head}: notice deadline in ${days(left)} (${dayWords(deadline)})`,
          obligationId: null,
        });
      }
    }
    const left = daysBetween(today, k.endOn);
    if (k.renewal === 'auto') {
      if (await run.advance(settings.noticeDays, left, (n) => `c:${k.id}:autorenew:${k.termNo}:${n}`)) {
        await run.tell([k.ownerId, k.picId], k, {
          kind: 'contract_reminder',
          urgent: false,
          summary: `${head}: renews automatically in ${days(left)} (${dayWords(k.endOn)})`,
          obligationId: null,
        });
      }
    } else if (await run.advance(settings.noticeDays, left, (n) => `c:${k.id}:expiry:${k.termNo}:${n}`)) {
      await run.tell([k.ownerId, k.picId, ...(await run.handlers(k.categoryId))], k, {
        kind: 'contract_reminder',
        urgent: false,
        summary: `${head}: ends in ${days(left)} (${dayWords(k.endOn)})`,
        obligationId: null,
      });
    }
  }
}

/** 5. A category with contracts still followed up and no active handler: the Administrators are told once per episode. */
async function handlerGaps(run: Run): Promise<void> {
  const { c, now } = run;
  const followed = (
    await c.query<{ id: string; name: string }>(
      `SELECT k.id, k.name FROM contract_categories k
        WHERE EXISTS (SELECT 1 FROM contracts c WHERE c.category_id = k.id AND c.status = ANY($1::text[])) ORDER BY k.name, k.id`,
      [[...OPEN_FOR_REMINDERS]],
    )
  ).rows;
  for (const cat of followed) {
    if ((await run.handlers(cat.id)).length > 0) continue;
    const opened = await c.query(
      `INSERT INTO contract_handler_gaps (id, category_id, opened_at) VALUES ($1, $2, $3) ON CONFLICT (category_id) WHERE closed_at IS NULL DO NOTHING`,
      [uuidv7(now.getTime()), cat.id, now],
    );
    if (opened.rowCount === 1) await notifyAdmins(c, { kind: 'contract_handler_gap', summary: handlerGapText(cat.name), link: HANDLER_GAP_LINK, now, urgent: true });
  }
  // An episode ends when the category has a handler again.
  const open = (await c.query<{ id: string; categoryId: string }>(`SELECT id, category_id AS "categoryId" FROM contract_handler_gaps WHERE closed_at IS NULL`)).rows;
  for (const g of open) {
    if ((await run.handlers(g.categoryId)).length > 0) await c.query(`UPDATE contract_handler_gaps SET closed_at = $2 WHERE id = $1`, [g.id, now]);
  }
}

/**
 * The daily run. Returns the bell notices written and the emails queued; nothing (zeros) while the register is Off or
 * while another run holds the lock. Any failure rolls the whole run back; the next day's run catches up.
 */
export async function runContractsDaily(deps: ContractsDailyDeps, now: Date): Promise<{ notices: number; emails: number }> {
  const c = await deps.pool.connect();
  try {
    await c.query('BEGIN');
    const locked = (await c.query<{ ok: boolean }>(LOCK)).rows[0]?.ok === true;
    const settings = locked ? await loadContractSettings(c) : null;
    if (!settings?.enabled) {
      await c.query('COMMIT');
      return { notices: 0, emails: 0 };
    }
    const run = new Run(c, settings, now, todayUtc8(now));
    await statusChanges(run);
    const contracts = new Map(
      (await c.query<ContractRow>(`SELECT ${CONTRACT_COLUMNS} FROM contracts WHERE status = ANY($1::text[]) ORDER BY number`, [[...OPEN_FOR_REMINDERS]])).rows.map((k) => [k.id, k]),
    );
    await obligations(run, contracts);
    await contractDates(run, contracts);
    await handlerGaps(run);
    const emails = await sendContractEmails(c, run.byUser, deps.appUrl, now);
    await c.query('COMMIT');
    return { notices: run.written, emails };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}
