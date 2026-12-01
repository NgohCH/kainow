/**
 * What Kainow says about itself without sign-in (V0.1 hardening, R20): its version, its licence (AGPL-3.0-only) and where
 * the source code of the running version is (AGPL-3.0 section 13, the offer of source to people using it over a network),
 * and the three notice files the image carries: LICENSE, NOTICE and the generated THIRD-PARTY-NOTICES.txt.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_RELEASE_API, DEFAULT_RELEASE_REPO, type ReleaseSource } from '../config';

export const LICENCE = 'AGPL-3.0-only';

/** The public repository, used when nothing else says where the source is. */
export const DEFAULT_SOURCE_URL = `https://github.com/${DEFAULT_RELEASE_REPO}`;

export interface AboutInfo {
  name: 'Kainow';
  version: string;
  licence: typeof LICENCE;
  /** Where the source code of this running copy is. */
  sourceUrl: string;
  /** The notice files, served at these addresses (empty when the file is not in this installation). */
  notices: { licence: string | null; notice: string | null; thirdParty: string | null };
}

/** The served address of each notice file and the file it is, under the folder that holds them (/app in the image). */
export const NOTICE_FILES = [
  { path: '/LICENSE.txt', file: 'LICENSE', key: 'licence' },
  { path: '/NOTICE.txt', file: 'NOTICE', key: 'notice' },
  { path: '/THIRD-PARTY-NOTICES.txt', file: 'THIRD-PARTY-NOTICES.txt', key: 'thirdParty' },
] as const;

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RELEASE_RE = /^\d+\.\d+\.\d+$/;

/**
 * Where the source code of the running version is:
 * - KAINOW_SOURCE_URL when set (an http or https address): whoever runs a modified Kainow sets it to where their
 *   modified source is published;
 * - otherwise the GitHub repository the release check reads (KAINOW_RELEASE_REPO, default NgohCH/sawitclean), at the tag of
 *   the running release (v1.2.3) when the version is a release, or the repository itself for an unreleased build (0.0.0);
 * - otherwise (a release source that is not GitHub, or a malformed setting) the public repository.
 */
export function sourceUrlFor(env: NodeJS.ProcessEnv, release: ReleaseSource, version: string): string {
  const set = env.KAINOW_SOURCE_URL?.trim();
  if (set) {
    if (!/^https?:\/\/[^\s]+$/i.test(set)) throw new Error('KAINOW_SOURCE_URL must be an http or https address');
    return set;
  }
  if (release.api !== DEFAULT_RELEASE_API || !REPO_RE.test(release.repo)) return DEFAULT_SOURCE_URL;
  const repo = `https://github.com/${release.repo}`;
  return RELEASE_RE.test(version) && version !== '0.0.0' ? `${repo}/tree/v${version}` : repo;
}

/** The folder holding LICENSE, NOTICE and THIRD-PARTY-NOTICES.txt: /app in the image, app/ when run from the repository. */
export const defaultNoticesDir = (): string => resolve(__dirname, '..', '..');

export function aboutInfo(version: string, sourceUrl: string, noticesDir: string): AboutInfo {
  const notices = Object.fromEntries(NOTICE_FILES.map((n) => [n.key, existsSync(join(noticesDir, n.file)) ? n.path : null]));
  return { name: 'Kainow', version, licence: LICENCE, sourceUrl, notices: notices as AboutInfo['notices'] };
}

type Req = { method: string; url: string };
type Res = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string | Buffer): void;
};

/**
 * Express middleware answering GET /about (JSON) and the three notice files as plain text, with no sign-in: they hold
 * nothing about the organisation. A notice file missing from this installation falls through (404 from the API).
 */
export function aboutMiddleware(info: AboutInfo, noticesDir: string) {
  return (req: Req, res: Res, next: () => void): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const path = req.url.split('?')[0];
    if (path === '/about') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(info));
      return;
    }
    const notice = NOTICE_FILES.find((n) => n.path === path);
    if (!notice) return next();
    const file = join(noticesDir, notice.file);
    if (!existsSync(file)) return next();
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
  };
}
