import { type HomeItemKey, itemOf } from '../homeItems.ts';
import { type TileValue, type Unavailable, tileShown } from './homeValues.ts';
import { StatTile } from './StatTile.tsx';

/**
 * One Home tile (11a.5 spec section 4): the item's label, its figure, its note and its tone with the tone's word. The
 * whole tile is one link to the list behind the number, with "Open ›" at its bottom right. A figure that could not be
 * worked out shows "Not available" with the reason, and opens nothing.
 */
export function HomeTile({ itemKey, value }: { itemKey: HomeItemKey; value: TileValue | Unavailable }) {
  const t = tileShown(value);
  return <StatTile label={itemOf(itemKey).label} value={t.value} note={t.note} meaning={t.meaning} word={t.word} href={t.href} cue="Open ›" />;
}
