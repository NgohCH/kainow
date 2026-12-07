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
  // Strip tags until none are left, so no tag can be rebuilt from the pieces of another.
  let name = /<button[^>]*>(.*?)<span class="tab-more-mark"/.exec(out)![1];
  for (let before = ''; before !== name; ) {
    before = name;
    name = name.replace(/<[^>]*>/g, '');
  }
  // Visible "3" (aria-hidden) plus the hidden words: the name reads "More 33 needs review" as text, so check the parts.
  assert.equal(name, 'More 33 needs review');
  assert.ok(out.includes('More <span class="count-badge'));
});

test('main-row tab badges use the one badge style, with words for a screen reader', () => {
  const out = renderToStaticMarkup(h(BinderTabs, { label: 'Project', tabs: [{ key: 'work', href: '#/p/work', text: 'Work', badge: { count: 2, meaning: 'overdue' } }], current: 'work' }));
  assert.ok(!out.includes('tab-badge'));
  assert.match(out, /Work <span class="count-badge m-overdue"><span aria-hidden="true">2<\/span><span class="visually-hidden">2 overdue<\/span>/);
});

test('the label names the open tab when it is under More, and the button is marked current', () => {
  const out = renderToStaticMarkup(h(BinderTabs, { label: 'Project', tabs, more, current: 'outputs' }));
  assert.ok(out.includes('More: Outputs'));
  assert.match(out, /<button[^>]*aria-current="page"/);
  assert.match(out, /<a[^>]*href="#\/p\/outputs"[^>]*aria-current="page"/);
});

test('the More list puts a space between a tab name and its count', () => {
  const out = renderToStaticMarkup(h(BinderTabs, { label: 'Project', tabs, more, current: 'overview' }));
  assert.match(out, /Deadline review <span class="count-badge m-review">/);
});

test('a count badge can cap the number it shows, and keeps the full count in its words', () => {
  const { CountBadge } = m['CountBadge.tsx'] as { CountBadge: never };
  assert.equal(renderToStaticMarkup(h(CountBadge, { count: 120, max: 99 })), '<span class="count-badge"><span aria-hidden="true">99+</span><span class="visually-hidden">120</span></span>');
  assert.equal(renderToStaticMarkup(h(CountBadge, { count: 0, max: 99 })), '');
  // The menu's Reviews count keeps its old words, "N waiting" (Task 15 review), while it is coloured as needing review.
  assert.equal(renderToStaticMarkup(h(CountBadge, { count: 3, meaning: 'review', word: 'waiting' })), '<span class="count-badge m-review"><span aria-hidden="true">3</span><span class="visually-hidden">3 waiting</span></span>');
});
