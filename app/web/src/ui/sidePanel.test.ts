import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './renderHarness.ts';

const m = await loadUi('side-panel-test', ['meanings.ts', 'parts.ts', 'Button.tsx', 'SidePanel.tsx']);
const { SidePanel } = m['SidePanel.tsx'] as { SidePanel: never };

test('a side panel is a dialog named by its title, with a close button that says what it closes', () => {
  const out = renderToStaticMarkup(h(SidePanel, { title: 'Propose a task', onClose: () => undefined } as never, 'body'));
  assert.match(out, /^<dialog class="side-panel" aria-labelledby="([^"]+)-title">/);
  const id = /aria-labelledby="([^"]+)"/.exec(out)![1];
  assert.match(out, new RegExp(`<h2 id="${id}" class="box-title">Propose a task</h2>`));
  assert.match(out, /aria-label="Close: Propose a task"[^>]*>✕<\/button>/);
  assert.match(out, /body<\/dialog>$/);
});

test('the panel sits on the right at laptop size and covers the screen on a phone', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.side-panel \{[^}]*inset: 0 0 0 auto;[^}]*width: min\(var\(--panel-width\), 100%\)/);
  assert.match(css, /@media \(max-width: 767px\) \{ \.side-panel \{[^}]*width: 100%/);
});
