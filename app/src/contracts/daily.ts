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
 * Each contract (its status change and notices) runs under its own savepoint, so one broken contract is skipped and
 * reported to the Administrators without stopping the rest. Each reminder has a key in `contract_notice_keys` and goes
 * at most once, on the first run on or after its day. Every key holds the date it counts to (due date, notice deadline
 * or end date), so a date moved by an edit starts its reminders afresh. One more than 7 days late is skipped, and one with nobody left
 * to tell is not sent (both recorded as not sent); overdue and expired notices always go. Days are calendar
 * days. The wording carries only the number, title, obligation title and dates (never value, amount, counterparty,
 * notes or document reference).
 */
import type { Pool, PoolClient } from 'pg';
import { uuidv7 } from '../common/uuid7';
import { notifyAdmins } from '../ops/notify';
import { todayUtc8 } from '../projects/membership';
import { dayWords } from '../series/rules';
import { type Viewer, loadViewer, visibilityFor } from './access';
import { currentTermStart, makeRenewalDecision, writeContractEvent } from './events';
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
/** Numbers only: never a title or anything else from the contract. */
export const dailyFailedText = (numbers: number[]) => `Some contracts could not be checked today: ${numbers.map(contractNo).join(', ')}`;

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

/** The notices of one contract, kept apart until its savepoint is released (rolled back with it on a failure). */
type Pending = ContractNotice[];

/** One run's state: who has been told what, and the people each contract can be shown to. */
class Run {
  readonly byUser = new Map<string, ContractNotice[]>();
  written = 0;
  private readonly viewers = new Map<string, Viewer>();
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

  /** The people (once each) who may see the contract now; disabled, invited and outside accounts never may. */
  private async visible(people: string[], k: ContractRow): Promise<string[]> {
    const pics = (await this.c.query<{ picId: string }>(`SELECT DISTINCT pic_id AS "picId" FROM contract_obligations WHERE contract_id = $1`, [k.id])).rows.map((r) => r.picId);
    const out: string[] = [];
    for (const userId of [...new Set(people)]) {
      let v = this.viewers.get(userId);
      if (!v) {
        v = await loadViewer(this.c, userId);
        this.viewers.set(userId, v);
      }
      if (visibilityFor(v, { categoryId: k.categoryId, ownerId: k.ownerId, picId: k.picId, obligationPicIds: pics }) !== null) out.push(userId);
    }
    return out;
  }

  /**
   * A reminder under its key: a bell notice to each of these people who may see the contract, once per key. When none
   * of them may, the key is recorded as not sent (nobody was told). Returns who was told now.
   */
  async send(key: string, people: string[], k: ContractRow, n: Omit<ContractNotice, 'userId' | 'contractId'>, pending: Pending): Promise<string[]> {
    const to = await this.visible(people, k);
    if (!(await fireOnce(this.c, key, to.length > 0, this.now))) return [];
    for (const userId of to) {
      const notice: ContractNotice = { ...n, userId, contractId: k.id };
      await writeContractNotice(this.c, notice, this.now);
      pending.push(notice);
    }
    return to;
  }

  /** Counts one contract's notices into the run, once its savepoint is released. */
  keep(pending: Pending): void {
    for (const notice of pending) {
      const list = this.byUser.get(notice.userId) ?? [];
      list.push(notice);
      this.byUser.set(notice.userId, list);
      this.written += 1;
    }
  }

  /**
   * An advance reminder `daysLeft` days before its date, with reminder days `thresholds`: the smallest threshold not
   * below `daysLeft` is the one due now. Any larger threshold not yet recorded is recorded as skipped (no backlog); the
   * one due now is recorded as skipped too when it is more than 7 days late. Returns the threshold to send now, if any.
   */
  async advance(thresholds: number[], daysLeft: number, key: (n: number) => string): Promise<number | null> {
    if (daysLeft < 1) return null;
    const due = [...thresholds].sort((a, b) => a - b).filter((n) => n >= daysLeft);
    if (due.length === 0) return null;
    const [n, ...larger] = due;
    for (const m of larger) await fireOnce(this.c, key(m), false, this.now);
    if (n - daysLeft > LATE_DAYS) {
      await fireOnce(this.c, key(n), false, this.now);
      return null;
    }
    return n;
  }
}

/** Cancels the contract's open Kainow-made Renewal decision, with a reason and no actor (the daily job). */
async function cancelRenewalDecision(run: Run, k: ContractRow, reason: string): Promise<void> {
  const cancelled = (
    await run.c.query<{ id: string }>(
      `UPDATE contract_obligations SET status = 'cancelled', reason = $2, closed_by = NULL, closed_at = $3
        WHERE contract_id = $1 AND status = 'open' AND auto RETURNING id`,
      [k.id, reason, run.now],
    )
  ).rows;
  for (const o of cancelled) await writeContractEvent(run.c, run.now, { contractId: k.id, obligationId: o.id, kind: 'obligation_cancelled', actorId: null, reason });
}

/**
 * 1. A fixed-period contract past its end date: a new term when it renews automatically, otherwise Expired. Returns the
 * contract as it now stands.
 */
async function statusChange(run: Run, k: ContractRow, pending: Pending): Promise<ContractRow> {
  const { c, now, today } = run;
  if (k.termKind !== 'fixed' || k.endOn === null || k.endOn >= today || (k.status !== 'active' && k.status !== 'pending_conditions')) return k;
  const endOn = k.endOn;
  if (k.renewal === 'auto') {
    // The open Kainow-made Renewal decision of the term that ended is replaced by the next term's.
    await cancelRenewalDecision(run, k, 'Replaced by the automatic renewal');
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
    return { ...k, endOn: end, termNo };
  }
  await c.query(`UPDATE contracts SET status = 'expired', updated_at = $2 WHERE id = $1`, [k.id, now]);
  await writeContractEvent(c, now, { contractId: k.id, kind: 'expired', actorId: null, detail: { previous: k.status, next: 'expired', endOn } });
  // As at termination: the Renewal decision goes; the other obligations stay owed.
  await cancelRenewalDecision(run, k, 'The contract expired');
  await run.send(`c:${k.id}:expired:${k.termNo}:${endOn}`, [k.ownerId, k.picId, ...(await run.handlers(k.categoryId))], k, {
    kind: 'contract_reminder',
    urgent: false,
    summary: `${contractNo(k.number)} ${k.title}: ended on ${dayWords(endOn)}, now Expired`,
    obligationId: null,
  }, pending);
  return { ...k, status: 'expired' };
}

/** 2 and 3. The contract's open obligations: coming due, and overdue. */
async function obligations(run: Run, k: ContractRow, pending: Pending): Promise<void> {
  const { c, settings, today } = run;
  const open = (
    await c.query<{ id: string; title: string; dueOn: string; picId: string }>(
      `SELECT id, title, due_on::text AS "dueOn", pic_id AS "picId" FROM contract_obligations WHERE contract_id = $1 AND status = 'open' ORDER BY due_on, id`,
      [k.id],
    )
  ).rows;
  for (const ob of open) {
    const head = `${contractNo(k.number)} ${k.title}: ${ob.title}`;
    const left = daysBetween(today, ob.dueOn);
    if (left >= 1) {
      const n = await run.advance(settings.obligationDays, left, (m) => `ob:${ob.id}:due:${ob.dueOn}:${m}`);
      if (n !== null) {
        await run.send(`ob:${ob.id}:due:${ob.dueOn}:${n}`, [ob.picId, k.ownerId], k, {
          kind: 'contract_reminder',
          urgent: false,
          summary: `${head} due in ${days(left)} (${dayWords(ob.dueOn)})`,
          obligationId: ob.id,
        }, pending);
      }
      continue;
    }
    const over = -left;
    if (over < 1) continue;
    const notice = { kind: 'contract_overdue' as const, urgent: true, summary: `${head} overdue by ${days(over)} (due ${dayWords(ob.dueOn)})`, obligationId: ob.id };
    const told = await run.send(`ob:${ob.id}:overdue:${ob.dueOn}:${Math.floor((over - 1) / OVERDUE_CYCLE)}`, [ob.picId, k.ownerId], k, notice, pending);
    // Handlers: from the C137th day overdue, then every 7 days, on their own cycle.
    if (over >= settings.overdueHandlerDays) {
      const cycle = Math.floor((over - settings.overdueHandlerDays) / OVERDUE_CYCLE);
      // A handler who is also the PIC or owner and was told just now is not told twice.
      const handlers = (await run.handlers(k.categoryId)).filter((h) => !told.includes(h));
      await run.send(`ob:${ob.id}:overdue:${ob.dueOn}:${cycle}:h`, handlers, k, notice, pending);
    }
  }
}

/** 4. A fixed-period contract's notice deadline, and its end: expiry, or an automatic renewal coming. */
async function contractDates(run: Run, k: ContractRow, pending: Pending): Promise<void> {
  const { settings, today } = run;
  if (k.termKind !== 'fixed' || k.endOn === null || (k.status !== 'active' && k.status !== 'pending_conditions')) return;
  const head = `${contractNo(k.number)} ${k.title}`;
  const deadline = noticeDeadline(k.endOn, k.noticeDays);
  if (deadline !== null) {
    const left = daysBetween(today, deadline);
    const n = await run.advance(settings.noticeDays, left, (m) => `c:${k.id}:notice:${k.termNo}:${deadline}:${m}`);
    if (n !== null) {
      await run.send(`c:${k.id}:notice:${k.termNo}:${deadline}:${n}`, [k.ownerId, k.picId, ...(await run.handlers(k.categoryId))], k, {
        kind: 'contract_reminder',
        urgent: false,
        summary: `${head}: notice deadline in ${days(left)} (${dayWords(deadline)})`,
        obligationId: null,
      }, pending);
    }
  }
  const left = daysBetween(today, k.endOn);
  const auto = k.renewal === 'auto';
  const what = auto ? 'autorenew' : 'expiry';
  const n = await run.advance(settings.noticeDays, left, (m) => `c:${k.id}:${what}:${k.termNo}:${k.endOn}:${m}`);
  if (n === null) return;
  await run.send(`c:${k.id}:${what}:${k.termNo}:${k.endOn}:${n}`, auto ? [k.ownerId, k.picId] : [k.ownerId, k.picId, ...(await run.handlers(k.categoryId))], k, {
    kind: 'contract_reminder',
    urgent: false,
    summary: auto ? `${head}: renews automatically in ${days(left)} (${dayWords(k.endOn)})` : `${head}: ends in ${days(left)} (${dayWords(k.endOn)})`,
    obligationId: null,
  }, pending);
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

/** One contract: its status change and its notices. */
async function oneContract(run: Run, id: string, pending: Pending): Promise<void> {
  const row = (await run.c.query<ContractRow>(`SELECT ${CONTRACT_COLUMNS} FROM contracts WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!row || !(OPEN_FOR_REMINDERS as readonly string[]).includes(row.status)) return;
  const k = await statusChange(run, row, pending);
  await obligations(run, k, pending);
  await contractDates(run, k, pending);
}

/**
 * The daily run. Returns the bell notices written and the emails queued; nothing (zeros) while the register is Off or
 * while another run holds the lock. Each contract is checked under its own savepoint: one that fails is rolled back
 * and skipped (the next run tries it again), and the Administrators are told which, by number only.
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
    const contracts = (
      await c.query<{ id: string; number: number }>(`SELECT id, number FROM contracts WHERE status = ANY($1::text[]) ORDER BY number`, [[...OPEN_FOR_REMINDERS]])
    ).rows;
    const failed: number[] = [];
    for (const k of contracts) {
      const pending: Pending = [];
      await c.query('SAVEPOINT contract_one');
      try {
        await oneContract(run, k.id, pending);
        await c.query('RELEASE SAVEPOINT contract_one');
        run.keep(pending);
      } catch {
        await c.query('ROLLBACK TO SAVEPOINT contract_one');
        failed.push(k.number);
      }
    }
    await handlerGaps(run);
    if (failed.length > 0) {
      await notifyAdmins(c, { kind: 'contract_daily_failed', summary: dailyFailedText(failed), link: null, now, urgent: true });
    }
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
