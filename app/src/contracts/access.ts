/**
 * Who sees which contract (D168, contract register design §7 and §22.1). Computed on every request from current rows:
 * live memberships of live group rights, for an active user from the organisation. Nothing is cached in the session.
 *
 * - A right covers one category, all Financial categories, or all categories, at Read or Handle; the strongest wins.
 * - The owner and the PIC always see their contract in full; an obligation's PIC sees the summary.
 * - The Enterprise Administrator has no access of their own: only their groups count.
 */
import type { Pool, PoolClient } from 'pg';

export type Level = 'read' | 'handle';

export interface RightRow {
  scope: 'category' | 'financial' | 'all';
  categoryId: string | null;
  level: Level;
}

export interface CategoryRow {
  id: string;
  financial: boolean;
}

const stronger = (a: Level | undefined, b: Level): Level => (a === 'handle' || b === 'handle' ? 'handle' : 'read');

/** The strongest level per category id, over every right. A category right names one listed category. */
export function effectiveLevels(rights: RightRow[], categories: CategoryRow[]): Map<string, Level> {
  const levels = new Map<string, Level>();
  for (const right of rights) {
    for (const c of categories) {
      const covered = right.scope === 'all' || (right.scope === 'financial' && c.financial) || (right.scope === 'category' && right.categoryId === c.id);
      if (covered) levels.set(c.id, stronger(levels.get(c.id), right.level));
    }
  }
  return levels;
}

export interface ContractPeople {
  categoryId: string;
  ownerId: string;
  picId: string;
  obligationPicIds: string[];
}

export type Visibility = { kind: 'full'; level: Level | null } | { kind: 'summary' } | null;

/**
 * Full for a right on the category, or for the owner or PIC; the summary for an obligation's PIC; otherwise nothing.
 * It does not check the account: callers must use `visibilityFor`, which refuses disabled and outside viewers.
 */
export function visibilityOf(userId: string, levels: Map<string, Level>, c: ContractPeople): Visibility {
  const level = levels.get(c.categoryId);
  if (level) return { kind: 'full', level };
  if (userId === c.ownerId || userId === c.picId) return { kind: 'full', level: null };
  if (c.obligationPicIds.includes(userId)) return { kind: 'summary' };
  return null;
}

export interface Viewer {
  userId: string;
  active: boolean;
  outside: boolean;
  levels: Map<string, Level>;
  /**
   * The person holds at least one live right through a live membership (while Active and not an external partner),
   * whether or not any category currently falls in its scope (design §11 "anyone who holds any contract right").
   */
  anyRight: boolean;
}

/** What this viewer sees of the contract: nothing for a disabled, invited or outside account, else `visibilityOf`. */
export function visibilityFor(v: Viewer, c: ContractPeople): Visibility {
  if (!v.active || v.outside) return null;
  return visibilityOf(v.userId, v.levels, c);
}

/**
 * The viewer's contract rights as they stand now. Empty for anyone not Active (disabled or invited) and for external
 * partners, even if a group still lists them (design §7: "Account disabled" stays listed, but holds nothing).
 * Retired categories stay covered, so their existing contracts are still shown.
 */
export async function loadViewer(db: Pool | PoolClient, userId: string): Promise<Viewer> {
  const user = await db.query<{ status: string; outside: boolean }>(`SELECT status, outside FROM users WHERE id = $1`, [userId]);
  const row = user.rows[0];
  const active = row?.status === 'active';
  const outside = row?.outside === true;
  if (!active || outside) return { userId, active, outside, levels: new Map(), anyRight: false };

  const rights = await db.query<{ scope: RightRow['scope']; categoryId: string | null; level: Level }>(
    `SELECT DISTINCT r.scope, r.category_id AS "categoryId", r.level
       FROM contract_group_members m
       JOIN contract_group_rights r ON r.group_id = m.group_id AND r.removed_at IS NULL
      WHERE m.user_id = $1 AND m.removed_at IS NULL`,
    [userId],
  );
  if (rights.rows.length === 0) return { userId, active, outside, levels: new Map(), anyRight: false };
  const categories = await db.query<CategoryRow>(`SELECT id, financial FROM contract_categories`);
  const levels = effectiveLevels(rights.rows, categories.rows);
  return { userId, active, outside, levels, anyRight: true };
}

/** Whether the viewer holds Handle on that category. */
export function handles(v: Viewer, categoryId: string): boolean {
  return v.levels.get(categoryId) === 'handle';
}
