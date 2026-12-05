import type { Pool, PoolClient } from 'pg';
import { membershipState } from '../projects/membership';
import type { MembershipRecord } from '../projects/access.service';

/** What every project view that names a person carries beside the name (spec 4.5, A.7). */
export type PersonMark = { outside: boolean; outsideDomain: string | null };

export const NOT_OUTSIDE: PersonMark = { outside: false, outsideDomain: null };

/** The mark as two SELECT columns, for a users row aliased `alias`. */
export const personSql = (alias: string, prefix = ''): string => {
  const [a, b] = prefix ? [`${prefix}Outside`, `${prefix}OutsideDomain`] : ['outside', 'outsideDomain'];
  return `${alias}.outside AS "${a}", CASE WHEN ${alias}.outside THEN split_part(${alias}.email,'@',2) END AS "${b}"`;
};

/**
 * The mark as two key/value pairs for json_build_object. A LEFT JOINed row that is absent (a task not yet assigned) reads
 * as not outside.
 */
export const personJsonSql = (alias: string): string =>
  `'outside', COALESCE(${alias}.outside, false), 'outsideDomain', CASE WHEN ${alias}.outside THEN split_part(${alias}.email,'@',2) END`;

/** The mark read back from a row selected with personSql(alias, prefix): `{ outside, outsideDomain }`, false/null for an absent person. */
export const rowMark = (r: Record<string, any>, prefix = ''): PersonMark => ({
  outside: (r[prefix ? `${prefix}Outside` : 'outside'] ?? false) as boolean,
  outsideDomain: (r[prefix ? `${prefix}OutsideDomain` : 'outsideDomain'] ?? null) as string | null,
});

/**
 * A name inside a sentence the server writes ("Approved by <name> on <date>"), carrying the mark as the page shows it:
 * "Jane Tan · External Partner · partnerco.example"; a person from the organisation is the name alone.
 */
export const markedName = (name: string, m: PersonMark): string =>
  m.outside ? (m.outsideDomain ? `${name} · External Partner · ${m.outsideDomain}` : `${name} · External Partner`) : name;

/** markedName in SQL, for a users row aliased `alias`: a label the server builds inside a query. */
export const markedNameSql = (alias: string): string =>
  `CASE WHEN ${alias}.outside THEN ${alias}.display_name || ' · External Partner · ' || split_part(${alias}.email,'@',2) ELSE ${alias}.display_name END`;

/** The latest provider sign-in's phone check, for a users row aliased `alias` (null when the person never signed in through a provider). */
export const secondCheckSql = (alias: string): string =>
  `(SELECT CASE WHEN s.second_check_reported THEN 'confirmed' ELSE 'not_reported' END
      FROM sign_ins s WHERE s.user_id = ${alias}.id AND s.method <> 'email_code' ORDER BY s.at DESC, s.id DESC LIMIT 1)`;

type Db = Pool | PoolClient;

/** The marks of some accounts, by id, for responses built in TypeScript from a separate person lookup. */
export async function marksOf(db: Db, ids: Array<string | null | undefined>): Promise<Map<string, PersonMark>> {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (list.length === 0) return new Map();
  const { rows } = await db.query<{ id: string } & PersonMark>(`SELECT u.id, ${personSql('u')} FROM users u WHERE u.id = ANY($1::uuid[])`, [list]);
  return new Map(rows.map(({ id, ...m }) => [id, m]));
}

export const markFor = (marks: Map<string, PersonMark>, id: string | null | undefined): PersonMark => (id ? marks.get(id) ?? NOT_OUTSIDE : NOT_OUTSIDE);

/** The latest phone-check reading of some accounts, by id; an account with no provider sign-in is absent. */
export async function secondChecksOf(db: Db, ids: string[]): Promise<Map<string, 'confirmed' | 'not_reported'>> {
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{ id: string; sc: 'confirmed' | 'not_reported' | null }>(
    `SELECT u.id, ${secondCheckSql('u')} AS sc FROM users u WHERE u.id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map(rows.filter((r) => r.sc).map((r) => [r.id, r.sc as 'confirmed' | 'not_reported']));
}

/** The mark an invitation's address has now: an existing account's mark, else its domain (the isOutsideAddress rule), keyed by lower-cased address. */
export async function addressMarks(db: Db, emails: string[]): Promise<Map<string, PersonMark>> {
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()))];
  if (list.length === 0) return new Map();
  const { rows } = await db.query<{ email: string; outside: boolean }>(
    `SELECT e.email, COALESCE(u.outside, NOT EXISTS (SELECT 1 FROM eligible_domains d WHERE lower(d.domain) = lower(split_part(e.email,'@',2)) AND d.removed_at IS NULL)) AS outside
       FROM unnest($1::text[]) AS e(email) LEFT JOIN users u ON u.email = e.email`,
    [list],
  );
  return new Map(rows.map((r) => [r.email, { outside: r.outside, outsideDomain: r.outside ? r.email.slice(r.email.lastIndexOf('@') + 1) : null }]));
}

/**
 * Whether the project has an external partner whose membership is Scheduled or Active, or an open invitation to an outside
 * address (spec 4.6). `rows` are the project's memberships as the access context loads them.
 */
export async function includesOutsideMembers(db: Db, projectId: string, rows: MembershipRecord[], today: string, now: Date, marks?: Map<string, PersonMark>): Promise<boolean> {
  const live = rows.filter((m) => ['scheduled', 'active'].includes(membershipState(m, today)));
  marks ??= await marksOf(db, live.map((m) => m.userId));
  if (live.some((m) => marks.get(m.userId)?.outside)) return true;
  const open = await db.query<{ email: string }>(`SELECT email FROM invitations WHERE project_id = $1 AND status = 'invited' AND expires_at > $2`, [projectId, now]);
  const byAddress = await addressMarks(db, open.rows.map((r) => r.email));
  return [...byAddress.values()].some((x) => x.outside);
}
