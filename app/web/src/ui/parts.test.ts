import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MEANINGS, type Meaning } from './meanings.ts';
import { NOTICE_SYMBOL, buttonClass, countWords, noticeRole, type NoticeTone } from './parts.ts';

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
