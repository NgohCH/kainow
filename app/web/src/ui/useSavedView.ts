import { useState } from 'react';
import { type Prefs, type Views, viewsOf } from '../prefs.ts';

/** What a page needs to read and save one view choice: the person's preferences and whether they loaded. */
export interface SavedViews { prefs: Prefs; ready: boolean; failed: boolean; onPrefs: (next: Prefs) => Promise<void> }

/**
 * One saved view choice (D181), such as Discussion's list or table. Saved per person; when preferences failed to load,
 * chosen for this visit only, so the view can still be changed. Without `saved` (a page shown without preferences) the
 * choice lasts for the visit. `disabled` is true while preferences are still loading.
 */
export function useSavedView<K extends keyof Views>(key: K, saved?: SavedViews): { value: Views[K]; choose: (v: Views[K]) => void; error: string | null; disabled: boolean } {
  const [local, setLocal] = useState<Views[K] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = saved?.ready ?? false;
  const stored = viewsOf(saved?.prefs ?? {})[key];
  const value = ready ? stored : (local ?? stored);
  const choose = (v: Views[K]) => {
    setError(null);
    if (!saved || !ready) return setLocal(v);
    void saved.onPrefs({ ...saved.prefs, views: { ...viewsOf(saved.prefs), [key]: v } }).catch(() => setError('Your choice of view could not be saved. Try again.'));
  };
  return { value, choose, error, disabled: !!saved && !saved.ready && !saved.failed };
}
