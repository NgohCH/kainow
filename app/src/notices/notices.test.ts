import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { noticeFor, noticeForFile, productionPackageDirs, renderNotices } from './notices';

function fakePackage(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'kainow-notice-'));
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
  return dir;
}

test('a package with a licence file carries that file as its notice', () => {
  const dir = fakePackage({
    'package.json': JSON.stringify({ name: 'left-pad', version: '1.3.0', license: 'WTFPL' }),
    'LICENSE.md': 'Copyright (c) 2014 Someone\nDo what you want.\n',
  });
  assert.deepEqual(noticeFor(dir), { name: 'left-pad', version: '1.3.0', license: 'WTFPL', text: 'Copyright (c) 2014 Someone\nDo what you want.' });
});

test('an MIT package without a licence file gets the MIT text with its author', () => {
  const dir = fakePackage({ 'package.json': JSON.stringify({ name: 'pgpass', version: '1.0.5', license: 'MIT', author: { name: 'Hannes Hörl' } }) });
  const n = noticeFor(dir);
  assert.equal(n.license, 'MIT');
  assert.match(n.text, /^Copyright \(c\) Hannes Hörl\n/);
  assert.match(n.text, /Permission is hereby granted, free of charge/);
  assert.match(n.text, /no licence file in the published package/);
});

test('a package without a licence file or a known licence points to its repository', () => {
  const dir = fakePackage({ 'package.json': JSON.stringify({ name: 'odd', version: '0.1.0', license: 'BSD', repository: 'github:someone/odd' }) });
  assert.equal(noticeFor(dir).text, 'Licence: BSD. The published package has no licence file; see github:someone/odd.');
});

test('renders each section with its packages sorted and once each', () => {
  const p = (name: string) => ({ name, version: '1.0.0', license: 'MIT', text: `${name} notice` });
  const out = renderNotices([{ title: 'Web app', packages: [p('react'), p('react-dom'), p('react')] }]);
  assert.match(out, /^Third-party components in Kainow\n/);
  assert.match(out, /Copyright \(C\) 2026 Ngoh Chee Hung/);
  assert.match(out, /== Web app \(2 components\) ==/);
  assert.ok(out.indexOf('--- react 1.0.0 (MIT) ---') < out.indexOf('--- react-dom 1.0.0 (MIT) ---'));
  assert.equal(out.split('--- react 1.0.0').length - 1, 1, 'react listed once');
  assert.match(out, /react-dom notice/);
});

test('a bundled file that is not a package carries its own licence file, listed without a version', () => {
  const dir = fakePackage({ 'OFL.txt': 'Copyright 2022 The Font Authors\r\nSIL Open Font License, Version 1.1\r\n' });
  const n = noticeForFile('Some Sans fonts', 'OFL-1.1', join(dir, 'OFL.txt'));
  assert.deepEqual(n, { name: 'Some Sans fonts', version: '', license: 'OFL-1.1', text: 'Copyright 2022 The Font Authors\nSIL Open Font License, Version 1.1' });
  assert.match(renderNotices([{ title: 'Other bundled files', packages: [n] }]), /--- Some Sans fonts \(OFL-1\.1\) ---/);
});

// Needs the web app's packages installed (npm ci in app/web); the server CI job installs only the server's. The image build
// runs the generator over both, and the web CI job checks the bundle.
const WEB_DIR = join(__dirname, '..', '..', 'web');
const SKIP_NO_WEB = existsSync(join(WEB_DIR, 'node_modules')) ? false : "app/web's packages are not installed";

test("the web app's production dependencies are what its bundle ships, without the build tools", { skip: SKIP_NO_WEB }, () => {
  const web = WEB_DIR;
  const names = productionPackageDirs(web).map((d) => noticeFor(d).name).sort();
  for (const n of ['react', 'react-dom', 'scheduler', '@fontsource-variable/instrument-sans', '@fontsource-variable/literata', '@fontsource-variable/inter']) assert.ok(names.includes(n), `${n} listed`);
  assert.ok(!names.includes('vite') && !names.includes('typescript'), 'build tools are not listed');
  assert.ok(productionPackageDirs(web).every((d) => basename(d) !== 'web'), 'the project itself is not listed');
});

test('the licence and notice copies in app/ match the repository root', () => {
  const app = join(__dirname, '..', '..');
  const root = join(app, '..');
  for (const f of ['LICENSE', 'NOTICE']) {
    const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    assert.equal(read(join(app, f)), read(join(root, f)), `app/${f} must be a copy of /${f}: the image is built from app/`);
  }
});
