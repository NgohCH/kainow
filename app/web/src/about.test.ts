import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ABOUT_HREF, FALLBACK_ABOUT, LICENCE_STATEMENT, PUBLIC_SOURCE_URL, aboutLinks, readAbout, versionLine } from './about.ts';

const served = {
  name: 'Kainow',
  version: '1.2.3',
  licence: 'AGPL-3.0-only',
  sourceUrl: 'https://github.com/NgohCH/sawitclean/tree/v1.2.3',
  notices: { licence: '/LICENSE.txt', notice: '/NOTICE.txt', thirdParty: '/THIRD-PARTY-NOTICES.txt' },
};

test('the page offers the source code first, then the licence and the notices (AGPL-3.0 section 13)', () => {
  assert.match(LICENCE_STATEMENT, /AGPL-3\.0-only/);
  assert.deepEqual(
    aboutLinks(readAbout(served)).map((l) => [l.label, l.href, l.external]),
    [
      ['Source code', 'https://github.com/NgohCH/sawitclean/tree/v1.2.3', true],
      ['Licence (GNU AGPL-3.0)', '/LICENSE.txt', false],
      ['Copyright notice', '/NOTICE.txt', false],
      ['Third-party notices', '/THIRD-PARTY-NOTICES.txt', false],
    ],
  );
  assert.equal(versionLine(readAbout(served)), 'Version 1.2.3');
});

test('without the server, or with a strange answer, the source link is still the public repository', () => {
  assert.equal(aboutLinks(FALLBACK_ABOUT)[0].href, PUBLIC_SOURCE_URL);
  const odd = readAbout({ version: 'unknown', sourceUrl: 'javascript:alert(1)', notices: { licence: 'https://elsewhere.test/x', notice: null, thirdParty: '/THIRD-PARTY-NOTICES.txt' } });
  assert.equal(odd.sourceUrl, PUBLIC_SOURCE_URL);
  assert.equal(odd.licence, 'AGPL-3.0-only');
  assert.deepEqual(aboutLinks(odd).map((l) => l.label), ['Source code', 'Third-party notices']);
  assert.equal(versionLine(odd), 'Version not known');
  assert.deepEqual(readAbout(null).notices, { licence: null, notice: null, thirdParty: null });
});

test('an unreleased build says so instead of a version number', () => {
  assert.equal(versionLine(readAbout({ ...served, version: '0.0.0' })), 'Development build (0.0.0), not a release');
});

test('About is linked from the signed-in footer and before sign-in, not from the top bar', () => {
  const shell = readFileSync(new URL('./ui/AppShell.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
  const top = readFileSync(new URL('./ui/TopBar.tsx', import.meta.url), 'utf8');
  assert.equal(ABOUT_HREF, '#/about');
  assert.match(shell, /<footer className="foot">[\s\S]*href=\{ABOUT_HREF\}[\s\S]*<\/footer>/);
  assert.match(app, /export function AuthFrame[\s\S]*href=\{ABOUT_HREF\}/);
  assert.match(app, /if \(user === null\) \{\s*if \(path === ABOUT_HREF\) return <AboutSignedOut \/>/);
  assert.doesNotMatch(top, /ABOUT_HREF|#\/about/);
});
