/**
 * Rules for the arranged Home page (11a.5 spec sections 8 and 9): what is shown, moving, adding and removing. Pure
 * functions, so every rule is tested without a page.
 */

import { HOME_ITEMS, HOME_LIMITS, available, defaultLayout, itemOf, type HomeGroups, type HomeItemKey, type HomeLayout } from './homeItems.ts';

export const NEEDS_YOU: HomeItemKey = 'list.needsYou';

const BANDS = ['tiles', 'charts', 'lists'] as const;
const BAND_OF = { tile: 'tiles', chart: 'charts', list: 'lists' } as const;

const REFUSALS: Record<(typeof BANDS)[number], string> = {
  tiles: `Up to ${HOME_LIMITS.tiles} boxes: remove one first`,
  charts: `Up to ${HOME_LIMITS.charts} charts: remove one first`,
  lists: `Up to ${HOME_LIMITS.lists} lists: remove one first`,
};

/**
 * What to draw: the saved keys that are available to this person (the others stay saved, hidden), or the starting page
 * for their roles when nothing is saved. "Needs you" is always among the lists.
 */
export function shownLayout(layout: HomeLayout | null, groups: HomeGroups, hiddenLists: readonly HomeItemKey[]): HomeLayout {
  if (!layout) return defaultLayout(groups, hiddenLists);
  const ok = new Set(available(groups));
  const shown: HomeLayout = {
    tiles: layout.tiles.filter((k) => ok.has(k)),
    charts: layout.charts.filter((k) => ok.has(k)),
    lists: layout.lists.filter((k) => ok.has(k)),
  };
  if (!shown.lists.includes(NEEDS_YOU)) shown.lists.unshift(NEEDS_YOU);
  return shown;
}

/** The list with `key` moved to index `to` (kept within the list); the others keep their order. An unknown key changes nothing. */
export function moveKey<T>(list: readonly T[], key: T, to: number): T[] {
  const from = list.indexOf(key);
  if (from < 0) return [...list];
  const out = list.filter((_, i) => i !== from);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, key);
  return out;
}

/** Adds an item at the end of its band, or says why it cannot be. An item already there leaves the layout as it was. */
export function addKey(layout: HomeLayout, key: HomeItemKey): { layout: HomeLayout } | { refused: string } {
  const band = BAND_OF[itemOf(key).kind];
  if (layout[band].includes(key)) return { layout };
  if (layout[band].length >= HOME_LIMITS[band]) return { refused: REFUSALS[band] };
  return { layout: { ...layout, [band]: [...layout[band], key] } };
}

/** Takes an item off the page. "Needs you" can never be removed. */
export function removeKey(layout: HomeLayout, key: HomeItemKey): HomeLayout {
  if (key === NEEDS_YOU) return layout;
  return { tiles: layout.tiles.filter((k) => k !== key), charts: layout.charts.filter((k) => k !== key), lists: layout.lists.filter((k) => k !== key) };
}

/** The "Add to your page" tray: the items this person may have that are not shown, in catalogue order (My work, My projects, Organisation). */
export function trayItems(layout: HomeLayout, groups: HomeGroups): HomeItemKey[] {
  const on = new Set<HomeItemKey>([...layout.tiles, ...layout.charts, ...layout.lists]);
  const ok = new Set(available(groups));
  return HOME_ITEMS.filter((i) => ok.has(i.key) && !on.has(i.key)).map((i) => i.key);
}
