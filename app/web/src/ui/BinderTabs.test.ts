import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './renderHarness.ts';

const m = await loadUi('bindertabs-test', ['meanings.ts', 'StatusLabel.tsx', 'parts.ts', 'CountBadge.tsx', 'moreTabs.ts', 'BinderTabs.tsx']);
const { BinderTabs } = m['BinderTabs.tsx'] as { BinderTabs: never };

const tabs = [{ key: 'overview', href: '#/p', text: 'Overview' }, { key: 'people', href: '#/p/people', text: 'People' }];
const more = [
  { key: 'outputs', href: '#/p/outputs', text: 'Outputs' },
  { key: 'deadline-review', href: '#/p/deadline-review', text: 'Deadline review', badge: { count: 3, meaning: 'review' } },
];

test('no More button when more is empty or missing', () => {
  assert.ok(!renderToStaticMarkup(h(BinderTabs, { label: 'Project', tabs, current: 'overview' })).includes('<button'));
  assert.ok(!renderToStaticMarkup(h(BinderTabs, { label: 'Project', tabs, more: [], current: 'overview' })).includes('<button'));
});

test('More is a closed disclosure button with a controlled list', () => {
  const out = renderToStaticMarkup(h(BinderTabs, { label: 'Project', tabs, more, current: 'overview' }));
  assert.match(out, /<button[^>]*aria-expanded="false"/);
  assert.match(out, /<button[^>]*aria-controls="[^"]+"/);
  assert.ok(!out.includes('role="menu"'));
  assert.match(out, /<ul[^>]*class="tab-more-list"[^>]*hidden/);
  // The hidden tab's badge shows on More, with its words.
  assert.match(out, /<button[^>]*>More<span class="count-badge/);
  assert.ok(out.includes('3 '));
});

test('the label names the open tab when it is under More, and the button is marked current', () => {
  const out = renderToStaticMarkup(h(BinderTabs, { label: 'Project', tabs, more, current: 'outputs' }));
  assert.ok(out.includes('More: Outputs'));
  assert.match(out, /<button[^>]*aria-current="page"/);
  assert.match(out, /<a[^>]*href="#\/p\/outputs"[^>]*aria-current="page"/);
});
