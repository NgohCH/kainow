/**
 * The Enterprise Administrator's side of the contract register (C133-C137, D168): settings, categories, access groups,
 * their members and rights, and the history of every change. Every change needs a reason, and writes one
 * `contract_admin_events` row and one audit event in the same transaction.
 */
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { writeAudit } from '../audit/audit';
import { CLOCK, type AuthUser, type Clock } from '../auth/tokens';
import { readReason } from '../common/reason';
import { uuidv7 } from '../common/uuid7';
import { PG_POOL } from '../db/database.module';
import { refuseSecrets } from '../discussion/messages';
import { CONTRACT_DEFAULTS, type ContractSettings, loadContractSettings, requireRegisterOn, validateContractSettings } from './settings';

const REASON = 'Give a reason for the change (up to 1,000 characters).';
const SETTING_KEYS = ['enabled', 'obligationDays', 'noticeDays', 'expiringDays', 'overdueHandlerDays'] as const;
const SCOPES = ['category', 'financial', 'all'] as const;
const LEVELS = ['read', 'handle'] as const;
const CATEGORY_CLASH = 'A category with this name already exists.';
const GROUP_CLASH = 'A group with this name already exists.';

type Kind =
  | 'settings_changed' | 'category_created' | 'category_changed' | 'group_created' | 'group_changed'
  | 'member_added' | 'member_removed' | 'right_added' | 'right_removed';
type Subject = 'settings' | 'category' | 'group' | 'member' | 'right';

/** One strict UUID check for every id, in the path or the body. */
export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function readName(input: unknown, label: string): string {
  const text = typeof input === 'string' ? input.trim() : '';
  if (text === '' || text.length > 100) throw new BadRequestException(`Give a ${label} name (up to 100 characters).`);
  refuseSecrets(text);
  return text;
}

function readDescription(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  const text = typeof input === 'string' ? input.trim() : '';
  if (typeof input !== 'string' || text.length > 500) throw new BadRequestException('The description can be up to 500 characters.');
  if (text === '') return null;
  refuseSecrets(text);
  return text;
}

const isClash = (err: unknown) => (err as { code?: string }).code === '23505';

@Injectable()
export class ContractAdminService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** One transaction: the change, its admin event and its audit event succeed or fail together. */
  private async change<T>(
    user: AuthUser,
    reasonInput: unknown,
    work: (client: PoolClient, at: Date, reason: string) => Promise<T>,
    { needsOn = true }: { needsOn?: boolean } = {},
  ): Promise<T> {
    const at = this.now();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Off answers 404 before anything in the request is looked at.
      if (needsOn) await requireRegisterOn(client);
      const reason = readReason(reasonInput, 'a reason', { refusal: REASON });
      const out = await work(client, at, reason);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  private async record(
    client: PoolClient,
    user: AuthUser,
    at: Date,
    reason: string,
    e: { kind: Kind; subject: Subject; subjectId: string | null; previous?: unknown; next?: unknown; },
  ) {
    await client.query(
      `INSERT INTO contract_admin_events (id, kind, actor_id, at, reason, subject_type, subject_id, previous, next)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [uuidv7(at.getTime()), e.kind, user.id, at, reason, e.subject, e.subjectId, e.previous === undefined ? null : JSON.stringify(e.previous), e.next === undefined ? null : JSON.stringify(e.next)],
    );
  }

  // ---- Settings (work while Off) ----

  async getSettings() {
    const settings = await loadContractSettings(this.pool);
    const open = await this.pool.query(
      `SELECT (SELECT count(*) FROM contracts WHERE status IN ('pending_conditions', 'active', 'expired', 'terminated'))::int AS contracts,
              (SELECT count(*) FROM contract_obligations o JOIN contracts c ON c.id = o.contract_id
                WHERE o.status = 'open' AND c.status IN ('pending_conditions', 'active', 'expired', 'terminated'))::int AS obligations`,
    );
    return { settings, defaults: CONTRACT_DEFAULTS, openCounts: open.rows[0] as { contracts: number; obligations: number } };
  }

  async updateSettings(user: AuthUser, input: unknown, reasonInput: unknown): Promise<ContractSettings> {
    const src = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
    return this.change(
      user,
      reasonInput,
      async (client, at, reason) => {
        const previous = await loadContractSettings(client, true);
        const merged: Record<string, unknown> = { ...previous };
        for (const k of SETTING_KEYS) if (src[k] !== undefined) merged[k] = src[k];
        const check = validateContractSettings(merged);
        if (!check.ok) throw new BadRequestException(check.message);
        const value = check.value;
        const fields = SETTING_KEYS.filter((k) => !same(previous[k], value[k]));
        if (fields.length === 0) throw new BadRequestException('Nothing to change.');
        await client.query(
          `UPDATE contract_settings SET enabled = $1, obligation_days = $2, notice_days = $3, expiring_days = $4, overdue_handler_days = $5,
                  updated_by = $6, updated_at = $7 WHERE id`,
          [value.enabled, value.obligationDays, value.noticeDays, value.expiringDays, value.overdueHandlerDays, user.id, at],
        );
        await this.record(client, user, at, reason, { kind: 'settings_changed', subject: 'settings', subjectId: null, previous, next: value });
        await writeAudit(client, { at, action: 'contract_settings.changed', actorUserId: user.id, subjectType: 'contract_settings', subjectId: undefined, detail: { fields } });
        return value;
      },
      { needsOn: false },
    );
  }

  // ---- Reading the setup ----

  async overview() {
    await requireRegisterOn(this.pool);
    const categories = await this.pool.query(
      `SELECT id, name, description, financial, status FROM contract_categories ORDER BY status, lower(name), id`,
    );
    const groups = await this.pool.query(`SELECT id, name FROM contract_groups ORDER BY lower(name), id`);
    const members = await this.pool.query(
      `SELECT m.group_id AS "groupId", u.id AS "userId", u.display_name AS name, u.email, (u.status <> 'active') AS "accountDisabled"
         FROM contract_group_members m JOIN users u ON u.id = m.user_id
        WHERE m.removed_at IS NULL ORDER BY lower(u.display_name), u.id`,
    );
    const rights = await this.pool.query(
      `SELECT id, group_id AS "groupId", scope, category_id AS "categoryId", level FROM contract_group_rights
        WHERE removed_at IS NULL ORDER BY added_at, id`,
    );
    const history = await this.pool.query(
      `SELECT e.id, e.kind, e.at, e.reason, e.actor_id AS "actorId", u.display_name AS actor, e.subject_type AS "subjectType",
              e.subject_id AS "subjectId", e.previous, e.next
         FROM contract_admin_events e JOIN users u ON u.id = e.actor_id
        ORDER BY e.seq DESC LIMIT 200`,
    );
    return {
      categories: categories.rows,
      groups: groups.rows.map((g) => ({
        id: g.id,
        name: g.name,
        members: members.rows.filter((m) => m.groupId === g.id).map(({ groupId: _g, ...m }) => m),
        rights: rights.rows.filter((r) => r.groupId === g.id).map(({ groupId: _g, ...r }) => r),
      })),
      history: history.rows,
    };
  }

  // ---- Categories ----

  async createCategory(user: AuthUser, b: Record<string, unknown>) {
    return this.change(user, b.reason, async (client, at, reason) => {
      const name = readName(b.name, 'category');
      const description = readDescription(b.description);
      if (typeof b.financial !== 'boolean') throw new BadRequestException('Say whether the category is Financial.');
      const id = uuidv7(at.getTime());
      try {
        await client.query(
          `INSERT INTO contract_categories (id, name, description, financial, status, created_by, created_at) VALUES ($1, $2, $3, $4, 'active', $5, $6)`,
          [id, name, description, b.financial, user.id, at],
        );
      } catch (err) {
        if (isClash(err)) throw new ConflictException(CATEGORY_CLASH);
        throw err;
      }
      const next = { name, description, financial: b.financial, status: 'active' };
      await this.record(client, user, at, reason, { kind: 'category_created', subject: 'category', subjectId: id, next });
      await writeAudit(client, { at, action: 'contract_category.created', actorUserId: user.id, subjectType: 'contract_category', subjectId: id, detail: { categoryId: id } });
      return { id, ...next };
    });
  }

  async updateCategory(user: AuthUser, id: string, b: Record<string, unknown>) {
    return this.change(user, b.reason, async (client, at, reason) => {
      const cur = (await client.query(`SELECT name, description, financial, status FROM contract_categories WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw new NotFoundException();
      const next = { ...cur };
      if (b.name !== undefined) next.name = readName(b.name, 'category');
      if (b.description !== undefined) next.description = readDescription(b.description);
      if (b.financial !== undefined) {
        if (typeof b.financial !== 'boolean') throw new BadRequestException('Say whether the category is Financial.');
        next.financial = b.financial;
      }
      if (b.status !== undefined) {
        if (b.status !== 'active' && b.status !== 'retired') throw new BadRequestException('A category is either active or retired.');
        next.status = b.status;
      }
      const fields = Object.keys(next).filter((k) => !same(cur[k], next[k]));
      if (fields.length === 0) throw new BadRequestException('Nothing to change.');
      try {
        await client.query(`UPDATE contract_categories SET name = $2, description = $3, financial = $4, status = $5 WHERE id = $1`, [
          id, next.name, next.description, next.financial, next.status,
        ]);
      } catch (err) {
        if (isClash(err)) throw new ConflictException(CATEGORY_CLASH);
        throw err;
      }
      await this.record(client, user, at, reason, { kind: 'category_changed', subject: 'category', subjectId: id, previous: cur, next });
      await writeAudit(client, { at, action: 'contract_category.changed', actorUserId: user.id, subjectType: 'contract_category', subjectId: id, detail: { categoryId: id, fields } });
      return { id, ...next };
    });
  }

  // ---- Groups ----

  async createGroup(user: AuthUser, b: Record<string, unknown>) {
    return this.change(user, b.reason, async (client, at, reason) => {
      const name = readName(b.name, 'group');
      const id = uuidv7(at.getTime());
      try {
        await client.query(`INSERT INTO contract_groups (id, name, created_by, created_at) VALUES ($1, $2, $3, $4)`, [id, name, user.id, at]);
      } catch (err) {
        if (isClash(err)) throw new ConflictException(GROUP_CLASH);
        throw err;
      }
      await this.record(client, user, at, reason, { kind: 'group_created', subject: 'group', subjectId: id, next: { name } });
      await writeAudit(client, { at, action: 'contract_group.created', actorUserId: user.id, subjectType: 'contract_group', subjectId: id, detail: { groupId: id } });
      return { id, name };
    });
  }

  async renameGroup(user: AuthUser, id: string, b: Record<string, unknown>) {
    return this.change(user, b.reason, async (client, at, reason) => {
      const cur = (await client.query(`SELECT name FROM contract_groups WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw new NotFoundException();
      const name = readName(b.name, 'group');
      if (name === cur.name) throw new BadRequestException('Nothing to change.');
      try {
        await client.query(`UPDATE contract_groups SET name = $2 WHERE id = $1`, [id, name]);
      } catch (err) {
        if (isClash(err)) throw new ConflictException(GROUP_CLASH);
        throw err;
      }
      await this.record(client, user, at, reason, { kind: 'group_changed', subject: 'group', subjectId: id, previous: { name: cur.name }, next: { name } });
      await writeAudit(client, { at, action: 'contract_group.changed', actorUserId: user.id, subjectType: 'contract_group', subjectId: id, detail: { groupId: id } });
      return { id, name };
    });
  }

  private async lockGroup(client: PoolClient, id: string) {
    const g = (await client.query(`SELECT id FROM contract_groups WHERE id = $1 FOR UPDATE`, [id])).rows[0];
    if (!g) throw new NotFoundException();
  }

  async addMember(user: AuthUser, groupId: string, b: Record<string, unknown>) {
    return this.change(user, b.reason, async (client, at, reason) => {
      await this.lockGroup(client, groupId);
      const userId = typeof b.userId === 'string' ? b.userId : '';
      const person = isUuid(userId) ? (await client.query(`SELECT id, status, outside FROM users WHERE id = $1 FOR SHARE`, [userId])).rows[0] : undefined;
      if (!person) throw new BadRequestException('Choose a person from the organisation.');
      if (person.outside) throw new BadRequestException("External partners can't hold contract access.");
      if (person.status !== 'active') throw new BadRequestException('Only active users from the organisation can hold contract access.');
      const id = uuidv7(at.getTime());
      try {
        await client.query(`INSERT INTO contract_group_members (id, group_id, user_id, added_by, added_at) VALUES ($1, $2, $3, $4, $5)`, [id, groupId, userId, user.id, at]);
      } catch (err) {
        if (isClash(err)) throw new ConflictException('That person is already in this group.');
        throw err;
      }
      await this.record(client, user, at, reason, { kind: 'member_added', subject: 'member', subjectId: userId, next: { groupId, userId } });
      await writeAudit(client, { at, action: 'contract_group.member_added', actorUserId: user.id, subjectType: 'contract_member', subjectId: userId, detail: { groupId, userId } });
      return { groupId, userId };
    });
  }

  async removeMember(user: AuthUser, groupId: string, userId: string, b: Record<string, unknown>) {
    return this.change(user, b.reason, async (client, at, reason) => {
      await this.lockGroup(client, groupId);
      const done = await client.query(
        `UPDATE contract_group_members SET removed_by = $3, removed_at = $4 WHERE group_id = $1 AND user_id = $2 AND removed_at IS NULL`,
        [groupId, userId, user.id, at],
      );
      if (done.rowCount === 0) throw new NotFoundException();
      await this.record(client, user, at, reason, { kind: 'member_removed', subject: 'member', subjectId: userId, previous: { groupId, userId } });
      await writeAudit(client, { at, action: 'contract_group.member_removed', actorUserId: user.id, subjectType: 'contract_member', subjectId: userId, detail: { groupId, userId } });
      return { groupId, userId };
    });
  }

  // ---- Rights ----

  async addRight(user: AuthUser, groupId: string, b: Record<string, unknown>) {
    return this.change(user, b.reason, async (client, at, reason) => {
      await this.lockGroup(client, groupId);
      const scope = SCOPES.find((s) => s === b.scope);
      const level = LEVELS.find((l) => l === b.level);
      if (!scope) throw new BadRequestException('Choose one category, all Financial categories, or all categories.');
      if (!level) throw new BadRequestException('Choose Read or Handle.');
      let categoryId: string | null = null;
      if (scope === 'category') {
        const cid = typeof b.categoryId === 'string' ? b.categoryId : '';
        const cat = isUuid(cid) ? (await client.query(`SELECT id, status FROM contract_categories WHERE id = $1 FOR SHARE`, [cid])).rows[0] : undefined;
        if (!cat) throw new BadRequestException('Choose a category.');
        if (cat.status !== 'active') throw new BadRequestException('That category is retired. Restore it first.');
        categoryId = cid;
      } else if (b.categoryId !== undefined && b.categoryId !== null) {
        throw new BadRequestException('A category applies only to a right on one category.');
      }
      const old = (
        await client.query(
          `SELECT id, level FROM contract_group_rights
            WHERE group_id = $1 AND scope = $2 AND category_id IS NOT DISTINCT FROM $3 AND removed_at IS NULL FOR UPDATE`,
          [groupId, scope, categoryId],
        )
      ).rows[0];
      if (old && old.level === level) throw new ConflictException('This group already has that right.');
      if (old) await client.query(`UPDATE contract_group_rights SET removed_by = $2, removed_at = $3 WHERE id = $1`, [old.id, user.id, at]);
      const id = uuidv7(at.getTime());
      await client.query(
        `INSERT INTO contract_group_rights (id, group_id, scope, category_id, level, added_by, added_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, groupId, scope, categoryId, level, user.id, at],
      );
      const next = { groupId, scope, categoryId, level };
      await this.record(client, user, at, reason, {
        kind: 'right_added', subject: 'right', subjectId: id,
        previous: old ? { groupId, scope, categoryId, level: old.level } : undefined, next });
      await writeAudit(client, { at, action: 'contract_group.right_added', actorUserId: user.id, subjectType: 'contract_right', subjectId: id, detail: { groupId, rightId: id, scope, level, replaced: Boolean(old) } });
      return { id, ...next };
    });
  }

  async removeRight(user: AuthUser, groupId: string, rightId: string, b: Record<string, unknown>) {
    return this.change(user, b.reason, async (client, at, reason) => {
      await this.lockGroup(client, groupId);
      const done = await client.query(
        `UPDATE contract_group_rights SET removed_by = $3, removed_at = $4 WHERE id = $2 AND group_id = $1 AND removed_at IS NULL
         RETURNING scope, category_id AS "categoryId", level`,
        [groupId, rightId, user.id, at],
      );
      if (done.rowCount === 0) throw new NotFoundException();
      await this.record(client, user, at, reason, {
        kind: 'right_removed', subject: 'right', subjectId: rightId, previous: { groupId, ...done.rows[0] } });
      await writeAudit(client, { at, action: 'contract_group.right_removed', actorUserId: user.id, subjectType: 'contract_right', subjectId: rightId, detail: { groupId, rightId } });
      return { id: rightId };
    });
  }
}
