import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IS_TEST_RELEASE, RELEASE_FEEDBACK, testReleaseContent, userGuideLinks } from './release-info.ts';

const md = '# v0.1 known issues\n\n- One thing is slow.\n';
const build = (feedback: { issuesUrl: string; email: string } = RELEASE_FEEDBACK) => testReleaseContent({ version: '0.1.0', feedback, knownIssuesMarkdown: md });
const section = (c: ReturnType<typeof build>, heading: string) => {
  const s = c.sections.find((x) => x.heading === heading);
  assert.ok(s, `no section "${heading}"`);
  return s;
};
const allText = (c: ReturnType<typeof build>) => JSON.stringify(c);

test('the constants hold the Issues address and no email yet', () => {
  assert.equal(RELEASE_FEEDBACK.issuesUrl, 'https://github.com/NgohCH/sawitclean/issues/new/choose');
  assert.equal(RELEASE_FEEDBACK.email, '');
  assert.equal(IS_TEST_RELEASE, true);
});

test('the page names the running version and says it is a test release', () => {
  const c = build();
  assert.equal(c.title, 'About this test release');
  assert.match(c.versionLine, /0\.1\.0/);
  assert.match(c.versionLine, /test release/i);
});

test('the four headings come in order', () => {
  assert.deepEqual(build().sections.map((s) => s.heading), ['What this test release is', 'Known issues', 'What to try', 'How to send feedback']);
});

test('known issues carry the Markdown they were given, without its own title', () => {
  assert.equal(section(build(), 'Known issues').markdown, '- One thing is slow.');
});

test('what to try points at the user guide', () => {
  const s = section(build(), 'What to try');
  assert.ok((s.list ?? []).length >= 3);
});

test('the Issues link points at the constant; with no email there is no mailto and only Issues is named', () => {
  const c = build();
  const s = section(c, 'How to send feedback');
  assert.ok((s.links ?? []).some((l) => l.href === RELEASE_FEEDBACK.issuesUrl));
  assert.ok(!(s.links ?? []).some((l) => l.href.startsWith('mailto:')));
  assert.ok(!allText(c).includes('mailto:'));
  assert.ok(s.paragraphs.some((p) => /GitHub Issues/.test(p)));
  assert.ok(!s.paragraphs.some((p) => /email/i.test(p)));
});

test('with an email set there is a mailto link to it', () => {
  const s = section(build({ issuesUrl: RELEASE_FEEDBACK.issuesUrl, email: 'feedback@example.org' }), 'How to send feedback');
  assert.ok((s.links ?? []).some((l) => l.href === 'mailto:feedback@example.org' && l.text === 'feedback@example.org'));
  assert.ok((s.links ?? []).some((l) => l.href === RELEASE_FEEDBACK.issuesUrl));
});

test('it states what is and is not sent by itself and warns about what not to include', () => {
  const c = build();
  assert.ok(section(c, 'What this test release is').paragraphs.includes('Kainow sends no usage data or feedback anywhere by itself. It checks GitHub for new releases, and sends email and AI requests only as you set it up.'));
  assert.ok(section(c, 'How to send feedback').paragraphs.some((p) => /meeting content/.test(p) && /keys/.test(p) && /personal data/.test(p)));
});

test('What to try links the user guide in the release source at its tag, or on main for a build that is not a release', () => {
  const s = section(build(), 'What to try');
  assert.deepEqual((s.links ?? []).map((l) => l.href), [
    'https://github.com/NgohCH/sawitclean/blob/v0.1.0/docs/user-guide/README.md',
    'https://github.com/NgohCH/sawitclean/blob/v0.1.0/docs/user-guide/Kainow-User-Guide.pdf',
  ]);
  assert.match(userGuideLinks('0.1.0-rc.2')[0].href, /\/blob\/v0\.1\.0-rc\.2\/docs\/user-guide\/README\.md$/);
  for (const v of ['0.0.0', 'unknown', '']) assert.match(userGuideLinks(v)[0].href, /\/blob\/main\/docs\/user-guide\/README\.md$/, v);
});
