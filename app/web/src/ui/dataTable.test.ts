import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

// node:test cannot import .tsx, so DataTable.tsx and table.ts are compiled with TypeScript into node_modules/.cache
// (where react resolves) and imported from there.
const here = new URL('.', import.meta.url);
const out = new URL('../../node_modules/.cache/datatable-test/', here);
mkdirSync(out, { recursive: true });
const compile = (name: string) => {
  const src = readFileSync(new URL(name, here), 'utf8');
  const js = ts
    .transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } })
    .outputText.replace(/from '\.\/table\.ts'/g, "from './table.js'");
  writeFileSync(new URL(name.replace(/\.tsx?$/, '.js'), out), js);
};
compile('table.ts');
compile('DataTable.tsx');
writeFileSync(new URL('package.json', out), '{"type":"module"}');
const { DataTable } = (await import(pathToFileURL(fileURLToPath(new URL('DataTable.js', out))).href)) as { DataTable: unknown };

type R = { id: string; g: string; n: string };
const rows: R[] = [{ id: '1', g: 'A', n: 'one' }, { id: '2', g: 'B', n: 'two' }, { id: '3', g: 'A', n: 'three' }];
const base = { caption: 'Things', rows, rowKey: (r: R) => r.id, empty: 'None.' };
const cols = [{ key: 'n', header: 'Name', cell: (r: R) => r.n }, { key: 'g', header: 'Group', cell: (r: R) => r.g }];
const html = (props: Record<string, unknown>) => renderToStaticMarkup(h(DataTable as never, { ...base, columns: cols, ...props }));

test('the caption is the first child of the table; captionHidden puts it in visually-hidden', () => {
  assert.match(html({}), /<table[^>]*><caption[^>]*>Things<\/caption>/);
  assert.doesNotMatch(html({}), /<caption[^>]*visually-hidden/);
  assert.match(html({ captionHidden: true }), /<table[^>]*><caption[^>]*class="visually-hidden"[^>]*>Things<\/caption>/);
});

test('a column with a width gives a colgroup after the caption and the fixed class', () => {
  const out2 = html({ columns: [{ ...cols[0], width: '12rem' }, cols[1]] });
  assert.match(out2, /class="data-table fixed"/);
  assert.match(out2, /<\/caption><colgroup><col style="width:12rem"\/><col\/><\/colgroup>/);
  assert.doesNotMatch(html({}), /colgroup|data-table fixed/);
});

test('groupBy gives each group its own tbody with a rowgroup header first', () => {
  const out2 = html({ groupBy: { key: (r: R) => r.g, label: (k: string) => `Group ${k}` } });
  const bodies = [...out2.matchAll(/<tbody>(.*?)<\/tbody>/g)].map((m) => m[1]);
  assert.equal(bodies.length, 2);
  assert.match(bodies[0], /^<tr class="group-row"><th scope="rowgroup" colSpan="2">Group A<\/th><\/tr>/);
  assert.match(bodies[1], /^<tr class="group-row"><th scope="rowgroup" colSpan="2">Group B<\/th><\/tr>/);
  assert.equal((bodies[0].match(/scope="row"/g) ?? []).length, 2);
  assert.equal((bodies[1].match(/scope="row"/g) ?? []).length, 1);
});
