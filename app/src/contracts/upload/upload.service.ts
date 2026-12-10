/**
 * Uploading contracts from a spreadsheet (D185, design §4, §7, §8, §9): the template, the preview, the rows to fix,
 * saving, the person's recent uploads, and undoing one. Saving checks the file again inside its transaction and goes on
 * only when the result is the one previewed. Contracts are written by the steps the form and the daily job use
 * (`steps.ts`). Nothing here sends a notice.
 */
import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../../auth/tokens';
import { readReason } from '../../common/reason';
import { uuidv7 } from '../../common/uuid7';
import { PG_POOL } from '../../db/database.module';
import type { RawRow } from '../../imports/parse';
import { readSheets } from '../../imports/sheets';
import { todayUtc8 } from '../../projects/membership';
import { loadResourceSettings } from '../../resources/settings.service';
import { loadViewer } from '../access';
import { isUuid } from '../admin.service';
import { HANDLER_ONLY, NOT_FOUND } from '../contracts.service';
import { type ContractFields, type ObligationFields, refuseUnsaveable } from '../fields';
import { contractNo, pastEnd } from '../rules';
import { requireRegisterOn } from '../settings';
import { contractFailure, expireContract, insertContract, insertObligations, renewUpToToday, signContract, withdrawContracts } from '../steps';
import { type CheckContext, type CheckedContract, type CheckResult, checkUpload, key, sameKey } from './check';
import { CONTRACTS_SHEET, OBLIGATIONS_SHEET, OTHER_SHEETS } from './columns';
import { buildFixFile, buildUploadTemplate, type FixRow, type UploadLists } from './workbook';

const CHANGED = 'Something changed since you checked this file. Check it again.';
const STRAYS = 'Some obligations name no contract in the file. Fix or remove them first.';
const NONE_READY = 'No contracts are ready to save. Fix the rows listed and try again.';
const TOO_LATE = 'An upload can be undone for 7 days.';
const ALREADY_UNDONE = 'This upload has already been undone.';
/** How long an upload can be undone, and is listed. */
const UNDO_MS = 7 * 86_400_000;
/** What a person does about a contract that leaves it as it was. */
const NO_CHANGE = ['link_requested', 'link_declined'];
/** The most `contract_uploads.file_name` takes. */
const MAX_FILE_NAME = 300;

type Db = Pool | PoolClient;
type Named = { id: string; name: string };
export type UploadedWorkbook = { originalname: string; buffer: Buffer };

export type PreviewRow = Omit<CheckedContract, 'fields' | 'obligations'> & { obligations: number };

export interface UploadPreview {
  /** Sent back when saving: it stands for the result the person saw. */
  checkId: string;
  contracts: PreviewRow[];
  strays: CheckResult['strays'];
  /** Headings Kainow doesn't know, and sheets it doesn't read. */
  notUsed: string[];
  notUsedSheets: string[];
  /** Obligations, overdue ones and statuses are those of the ready contracts. */
  counts: { ready: number; needsFixing: number; obligations: number; overdue: number; byStatus: Record<string, number> };
}

export interface UploadSaved {
  uploadId: string;
  contracts: number;
  obligations: number;
  first: string;
  last: string;
}

export interface RecentUpload {
  id: string;
  fileName: string;
  at: Date;
  contracts: number;
  undoneAt: Date | null;
  /** From this moment on it can't be undone. */
  undoUntil: Date;
}

interface Sheets {
  contracts: RawRow[];
  obligations: RawRow[];
  notUsed: string[];
  notUsedSheets: string[];
}

/** The same text for the same value, whatever order its properties were set in. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );
}
const checkIdOf = (result: CheckResult): string => createHash('sha256').update(canonicalJson(result)).digest('hex');

const isReady = (k: CheckedContract): boolean => k.result !== 'needs_fixing';
const obligationsOf = (contracts: CheckedContract[]) => contracts.flatMap((k) => k.obligations);

/** The contracts to save. Refuses a result that isn't the one previewed, or that can't be saved. */
function readyToSave(result: CheckResult, check: unknown): CheckedContract[] {
  if (check !== checkIdOf(result)) throw new ConflictException(CHANGED);
  if (result.strays.length > 0) throw new BadRequestException(STRAYS);
  const ready = result.contracts.filter(isReady);
  if (ready.length === 0) throw new BadRequestException(NONE_READY);
  return ready;
}

/**
 * The file's name as kept: without folders, control characters or halves of a character, and cut between characters.
 * Browsers send it in UTF-8, which arrives here read as Latin-1.
 */
export function uploadFileName(raw: string): string {
  let name = raw;
  if ([...raw].every((ch) => ch <= '\u00ff')) {
    try {
      name = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(raw, 'latin1'));
    } catch {
      // Not UTF-8, so it is the name as it is.
    }
  }
  name = (name.split(/[\\/]/).pop() ?? '').replace(/[\p{Cc}\p{Cs}]/gu, '').trim();
  return [...name].slice(0, MAX_FILE_NAME).join('') || 'contracts.xlsx';
}

@Injectable()
export class ContractUploadService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** Settles when the last save in line has ended, well or not. */
  private lastSave: Promise<unknown> = Promise.resolve();

  /** Runs one save at a time in this process, first come first served, so those waiting hold no database connection. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.lastSave.then(work);
    this.lastSave = mine.catch(() => undefined);
    return mine;
  }

  /** The categories this person handles; 404 while the register is Off or for an external partner, 403 without any. */
  private async handled(db: Db, user: AuthUser): Promise<string[]> {
    await requireRegisterOn(db);
    const viewer = await loadViewer(db, user.id);
    if (!viewer.active || viewer.outside) throw new NotFoundException(NOT_FOUND);
    const ids = [...viewer.levels].filter(([, level]) => level === 'handle').map(([id]) => id);
    if (ids.length === 0) throw new ForbiddenException(HANDLER_ONLY);
    return ids;
  }

  private async activeCategories(db: Db, ids: string[], lock = false): Promise<Named[]> {
    return (await db.query<Named>(
      `SELECT id, name FROM contract_categories WHERE id = ANY($1::uuid[]) AND status = 'active' ORDER BY lower(name), id${lock ? ' FOR SHARE' : ''}`,
      [ids],
    )).rows;
  }

  /** What a row can choose from. */
  private async choices(db: Db, handled: string[]) {
    const categories = await this.activeCategories(db, handled);
    const departments = (await db.query<Named>(`SELECT id, name FROM departments WHERE status = 'active' ORDER BY lower(name), id`)).rows;
    const { enabledCurrencies } = await loadResourceSettings(db);
    return { categories, departments, currencies: [...enabledCurrencies] as string[] };
  }

  private async lists(handled: string[]): Promise<UploadLists> {
    const { categories, departments, currencies } = await this.choices(this.pool, handled);
    return { categories: categories.map((c) => c.name), departments: departments.map((d) => d.name), currencies };
  }

  private async read(file: UploadedWorkbook | undefined): Promise<Sheets> {
    if (!file) throw new BadRequestException('Choose a file to upload.');
    const read = await readSheets(file, [CONTRACTS_SHEET, OBLIGATIONS_SHEET], OTHER_SHEETS);
    if ('error' in read) throw new BadRequestException(read.error);
    const contracts = read.sheets[CONTRACTS_SHEET.name];
    const obligations = read.sheets[OBLIGATIONS_SHEET.name];
    return {
      contracts: contracts.rows,
      obligations: obligations.rows,
      notUsed: [...new Set([...contracts.notUsed, ...obligations.notUsed])],
      notUsedSheets: read.notUsedSheets,
    };
  }

  /**
   * What the check knows of the register, in a fixed order, so the same data gives the same result. With `lockFor` (the
   * person saving), the categories and people in the file can't be retired, disabled or marked outside until the
   * transaction ends, as on the form; and that person's rights are read again once those rows are locked.
   */
  private async context(db: Db, handled: string[], sheets: Sheets, today: string, lockFor?: AuthUser): Promise<CheckContext> {
    const lock = lockFor !== undefined;
    const { categories: all, departments, currencies } = await this.choices(db, handled);
    const named = new Set(sheets.contracts.map((r) => key(r.cells.Category ?? '')));
    let categories = all.filter((c) => named.has(key(c.name)));
    // Read again under the lock: one may have been retired or renamed just before.
    if (lock) categories = await this.activeCategories(db, categories.map((c) => c.id), true);
    const byName = (list: Named[]) => new Map(list.map((x) => [key(x.name), x]));

    const cells = [...sheets.contracts.flatMap((r) => [r.cells['Owner email'], r.cells['PIC email']]), ...sheets.obligations.map((r) => r.cells['PIC email'])];
    // The database refuses a NUL even in a search, and no address has one.
    const emails = [...new Set(cells.map((e) => key(e ?? '')))].filter((e) => e !== '' && !e.includes('\u0000'));
    // Locked in the order `UsersService.disable` locks them (Administrators by id, then the person), so the two can't
    // deadlock. The person saving is among them, because the rows written refer to them.
    const people = (await db.query<Named & { email: string }>(
      `SELECT id, email, display_name AS name FROM users WHERE (email = ANY($1::text[]) OR id = $2) AND status = 'active' AND NOT outside
        ORDER BY role <> 'enterprise_administrator', id${lock ? ' FOR SHARE' : ''}`,
      [emails, lockFor?.id ?? null],
    )).rows;
    if (lockFor) {
      // A right may have gone during the wait. Its category is then one the person doesn't handle, as in any check.
      const still = await this.handled(db, lockFor);
      categories = categories.filter((c) => still.includes(c.id));
    }

    const references = (await db.query<{ reference: string }>(`SELECT reference FROM contracts WHERE reference IS NOT NULL AND status <> 'withdrawn'`)).rows;
    // Only of categories in the file that the person handles, because they are shown the number.
    const contracts = (await db.query<{ number: number; categoryId: string; title: string; counterparty: string; startOn: string }>(
      `SELECT number, category_id AS "categoryId", title, counterparty, start_on::text AS "startOn" FROM contracts
        WHERE category_id = ANY($1::uuid[]) AND status <> 'withdrawn' ORDER BY number`,
      [categories.map((c) => c.id)],
    )).rows;
    const existing = new Map<string, string>();
    for (const k of contracts) {
      const same = sameKey(k.categoryId, k.title, k.counterparty, k.startOn);
      if (!existing.has(same)) existing.set(same, contractNo(k.number));
    }
    return {
      today,
      categories: byName(categories),
      departments: byName(departments),
      currencies,
      people: new Map(people.map(({ id, name, email }) => [email, { id, name }])),
      takenReferences: new Set(references.map((r) => key(r.reference))),
      existing,
    };
  }

  async template(user: AuthUser): Promise<Buffer> {
    return buildUploadTemplate(await this.lists(await this.handled(this.pool, user)));
  }

  /** The person's rights, then the file, then its rows checked against the register as it is now. */
  private async check(user: AuthUser, file: UploadedWorkbook | undefined) {
    const handled = await this.handled(this.pool, user);
    const sheets = await this.read(file);
    const ctx = await this.context(this.pool, handled, sheets, todayUtc8(this.now()));
    return { handled, sheets, ctx, result: checkUpload(sheets.contracts, sheets.obligations, ctx) };
  }

  /** The rows as they would be saved; writes nothing. */
  async preview(user: AuthUser, file: UploadedWorkbook | undefined): Promise<UploadPreview> {
    const { sheets, result } = await this.check(user, file);
    const ready = result.contracts.filter(isReady);
    const byStatus: Record<string, number> = {};
    for (const { comesInAs } of ready) if (comesInAs !== null) byStatus[comesInAs] = (byStatus[comesInAs] ?? 0) + 1;
    return {
      checkId: checkIdOf(result),
      contracts: result.contracts.map(({ fields: _fields, obligations, ...k }) => ({ ...k, obligations: obligations.length })),
      strays: result.strays,
      notUsed: sheets.notUsed,
      notUsedSheets: sheets.notUsedSheets,
      counts: {
        ready: ready.length,
        needsFixing: result.contracts.length - ready.length,
        obligations: obligationsOf(ready).length,
        overdue: obligationsOf(ready).filter((o) => o.overdue).length,
        byStatus,
      },
    };
  }

  /** An .xlsx of the contracts that need fixing with all their obligations, and the obligations that name no contract. */
  async fixes(user: AuthUser, file: UploadedWorkbook | undefined): Promise<Buffer> {
    const { handled, sheets, ctx, result } = await this.check(user, file);
    const ready = result.contracts.filter(isReady);
    /** The other rows, numbered as in the new file. */
    const without = (rows: RawRow[], lines: number[]): RawRow[] => {
      const out = new Set(lines);
      return rows.filter((r) => !out.has(r.line)).map((r, i) => ({ line: i + 2, cells: r.cells }));
    };
    const contracts = without(sheets.contracts, ready.map((k) => k.line));
    const obligations = without(sheets.obligations, obligationsOf(ready).map((o) => o.line));
    // Checked again on their own, because reasons name rows: "also used on row 4" must be row 4 of the new file.
    const left = checkUpload(contracts, obligations, ctx);
    const ofObligation = new Map(left.strays.map((s) => [s.line, s.reason]));
    for (const k of left.contracts) {
      for (const { line } of k.obligations) {
        const start = `Obligations row ${line}: `;
        ofObligation.set(line, k.reasons.filter((r) => r.startsWith(start)).map((r) => r.slice(start.length)).join('\n'));
      }
    }
    const contractRows: FixRow[] = contracts.map((r, i) => ({ cells: r.cells, toFix: left.contracts[i].reasons.join('\n') }));
    const obligationRows: FixRow[] = obligations.map((r) => ({ cells: r.cells, toFix: ofObligation.get(r.line) ?? '' }));
    return buildFixFile(contractRows, obligationRows, await this.lists(handled));
  }

  /**
   * Saves the ready contracts in one transaction, one upload at a time. The file is read and first checked outside it, so
   * a slow or refused file never holds the lock. The check inside it decides, with the rights, people and register as
   * they are then.
   */
  async save(user: AuthUser, file: UploadedWorkbook | undefined, check: unknown): Promise<UploadSaved> {
    const { sheets, result } = await this.check(user, file);
    readyToSave(result, check);
    const fileName = uploadFileName((file as UploadedWorkbook).originalname);
    return this.inTurn(() => this.saveNow(user, sheets, fileName, check));
  }

  /** One transaction; what it logs of a failure holds no contract's text. */
  private async tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const out = await work(c);
      await c.query('COMMIT');
      return out;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw contractFailure(err);
    } finally {
      c.release();
    }
  }

  private saveNow(user: AuthUser, sheets: Sheets, fileName: string, check: unknown): Promise<UploadSaved> {
    return this.tx(async (c) => {
      // For the saves of other processes.
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('kainow.contract-upload'))`);
      // After any wait for the lock: dates are judged by the day the contracts are saved.
      const at = this.now();
      const ctx = await this.context(c, await this.handled(c, user), sheets, todayUtc8(at), user);
      const ready = readyToSave(checkUpload(sheets.contracts, sheets.obligations, ctx), check);
      return this.write(c, at, user.id, fileName, ready);
    });
  }

  private async write(c: PoolClient, at: Date, actorId: string, fileName: string, ready: CheckedContract[]): Promise<UploadSaved> {
    const uploadId = uuidv7(at.getTime());
    const contracts = ready.length;
    const obligations = obligationsOf(ready).length;
    await c.query(
      `INSERT INTO contract_uploads (id, file_name, contract_count, obligation_count, uploaded_by, uploaded_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [uploadId, fileName, contracts, obligations, actorId, at],
    );
    const numbers: number[] = [];
    for (const k of ready) numbers.push(await this.writeContract(c, at, actorId, uploadId, k));
    await c.query(
      `UPDATE contract_uploads
          SET last_event_seq = (SELECT max(e.seq) FROM contract_events e JOIN contracts k ON k.id = e.contract_id WHERE k.upload_id = $1)
        WHERE id = $1`,
      [uploadId],
    );
    // Counts and ids only: never a title, name, value or the file's name.
    const detail = { uploadId, contracts, obligations };
    await writeAudit(c, { at, action: 'contracts.uploaded', actorUserId: actorId, subjectType: 'contract_upload', subjectId: uploadId, detail });
    return { ...detail, first: contractNo(numbers[0]), last: contractNo(numbers[numbers.length - 1]) };
  }

  /** One contract as by hand: created, its obligations added, then marked signed; and settled when its end is past (design §6.4). */
  private async writeContract(c: PoolClient, at: Date, actorId: string, uploadId: string, k: CheckedContract): Promise<number> {
    // A ready contract has its fields, and so have its obligations.
    const f = k.fields as ContractFields;
    const { id, number } = await insertContract(c, at, actorId, f, { uploadId }).catch((err: unknown) => {
      // Its Reference was taken since the check, by the form.
      throw err instanceof ConflictException ? new ConflictException(CHANGED) : err;
    });
    await insertObligations(c, at, actorId, id, k.obligations.map((o) => o.fields as ObligationFields));
    if (!k.signed) return number;

    const row = { ...f, id };
    const status = await signContract(c, at, actorId, row, f.signedOn, { currentTermStart: k.currentTermStart ?? undefined, settlePast: true });
    const today = todayUtc8(at);
    const past = pastEnd(f, today);
    if (past === 'expires') await expireContract(c, at, { id, status, endOn: f.endOn as string });
    if (past === 'renews') {
      const { termNo } = (await c.query<{ termNo: number }>(`SELECT term_no AS "termNo" FROM contracts WHERE id = $1`, [id])).rows[0];
      await renewUpToToday(c, at, today, { ...row, termNo });
    }
    return number;
  }

  /** The person's own uploads that can be undone or were, newest first. Only here is a file's name shown. */
  async recent(user: AuthUser): Promise<RecentUpload[]> {
    await this.handled(this.pool, user);
    const { rows } = await this.pool.query<Omit<RecentUpload, 'undoUntil'>>(
      `SELECT id, file_name AS "fileName", uploaded_at AS at, contract_count AS contracts, undone_at AS "undoneAt"
         FROM contract_uploads WHERE uploaded_by = $1 AND uploaded_at > $2 ORDER BY uploaded_at DESC, id DESC`,
      [user.id, new Date(this.now().getTime() - UNDO_MS)],
    );
    return rows.map((u) => ({ ...u, undoUntil: new Date(u.at.getTime() + UNDO_MS) }));
  }

  /**
   * Withdraws every contract of the person's own upload, or none (design §9): for 7 days, while they handle every category
   * its contracts are in, and only if no person has changed one since. Anyone else's upload doesn't exist (404).
   */
  async undo(user: AuthUser, id: string, givenReason: unknown): Promise<{ withdrawn: number }> {
    if (!isUuid(id)) {
      await this.handled(this.pool, user);
      throw new NotFoundException(NOT_FOUND);
    }
    return this.tx(async (c) => {
      // The person first, as when an account is disabled; then the contracts by number, as the daily job locks them. With
      // these held, nothing written below waits for another transaction. What decides is read after them.
      await c.query(`SELECT id FROM users WHERE id = $1 FOR SHARE`, [user.id]);
      const upload = (await c.query<{ id: string; uploadedAt: Date; undoneAt: Date | null; lastEventSeq: string }>(
        `SELECT id, uploaded_at AS "uploadedAt", undone_at AS "undoneAt", last_event_seq AS "lastEventSeq"
           FROM contract_uploads WHERE id = $1 AND uploaded_by = $2 FOR UPDATE`,
        [id, user.id],
      )).rows[0];
      const contracts = upload
        ? (await c.query<{ id: string; number: number; status: string; categoryId: string; draftEdited: boolean }>(
            `SELECT id, number, status, category_id AS "categoryId", status = 'draft' AND updated_at <> created_at AS "draftEdited"
               FROM contracts WHERE upload_id = $1 ORDER BY number FOR UPDATE`,
            [id],
          )).rows
        : [];
      const handled = new Set(await this.handled(c, user));
      if (!upload) throw new NotFoundException(NOT_FOUND);
      if (!contracts.every((k) => handled.has(k.categoryId))) throw new ForbiddenException(HANDLER_ONLY);
      const at = this.now();
      if (upload.undoneAt !== null) throw new ConflictException(ALREADY_UNDONE);
      if (at.getTime() - upload.uploadedAt.getTime() >= UNDO_MS) throw new ConflictException(TOO_LATE);
      const reason = readReason(givenReason);
      refuseUnsaveable(reason, 'Reason');

      const ids = contracts.map((k) => k.id);
      const byPerson = new Set(
        (await c.query<{ id: string }>(
          `SELECT DISTINCT contract_id AS id FROM contract_events
            WHERE contract_id = ANY($1::uuid[]) AND seq > $2 AND actor_id IS NOT NULL AND kind <> ALL($3::text[])`,
          [ids, upload.lastEventSeq, NO_CHANGE],
        )).rows.map((e) => e.id),
      );
      // An edit of a Draft isn't kept in its history. Only a person changes a Draft, so its own time of change tells.
      const changed = contracts.filter((k) => byPerson.has(k.id) || k.draftEdited);
      if (changed.length > 0) {
        throw new ConflictException(`These contracts have changed since the upload: ${changed.map((k) => contractNo(k.number)).join(', ')}. Nothing was undone.`);
      }

      await withdrawContracts(c, at, user.id, contracts, reason);
      await c.query(`UPDATE contract_uploads SET undone_by = $2, undone_at = $3, undo_reason = $4 WHERE id = $1`, [upload.id, user.id, at, reason]);
      // The id as stored: the one in the address may be in capitals.
      const detail = { uploadId: upload.id, contracts: contracts.length };
      await writeAudit(c, { at, action: 'contracts.upload_undone', actorUserId: user.id, subjectType: 'contract_upload', subjectId: upload.id, detail });
      return { withdrawn: contracts.length };
    });
  }
}
