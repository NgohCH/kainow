import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHART_HEIGHT } from './ui/chart.ts';

/**
 * The stylesheet guard (D174): outside the token blocks, type, spacing, radius and colour come from the tokens.
 * A declaration of a guarded property may use only 0, auto, inherit, 100%, var(...), calc(...) of var(...), a 1px or -1px
 * hairline, em inside the symbol and sort-mark rules, and the values of the exceptions listed below.
 */

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

export interface Declaration { selector: string; property: string; value: string }

/** Every declaration in the sheet with the selector of its rule (comments dropped; @media and @supports blocks walked into). */
export function declarations(text: string): Declaration[] {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: Declaration[] = [];
  const stack: string[] = [];
  let buf = '';
  for (const ch of src) {
    if (ch === '{') { stack.push(buf.trim().replace(/\s+/g, ' ')); buf = ''; }
    else if (ch === '}' || ch === ';') {
      const at = stack[stack.length - 1];
      const colon = buf.indexOf(':');
      if (at !== undefined && !at.startsWith('@') && colon > 0) {
        out.push({ selector: at, property: buf.slice(0, colon).trim().toLowerCase(), value: buf.slice(colon + 1).replace(/\s*!important\s*$/, '').trim() });
      }
      buf = '';
      if (ch === '}') stack.pop();
    } else buf += ch;
  }
  return out;
}

/** The token blocks: their declarations are the token values themselves. */
const TOKEN_BLOCK = /^(:root|\[data-(theme|accent|density)[^\]]*\](\[data-(theme|accent)[^\]]*\])*)$/;

const SIZE_PROPS = /^(font-size|line-height|font-weight|border-radius|border-(top|bottom)-(left|right)-radius|gap|row-gap|column-gap|margin(-(top|right|bottom|left|block|inline)(-(start|end))?)?|padding(-(top|right|bottom|left|block|inline)(-(start|end))?)?)$/;
const COLOUR_PROPS = /^(color|background|background-color|border|border-(top|right|bottom|left)|border(-(top|right|bottom|left))?-color|outline|outline-color|fill|stroke|box-shadow|text-decoration|text-decoration-color|caret-color|accent-color|column-rule|column-rule-color)$/;

/** Colour words that name no colour of their own. */
const COLOUR_KEYWORDS = new Set(['transparent', 'currentcolor', 'inherit', 'none', 'initial']);
const NAMED_COLOURS = /\b(white|black|red|green|blue|yellow|orange|purple|grey|gray|silver|maroon|navy|teal|olive|lime|aqua|fuchsia|pink|brown)\b/i;

export interface Exception { selector: string; reason: string }

/** Every exception, by selector, with why. Keep this short: move a value onto a token instead where one fits. */
export const EXCEPTIONS: Exception[] = [
  { selector: '.tl-plot', reason: 'The right padding (4.5rem) must equal the right edge of .tl-overlay so the grid lines meet the bars.' },
  { selector: '.tl-run', reason: 'The run line sits on the 1.25rem marker lanes that the timeline places with calc(), so it keeps rem.' },
  { selector: '.gantt-label', reason: 'The indent per level (0.9rem) and the label text are fixed to the 1rem-per-day Gantt geometry.' },
  { selector: '.gantt-label-row .gantt-name', reason: 'The line height equals the 1.5rem expand button beside it so the rows line up.' },
];

/** Rules whose symbols are sized in em, so they follow the text they sit in. */
const EM_RULES = /symbol|sort-mark/;

/** Removes var(...) (with nested parentheses) from a value. */
function withoutVars(v: string): string {
  let out = '';
  for (let i = 0; i < v.length; i++) {
    if (v.startsWith('var(', i)) {
      let depth = 0;
      for (; i < v.length; i++) { if (v[i] === '(') depth++; else if (v[i] === ')' && --depth === 0) break; }
      out += ' ';
    } else out += v[i];
  }
  return out;
}

/** The literal parts of a guarded size value, or [] when it uses only the allowed values. */
export function sizeLiterals(selector: string, value: string): string[] {
  const words = withoutVars(value).replace(/calc\(([^()]*)\)/g, (_, inner: string) => (/[0-9.]+[a-z%]+/i.test(inner) ? ` calc(${inner}) ` : ' ')).split(/[\s,/]+/).filter(Boolean);
  return words.filter((w) => {
    if (['0', 'auto', 'inherit', '100%', '1px', '-1px'].includes(w)) return false;
    if (EM_RULES.test(selector) && /^-?[0-9.]+em$/.test(w)) return false;
    return true;
  });
}

/** The literal colours in a colour-bearing value, or []. */
export function colourLiterals(value: string): string[] {
  const v = withoutVars(value);
  const found = [...v.matchAll(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/gi)].map((m) => m[0]);
  const named = v.match(NAMED_COLOURS);
  if (named && !COLOUR_KEYWORDS.has(named[0].toLowerCase())) found.push(named[0]);
  return found;
}

/** Every offending declaration, as "selector { property: value }". */
export function offenders(text: string, exceptions: Exception[] = EXCEPTIONS): string[] {
  const allowed = new Set(exceptions.map((e) => e.selector));
  return declarations(text).filter((d) => !TOKEN_BLOCK.test(d.selector) && !allowed.has(d.selector)).flatMap((d) => {
    const bad = SIZE_PROPS.test(d.property) ? sizeLiterals(d.selector, d.value) : COLOUR_PROPS.test(d.property) ? colourLiterals(d.value) : [];
    return bad.length ? [`${d.selector} { ${d.property}: ${d.value} }`] : [];
  });
}

test('the guard reads declarations, tokens and exceptions', () => {
  const sheet = `:root { --space-2: 8px; }
    .a { padding: 0.5rem 1rem; margin: 0 auto; }
    @media (max-width: 600px) { .b { gap: var(--space-2); color: #fff; } }
    .c { border: 1px solid var(--rule); margin-top: calc(var(--space-2) * -1); padding: calc(100% - 2rem); }
    .x-symbol { font-size: 0.9em; }
    .d { box-shadow: 0 6px 18px var(--shadow); background: transparent; line-height: 1.4; }`;
  assert.deepEqual(offenders(sheet, []), [
    '.a { padding: 0.5rem 1rem }',
    '.b { color: #fff }',
    '.c { padding: calc(100% - 2rem) }',
    '.d { line-height: 1.4 }',
  ]);
  assert.deepEqual(offenders(sheet, [{ selector: '.a', reason: 'test' }, { selector: '.b', reason: 'test' }, { selector: '.c', reason: 'test' }, { selector: '.d', reason: 'test' }]), []);
});

test('every exception names a selector in the sheet and gives a reason', () => {
  const selectors = new Set(declarations(css).map((d) => d.selector));
  for (const e of EXCEPTIONS) {
    assert.ok(selectors.has(e.selector), `no rule ${e.selector}`);
    assert.ok(e.reason.trim().length > 10 && !e.reason.includes('\n'), `a one-line reason for ${e.selector}`);
  }
  assert.equal(new Set(EXCEPTIONS.map((e) => e.selector)).size, EXCEPTIONS.length, 'no exception twice');
});

test('outside the token blocks, type, spacing, radius and colour use the tokens', () => {
  assert.deepEqual(offenders(css), []);
});

test('the chart height in the code is the --chart-height token at a 16 px root', () => {
  const m = css.match(/--chart-height:\s*([0-9.]+)rem;/);
  assert.ok(m, 'the --chart-height token in rem');
  assert.equal(Number(m[1]) * 16, CHART_HEIGHT);
});

test('the weight and leading tokens are set once, in :root', () => {
  for (const t of ['--weight-regular', '--weight-medium', '--weight-strong', '--leading-tight', '--leading-body']) {
    assert.equal(css.split(`${t}:`).length - 1, 1, t);
  }
});
