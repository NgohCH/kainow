import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './renderHarness.ts';

const m = await loadUi('layouts-test', ['meanings.ts', 'StatusLabel.tsx', 'Box.tsx', 'parts.ts', 'FactsPanel.tsx', 'useMedia.ts', 'DetailLayout.tsx', 'TileRow.tsx', 'BoxGrid.tsx', 'StatTile.tsx', 'graphics.ts', 'StageFlow.tsx']);
const { Box } = m['Box.tsx'] as { Box: never };
const { FactsPanel } = m['FactsPanel.tsx'] as { FactsPanel: never };
const { DetailLayout } = m['DetailLayout.tsx'] as { DetailLayout: never };
const { TileRow } = m['TileRow.tsx'] as { TileRow: never };
const { BoxGrid } = m['BoxGrid.tsx'] as { BoxGrid: never };
const { StatTile } = m['StatTile.tsx'] as { StatTile: never };
const { StageFlow } = m['StageFlow.tsx'] as { StageFlow: never };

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

test('DetailLayout puts the facts aside first in the page below 900 px, so reading order matches what is drawn (audit M1)', () => {
  const g = globalThis as { window?: unknown };
  const before = g.window;
  g.window = { matchMedia: (q: string) => ({ matches: q === '(max-width: 899px)', addEventListener() {}, removeEventListener() {} }) };
  try {
    const out = renderToStaticMarkup(h(DetailLayout, { main: h('p', null, 'Main'), panel: h('p', null, 'Side'), panelLabel: 'Task details' }));
    assert.equal(out, '<div class="detail-layout"><aside class="facts-panel" aria-label="Task details"><p>Side</p></aside><div class="detail-main"><p>Main</p></div></div>');
  } finally {
    g.window = before;
  }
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

test('a StatTile shows its children after the note, inside its one link', () => {
  const out = renderToStaticMarkup(h(StatTile, { label: 'Tasks done', value: '3 of 4', note: 'n', href: '#/w' }, h('span', { className: 'pic' }, 'bar')));
  assert.match(out, /^<a class="stat-tile linked" href="#\/w">/);
  assert.ok(out.indexOf('stat-note') < out.indexOf('class="pic"'));
  assert.ok(out.indexOf('class="pic"') < out.indexOf('</a>'));
});

test('a StatTile with an empty word puts the symbol beside its label, with no wordless status mark', () => {
  const out = renderToStaticMarkup(h(StatTile, { label: 'Deferred', value: '1', meaning: 'deferred', word: '' }));
  assert.match(out, /<span class="stat-label"><span aria-hidden="true" class="status-symbol">[^<]+ <\/span>Deferred<\/span>/);
  assert.ok(!out.includes('status-label'));
  assert.match(renderToStaticMarkup(h(StatTile, { label: 'Status', value: 'Ready', meaning: 'ok', word: 'Ready' })), /class="status-label m-ok"/);
});

test('StageFlow takes the compact class only when asked', () => {
  const stages = [{ name: 'Plan', state: 'current' }];
  assert.match(renderToStaticMarkup(h(StageFlow, { stages, compact: true })), /^<div class="stage-flow compact">/);
  assert.match(renderToStaticMarkup(h(StageFlow, { stages })), /^<div class="stage-flow">/);
});

test('a Box takes a label for an untitled box and extra classes', () => {
  const out = renderToStaticMarkup(h(Box, { label: 'New project', className: 'change-form' }, 'x'));
  assert.equal(out, '<section class="box change-form" aria-label="New project">x</section>');
});

test('a bare Box drops the frame but keeps its name and classes', () => {
  assert.equal(renderToStaticMarkup(h(Box, { bare: true, labelledBy: 'h', className: 'catalogue-part' }, 'x')), '<section class="catalogue-part" aria-labelledby="h">x</section>');
  assert.equal(renderToStaticMarkup(h(Box, { bare: true, meaning: 'ok' }, 'x')), '<section>x</section>');
});

test('a Box can be another element and passes its other attributes through', () => {
  const out = renderToStaticMarkup(h(Box, { as: 'li', meaning: 'attention', className: 'leadership-card' }, 'x'));
  assert.equal(out, '<li class="box edge-left m-attention leadership-card">x</li>');
  const dialog = renderToStaticMarkup(h(Box, { as: 'div', role: 'alertdialog', labelledBy: 't', 'aria-describedby': 'd', tabIndex: -1 }, 'x'));
  assert.equal(dialog, '<div class="box" aria-labelledby="t" role="alertdialog" aria-describedby="d" tabindex="-1">x</div>');
});
