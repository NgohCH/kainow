import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api.ts';
import { updatedLabel } from '../dashboard.ts';
import { GROUP_LABELS, HOME_ITEMS, itemOf, type HomeGroup, type HomeItemKey, type HomeLayout } from '../homeItems.ts';
import { addKey, moveShown, removeKey, shownLayout, trayItems } from '../homeLayout.ts';
import { type Prefs, viewsOf } from '../prefs.ts';
import { refusedPageText } from '../route.ts';
import { canArrange as prefsAllowArranging, shownIndexFor } from '../ui/arrange.ts';
import { ArrangeBand, handleId, type ArrangeItem } from '../ui/Arrange.tsx';
import { BoxGrid } from '../ui/BoxGrid.tsx';
import { Chart } from '../ui/Chart.tsx';
import { HomeList } from '../ui/HomeList.tsx';
import { HomeTile } from '../ui/HomeTile.tsx';
import { greetingFor, homeBands, todayLabel, wantsArrange } from '../ui/home.ts';
import type { ChartValue, HomeReply, Unavailable } from '../ui/homeValues.ts';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';

type Save = (next: Prefs) => Promise<void>;
type Band = 'tiles' | 'charts' | 'lists';

const PREFS_FAILED_ID = 'home-prefs-failed';
const ARRANGE_ID = 'home-arrange';
const RESET_CONFIRM = 'Put back the starting page for your roles? Your arrangement will be replaced.';
const BAND_OF = { tile: 'tiles', chart: 'charts', list: 'lists' } as const;
const BANDS: { band: Band; id: string; heading: string; className: string; empty: string }[] = [
  { band: 'tiles', id: 'home-figures', heading: 'Your figures', className: 'home-tiles', empty: 'No boxes here. Add one from “Add to your page” below.' },
  { band: 'charts', id: 'home-charts', heading: 'Charts', className: 'home-charts', empty: 'No charts here. Add one from “Add to your page” below.' },
  { band: 'lists', id: 'home-lists', heading: 'Lists', className: 'home-lists', empty: 'No lists here. Add one from “Add to your page” below.' },
];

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

/**
 * One of Home's three bands: a heading for screen readers, then "Loading" or the items in their grid. A band with
 * nothing in it is not drawn (while arranging, ArrangeBand shows it anyway, so items can be added to it).
 */
function Band({ id, heading, className, loading, count, children }: { id: string; heading: string; className: string; loading: boolean; count: number; children: React.ReactNode }) {
  if (!loading && count === 0) return null;
  return (
    <section className="home-band-section" aria-labelledby={id}>
      <h2 id={id} className="visually-hidden">{heading}</h2>
      {loading ? <p className="loading">Loading</p> : className === 'home-charts' ? <BoxGrid className={`home-band ${className}`}>{children}</BoxGrid> : <div className={`home-band ${className}`}>{children}</div>}
    </section>
  );
}

/** What the person has arranged: the saved layout (null is the starting page) and the lists hidden under the old setting. */
type Arranged = { layout: HomeLayout | null; hiddenLists: HomeItemKey[] };
type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

/**
 * The Home page (11a.5 spec section 4): the greeting, then the person's tiles, charts and lists, in the order of their
 * saved layout or, when nothing is saved, the starting page for their roles.
 *
 * "Arrange my page" (spec section 8) turns on arranging: each band can be reordered by pointer or keyboard, items
 * removed and added from the "Add to your page" tray, and the starting page put back. Every change is saved at once; the
 * person's arrangement stays on screen even when a save fails ("Could not save: try again"), and the next change or
 * "Try again" saves all of it. Edits always start from the SAVED layout, so items not available now stay saved (spec 9).
 * Arranging is off when the saved preferences or the page's figures could not be loaded. `#/?arrange=1` (the person
 * menu's "Arrange my Home page") opens the page arranging, and the address goes back to `#/`.
 */
export function Home({ hash, userName, prefs, ready, failed, onChange, refused = false }: {
  hash: string; userName: string; prefs: Prefs; ready: boolean; failed: boolean; onChange: Save;
  /** Home is shown in place of a page this person cannot open (D166 item 17): it says so above its content. */
  refused?: boolean;
}) {
  const [reply, setReply] = useState<HomeReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [arranging, setArranging] = useState(false);
  // The arrangement being edited, once the person has changed something here; until then the saved preferences.
  const [draft, setDraft] = useState<Arranged | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [said, setSaid] = useState('');
  const saveSeq = useRef(0);
  const focusId = useRef<string | null>(null);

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

  useEffect(() => {
    if (!wantsArrange(hash)) return;
    setArranging(true);
    // Replaced, not added: a reload or Back does not open arranging again.
    window.location.replace('#/');
  }, [hash]);

  // Focus moves to a new item's handle after Add, or to "Arrange my page" after Done, once drawn. A request is kept for
  // one render only, so a stale one can never steal focus later.
  useLayoutEffect(() => {
    if (!focusId.current) return;
    document.getElementById(focusId.current)?.focus();
    focusId.current = null;
  });

  const arranged: Arranged = draft ?? { layout: ready ? prefs.home.layout : null, hiddenLists: ready ? prefs.home.hiddenLists : [] };
  // The saved layout once preferences have loaded; the starting page when they could not be.
  const layoutKnown = ready || failed;
  const shown = reply ? shownLayout(arranged.layout, reply.groups, arranged.hiddenLists) : null;
  const bands = reply && layoutKnown && shown ? homeBands(reply, shown) : null;
  const loading = !bands;
  const prefsFailed = failed && !ready;
  const canArrange = prefsAllowArranging(ready, failed) && !error;
  const isArranging = arranging && canArrange && !!bands;

  /** Shows the change at once and saves it; a failed save keeps it on screen, and the next save carries it too. */
  function commit(next: Arranged) {
    setDraft(next);
    setSaveState('saving');
    const mine = ++saveSeq.current;
    onChange({ ...prefs, home: { ...prefs.home, layout: next.layout, hiddenLists: next.hiddenLists } }).then(
      () => {
        if (mine !== saveSeq.current) return;
        setSaveState('saved');
        // Saved: the preferences now hold it (as the server normalised it), so they are shown again.
        setDraft(null);
      },
      () => mine === saveSeq.current && setSaveState('failed'),
    );
  }

  function move(band: Band, key: HomeItemKey, to: number) {
    if (!reply || !shown || !bands) return;
    // `to` counts the items drawn; moveShown counts every shown key, including any the reply had no value for.
    const at = shownIndexFor(bands[band].map(([k]) => k), shown[band], key, to);
    commit({ ...arranged, layout: moveShown(arranged.layout, band, key, at, reply.groups, arranged.hiddenLists) });
  }

  function done() {
    setArranging(false);
    focusId.current = ARRANGE_ID;
  }

  function remove(key: HomeItemKey) {
    if (!reply) return;
    commit({ ...arranged, layout: removeKey(arranged.layout, key, reply.groups, arranged.hiddenLists) });
  }

  function add(key: HomeItemKey) {
    if (!reply) return;
    const r = addKey(arranged.layout, key, reply.groups, arranged.hiddenLists);
    if ('refused' in r) return setSaid(r.refused);
    commit({ ...arranged, layout: r.layout });
    const band = BANDS.find((b) => b.band === BAND_OF[itemOf(key).kind])!;
    setSaid(`${itemOf(key).label} added at the end of ${band.heading}.`);
    focusId.current = handleId(key);
  }

  function putBackDefault() {
    if (!window.confirm(RESET_CONFIRM)) return;
    commit({ layout: null, hiddenLists: [] });
    setSaid('The starting page for your roles is back.');
  }

  // D181: Home's lists as short rows or as tables, saved per person (this visit only when preferences failed to load).
  const [localLists, setLocalLists] = useState<'rows' | 'table' | null>(null);
  const [listsError, setListsError] = useState<string | null>(null);
  const listsView = ready ? viewsOf(prefs).homeLists : localLists ?? viewsOf(prefs).homeLists;
  const asTables = listsView === 'table';
  const chooseLists = (homeLists: 'rows' | 'table') => {
    setListsError(null);
    if (!ready) return setLocalLists(homeLists);
    void onChange({ ...prefs, views: { ...viewsOf(prefs), homeLists } }).catch(() => setListsError('Your choice could not be saved. Try again.'));
  };

  const arrange = (
    // A toggle with a fixed name (ruling R17): "Arrange my page, toggle button, pressed" while arranging.
    <Button type="button" id={ARRANGE_ID} disabled={!canArrange} aria-pressed={arranging && canArrange} aria-describedby={prefsFailed ? PREFS_FAILED_ID : undefined} onClick={() => setArranging((a) => !a)}>
      Arrange my page
    </Button>
  );

  const nodeFor = (band: Band, key: HomeItemKey): ArrangeItem['node'] => {
    if (!bands) return null;
    if (band === 'tiles') {
      const v = bands.tiles.find(([k]) => k === key)?.[1];
      return v ? <HomeTile itemKey={key} value={v} /> : null;
    }
    if (band === 'charts') {
      const v = bands.charts.find(([k]) => k === key)?.[1];
      return v ? <HomeChart itemKey={key} value={v} /> : null;
    }
    const v = bands.lists.find(([k]) => k === key)?.[1];
    return v ? <HomeList itemKey={key} value={v} asTable={asTables} tasksOnPage={bands.lists.some(([x]) => x === 'list.myTasks')} /> : null;
  };

  return (
    <main className="page home">
      <PageHeader title={greetingFor(userName, new Date())} intro={`${todayLabel(new Date())}${reply ? ` · ${updatedLabel(reply.computedAt)}` : ''}`} action={arrange} />
      {refused && <Notice tone="error">{refusedPageText(hash)}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {prefsFailed && (
        <p role="alert" id={PREFS_FAILED_ID} className="field-error">
          Your saved display choices could not be loaded, so the starting page is shown and arranging is off. Reload the page to try again.
        </p>
      )}
      {isArranging && (
        <div className="arrange-banner">
          <p className="arrange-banner-text">Arranging your page. Drag a box, or select its handle and use the arrow keys. Changes save as you go.</p>
          <div className="arrange-banner-actions">
            <p role="status" className="arrange-save">
              {saveState === 'saving' ? 'Saving' : saveState === 'saved' ? 'Saved' : saveState === 'failed' ? 'Could not save: try again' : ''}
            </p>
            {saveState === 'failed' && draft && (
              <Button type="button" onClick={() => commit(draft)}>Try again</Button>
            )}
            <Button type="button" onClick={putBackDefault}>Put back the default</Button>
            <Button type="button" variant="main" onClick={done}>Done</Button>
          </div>
          <p className="visually-hidden" aria-live="polite">{said}</p>
        </div>
      )}
      {!isArranging && saveState === 'failed' && draft && (
        <Notice tone="error">
          Could not save: try again. <Button type="button" onClick={() => commit(draft)}>Try again</Button>
        </Notice>
      )}
      {/* When the figures could not be loaded, the alert above is all there is. */}
      {!error && !isArranging && (
        <>
          <Band id="home-figures" heading="Your figures" className="home-tiles" loading={loading} count={bands?.tiles.length ?? 0}>
            {bands?.tiles.map(([k, v]) => <HomeTile key={k} itemKey={k} value={v} />)}
          </Band>
          <Band id="home-charts" heading="Charts" className="home-charts" loading={loading} count={bands?.charts.length ?? 0}>
            {bands?.charts.map(([k, v]) => <HomeChart key={k} itemKey={k} value={v} />)}
          </Band>
          {!loading && (bands?.lists.length ?? 0) > 0 && (
            <div className="table-filters home-lists-view">
              <label>
                Show lists as
                <select value={listsView} disabled={!ready && !failed} onChange={(e) => chooseLists(e.target.value === 'table' ? 'table' : 'rows')}>
                  <option value="rows">Short rows</option>
                  <option value="table">Tables</option>
                </select>
              </label>
              {listsError && <span className="field-error">{listsError}</span>}
            </div>
          )}
          <Band id="home-lists" heading="Lists" className={asTables ? 'home-lists home-lists-tables' : 'home-lists'} loading={loading} count={bands?.lists.length ?? 0}>
            {bands?.lists.map(([k, v]) => <HomeList key={k} itemKey={k} value={v} asTable={asTables} tasksOnPage={bands.lists.some(([x]) => x === 'list.myTasks')} />)}
          </Band>
        </>
      )}
      {isArranging && bands && reply && shown && (
        <>
          {BANDS.map((b) => (
            <ArrangeBand
              key={b.band}
              id={b.id}
              heading={b.heading}
              className={b.className}
              empty={b.empty}
              items={bands[b.band].map(([k]) => ({ key: k, label: itemOf(k).label, node: nodeFor(b.band, k) }))}
              onMove={(key, to) => move(b.band, key, to)}
              onRemove={remove}
            />
          ))}
          <Tray shown={shown} reply={reply} arranged={arranged} onAdd={add} />
        </>
      )}
    </main>
  );
}

/**
 * "Add to your page" (spec section 8): the items this person may have that are not shown, grouped as My work, My
 * projects and Organisation, each with its description and "Add". At a band's limit, Add is off and the reason is beside it.
 */
function Tray({ shown, reply, arranged, onAdd }: { shown: HomeLayout; reply: HomeReply; arranged: Arranged; onAdd: (key: HomeItemKey) => void }) {
  const keys = trayItems(shown, reply.groups);
  const groups = (Object.keys(GROUP_LABELS) as HomeGroup[])
    .map((g) => ({ g, items: HOME_ITEMS.filter((i) => i.group === g && keys.includes(i.key)) }))
    .filter((x) => x.items.length > 0);
  return (
    <section className="arrange-tray" aria-labelledby="home-tray">
      <h2 id="home-tray" className="arrange-band-heading">Add to your page</h2>
      {groups.length === 0 && <p className="arrange-empty">Everything you can have is already on your page.</p>}
      {groups.map(({ g, items }) => (
        <section key={g} className="arrange-tray-group" aria-labelledby={`home-tray-${g}`}>
          <h3 id={`home-tray-${g}`}>{GROUP_LABELS[g]}</h3>
          <ul className="arrange-tray-items">
            {items.map((i) => {
              const r = addKey(arranged.layout, i.key, reply.groups, arranged.hiddenLists);
              const refused = 'refused' in r ? r.refused : null;
              const reasonId = `home-tray-why-${i.key}`;
              return (
                <li key={i.key}>
                  <span className="arrange-tray-words">
                    <strong>{i.label}</strong>
                    <span className="meta">{i.description}</span>
                  </span>
                  <span className="arrange-tray-add">
                    <Button type="button" disabled={!!refused} aria-describedby={refused ? reasonId : undefined} onClick={() => onAdd(i.key)}>
                      Add<span className="visually-hidden"> {i.label}</span>
                    </Button>
                    {refused && <span id={reasonId} className="meta">{refused}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </section>
  );
}
