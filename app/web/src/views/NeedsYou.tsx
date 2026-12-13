import { useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { type PersonalDashboard, homeQuery, updatedLabel } from '../dashboard.ts';
import { DEFAULT_PREFS, shownViews, type Prefs, type Views } from '../prefs.ts';
import { needsYouChip, needsYouFilter, parseRoute } from '../route.ts';
import { AttentionQueue } from '../ui/AttentionQueue.tsx';
import { FilterChip } from '../ui/FilterChip.tsx';
import { PageHeader } from '../ui/PageHeader.tsx';
import { homeEmptyCopy } from '../ui/home.ts';
import { underParent } from '../ui/parentGrid.ts';
import { Notice } from '../ui/Notice.tsx';

/**
 * Needs you (11a.5 spec 4 and 7): the person's whole queue, as a board or by project (the saved C116 `views.needsYou`
 * choice), and from a Home number (`?kind=question`) only that kind, with a chip that removes the filter.
 */
export function NeedsYou({ hash, prefs, ready, failed, onPrefs }: { hash: string; prefs: Prefs; ready: boolean; failed: boolean; onPrefs: (next: Prefs) => Promise<void> }) {
  const query = parseRoute(hash).query.toString();
  const { kind } = useMemo(() => needsYouFilter(new URLSearchParams(query)), [query]);
  const [d, setD] = useState<PersonalDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [localViews, setLocalViews] = useState<Partial<Views>>({});

  useEffect(() => {
    let stale = false;
    // The same queue Home counts: archived projects left out.
    api.get<PersonalDashboard>(`/dashboard/me?${homeQuery(DEFAULT_PREFS.home, false)}`).then(
      (r) => !stale && setD(r),
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, []);

  // Saved per person; when preferences failed to load, chosen for this visit only.
  const views = shownViews(prefs, ready, localViews);
  const choose = (needsYou: Views['needsYou']) => {
    setSaveError(null);
    if (!ready) return setLocalViews((v) => ({ ...v, needsYou }));
    void onPrefs({ ...prefs, views: { ...views, needsYou } }).catch((e: unknown) => setSaveError(e instanceof ApiError ? e.message : 'Your choice of view could not be saved. Try again.'));
  };

  // A sub-project's items stand under their parent, named with their sub-project (D144).
  const items = useMemo(() => (d ? underParent(d.needsYou.filter((i) => !kind || i.kind === kind)) : []), [d, kind]);
  const empty = kind ? 'Nothing of this kind is waiting for you.' : d ? homeEmptyCopy(d).needsYou ?? '' : '';

  return (
    <main className="page">
      <PageHeader title="Needs you" intro={`What is waiting for you, most urgent first.${d ? ` ${updatedLabel(d.computedAt)}` : ''}`} />
      {error && <Notice tone="error">{error}</Notice>}
      {saveError && <Notice tone="error">{saveError}</Notice>}
      <FilterChip chip={needsYouChip({ kind })} />
      {items.length > 0 && (
        <div className="table-filters">
          <label>
            View
            <select value={views.needsYou} disabled={!ready && !failed} onChange={(e) => choose(e.target.value === 'project' ? 'project' : e.target.value === 'table' ? 'table' : 'board')}>
              <option value="board">Board</option>
              <option value="project">By project</option>
              <option value="table">Table</option>
            </select>
          </label>
        </div>
      )}
      {/* The queue's own headings are level three, as on Home. */}
      <h2 className="visually-hidden">Waiting for you</h2>
      {!d && !error ? <p className="loading">Loading</p> : d && <AttentionQueue items={items} empty={empty} view={views.needsYou} />}
    </main>
  );
}
