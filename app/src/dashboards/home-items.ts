/**
 * The Home page catalogue (11a.5 spec sections 5, 6 and 9): every box, chart and list a person can put on Home, the
 * limits, which items a person may have, and the starting page. Mirrored in web/src/homeItems.ts (the web cannot import
 * server code); a web test checks the two key lists match. Keys are fixed text, so a saved layout stays NO_USER_TEXT.
 */

export type HomeItemKind = 'tile' | 'chart' | 'list';
export type HomeGroup = 'my' | 'projects' | 'org';

type Def = { key: string; kind: HomeItemKind; group: HomeGroup; management?: true; adminOnly?: true };

const items = [
  { key: 'my.overdue', kind: 'tile', group: 'my' },
  { key: 'my.dueSoon', kind: 'tile', group: 'my' },
  { key: 'my.reviews', kind: 'tile', group: 'my' },
  { key: 'my.questions', kind: 'tile', group: 'my' },
  { key: 'my.riskReviews', kind: 'tile', group: 'my' },
  { key: 'my.blocked', kind: 'tile', group: 'my' },
  { key: 'my.done30', kind: 'tile', group: 'my' },
  { key: 'my.byState', kind: 'chart', group: 'my' },
  { key: 'my.dueWeeks', kind: 'chart', group: 'my' },
  { key: 'list.needsYou', kind: 'list', group: 'my' },
  { key: 'list.myTasks', kind: 'list', group: 'my' },
  { key: 'list.myProjects', kind: 'list', group: 'my' },
  { key: 'proj.count', kind: 'tile', group: 'projects' },
  { key: 'proj.overdue', kind: 'tile', group: 'projects' },
  { key: 'proj.blocked', kind: 'tile', group: 'projects' },
  { key: 'proj.onTime', kind: 'tile', group: 'projects' },
  { key: 'proj.risks', kind: 'tile', group: 'projects', management: true },
  { key: 'proj.questions', kind: 'tile', group: 'projects', management: true },
  { key: 'proj.progress', kind: 'chart', group: 'projects' },
  { key: 'proj.onTimeChart', kind: 'chart', group: 'projects', management: true },
  { key: 'proj.dueWeeks', kind: 'chart', group: 'projects' },
  { key: 'proj.byState', kind: 'chart', group: 'projects' },
  { key: 'org.active', kind: 'tile', group: 'org' },
  { key: 'org.overdue', kind: 'tile', group: 'org' },
  { key: 'org.blocked', kind: 'tile', group: 'org' },
  { key: 'org.risks', kind: 'tile', group: 'org' },
  { key: 'org.byState', kind: 'chart', group: 'org' },
  { key: 'org.byDept', kind: 'chart', group: 'org' },
  { key: 'org.onTimeByDept', kind: 'chart', group: 'org' },
  { key: 'org.trend', kind: 'chart', group: 'org', adminOnly: true },
] as const satisfies readonly Def[];

export type HomeItemKey = (typeof items)[number]['key'];

export const HOME_ITEMS: readonly { key: HomeItemKey; kind: HomeItemKind; group: HomeGroup; management?: true; adminOnly?: true }[] = items;

export const HOME_LIMITS = { tiles: 12, charts: 6, lists: 3 } as const;

/** What a person qualifies for: projects (any current project), lead (PM, Deputy, Owner or Sponsor), and the organisation source. */
export type HomeGroups = { my: true; projects: boolean; lead: boolean; org: 'leadership' | 'admin' | null };

export type HomeLayout = { tiles: HomeItemKey[]; charts: HomeItemKey[]; lists: HomeItemKey[] };

const BY_KEY = new Map<string, (typeof HOME_ITEMS)[number]>(HOME_ITEMS.map((i) => [i.key, i]));

/** The items this person may have, in catalogue order. */
export function available(groups: HomeGroups): HomeItemKey[] {
  return HOME_ITEMS.filter((i) => {
    if (i.group === 'my') return true;
    if (i.group === 'projects') return groups.projects && (!i.management || groups.lead);
    return groups.org !== null && (!i.adminOnly || groups.org === 'admin');
  }).map((i) => i.key);
}

/** The starting page for a person's roles (spec section 6), with the lists they had hidden left out. */
export function defaultLayout(groups: HomeGroups, hiddenLists: HomeItemKey[] = []): HomeLayout {
  let tiles: HomeItemKey[];
  let charts: HomeItemKey[];
  if (groups.org) {
    tiles = ['org.active', 'org.overdue', 'org.blocked', 'org.risks', 'my.overdue', 'my.dueSoon', 'my.reviews'];
    charts = ['org.byState', 'org.byDept', groups.org === 'admin' ? 'org.trend' : 'org.onTimeByDept'];
    if (groups.projects) {
      tiles.push('proj.count');
      charts.push('proj.progress');
    }
  } else if (groups.lead && groups.projects) {
    tiles = ['my.overdue', 'my.dueSoon', 'my.reviews', 'proj.blocked', 'proj.count', 'proj.onTime', 'proj.risks', 'proj.questions'];
    charts = ['proj.progress', 'proj.dueWeeks', 'proj.byState'];
  } else {
    tiles = ['my.overdue', 'my.dueSoon', 'my.blocked', 'my.done30', 'my.reviews'];
    charts = ['my.byState', 'my.dueWeeks'];
  }
  const lists = (['list.needsYou', 'list.myTasks', 'list.myProjects'] as HomeItemKey[]).filter((k) => k === 'list.needsYou' || !hiddenLists.includes(k));
  return { tiles, charts, lists };
}

/**
 * The known, distinct keys of one band, in the order given. Not cut to the 12/6/3 limits: those count only the keys
 * available to the person now (spec section 9), which the server does not know here, so a saved band may hold more. It is
 * bounded by the catalogue all the same (17 tiles, 10 charts, 3 lists), since keys are known and distinct.
 */
function band(v: unknown, kind: HomeItemKind): HomeItemKey[] {
  const out: HomeItemKey[] = [];
  if (!Array.isArray(v)) return out;
  for (const x of v) {
    if (typeof x !== 'string') continue;
    const def = BY_KEY.get(x);
    if (def && def.kind === kind && !out.includes(def.key)) out.push(def.key);
  }
  return out;
}

/**
 * A saved layout made valid: known keys of the right band, no duplicates, and "Needs you" always in the lists. Keys that
 * are not available to the person now are kept (they may qualify again), and no band is cut to its limit: the limits are
 * an availability-aware rule applied by the web when adding (web/src/homeLayout.ts addKey). Not an object gives null.
 */
export function normaliseLayout(input: unknown): HomeLayout | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const src = input as Record<string, unknown>;
  const lists = band(src.lists, 'list');
  if (!lists.includes('list.needsYou')) lists.unshift('list.needsYou');
  return { tiles: band(src.tiles, 'tile'), charts: band(src.charts, 'chart'), lists };
}
