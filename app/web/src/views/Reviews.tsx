import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { DEFAULT_PREFS } from '../prefs.ts';
import { type NeedsYouItem, type PersonalDashboard, homeQuery } from '../dashboard.ts';
import { formatWhen } from '../format.ts';
import { PageHeader } from '../ui/PageHeader.tsx';
import { reviewItems } from '../ui/home.ts';
import { underParent } from '../ui/parentGrid.ts';
import { Notice } from '../ui/Notice.tsx';
import { Empty } from '../ui/Empty.tsx';
import { type GroupColumn, ProjectGroups } from '../ui/ProjectGroups.tsx';
import { type ReviewBox, reviewBoxes, reviewCounts, severalProposals } from '../reviews.ts';

const columns: GroupColumn<NeedsYouItem>[] = [
  { header: 'What', kind: 'head', cell: (i) => <a href={i.link}>{i.label}{i.count && i.count > 1 ? ` (${i.count})` : ''}</a> },
  { header: 'Since', kind: 'date', cell: (i) => (i.since ? formatWhen(i.since) : '–') },
];

/**
 * Everything waiting for the person's review or decision, across projects (spec 7.3): one box per project, most waiting
 * first (U21: it was one flat list of up to 160 rows). The first three boxes start open, each showing five rows until
 * "Show all". Where a project has several proposals, its box links to Authorise several on its Proposals tab.
 */
export function Reviews() {
  const [items, setItems] = useState<NeedsYouItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    api.get<PersonalDashboard>(`/dashboard/me?${homeQuery(DEFAULT_PREFS.home, false)}`).then(
      // A sub-project's items stand under their parent for its leadership, by sub-project (D144).
      (r) => !stale && setItems(underParent(reviewItems(r.needsYou))),
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, []);
  const boxes = useMemo(() => reviewBoxes(items ?? []), [items]);

  return (
    <main className="page">
      <PageHeader title="Reviews" intro="Proposals, minutes, questions and deadline reviews waiting for you, by project." />
      {error && <Notice tone="error">{error}</Notice>}
      {!items && !error && <p className="loading">Loading</p>}
      {items && items.length === 0 && <Empty>Nothing is waiting for your review.</Empty>}
      {boxes.length > 0 && (
        <ProjectGroups<ReviewBox, NeedsYouItem>
          boxes={boxes}
          headingLevel={2}
          label="Waiting for your review"
          counts={reviewCounts}
          rows={(b) => b.items}
          rowKey={(i, n) => `${i.kind}-${i.link}-${n}`}
          columns={columns}
          footer={(b) => severalProposals(b) && (
            <p className="meta"><a href={`#/projects/${b.projectId}/proposals`}>Authorise several on {b.projectName}&apos;s Proposals tab ›</a></p>
          )}
        />
      )}
    </main>
  );
}
