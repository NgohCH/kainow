import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { AuthFrame } from '../App.tsx';
import { COPYRIGHT, FALLBACK_ABOUT, LICENCE_STATEMENT, SOURCE_STATEMENT, aboutLinks, readAbout, versionLine, type AboutInfo } from '../about.ts';
import { PageHeader } from '../ui/PageHeader.tsx';
import { Box } from '../ui/Box.tsx';

/** GET /about, which needs no sign-in; until (or unless) it answers, the licence and the public repository are shown. */
function useAbout(): { info: AboutInfo; read: boolean } {
  const [info, setInfo] = useState<AboutInfo>(FALLBACK_ABOUT);
  const [read, setRead] = useState(false);
  useEffect(() => {
    let stale = false;
    api.get<unknown>('/about').then(
      (r) => !stale && setInfo(readAbout(r)),
      () => undefined,
    ).finally(() => !stale && setRead(true));
    return () => {
      stale = true;
    };
  }, []);
  return { info, read };
}

function AboutBody({ info, read }: { info: AboutInfo; read: boolean }) {
  return (
    <>
      <Box labelledBy="about-version" className="about-box">
        <h2 id="about-version" className="box-title">Kainow</h2>
        <p className="about-version" aria-live="polite">{read ? versionLine(info) : 'Reading the version…'}</p>
        <p className="meta">{COPYRIGHT}</p>
      </Box>
      <Box labelledBy="about-licence" className="about-box">
        <h2 id="about-licence" className="box-title">Licence and source code</h2>
        <p>{LICENCE_STATEMENT}</p>
        <p>{SOURCE_STATEMENT}</p>
        <ul className="about-links">
          {aboutLinks(info).map((l) => (
            <li key={l.label}>
              {l.external ? (
                <a href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>
              ) : (
                <a href={api.url(l.href)}>{l.label}</a>
              )}
              <span className="meta"> ({l.note})</span>
              {l.external && <span className="about-url">{l.href}</span>}
            </li>
          ))}
        </ul>
      </Box>
    </>
  );
}

/** The About page inside the signed-in frame (opened from the footer of every page). */
export function About() {
  const { info, read } = useAbout();
  return (
    <main className="page narrow">
      <PageHeader title="About Kainow" intro="The version running here, its licence, and where to get its source code." />
      <AboutBody info={info} read={read} />
    </main>
  );
}

/** The About page before sign-in, and while the organisation is being set up: in the frame of the sign-in page. */
export function AboutSignedOut() {
  const { info, read } = useAbout();
  return (
    <AuthFrame about={false}>
      <main className="auth-card wide about-card">
        <h1>About Kainow</h1>
        <AboutBody info={info} read={read} />
        <p><a href="#/">Back</a></p>
      </main>
    </AuthFrame>
  );
}
