import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { THEME_TOKENS } from '../prefs.ts';
import { contrastRatio } from './colour.ts';
import { MEANINGS, type Meaning } from './meanings.ts';
import { NOTICE_SYMBOL, buttonClass, countWords, factsWithValues, fieldDescribedBy, noticeRole, type NoticeTone } from './parts.ts';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

/** The declarations of the rule whose selector is exactly `selector`. */
function rule(selector: string): Record<string, string> {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(m, `styles.css has a rule for ${selector}`);
  const out: Record<string, string> = {};
  for (const d of m[1].split(';')) {
    const i = d.indexOf(':');
    if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  }
  return out;
}

test('buttonClass names the variant and size', () => {
  assert.equal(buttonClass(), 'btn btn-plain');
  assert.equal(buttonClass('danger', 'small'), 'btn btn-danger btn-small');
  assert.equal(buttonClass('link'), 'btn btn-plain');
  assert.equal(buttonClass('main', 'normal', 'wide'), 'btn btn-main wide');
});

test('only an error notice is an alert, and a review notice (it holds forms) is no live region', () => {
  const tones: NoticeTone[] = ['info', 'success', 'warning', 'error'];
  for (const t of tones) assert.equal(noticeRole(t), t === 'error' ? 'alert' : 'status');
  assert.equal(noticeRole('review'), undefined);
  assert.deepEqual(NOTICE_SYMBOL, { info: 'ℹ', success: '✓', warning: '⚠', error: '✕', review: '◆' });
  assert.equal(rule('.notice-review')['border-left-color'], 'var(--m-review)');
  assert.equal(rule('.notice-review').background, 'var(--m-review-wash)');
});

test('countWords gives the number, then the meaning word', () => {
  assert.equal(countWords(1), '1');
  assert.equal(countWords(3, 'overdue'), '3 overdue');
  assert.equal(countWords(3, 'review', 'waiting'), '3 waiting');
  for (const m of Object.keys(MEANINGS) as Meaning[]) {
    assert.equal(countWords(2, m), `2 ${MEANINGS[m].word.toLowerCase()}`);
  }
});

test('stylesheet: danger button is outlined, targets are 24px, small text is the small token', () => {
  const d = rule('.btn-danger');
  assert.equal(d.color, 'var(--danger)');
  assert.equal(d['border-color'], 'var(--danger)');
  assert.ok(d.background === 'transparent' || d.background === 'none', 'danger has no fill');
  assert.ok(parseInt(rule('.btn')['min-height'], 10) >= 24);
  assert.match(rule('.btn-small')['font-size'], /--text-small/);
});

test('stylesheet: notice edge, error colours, count badge and field use the tokens', () => {
  assert.match(rule('.notice')['border-left'], /var\(--edge\)/);
  assert.match(rule('.notice-error')['border-left-color'], /var\(--danger\)/);
  assert.equal(rule('.notice-error').background, 'var(--danger-wash)');
  assert.equal(rule('.count-badge')['border-radius'], 'var(--radius-round)');
  assert.match(rule('.count-badge').font, /--text-tiny/);
});

test('stylesheet: main button text is the accent contrast, small padding is 4 by 8, links use the deep accent', () => {
  assert.equal(rule('.btn-main').color, 'var(--accent-contrast)');
  assert.equal(rule('.btn-small').padding, 'var(--space-1) var(--space-2)');
  assert.equal(rule('.btn-link').color, 'var(--accent-deep)');
});

test('stylesheet: tick-box and radio labels in a Field are 16px, weight 400', () => {
  for (const t of ['checkbox', 'radio']) {
    assert.match(rule(`.field:has(> input[type='${t}']) > label`).font, /^var\(--weight-regular\) var\(--text-body\)/);
  }
});

test('notice and field-error colours reach 4.5:1 in Light and Dark', () => {
  const tones: [string, Meaning][] = [['info', 'planned'], ['success', 'ok'], ['warning', 'attention'], ['review', 'review']];
  for (const theme of ['light', 'dark'] as const) {
    const t = THEME_TOKENS[theme];
    for (const [tone, m] of tones) {
      const wash = MEANINGS[m].wash[theme];
      assert.ok(contrastRatio(MEANINGS[m].strong[theme], wash) >= 4.5, `${tone} symbol on its wash, ${theme}`);
      assert.ok(contrastRatio(t.ink, wash) >= 4.5, `${tone} text on its wash, ${theme}`);
    }
    assert.ok(contrastRatio(t.danger, t.dangerWash) >= 4.5, `error symbol on its wash, ${theme}`);
    assert.ok(contrastRatio(t.ink, t.dangerWash) >= 4.5, `error text on its wash, ${theme}`);
    assert.ok(contrastRatio(t.danger, t.surface) >= 4.5, `field error on the surface, ${theme}`);
  }
});

test('fieldDescribedBy lists hint, error, then the control own ids', () => {
  assert.equal(fieldDescribedBy('f', {}), undefined);
  assert.equal(fieldDescribedBy('f', { hint: true }), 'f-hint');
  assert.equal(fieldDescribedBy('f', { hint: true, error: true }), 'f-hint f-error');
  assert.equal(fieldDescribedBy('f', { error: true, existing: 'x' }), 'f-error x');
});

test('factsWithValues drops empty values and keeps the order', () => {
  const facts = [{ term: 'A', value: 'x' }, { term: 'B', value: null }, { term: 'C', value: undefined }, { term: 'D', value: '' }, { term: 'E', value: 0 }, { term: 'F', value: 'y' }];
  assert.deepEqual(factsWithValues(facts).map((f) => f.term), ['A', 'E', 'F']);
});

/** The declarations of the rule for `selector` inside the @media block that starts with `header`. */
function mediaRule(header: string, selector: string): Record<string, string> {
  const start = css.indexOf(header);
  assert.ok(start >= 0, `styles.css has ${header}`);
  const esc = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&');
  const m = new RegExp(`${esc}\\s*\\{([^}]*)\\}`).exec(css.slice(start, start + 600));
  assert.ok(m, `${header} has a rule for ${selector}`);
  return Object.fromEntries(m[1].split(';').filter((d) => d.includes(':')).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
}

test('the detail layout is a main column and a 20rem panel, the panel first below 900px', () => {
  assert.match(rule('.detail-layout')['grid-template-columns'], /20rem/);
  assert.equal(rule('.detail-layout').gap, 'var(--space-6)');
  // The panel comes first in the page itself below 900 px (DetailLayout), never by CSS order (audit M1).
  assert.equal(mediaRule('@media (max-width: 899px) { .detail-layout', '.detail-layout')['grid-template-columns'], 'minmax(0, 1fr)');
  assert.ok(!/\.facts-panel\s*\{[^}]*\border:/.test(css), 'no CSS order on the facts panel');
  assert.equal(rule('.facts-panel').background, 'var(--well)');
});

test('tile rows and box grids stretch to equal height', () => {
  assert.equal(rule('.tile-row')['grid-template-columns'], 'repeat(auto-fit, minmax(max(8rem, calc((100% - 4 * var(--space-3)) / 5)), 1fr))');
  assert.equal(rule('.tile-row').gap, 'var(--space-3)');
  const shrink = rule('.stat-tile, .tile-row > *, .box-grid > .box');
  assert.equal(shrink['min-width'], '0');
  assert.equal(shrink['overflow-wrap'], 'anywhere');
  assert.equal(rule('.tile-row')['grid-auto-rows'], '1fr');
  assert.equal(rule('.box-grid')['grid-template-columns'], 'repeat(auto-fit, minmax(16rem, 1fr))');
  assert.equal(rule('.box-grid')['align-items'], 'stretch');
  assert.equal(rule('.box-grid > .box').height, '100%');
});

test('the old .panel alias of .box is gone (Task 15)', () => {
  assert.doesNotMatch(css, /\.panel\b/);
});
