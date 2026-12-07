import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { THEME_TOKENS } from '../prefs.ts';
import { contrastRatio } from './colour.ts';
import { MEANINGS, type Meaning } from './meanings.ts';
import { NOTICE_SYMBOL, buttonClass, countWords, fieldDescribedBy, noticeRole, type NoticeTone } from './parts.ts';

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

test('only an error notice is an alert', () => {
  const tones: NoticeTone[] = ['info', 'success', 'warning', 'error'];
  for (const t of tones) assert.equal(noticeRole(t), t === 'error' ? 'alert' : 'status');
  assert.deepEqual(NOTICE_SYMBOL, { info: 'ℹ', success: '✓', warning: '⚠', error: '✕' });
});

test('countWords gives the number, then the meaning word', () => {
  assert.equal(countWords(1), '1');
  assert.equal(countWords(3, 'overdue'), '3 overdue');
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
    assert.match(rule(`.field:has(> input[type='${t}']) > label`).font, /^400 var\(--text-body\)/);
  }
});

test('notice and field-error colours reach 4.5:1 in Light and Dark', () => {
  const tones: [string, Meaning][] = [['info', 'planned'], ['success', 'ok'], ['warning', 'attention']];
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
