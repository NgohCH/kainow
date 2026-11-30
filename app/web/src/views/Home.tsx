import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { updatedLabel } from '../dashboard.ts';
import { itemOf, type HomeItemKey } from '../homeItems.ts';
import { shownLayout } from '../homeLayout.ts';
import type { Prefs } from '../prefs.ts';
import { Chart } from '../ui/Chart.tsx';
import { HomeList } from '../ui/HomeList.tsx';
import { HomeTile } from '../ui/HomeTile.tsx';
import { greetingFor, homeBands, todayLabel } from '../ui/home.ts';
import type { ChartValue, HomeReply, Unavailable } from '../ui/homeValues.ts';
import { PageHeader } from '../ui/PageHeader.tsx';

type Save = (next: Prefs) => Promise<void>;

const PREFS_FAILED_ID = 'home-prefs-failed';

/** A chart whose figures could not be worked out: its name, "Not available" and the reason. */
function HomeChart({ itemKey, value }: { itemKey: HomeItemKey; value: ChartValue | Unavailable }) {
  if (value.kind === 'chart') return <Chart value={value} />;
  return (
    <figure className="chart">
      <figcaption className="chart-head"><h3 className="chart-title">{itemOf(itemKey).label}</h3></figcaption>
      <p className="home-list-unavailable"><strong>Not available.</strong> {value.reason}</p>
    </figure>
  );
}

/** One of Home's three bands: a heading for screen readers, then "Loading", the error, or the items in their grid. */
function Band({ id, heading, className, state, children }: { id: string; heading: string; className: string; state: 'loading' | 'error' | 'ready'; children: React.ReactNode }) {
  return (
    <section className="home-band-section" aria-labelledby={id}>
      <h2 id={id} className="visually-hidden">{heading}</h2>
      {state === 'loading' ? <p className="loading">Loading</p> : state === 'ready' && <div className={`home-band ${className}`}>{children}</div>}
    </section>
  );
}

/**
 * The Home page (11a.5 spec section 4): the greeting, then the person's tiles, charts and lists, in the order of their
 * saved layout or, when nothing is saved, the starting page for their roles. Arranging the page is Task 8: the button is
 * here, and turned off when the saved preferences could not be loaded.
 */
export function Home({ userName, prefs, ready, failed }: { userName: string; prefs: Prefs; ready: boolean; failed: boolean; onChange: Save }) {
  const [reply, setReply] = useState<HomeReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [arranging, setArranging] = useState(false);

  useEffect(() => {
    let stale = false;
    api.get<HomeReply>('/dashboard/home').then(
      (r) => !stale && setReply(r),
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, []);

  // The saved layout once preferences have loaded; the starting page when they could not be.
  const layoutKnown = ready || failed;
  const bands = reply && layoutKnown ? homeBands(reply, shownLayout(ready ? prefs.home.layout : null, reply.groups, ready ? prefs.home.hiddenLists : [])) : null;
  const state = error ? 'error' : bands ? 'ready' : 'loading';
  const prefsFailed = failed && !ready;

  const arrange = (
    <button type="button" disabled={!ready} aria-pressed={arranging} aria-describedby={prefsFailed ? PREFS_FAILED_ID : undefined} onClick={() => setArranging((a) => !a)}>
      {arranging ? 'Done' : 'Arrange my page'}
    </button>
  );

  return (
    <main className="page home">
      <PageHeader title={greetingFor(userName, new Date())} intro={`${todayLabel(new Date())}${reply ? ` · ${updatedLabel(reply.computedAt)}` : ''}`} action={arrange} />
      {error && <p role="alert" className="error">{error}</p>}
      {prefsFailed && (
        <p role="alert" id={PREFS_FAILED_ID} className="error">
          Your saved display choices could not be loaded, so the starting page is shown and arranging is off. Reload the page to try again.
        </p>
      )}
      <Band id="home-figures" heading="Your figures" className="home-tiles" state={state}>
        {bands?.tiles.map(([k, v]) => <HomeTile key={k} itemKey={k} value={v} />)}
      </Band>
      <Band id="home-charts" heading="Charts" className="home-charts" state={state}>
        {bands?.charts.map(([k, v]) => <HomeChart key={k} itemKey={k} value={v} />)}
      </Band>
      <Band id="home-lists" heading="Lists" className="home-lists" state={state}>
        {bands?.lists.map(([k, v]) => <HomeList key={k} itemKey={k} value={v} />)}
      </Band>
    </main>
  );
}
