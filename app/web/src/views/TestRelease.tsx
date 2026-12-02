import { PageHeader } from '../ui/PageHeader.tsx';
import { Box } from '../ui/Box.tsx';
import { RELEASE_FEEDBACK, testReleaseContent } from '../release-info.ts';
import knownIssues from '../release/v0.1-known-issues.md?raw';
import { Markdown } from './Markdown.tsx';

/** About this test release (D156): what v0.1 is, its known issues, what to try, and how to send feedback. Open to every signed-in person. */
export function TestRelease() {
  const c = testReleaseContent({ version: __APP_VERSION__, feedback: RELEASE_FEEDBACK, knownIssuesMarkdown: knownIssues });
  return (
    <main className="page test-release">
      <PageHeader title={c.title} intro={c.intro} />
      <Box title="Version">
        <p>{c.versionLine}</p>
      </Box>
      {c.sections.map((s) => (
        <Box key={s.heading} title={s.heading}>
          {s.paragraphs.map((p) => <p key={s.heading + "-" + p}>{p}</p>)}
          {s.markdown !== undefined && <Markdown markdown={s.markdown} idPrefix="known-issues" known={() => false} onMarker={() => undefined} />}
          {s.list && <ul>{s.list.map((i) => <li key={s.heading + "-" + i}>{i}</li>)}</ul>}
          {s.links && <ul>{s.links.map((l) => <li key={l.href}><a href={l.href}>{l.text}</a></li>)}</ul>}
        </Box>
      ))}
    </main>
  );
}
