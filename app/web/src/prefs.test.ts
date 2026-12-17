import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ACCENT_KEYS,
  ACCENTS,
  DEFAULT_PREFS,
  SCHEME_SURFACES,
  TAB_STYLES,
  TAB_STYLE_LABELS,
  THEME_TOKENS,
  applyAppearance,
  darkOrganisation,
  expansionDefault,
  followHint,
  moveItem,
  schemeChoices,
  resetPrefs,
  schemeFor,
  setHidden,
  surfacesFor,
  tabStyleOf,
  type FixedAccentKey,
  type Prefs,
} from './prefs.ts';
import { contrastRatio, deriveScheme, type SchemeTokens } from './ui/colour.ts';
import { MEANINGS, type Meaning } from './ui/meanings.ts';

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

/** The declarations of the rule whose selector is exactly `selector`. */
function rule(selector: string): Record<string, string> {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(m, `styles.css has a rule for ${selector}`);
  const out: Record<string, string> = {};
  for (const d of m[1].replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const i = d.indexOf(':');
    if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  }
  return out;
}

test('resetting puts back only what the panel shows', () => {
  const mine: Prefs = {
    ...DEFAULT_PREFS,
    theme: 'dark', accent: 'plum', accentChosen: true, tabStyle: 'tinted',
    home: { ...DEFAULT_PREFS.home, layout: { tiles: ['my.overdue'], charts: [], lists: ['list.needsYou'] }, hiddenLists: ['list.myTasks'], showCompleted: true },
    leadership: { fields: { order: ['name'], hidden: ['stage'] } },
    expanded: { home: true },
  };
  const customise = resetPrefs(mine, ['home', 'leadership']);
  assert.deepEqual(customise.home, { ...DEFAULT_PREFS.home, showCompleted: true });
  assert.deepEqual(customise.leadership, DEFAULT_PREFS.leadership);
  assert.deepEqual([customise.theme, customise.accent, customise.accentChosen, customise.tabStyle, customise.expanded], ['dark', 'plum', true, 'tinted', { home: true }]);
  assert.deepEqual(resetPrefs(mine, ['leadership']).home, mine.home);
  const looks = resetPrefs(mine, ['appearance']);
  assert.deepEqual([looks.theme, looks.accent, looks.accentChosen, looks.tabStyle, looks.home], ['light', 'red', false, 'boxes', mine.home]);
});

test('preferences without a tab style show boxes', () => {
  const { tabStyle: _none, ...older } = DEFAULT_PREFS;
  assert.equal(tabStyleOf(older as Prefs), 'boxes');
  assert.equal(tabStyleOf({ ...DEFAULT_PREFS, tabStyle: 'grey' }), 'grey');
});

test('contrastRatio matches the WCAG reference values', () => {
  assert.equal(contrastRatio('#000000', '#ffffff'), 21);
  assert.equal(contrastRatio('#ffffff', '#ffffff'), 1);
  assert.ok(Math.abs(contrastRatio('#777777', '#ffffff') - 4.48) < 0.01);
});

test('expansion: 6 shown collapses, 5 expands, saved wins', () => {
  assert.equal(expansionDefault(6, undefined), false);
  assert.equal(expansionDefault(5, undefined), true);
  assert.equal(expansionDefault(0, undefined), true);
  assert.equal(expansionDefault(6, true), true);
  assert.equal(expansionDefault(2, false), false);
});

test('moveItem swaps neighbours and ignores unknown keys', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'b', 'up'), ['b', 'a', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'a', 'up'), ['a', 'b', 'c']);
  assert.deepEqual(moveItem(['a', 'b', 'c'], 'x', 'down'), ['a', 'b', 'c']);
});

test('setHidden hides and shows, but never a fixed key', () => {
  assert.deepEqual(setHidden([], 'b', true, ['a']), ['b']);
  assert.deepEqual(setHidden(['b'], 'b', false, ['a']), []);
  assert.deepEqual(setHidden([], 'a', true, ['a']), []);
  assert.deepEqual(setHidden(['b'], 'b', true, []), ['b']);
});

test('DEFAULT_PREFS has the server shape and values', () => {
  assert.equal(DEFAULT_PREFS.theme, 'light');
  assert.equal(DEFAULT_PREFS.accent, 'red');
  assert.equal(DEFAULT_PREFS.accentChosen, false);
  assert.equal(DEFAULT_PREFS.tabStyle, 'boxes');
  assert.deepEqual(DEFAULT_PREFS.home, { layout: null, hiddenLists: [], showCompleted: false, includeArchived: false });
  assert.equal(DEFAULT_PREFS.leadership.fields.order[0], 'name');
  assert.equal(DEFAULT_PREFS.leadership.fields.order.length, 17);
  assert.deepEqual(DEFAULT_PREFS.leadership.fields.hidden, []);
  assert.deepEqual(DEFAULT_PREFS.expanded, {});
  assert.deepEqual(DEFAULT_PREFS.timeline, { hiddenKinds: [] });
});

const FIXED = Object.keys(ACCENTS) as FixedAccentKey[];

test('every scheme meets 4.5:1 text and 3:1 controls in both themes', () => {
  assert.deepEqual([...ACCENT_KEYS], ['red', 'teal', 'blue', 'plum', 'slate', 'crimson', 'organisation']);
  assert.deepEqual(FIXED, ['red', 'teal', 'blue', 'plum', 'slate', 'crimson']);
  for (const theme of ['light', 'dark'] as const) {
    for (const key of FIXED) {
      const { paper, surface } = surfacesFor(key, theme);
      const a = ACCENTS[key][theme];
      const where = `${key} ${theme}`;
      for (const bg of [paper, surface]) {
        assert.ok(contrastRatio(a.accent, bg) >= 4.5, `${where}: accent as text on ${bg}`);
        assert.ok(contrastRatio(a.accentDeep, bg) >= 4.5, `${where}: deep as text on ${bg}`);
      }
      assert.ok(contrastRatio(a.accent, surface) >= 3, `${where}: accent as a control`);
      assert.ok(contrastRatio(a.accentContrast, a.accent) >= 4.5, `${where}: text on the accent`);
      assert.ok(contrastRatio(a.accentDeep, a.accentWash) >= 4.5, `${where}: text on the wash`);
      assert.ok(contrastRatio(a.accent, a.accentWash) >= 3, `${where}: accent control on the wash`);
      assert.ok(contrastRatio(a.menuInk, a.menu) >= 4.5, `${where}: menu text on the menu`);
      assert.ok(contrastRatio(a.menuInk, a.menuActive) >= 4.5, `${where}: menu text on the active item`);
      assert.ok(contrastRatio(a.menuActive, a.menu) >= 1.2, `${where}: the active item shows against the menu`);
    }
  }
});

test('Crimson: its own surfaces read, its current menu item reaches 3:1, and its headings and plain chart fill show', () => {
  for (const theme of ['light', 'dark'] as const) {
    const s = SCHEME_SURFACES.crimson![theme];
    const a = ACCENTS.crimson[theme];
    const where = `crimson ${theme}`;
    for (const bg of [s.paper, s.surface, s.well]) {
      assert.ok(contrastRatio(s.ink, bg) >= 4.5 && contrastRatio(s.muted, bg) >= 4.5, `${where}: text on ${bg}`);
      assert.ok(contrastRatio(s.controlBorder, bg) >= 3, `${where}: control border on ${bg}`);
      assert.ok(contrastRatio(a.accent, bg) >= 3, `${where}: accent control on ${bg}`);
    }
    assert.ok(contrastRatio(s.chartNeutral, s.surface) >= 3, `${where}: the plain chart fill`);
    assert.ok(contrastRatio(s.menuHeading, theme === 'light' ? '#faf8f5' : s.well) >= 4.5, `${where}: menu headings`);
  }
  const light = ACCENTS.crimson.light;
  assert.ok(contrastRatio(light.menuActive, light.menu) >= 3, `the current item ${light.menuActive} on the menu ${light.menu}`);
  assert.ok(contrastRatio(SCHEME_SURFACES.crimson!.light.menuLabel, light.menu) >= 4.5, 'pink headings on the dark menu');
  assert.equal(light.accent, '#c8102e');
});

test('Crimson changes only its own look: the shape, type and colour defaults are those every other scheme keeps', () => {
  const root = rule(':root');
  const defaults: Record<string, string> = {
    '--weight-heading': 'var(--weight-strong)', '--tracking-heading': '-0.01em', '--radius-card': 'var(--radius-box)',
    '--radius-button': 'var(--radius-control)', '--radius-pill': 'var(--radius-box)', '--shadow-main': 'none',
    '--eyebrow-case': 'none', '--eyebrow-tracking': 'normal', '--eyebrow-weight': 'var(--weight-regular)',
    '--menu-heading-case': 'none', '--menu-heading-tracking': '0.04em', '--chart-neutral': 'var(--muted)',
    '--menu-heading': 'var(--muted)', '--menu-label': 'var(--menu-ink)',
  };
  for (const [k, v] of Object.entries(defaults)) assert.equal(root[k], v, k);
  for (const key of FIXED.filter((k) => k !== 'crimson')) {
    for (const sel of [`[data-accent="${key}"]`, `[data-theme="dark"][data-accent="${key}"]`]) {
      for (const k of [...Object.keys(defaults), '--paper', '--surface', '--serif', '--sans']) assert.equal(rule(sel)[k], undefined, `${sel} keeps ${k}`);
    }
  }
  const c = rule('[data-accent="crimson"]');
  assert.match(c['--serif'], /^'Inter Variable'/);
  assert.match(c['--sans'], /^'Inter Variable'/);
  assert.equal(c['--weight-heading'], '800');
  assert.equal(c['--radius-button'], 'var(--radius-round)');
});

test('the Red scheme: accent #b0182e, menu #4a0912 or darker', () => {
  assert.equal(ACCENTS.red.light.accent, '#b0182e');
  assert.ok(contrastRatio(ACCENTS.red.light.menu, '#000000') >= contrastRatio('#4a0912', '#000000'));
});

test('schemeFor: red until chosen, the organisation colour when set, a chosen scheme wins', () => {
  assert.equal(schemeFor({ ...DEFAULT_PREFS }, null).key, 'red');
  assert.equal(schemeFor({ ...DEFAULT_PREFS }, '#1f55a8').key, 'organisation');
  assert.equal(schemeFor({ ...DEFAULT_PREFS, accent: 'teal', accentChosen: true }, '#1f55a8').key, 'teal');
  assert.equal(schemeFor({ ...DEFAULT_PREFS }, '#ffd84a').key, 'red', 'an unusable organisation colour is not used');
  assert.equal(schemeFor({ ...DEFAULT_PREFS, accent: 'organisation', accentChosen: true }, '#1f55a8').key, 'organisation');
  assert.equal(schemeFor({ ...DEFAULT_PREFS, accent: 'teal', accentChosen: true }, null).tokens, ACCENTS.teal.light);
});

test('schemeFor falls back to red', () => {
  const chosen = { ...DEFAULT_PREFS, accent: 'organisation' as const, accentChosen: true };
  assert.equal(schemeFor(chosen, null).key, 'red');
  assert.equal(schemeFor(chosen, '#ffd84a').key, 'red');
  assert.equal(schemeFor(chosen, null).tokens, ACCENTS.red.light);
});

test('the organisation scheme is readable in both themes', () => {
  for (const theme of ['light', 'dark'] as const) {
    const { paper, surface } = THEME_TOKENS[theme];
    for (const colour of ['#1f55a8', '#b0182e', '#0c6a6e', '#2a1a6a']) {
      const { key, tokens: a } = schemeFor({ ...DEFAULT_PREFS, theme }, colour);
      const where = `${colour} ${theme}`;
      assert.equal(key, 'organisation', where);
      for (const bg of [paper, surface]) {
        assert.ok(contrastRatio(a.accent, bg) >= 4.5, `${where}: accent on ${bg}`);
        assert.ok(contrastRatio(a.accentDeep, bg) >= 4.5, `${where}: deep on ${bg}`);
      }
      assert.ok(contrastRatio(a.accentContrast, a.accent) >= 4.5, `${where}: text on the accent`);
      assert.ok(contrastRatio(a.accentDeep, a.accentWash) >= 4.5, `${where}: text on the wash`);
      assert.ok(contrastRatio(a.menuInk, a.menu) >= 4.5, `${where}: menu text`);
      assert.ok(contrastRatio(a.menuInk, a.menuActive) >= 4.5, `${where}: menu text on the active item`);
    }
  }
});

test('applyAppearance sets the theme and scheme, and only sets variables for the organisation scheme', () => {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  const root = {
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    style: { setProperty: (k: string, v: string) => props.set(k, v), removeProperty: (k: string) => props.delete(k) },
  } as unknown as HTMLElement;
  applyAppearance({ ...DEFAULT_PREFS }, '#1f55a8', root);
  assert.equal(attrs.get('data-tabs'), 'boxes');
  assert.equal(attrs.get('data-accent'), 'organisation');
  assert.equal(props.get('--menu-ink'), '#ffffff');
  assert.equal(props.get('--accent'), '#1f55a8');
  applyAppearance({ ...DEFAULT_PREFS, theme: 'dark', accent: 'plum', accentChosen: true, tabStyle: 'tinted' }, '#1f55a8', root);
  assert.equal(attrs.get('data-tabs'), 'tinted');
  assert.equal(attrs.get('data-theme'), 'dark');
  assert.equal(attrs.get('data-accent'), 'plum');
  assert.equal(props.size, 0, 'the organisation values were removed');
});

test('the fixed surfaces keep readable text and visible marks in both themes', () => {
  for (const [theme, t] of [...(['light', 'dark'] as const).map((th) => [th, THEME_TOKENS[th]] as const), ...(['light', 'dark'] as const).map((th) => [th, surfacesFor('crimson', th)] as const)]) {
    for (const bg of [t.paper, t.surface, t.markerWash, t.marker, t.accentWashStrong, t.mutedWash]) {
      assert.ok(contrastRatio(t.ink, bg) >= 4.5, `${theme}: ink on ${bg}`);
    }
    for (const bg of [t.paper, t.surface]) {
      assert.ok(contrastRatio(t.muted, bg) >= 4.5, `${theme}: muted on ${bg}`);
      assert.ok(contrastRatio(t.rust, bg) >= 4.5, `${theme}: rust on ${bg}`);
      assert.ok(contrastRatio(t.controlBorder, bg) >= 3, `${theme}: control border on ${bg}`);
    }
    assert.ok(contrastRatio(t.rustInk, t.rustWash) >= 4.5, `${theme}: warning text`);
    assert.ok(contrastRatio(t.rustContrast, t.rust) >= 4.5, `${theme}: text on rust`);
    assert.ok(contrastRatio(t.muted, t.mutedWash) >= 4.5, `${theme}: muted on its wash`);
  }
});

test('styles.css agrees with the token values in prefs.ts', () => {
  const baseKeys: Record<string, string> = {
    paper: '--paper', surface: '--surface', ink: '--ink', muted: '--muted', rust: '--rust', rustWash: '--rust-wash', rustInk: '--rust-ink',
    rustContrast: '--rust-contrast', controlBorder: '--control-border', marker: '--marker', markerWash: '--marker-wash',
    accentWashStrong: '--accent-wash-strong', mutedWash: '--muted-wash', markerInk: '--marker-ink', well: '--well',
    danger: '--danger', dangerWash: '--danger-wash',
  };
  const same = (a: string | undefined, b: string) => assert.equal(a?.toLowerCase(), b.toLowerCase());
  for (const theme of ['light', 'dark'] as const) {
    const block = rule(theme === 'light' ? ':root' : '[data-theme="dark"]');
    for (const [k, prop] of Object.entries(baseKeys)) same(block[prop], THEME_TOKENS[theme][k as keyof (typeof THEME_TOKENS)['light']]);
    for (const key of FIXED) {
      const a = ACCENTS[key][theme];
      const r = rule(theme === 'light' ? `[data-accent="${key}"]` : `[data-theme="dark"][data-accent="${key}"]`);
      same(r['--menu'], a.menu);
      same(r['--menu-ink'], a.menuInk);
      same(r['--menu-active'], a.menuActive);
      same(r['--accent'], a.accent);
      same(r['--accent-contrast'], a.accentContrast);
      same(r['--accent-deep'], a.accentDeep);
      same(r['--accent-wash'], a.accentWash);
      const own = SCHEME_SURFACES[key]?.[theme];
      if (own) {
        const props: Record<string, string> = {
          paper: '--paper', well: '--well', surface: '--surface', ink: '--ink', muted: '--muted', mutedWash: '--muted-wash',
          controlBorder: '--control-border', rule: '--rule', chartNeutral: '--chart-neutral', menuLabel: '--menu-label', menuHeading: '--menu-heading',
        };
        for (const [k, prop] of Object.entries(props)) same(r[prop], own[k as keyof typeof own]);
      }
    }
  }
  // The default (red, light) is in :root too, so the page is right before preferences load.
  const root = rule(':root');
  same(root['--accent'], ACCENTS.red.light.accent);
  same(root['--accent-contrast'], ACCENTS.red.light.accentContrast);
  same(root['--menu'], ACCENTS.red.light.menu);
});

test('type, spacing and shape tokens are in :root with the spec values', () => {
  const root = rule(':root');
  const want: Record<string, string> = {
    '--text-page': '28px', '--text-section': '22px', '--text-box': '18px', '--text-sub': '16px', '--text-body': '16px',
    '--text-small': '13px', '--text-tiny': '12px', '--text-figure': '28px',
    '--space-1': '4px', '--space-2': '8px', '--space-3': '12px', '--space-4': '16px', '--space-5': '20px', '--space-6': '24px', '--space-7': '32px', '--space-8': '48px',
    '--radius-box': '6px', '--radius-control': '4px', '--radius-round': '999px', '--border': '1px', '--edge': '4px',
  };
  for (const [k, v] of Object.entries(want)) assert.equal(root[k], v, k);
  for (const c of ['t-page', 't-section', 't-box', 't-sub', 't-small', 't-tiny', 't-figure']) assert.match(css, new RegExp(String.raw`\.${c}\b`), c);
  const compact = rule('[data-density="compact"]');
  ['4px', '8px', '12px', '16px', '20px', '24px', '32px'].forEach((v, i) => assert.equal(compact[`--space-${i + 2}`], v, `compact --space-${i + 2}`));
});

test('danger reads 4.5:1 on its wash, the surface and the page, Light and Dark', () => {
  assert.equal(THEME_TOKENS.light.danger.toLowerCase(), '#9b1c1c');
  assert.equal(THEME_TOKENS.light.dangerWash.toLowerCase(), '#fbe4e4');
  assert.equal(THEME_TOKENS.dark.danger.toLowerCase(), '#ff9b9b');
  assert.equal(THEME_TOKENS.dark.dangerWash.toLowerCase(), '#3d1717');
  for (const t of ['light', 'dark'] as const) {
    const k = THEME_TOKENS[t];
    for (const [name, bg] of [['wash', k.dangerWash], ['surface', k.surface], ['page', k.paper]]) {
      assert.ok(contrastRatio(k.danger, bg) >= 4.5, `${t}: danger on the ${name}`);
    }
  }
});

test('no colour is hard-coded outside the token blocks, and the AI-proposed rules stay dashed', () => {
  const outside = css.replace(/(?:^|\n)(?::root|\[data-theme="dark"\](?:\[data-accent="\w+"\])?|\[data-accent="\w+"\])\s*\{[^}]*\}/g, '');
  const hard = outside.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g);
  assert.equal(hard, null, `hard-coded colours left: ${hard}`);
  assert.match(css, /\.ai-proposed \{[^}]*border: 1px dashed var\(--ink\)/);
  assert.match(css, /\.ai-answer \{[^}]*border: 1px dashed var\(--ink\)/);
  assert.match(css, /\.ai-label\.approved \{[^}]*border-style: solid/);
});

test('chart rules never use the accent, and the plot height is a token', () => {
  const chartRules = [...css.matchAll(/(?:^|\n)([^\n{}@]*\.chart[^\n{}]*)\{([^}]*)\}/g)];
  assert.ok(chartRules.length > 10, 'found the chart rules');
  // The accent and its washes are out; --accent-deep stays allowed, as the colour of every link (a legend word is one).
  for (const [, selector, body] of chartRules) assert.doesNotMatch(body, /var\(--accent(?!-deep)/, `${selector.trim()} uses the accent`);
  assert.equal(rule(':root')['--chart-height'], '14rem');
});

test('chart fills reach 3:1 against the chart surface, Light and Dark', () => {
  const toks = {
    light: rule(':root'),
    dark: { ...rule(':root'), ...rule('[data-theme="dark"]') },
    'crimson light': { ...rule(':root'), ...rule('[data-accent="crimson"]') },
    'crimson dark': { ...rule(':root'), ...rule('[data-theme="dark"]'), ...rule('[data-accent="crimson"]'), ...rule('[data-theme="dark"][data-accent="crimson"]') },
  };
  // The meanings a series tone maps to (done is "ok"), and the two plain fills of a series with no tone.
  const fills = ['--m-overdue', '--m-due-soon', '--m-blocked', '--m-ok', '--m-review', '--muted', '--control-border'];
  for (const t of Object.values(toks)) if (t['--chart-neutral'] === 'var(--muted)') t['--chart-neutral'] = t['--muted'];
  fills.push('--chart-neutral');
  for (const [theme, t] of Object.entries(toks)) {
    for (const f of fills) assert.ok(contrastRatio(t[f], t['--surface']) >= 3, `${theme}: ${f} on the surface`);
  }
});

test('saver: saves run in order, the last response wins, and a rollback never undoes a later success', async () => {
  const { createPrefsSaver } = await import('./prefs.ts');
  const shown: string[] = [];
  const calls: string[] = [];
  const gates: Record<string, () => void> = {};
  const fail = new Set<string>();
  const put = (p: typeof DEFAULT_PREFS) =>
    new Promise<typeof DEFAULT_PREFS>((resolve, reject) => {
      calls.push(p.accent);
      gates[p.accent] = () => (fail.has(p.accent) ? reject(new Error('no')) : resolve(p));
    });
  const saver = createPrefsSaver(put, (p) => shown.push(p.accent));
  saver.loaded(DEFAULT_PREFS);
  fail.add('blue');
  const a = saver.save({ ...DEFAULT_PREFS, accent: 'blue' });
  const b = saver.save({ ...DEFAULT_PREFS, accent: 'plum' });
  const aSettled = a.catch(() => 'failed');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, ['blue'], 'the second save waits for the first');
  gates.blue();
  assert.equal(await aSettled, 'failed');
  await new Promise((r) => setImmediate(r));
  gates.plum();
  await b;
  assert.deepEqual(calls, ['blue', 'plum']);
  assert.equal(shown.at(-1), 'plum', 'the failed first save did not roll back over the later one');

  // A failure of the latest save puts back the last saved copy.
  fail.add('slate');
  const c = saver.save({ ...DEFAULT_PREFS, accent: 'slate' });
  const cSettled = c.catch(() => 'failed');
  await new Promise((r) => setImmediate(r));
  gates.slate();
  assert.equal(await cSettled, 'failed');
  assert.equal(shown.at(-1), 'plum');
});

test('openChoice: a session choice beats the saved one, which beats the default', async () => {
  const { openChoice } = await import('./prefs.ts');
  assert.equal(openChoice({}, {}, 6, 'a'), false);
  assert.equal(openChoice({ a: true }, {}, 6, 'a'), true);
  assert.equal(openChoice({}, { a: true }, 6, 'a'), true);
  assert.equal(openChoice({ a: false }, { a: true }, 3, 'a'), false);
  assert.equal(openChoice({}, {}, 5, 'a'), true);
});

test('schemeChoices: the six fixed schemes, and Organisation only when its colour is usable', () => {
  assert.deepEqual(schemeChoices('light', null).map((c) => c.label), ['Red', 'Teal', 'Blue', 'Plum', 'Slate', 'Crimson']);
  assert.deepEqual(schemeChoices('light', '#ffd84a').map((c) => c.key), ['red', 'teal', 'blue', 'plum', 'slate', 'crimson'], 'an unusable colour is not offered');
  assert.equal(schemeChoices('light', null)[5].swatch, '#c8102e', 'the Crimson swatch');
  const withOrg = schemeChoices('dark', '#1f55a8');
  assert.deepEqual(withOrg.map((c) => c.label), ['Red', 'Teal', 'Blue', 'Plum', 'Slate', 'Crimson', 'Organisation']);
  assert.equal(withOrg[0].swatch, ACCENTS.red.dark.accent);
  assert.equal(withOrg[6].swatch, schemeFor({ theme: 'dark', accent: 'organisation', accentChosen: true }, '#1f55a8').tokens.accent);
});

test('the scheme shown as chosen is the one applied while the person has not chosen', () => {
  // A stored document from before accentChosen holds accent "teal" that the person never picked: Red (or Organisation) shows.
  const unchosen = { ...DEFAULT_PREFS, accent: 'teal' as const, accentChosen: false };
  assert.equal(schemeFor(unchosen, null).key, 'red');
  assert.equal(schemeFor(unchosen, '#1f55a8').key, 'organisation');
});

// ---- Tab styles (D135) ----

const tabRule = (style: string, rest: string) => rule(`:is([data-tabs="${style}"] .binder-tabs, .tabs-${style}) ${rest}`);

/** Every scheme in both themes, with the organisation scheme of some colours. */
function schemes(): { where: string; theme: 'light' | 'dark'; colour: (cssValue: string) => string }[] {
  const out = [];
  for (const theme of ['light', 'dark'] as const) {
    const all: [string, SchemeTokens, ReturnType<typeof surfacesFor>][] = FIXED.map((k) => [k, ACCENTS[k][theme], surfacesFor(k, theme)]);
    for (const c of ['#1f55a8', '#b0182e', '#0c6a6e', '#2a1a6a']) all.push([`organisation ${c}`, schemeFor({ ...DEFAULT_PREFS, theme }, c).tokens, THEME_TOKENS[theme]]);
    for (const [name, a, t] of all) {
      const vars: Record<string, string> = {
        '--paper': t.paper, '--surface': t.surface, '--ink': t.ink, '--muted': t.muted, '--muted-wash': t.mutedWash, '--control-border': t.controlBorder,
        '--accent': a.accent, '--accent-contrast': a.accentContrast, '--accent-deep': a.accentDeep, '--accent-wash': a.accentWash,
      };
      out.push({
        where: `${name} ${theme}`,
        theme,
        colour: (value: string) => {
          // The first colour token in the value: an edge shorthand starts with its width token.
          const v = [...value.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]).find((n) => vars[n]);
          assert.ok(v && vars[v], `a known colour token in "${value}"`);
          return vars[v];
        },
      });
    }
  }
  return out;
}

test('tab styles: three, boxes first, each with a plain name', () => {
  assert.deepEqual([...TAB_STYLES], ['boxes', 'grey', 'tinted']);
  assert.deepEqual(TAB_STYLES.map((s) => TAB_STYLE_LABELS[s]), ['Boxes', 'Grey dividers', 'Tinted dividers']);
});

test('tab styles: text 4.5:1 and edges 3:1 in every scheme, Light and Dark', () => {
  for (const style of TAB_STYLES) {
    const closed = tabRule(style, '.tab');
    const open = { ...closed, ...tabRule(style, '.tab.open') };
    for (const { where, colour } of schemes()) {
      const at = `${style}, ${where}`;
      const page = colour('var(--paper)');
      for (const [state, d] of [['closed', closed], ['open', open]] as const) {
        assert.ok(contrastRatio(colour(d.color), colour(d.background)) >= 4.5, `${at}: ${state} text`);
        assert.ok(contrastRatio(colour(d['border-color']), page) >= 3, `${at}: ${state} edge against the page`);
      }
      assert.ok(contrastRatio(colour(closed['border-color']), colour(closed.background)) >= 3, `${at}: closed edge against its tab`);
      if (open['border-top-color']) assert.ok(contrastRatio(colour(open['border-top-color']), page) >= 3, `${at}: open top edge`);
      if (style !== 'boxes') assert.ok(contrastRatio(colour(tabRule(style, '.tab-slot::after')['border-bottom']), page) >= 3, `${at}: the line below`);
    }
  }
});

test('tab styles: the count badge reads, and stands out from an open and a closed tab, in every scheme', () => {
  assert.equal(rule('.count-badge').border, 'var(--border) solid var(--mc, var(--muted))', 'the badge has its own edge');
  for (const style of TAB_STYLES) {
    const closed = tabRule(style, '.tab');
    const open = { ...closed, ...tabRule(style, '.tab.open') };
    for (const { where, theme, colour } of schemes()) {
      for (const m of Object.keys(MEANINGS) as Meaning[]) {
        const strong = MEANINGS[m].strong[theme];
        const wash = MEANINGS[m].wash[theme];
        assert.ok(contrastRatio(strong, wash) >= 4.5, `${m} ${theme}: badge number`);
        for (const d of [closed, open]) {
          const tab = colour(d.background);
          assert.ok(Math.max(contrastRatio(strong, tab), contrastRatio(wash, tab)) >= 3, `${style}, ${where}, ${m}: badge against its tab`);
        }
      }
    }
  }
});

test('tab styles: the open tab differs by weight and by size or edge, not colour alone', () => {
  for (const style of TAB_STYLES) {
    assert.equal(tabRule(style, '.tab.open')['font-weight'], 'var(--weight-strong)', `${style}: weight`);
    assert.equal(rule('.tab')['font-weight'], 'var(--weight-medium)', `${style}: a closed tab is lighter`);
    assert.equal(tabRule(style, '.tab')['border-width'], style === 'boxes' ? 'var(--edge-thin)' : 'var(--edge-thin) var(--edge-thin) 0', `${style}: strong edge`);
  }
  assert.notEqual(tabRule('boxes', '.tab.open').padding, tabRule('boxes', '.tab').padding, 'boxes: larger');
  assert.notEqual(tabRule('grey', '.tab.open').padding, tabRule('grey', '.tab').padding, 'grey: taller');
  assert.equal(tabRule('tinted', '.tab.open')['border-top-width'], 'calc(var(--edge) + var(--edge-thin))', 'tinted: a thick top edge');
  assert.equal(tabRule('boxes', '.tab')['border-radius'], 'var(--radius-pill)', 'a box, or a pill in Crimson');
  assert.equal(tabRule('boxes', '.tab.open')['text-decoration-line'], 'underline', 'boxes: the open tab is underlined, a mark beyond colour');
  // The token names resolve to a real weight gap.
  const weight = (t: string) => Number(css.match(new RegExp(`${t}:\\s*(\\d+);`))?.[1]);
  assert.ok(weight('--weight-strong') > weight('--weight-medium'), 'the open tab is heavier than a closed one');
  assert.match(css, /@media \(forced-colors: active\) \{[^@]*\.tab\.open/, 'forced colours mark the open tab');
});

test('menu, spacing and view choices have the server defaults and read an older document', async () => {
  const { menuOf, densityOf, viewsOf } = await import('./prefs.ts');
  assert.equal(DEFAULT_PREFS.menu, 'light');
  assert.equal(DEFAULT_PREFS.density, 'comfortable');
  assert.deepEqual(DEFAULT_PREFS.views, { work: 'board', workBy: 'status', myTasks: 'due', needsYou: 'table', timeline: 'gantt', homeLists: 'table', discussion: 'table', proposals: 'compact' });
  assert.equal(menuOf({}), 'light');
  assert.equal(menuOf({ menu: 'dark' }), 'dark');
  assert.equal(densityOf({}), 'comfortable');
  assert.equal(densityOf({ density: 'compact' }), 'compact');
  assert.deepEqual(viewsOf({}), DEFAULT_PREFS.views);
  assert.deepEqual(viewsOf({ views: { work: 'list' } }), { ...DEFAULT_PREFS.views, work: 'list' });
  assert.deepEqual(viewsOf({ views: { myTasks: 'nonsense' as never, needsYou: 'project' } }), { ...DEFAULT_PREFS.views, needsYou: 'project' });
});

test('views.timeline defaults to gantt and drops unknown values', async () => {
  const { viewsOf } = await import('./prefs.ts');
  assert.equal(DEFAULT_PREFS.views.timeline, 'gantt');
  assert.equal(viewsOf({}).timeline, 'gantt');
  for (const v of ['gantt', 'bars', 'list'] as const) assert.equal(viewsOf({ views: { timeline: v } }).timeline, v);
  for (const v of ['board', 'Gantt', 3, null]) assert.equal(viewsOf({ views: { timeline: v as never } }).timeline, 'gantt');
});

test('D181: tables are the default; a choice made earlier is kept, and an unknown one opens the table', async () => {
  const { viewsOf } = await import('./prefs.ts');
  const earlier = viewsOf({ views: { myTasks: 'board', needsYou: 'board', homeLists: 'rows', discussion: 'list', proposals: 'full' } });
  assert.deepEqual([earlier.myTasks, earlier.needsYou, earlier.homeLists, earlier.discussion, earlier.proposals], ['board', 'board', 'rows', 'list', 'full'], 'a choice made earlier is kept');
  const odd = viewsOf({ views: { needsYou: 'grid' as never, homeLists: 'board' as never, discussion: 'rows' as never, proposals: 'table' as never } });
  assert.deepEqual([odd.myTasks, odd.needsYou, odd.homeLists, odd.discussion, odd.proposals], ['due', 'table', 'table', 'table', 'compact'], 'none, or an unknown one, opens the table');
});

// ---- The light side menu, spacing and following the organisation (11a.2 spec 7, 8) ----

test('the light menu reads in every scheme, Light and Dark, including the organisation colour', async () => {
  const { LIGHT_MENUS, lightMenuFor } = await import('./prefs.ts');
  for (const theme of ['light', 'dark'] as const) {
    const all: [string, string, SchemeTokens][] = FIXED.map((k) => [k, LIGHT_MENUS[k][theme], ACCENTS[k][theme]]);
    for (const c of ['#1f55a8', '#b0182e', '#0c6a6e', '#2a1a6a', '#5a3a00']) {
      const prefs = { ...DEFAULT_PREFS, theme };
      all.push([`organisation ${c}`, lightMenuFor(prefs, c), schemeFor(prefs, c).tokens]);
    }
    all.push(['no organisation colour', lightMenuFor({ ...DEFAULT_PREFS, theme }, null), ACCENTS.red[theme]]);
    for (const [name, menu, a] of all) {
      const where = `${name} ${theme}`;
      const t = surfacesFor(FIXED.includes(name as FixedAccentKey) ? (name as FixedAccentKey) : 'organisation', theme);
      assert.ok(contrastRatio(t.ink, menu) >= 4.5, `${where}: item text`);
      assert.ok(contrastRatio(t.muted, menu) >= 4.5, `${where}: group headings`);
      assert.ok(contrastRatio(a.accentDeep, a.accentWash) >= 4.5, `${where}: the current item's text on its fill`);
      assert.ok(contrastRatio(a.accent, menu) >= 3, `${where}: the current item's edge and the focus ring`);
      assert.ok(contrastRatio(a.accent, a.accentWash) >= 3, `${where}: the current item's edge beside its fill`);
      assert.ok(contrastRatio(MEANINGS.review.strong[theme], MEANINGS.review.wash[theme]) >= 4.5, `${where}: the Reviews badge`);
    }
  }
});

test('styles.css carries the light menu of each scheme and the well behind board columns', async () => {
  const { LIGHT_MENUS } = await import('./prefs.ts');
  for (const theme of ['light', 'dark'] as const) {
    for (const key of FIXED) {
      const r = rule(theme === 'light' ? `[data-accent="${key}"]` : `[data-theme="dark"][data-accent="${key}"]`);
      assert.equal(r['--menu-light']?.toLowerCase(), LIGHT_MENUS[key][theme], `${key} ${theme}`);
    }
    assert.equal(rule(theme === 'light' ? ':root' : '[data-theme="dark"]')['--well']?.toLowerCase(), THEME_TOKENS[theme].well);
  }
  assert.equal(rule(':root')['--menu-light'], LIGHT_MENUS.red.light);
  assert.equal(THEME_TOKENS.light.paper, '#ffffff', 'white pages in Light');
  for (const theme of ['light', 'dark'] as const) {
    const t = THEME_TOKENS[theme];
    assert.ok(contrastRatio(t.ink, t.well) >= 4.5 && contrastRatio(t.muted, t.well) >= 4.5, `${theme}: text in a board column`);
  }
});

test('board columns and task boxes have edges of at least 3:1 against what is beside them (D143)', () => {
  // The edges use the theme's control border; the colour scheme does not change it, so Light and Dark cover every scheme.
  assert.equal(rule('.task-box')['border'], '1px solid var(--control-border)');
  assert.equal(rule('.board-col')['border'], '1px solid var(--control-border)');
  for (const t of FIXED.flatMap((k) => (['light', 'dark'] as const).map((th) => surfacesFor(k, th)))) {
    const theme = t.paper;
    // A column edge against the page and its own shading; a box edge against the column and the box.
    for (const bg of [t.paper, t.surface, t.well]) assert.ok(contrastRatio(t.controlBorder, bg) >= 3, `${theme}: board edge on ${bg}`);
  }
});

test('Follow the organisation saves accentChosen false: the organisation colour, or Red when it has none', async () => {
  const { followOrganisation } = await import('./prefs.ts');
  const teal: Prefs = { ...DEFAULT_PREFS, accent: 'teal', accentChosen: true };
  const back = followOrganisation(teal);
  assert.equal(back.accentChosen, false);
  assert.deepEqual({ ...back, accentChosen: true }, teal, 'nothing else changes');
  assert.equal(schemeFor(back, '#1f55a8').key, 'organisation');
  assert.equal(schemeFor(back, null).key, 'red');
  assert.equal(schemeFor(back, '#ffd84a').key, 'red', 'an unusable organisation colour gives Red');
});

test('resetting appearance resets the side menu and spacing too, and its wording names them', async () => {
  const { resetLabel } = await import('./prefs.ts');
  const mine: Prefs = { ...DEFAULT_PREFS, theme: 'dark', accent: 'plum', accentChosen: true, tabStyle: 'grey', menu: 'dark', density: 'compact', views: { ...DEFAULT_PREFS.views, work: 'list' } };
  const looks = resetPrefs(mine, ['appearance']);
  assert.deepEqual([looks.theme, looks.accent, looks.accentChosen, looks.tabStyle, looks.menu, looks.density], ['light', 'red', false, 'boxes', 'light', 'comfortable']);
  assert.deepEqual(looks.views, mine.views, 'view choices are not appearance');
  const other = resetPrefs(mine, ['home', 'leadership']);
  assert.deepEqual([other.menu, other.density], ['dark', 'compact']);
  const label = resetLabel(['appearance']);
  for (const word of ['colour scheme', 'light or dark', 'tab style', 'side menu', 'spacing']) assert.match(label.toLowerCase(), new RegExp(word), word);
  assert.equal(resetLabel(['home', 'leadership']), 'Reset to defaults');
  assert.match(resetLabel(['appearance', 'home']), /arrangement of your Home page/, 'My profile puts back the Home page too, and says so');
});

test('the My profile reset puts back appearance and the Home page arrangement, keeping the Home toggles', () => {
  const mine: Prefs = {
    ...DEFAULT_PREFS, theme: 'dark', menu: 'dark',
    home: { ...DEFAULT_PREFS.home, layout: { tiles: ['my.overdue'], charts: [], lists: ['list.needsYou'] }, hiddenLists: ['list.myTasks'], includeArchived: true },
  };
  const back = resetPrefs(mine, ['appearance', 'home']);
  assert.deepEqual([back.theme, back.menu], ['light', 'light']);
  assert.deepEqual(back.home, { ...DEFAULT_PREFS.home, includeArchived: true });
});

test('applyAppearance puts the menu and spacing on the root, and the organisation light menu', async () => {
  const { lightMenuFor } = await import('./prefs.ts');
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  const root = {
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    style: { setProperty: (k: string, v: string) => props.set(k, v), removeProperty: (k: string) => props.delete(k) },
  } as unknown as HTMLElement;
  applyAppearance({ ...DEFAULT_PREFS }, '#1f55a8', root);
  assert.deepEqual([attrs.get('data-menu'), attrs.get('data-density')], ['light', 'comfortable']);
  assert.equal(props.get('--menu-light'), lightMenuFor(DEFAULT_PREFS, '#1f55a8'));
  const { menu: _m, density: _d, ...older } = DEFAULT_PREFS;
  applyAppearance({ ...older, menu: 'dark', density: 'compact', accent: 'teal', accentChosen: true }, '#1f55a8', root);
  assert.deepEqual([attrs.get('data-menu'), attrs.get('data-density')], ['dark', 'compact']);
  assert.equal(props.size, 0);
  applyAppearance(older, null, root);
  assert.deepEqual([attrs.get('data-menu'), attrs.get('data-density')], ['light', 'comfortable'], 'an older document');
});

test('views stay reachable when preferences failed to load: this visit\'s choice, not saved', async () => {
  const { shownViews } = await import('./prefs.ts');
  const saved = { ...DEFAULT_PREFS, views: { ...DEFAULT_PREFS.views, myTasks: 'project' as const } };
  assert.deepEqual(shownViews(saved, true, { myTasks: 'due' }), saved.views, 'once loaded, the saved choice');
  assert.deepEqual(shownViews(DEFAULT_PREFS, false, { myTasks: 'due', work: 'list' }), { ...DEFAULT_PREFS.views, myTasks: 'due', work: 'list' });
  assert.deepEqual(shownViews(DEFAULT_PREFS, false, {}), DEFAULT_PREFS.views);
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  for (const f of ['./views/MyTasks.tsx', './views/Work.tsx', './views/Home.tsx', './views/Timeline.tsx']) {
    assert.doesNotMatch(read(f), /<select value=\{[\w.]+\} disabled=\{!(ready|prefsReady)\} /, `${f}: the View select opens when preferences failed`);
  }
});

test('the Follow the organisation hint gives the true reason for Red (C117)', () => {
  for (const theme of ['light', 'dark'] as const) {
    assert.equal(followHint({ theme }, '#1f55a8'), "The organisation's colour.");
    assert.equal(followHint({ theme }, null), 'Red, as the organisation has no colour of its own.');
    // A colour Kainow refuses (it cannot carry white text, as the organisation form says).
    assert.equal(followHint({ theme }, '#ffee58'), "Red, as the organisation's colour cannot be used here.");
  }
});

const saturationOf = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  return d === 0 ? 0 : (d / (1 - Math.abs(2 * l - 1))) * 100;
};

test('in Dark the side menu is neutral for every scheme and both menu choices', () => {
  assert.match(css, /\[data-theme="dark"\] \.side-menu\s*\{[^}]*background:\s*var\(--well\)/);
  assert.doesNotMatch(css, /\[data-theme="dark"\]\[data-menu="dark"\] \.side-menu\s*\{[^}]*background:\s*var\(--menu\)/);
  // the scheme-coloured dark menu is a Light-only rule
  assert.match(css, /\[data-theme="light"\]\[data-menu="dark"\] \.side-menu\s*\{[^}]*background:\s*var\(--menu\)/);
});

test('the current menu item reaches 3:1 against the menu: every scheme in Dark, Light dark menu, and organisation #1b1f3b and #000000', () => {
  // Light: the six schemes stay as they are (spec 5.3), so the 3:1 step applies to organisation colours only.
  const lights: [string, SchemeTokens][] = [];
  const darks: [string, SchemeTokens][] = FIXED.map((k) => [`${k} dark`, ACCENTS[k].dark]);
  for (const hex of ['#1b1f3b', '#000000']) {
    const r = deriveScheme(hex);
    assert.ok(r.ok, hex);
    if (!r.ok) return;
    lights.push([`${hex} light`, r.scheme]);
    darks.push([`${hex} dark`, darkOrganisation(r.scheme)]);
  }
  for (const [where, s] of lights) assert.ok(contrastRatio(s.menuActive, s.menu) >= 3, `${where}: menuActive ${s.menuActive} on menu ${s.menu}`);
  const { well } = THEME_TOKENS.dark;
  for (const [where, s] of darks) {
    assert.ok(contrastRatio(s.accent, well) >= 3, `${where}: the current item's fill ${s.accent} on the well`);
    assert.ok(contrastRatio(s.accentContrast, s.accent) >= 4.5, `${where}: item text ${s.accentContrast} on the fill ${s.accent}`);
    assert.ok(contrastRatio(s.accentContrast, s.accent) >= 3, `${where}: the item's edge inside its fill`);
  }
});

test('in Dark the current menu item is filled with the accent, with the accent text colour and focus ring', () => {
  assert.match(css, /\[data-theme="dark"\] \.side-menu a\[aria-current='page'\]\s*\{[^}]*background:\s*var\(--accent\);[^}]*color:\s*var\(--accent-contrast\)/);
  assert.match(css, /\[data-theme="dark"\] \.side-menu a\[aria-current='page'\]:focus-visible\s*\{[^}]*outline-color:\s*var\(--accent-contrast\)/);
});

test('a very dark organisation colour does not turn the Dark accent grey', () => {
  const r = deriveScheme('#1b1f3b');
  assert.ok(r.ok);
  if (!r.ok) return;
  const d = darkOrganisation(r.scheme);
  const { well, surface, paper } = THEME_TOKENS.dark;
  assert.ok(contrastRatio(d.accent, well) >= 3, d.accent);
  assert.ok(contrastRatio(d.accent, surface) >= 4.5, d.accent);
  assert.ok(contrastRatio(d.accent, paper) >= 4.5, d.accent);
  assert.ok(saturationOf(d.accent) >= 25, `saturation ${saturationOf(d.accent)} for ${d.accent}`);
});
