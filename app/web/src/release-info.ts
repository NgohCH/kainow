/**
 * The "About this test release" page (D156, 11b spec 5.3): its words and links, as plain data, so a test can read them
 * and the page only draws them. The Issues address and the feedback email live here, in one place.
 */

/** Where feedback goes. The email stays empty until the Product Owner supplies it; the release script refuses a final release without it. */
export const RELEASE_FEEDBACK = { issuesUrl: 'https://github.com/NgohCH/sawitclean/issues/new/choose', email: '' } as const;
export const IS_TEST_RELEASE = true;
/** Where the page is, reached from the person menu and the footer. */
export const TEST_RELEASE_HREF = '#/test-release';

export interface ReleaseSection {
  heading: string;
  paragraphs: string[];
  list?: string[];
  links?: { text: string; href: string }[];
  /** The known issues, as Markdown, without the file's own title (the box has one). */
  markdown?: string;
}
/** Where the user guide is published: in the release's own source at its tag, or on main for a build that is not a release. */
export function userGuideLinks(version: string): { text: string; href: string }[] {
  const ref = /^\d+\.\d+\.\d+(-rc\.[1-9]\d*)?$/.test(version) && version !== '0.0.0' ? `v${version}` : 'main';
  const base = `https://github.com/NgohCH/sawitclean/blob/${ref}/docs/user-guide`;
  return [
    { text: 'The user guide (chapters and quick starts by role)', href: `${base}/README.md` },
    { text: 'The user guide as one PDF', href: `${base}/Kainow-User-Guide.pdf` },
  ];
}

export interface ReleaseContent { title: string; intro: string; versionLine: string; sections: ReleaseSection[] }

export function testReleaseContent({ version, feedback, knownIssuesMarkdown }: {
  version: string;
  feedback: { readonly issuesUrl: string; readonly email: string };
  knownIssuesMarkdown: string;
}): ReleaseContent {
  const hasEmail = feedback.email.trim() !== '';
  const links = [{ text: 'Open a GitHub issue', href: feedback.issuesUrl }];
  if (hasEmail) links.push({ text: feedback.email, href: `mailto:${feedback.email}` });
  return {
    title: 'About this test release',
    intro: 'What this version of Kainow is, what is known to be rough, and how to tell us what you find.',
    versionLine: `Kainow version ${version}, a test release`,
    sections: [
      {
        heading: 'What this test release is',
        paragraphs: [
          `Version ${version} is an early release for people to install and try on their own, so that what does not work well shows up before a wider release. It is not yet the finished product.`,
          'Use it with sample or low-stakes material first. Things may change between test releases.',
          'Kainow sends no usage data or feedback anywhere by itself. It checks GitHub for new releases, and sends email and AI requests only as you set it up.',
        ],
      },
      {
        heading: 'Known issues',
        paragraphs: ['These are known already, so there is no need to report them again.'],
        markdown: knownIssuesMarkdown.replace(/^\s*#[^\n]*\n/, '').trim(),
      },
      {
        heading: 'What to try',
        paragraphs: ['The user guide explains each of these step by step.'],
        list: [
          'Sign in and set up your organisation, then invite a few people.',
          'Create a project and add tasks, with people and dates.',
          'Add meeting notes, read the proposals the AI drafts, and authorise or change them.',
          'Look at Home, My tasks and the project timeline, and see whether they show what you expect.',
          'Try it on a phone-sized screen and with the keyboard alone.',
        ],
        links: userGuideLinks(version),
      },
      {
        heading: 'How to send feedback',
        paragraphs: [
          hasEmail ? 'Send feedback by GitHub Issues or by email.' : 'Send feedback by GitHub Issues.',
          'Say which version you are using (shown above) and what you were doing. Please do not include meeting content, keys or personal data in a report.',
        ],
        links,
      },
    ],
  };
}
