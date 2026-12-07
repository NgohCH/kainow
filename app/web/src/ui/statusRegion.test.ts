import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './renderHarness.ts';

const m = await loadUi('status-region-test', ['parts.ts', 'meanings.ts', 'Notice.tsx', 'StatusRegion.tsx']);
const { Notice } = m['Notice.tsx'] as { Notice: never };
const { StatusRegion } = m['StatusRegion.tsx'] as { StatusRegion: never };

test('the status region is on the page while empty, so a later message is announced', () => {
  assert.equal(renderToStaticMarkup(h(StatusRegion, null)), '<div role="status"></div>');
});

test('a Notice inside a region with live={false} has no role of its own', () => {
  const out = renderToStaticMarkup(h(StatusRegion, null, h(Notice, { tone: 'success', live: false }, 'Saved.')));
  assert.match(out, /^<div role="status"><div class="notice notice-success">/);
  assert.equal(out.match(/role=/g)?.length, 1);
});

test('a Notice is live by default and live={false} drops the role for an error too', () => {
  assert.match(renderToStaticMarkup(h(Notice, { tone: 'error' }, 'x')), /role="alert"/);
  assert.match(renderToStaticMarkup(h(Notice, { tone: 'success' }, 'x')), /role="status"/);
  assert.doesNotMatch(renderToStaticMarkup(h(Notice, { tone: 'error', live: false }, 'x')), /role=/);
});

test('a Notice may take the alert role for a warning that must interrupt', () => {
  assert.match(renderToStaticMarkup(h(Notice, { tone: 'warning', role: 'alert' }, 'x')), /role="alert"/);
  assert.match(renderToStaticMarkup(h(Notice, { tone: 'warning' }, 'x')), /role="status"/);
});
