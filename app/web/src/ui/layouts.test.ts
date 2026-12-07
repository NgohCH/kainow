import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './renderHarness.ts';

const m = await loadUi('layouts-test', ['meanings.ts', 'StatusLabel.tsx', 'Box.tsx', 'parts.ts', 'FactsPanel.tsx', 'DetailLayout.tsx', 'TileRow.tsx', 'BoxGrid.tsx']);
const { Box } = m['Box.tsx'] as { Box: never };
const { FactsPanel } = m['FactsPanel.tsx'] as { FactsPanel: never };
const { DetailLayout } = m['DetailLayout.tsx'] as { DetailLayout: never };
const { TileRow } = m['TileRow.tsx'] as { TileRow: never };
const { BoxGrid } = m['BoxGrid.tsx'] as { BoxGrid: never };

test('a Box without action keeps its old markup', () => {
  assert.equal(renderToStaticMarkup(h(Box, { title: 'Hello' }, 'x')), '<section class="box"><h2 class="box-title">Hello</h2>x</section>');
});

test('a Box with action puts title and action in a .box-head row', () => {
  const out = renderToStaticMarkup(h(Box, { title: 'Hello', action: h('a', { href: '#/x' }, 'Edit') }, 'x'));
  assert.match(out, /<div class="box-head"><h2 class="box-title">Hello<\/h2><a href="#\/x">Edit<\/a><\/div>x/);
});

test('a Box passes id and labelledBy to the section', () => {
  const out = renderToStaticMarkup(h(Box, { id: 'b1', labelledBy: 't1' }, 'x'));
  assert.match(out, /<section[^>]* id="b1"/);
  assert.match(out, /<section[^>]* aria-labelledby="t1"/);
});

test('DetailLayout renders main, then the labelled facts aside', () => {
  const out = renderToStaticMarkup(h(DetailLayout, { main: h('p', null, 'Main'), panel: h('p', null, 'Side'), panelLabel: 'Project facts' }));
  assert.equal(out, '<div class="detail-layout"><div class="detail-main"><p>Main</p></div><aside class="facts-panel" aria-label="Project facts"><p>Side</p></aside></div>');
});

test('FactsPanel lists only non-empty facts, then the children', () => {
  const out = renderToStaticMarkup(h(FactsPanel, { facts: [{ term: 'Owner', value: 'Aisyah' }, { term: 'Sponsor', value: null }, { term: 'Purpose', value: '' }, { term: 'Dept', value: 'Ops' }] }, h('button', null, 'Go')));
  assert.match(out, /<dl class="facts">/);
  assert.ok(out.includes('Owner') && out.includes('Dept'));
  assert.ok(!out.includes('Sponsor') && !out.includes('Purpose'));
  assert.ok(out.indexOf('</dl>') < out.indexOf('<button'));
  assert.ok(out.indexOf('Owner') < out.indexOf('Dept'));
});

test('TileRow and BoxGrid are plain wrappers with their classes', () => {
  assert.equal(renderToStaticMarkup(h(TileRow, null, 'a')), '<div class="tile-row">a</div>');
  assert.equal(renderToStaticMarkup(h(BoxGrid, null, 'a')), '<div class="box-grid">a</div>');
});
