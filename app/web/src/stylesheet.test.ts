import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHART_HEIGHT } from './ui/chart.ts';

/**
 * The stylesheet guard (D174): outside the token blocks, type, spacing, radius and colour come from the tokens.
 * A declaration of a guarded size property may use only 0, auto, inherit, 100%, var(...), calc(...) of var(...) (negation as
 * `calc(-1 * var(--x))`, half a step as `/ 2`), a 1px or -1px hairline, em in the listed symbol rules, and the exceptions below.
 * Geometry (left, top, width, height, inset) is not guarded: the Gantt and timeline place their bars in rem there.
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

const SIZE_PROPS = /^(font|font-size|line-height|font-weight|border-radius|border-(top|bottom)-(left|right)-radius|border-(start|end)-(start|end)-radius|gap|row-gap|column-gap|margin(-(top|right|bottom|left|block|inline)(-(start|end))?)?|padding(-(top|right|bottom|left|block|inline)(-(start|end))?)?)$/;
const COLOUR_PROPS = /^(color|background|background-color|background-image|border|border-(top|right|bottom|left)|border(-(top|right|bottom|left))?-color|outline|outline-color|fill|stroke|box-shadow|text-shadow|text-decoration|text-decoration-color|caret-color|accent-color|column-rule|column-rule-color)$/;

/** Every CSS named colour. A bare one is a literal colour; transparent, currentColor, inherit and none are not named here. */
const NAMED_COLOURS = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue '
  + 'chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta '
  + 'darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink '
  + 'deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey '
  + 'honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow '
  + 'lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime '
  + 'limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen '
  + 'mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid '
  + 'palegoldenrod palegreen paleturquoise palevioletred papayawhip peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown '
  + 'salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato '
  + 'turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));

/** An exception: one property of one rule, with why. */
export interface Exception { selector: string; property: string; reason: string }

/** Every exception, with why. Keep this short: move a value onto a token instead where one fits. */
export const EXCEPTIONS: Exception[] = [
  { selector: '.signin .wordmark', property: 'font-size', reason: 'The sign-in wordmark is the logo at 2.6rem, larger than any type step.' },
  { selector: '.source', property: 'line-height', reason: 'Source text keeps 1.8 so the dotted passage marks on adjacent lines do not touch.' },
];

/** The rules whose symbols are sized in em, so they follow the text they sit in. */
const EM_SELECTORS = new Set(['.status-symbol', '.bar-legend .legend-symbol']);

const SIZE_WORDS = new Set(['0', 'auto', 'inherit', '100%', '1px', '-1px']);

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
  const tokens = withoutVars(value).replace(/calc\(/g, '(').match(/-?[0-9.]+[a-z%]*|[a-z][a-z-]*|[()*/+,-]/gi) ?? [];
  return tokens.filter((t, i) => {
    if (/^[()*/+,-]$/.test(t) || SIZE_WORDS.has(t)) return false;
    if (t === '-1' && tokens[i + 1] === '*') return false; // calc(-1 * var(--x)): negation
    if (t === '2' && tokens[i - 1] === '/') return false; // calc(var(--x) / 2): half a step
    if (EM_SELECTORS.has(selector) && /^-?[0-9.]+em$/.test(t)) return false;
    return true;
  });
}

/** The literal colours in a colour-bearing value, or []. */
export function colourLiterals(value: string): string[] {
  const v = withoutVars(value);
  const found = [...v.matchAll(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/gi)].map((m) => m[0]);
  for (const w of v.match(/\b[a-z]+\b/gi) ?? []) if (NAMED_COLOURS.has(w.toLowerCase())) found.push(w);
  return found;
}

/** Every offending declaration, as "selector { property: value }". */
export function offenders(text: string, exceptions: Exception[] = EXCEPTIONS): string[] {
  const allowed = new Set(exceptions.map((e) => `${e.selector}|${e.property}`));
  return declarations(text).filter((d) => !TOKEN_BLOCK.test(d.selector) && !allowed.has(`${d.selector}|${d.property}`)).flatMap((d) => {
    const bad = SIZE_PROPS.test(d.property) ? sizeLiterals(d.selector, d.value) : COLOUR_PROPS.test(d.property) ? colourLiterals(d.value) : [];
    return bad.length ? [`${d.selector} { ${d.property}: ${d.value} }`] : [];
  });
}

test('the guard reads declarations, tokens and exceptions', () => {
  const sheet = `:root { --space-2: 8px; }
    .a { padding: 0.5rem 1rem; margin: 0 auto; }
    @media (max-width: 600px) { .b { gap: var(--space-2); color: #fff; } }
    .c { border: 1px solid var(--rule); margin-top: calc(-1 * var(--space-2)); padding: calc(100% - 2rem); }
    .status-symbol { font-size: 0.9em; }
    .x-symbol { font-size: 0.9em; }
    .d { box-shadow: 0 6px 18px var(--shadow); background: transparent; line-height: 1.4; }
    .e { margin: calc(var(--space-2) * 1.5); padding: calc(var(--space-2) / 2); font: var(--weight-strong) var(--text-body)/1.5 var(--sans); }
    .f { color: rebeccapurple; text-shadow: 0 1px 0 white; background-image: linear-gradient(var(--a), var(--b)); border: 1px solid currentColor; }`;
  assert.deepEqual(offenders(sheet, []), [
    '.a { padding: 0.5rem 1rem }',
    '.b { color: #fff }',
    '.c { padding: calc(100% - 2rem) }',
    '.x-symbol { font-size: 0.9em }',
    '.d { line-height: 1.4 }',
    '.e { margin: calc(var(--space-2) * 1.5) }',
    '.e { font: var(--weight-strong) var(--text-body)/1.5 var(--sans) }',
    '.f { color: rebeccapurple }',
    '.f { text-shadow: 0 1px 0 white }',
  ]);
  assert.deepEqual(offenders('.a { padding: 1rem; margin: 1rem; }', [{ selector: '.a', property: 'padding', reason: 'test' }]), ['.a { margin: 1rem }']);
});

test('every exception names a property of a rule in the sheet and gives a reason', () => {
  const found = new Set(declarations(css).map((d) => `${d.selector}|${d.property}`));
  for (const e of EXCEPTIONS) {
    assert.ok(found.has(`${e.selector}|${e.property}`), `no ${e.property} in ${e.selector}`);
    assert.ok(e.reason.trim().length > 10 && !e.reason.includes('\n'), `a one-line reason for ${e.selector}`);
  }
  assert.equal(new Set(EXCEPTIONS.map((e) => `${e.selector}|${e.property}`)).size, EXCEPTIONS.length, 'no exception twice');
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
  for (const t of ['--weight-regular', '--weight-medium', '--weight-strong', '--leading-tight', '--leading-figure', '--leading-body']) {
    assert.equal(css.split(`${t}:`).length - 1, 1, t);
  }
});
