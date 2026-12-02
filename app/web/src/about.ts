/**
 * The About page (V0.1 hardening, R20): Kainow's version, its licence, the link to the source code of the running version
 * (AGPL-3.0 section 13 offers it to everyone using Kainow over a network) and the notice files the server serves. Read from
 * GET /about, which needs no sign-in; when it cannot be read the page still names the licence and the public repository.
 */

export const ABOUT_HREF = '#/about';

/** The public repository: the source link when the server's own answer cannot be read. */
export const PUBLIC_SOURCE_URL = 'https://github.com/NgohCH/sawitclean';

export const COPYRIGHT = 'Copyright (C) 2026 Ngoh Chee Hung';

export const LICENCE_STATEMENT =
  'Kainow is free software: you can redistribute it and change it under the terms of the GNU Affero General Public License, ' +
  'version 3 only (AGPL-3.0-only). It comes with no warranty.';

export const SOURCE_STATEMENT =
  'Everyone who uses Kainow, including over a network, may have its source code. The link below is the source of the version running here.';

export interface AboutInfo {
  name: string;
  version: string;
  licence: string;
  sourceUrl: string;
  notices: { licence: string | null; notice: string | null; thirdParty: string | null };
}

/** What the page shows before, or without, the server's answer. */
export const FALLBACK_ABOUT: AboutInfo = {
  name: 'Kainow',
  version: '',
  licence: 'AGPL-3.0-only',
  sourceUrl: PUBLIC_SOURCE_URL,
  notices: { licence: '/LICENSE.txt', notice: '/NOTICE.txt', thirdParty: '/THIRD-PARTY-NOTICES.txt' },
};

const isWebAddress = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\/\S+$/i.test(u);
const isServedPath = (u: unknown): u is string => typeof u === 'string' && /^\/[A-Za-z0-9._-]+\.txt$/.test(u);

/**
 * The server's answer, checked: an address that is not a web address (or a served notice path) is not linked, and a
 * missing source address falls back to the public repository, so the page never loses the offer of source.
 */
export function readAbout(raw: unknown): AboutInfo {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof AboutInfo, unknown>>;
  const n = (r.notices && typeof r.notices === 'object' ? r.notices : {}) as Record<string, unknown>;
  return {
    name: 'Kainow',
    version: typeof r.version === 'string' && r.version !== 'unknown' ? r.version : '',
    licence: typeof r.licence === 'string' && r.licence ? r.licence : FALLBACK_ABOUT.licence,
    sourceUrl: isWebAddress(r.sourceUrl) ? r.sourceUrl : PUBLIC_SOURCE_URL,
    notices: {
      licence: isServedPath(n.licence) ? n.licence : null,
      notice: isServedPath(n.notice) ? n.notice : null,
      thirdParty: isServedPath(n.thirdParty) ? n.thirdParty : null,
    },
  };
}

/** "Version 1.2.3", or "a development build" for 0.0.0 and an unknown version. */
export function versionLine(info: AboutInfo): string {
  if (!info.version) return 'Version not known';
  if (info.version === '0.0.0') return 'Development build (0.0.0), not a release';
  return `Version ${info.version}`;
}

export interface AboutLink {
  label: string;
  href: string;
  /** Said after the link: what it opens. */
  note: string;
  external: boolean;
}

/** The links of the page, in order: the source code, then each notice file this installation has. */
export function aboutLinks(info: AboutInfo): AboutLink[] {
  const links: AboutLink[] = [{ label: 'Source code', href: info.sourceUrl, note: 'opens the code repository in a new tab', external: true }];
  if (info.notices.licence) links.push({ label: 'Licence (GNU AGPL-3.0)', href: info.notices.licence, note: 'plain text', external: false });
  if (info.notices.notice) links.push({ label: 'Copyright notice', href: info.notices.notice, note: 'plain text', external: false });
  if (info.notices.thirdParty) links.push({ label: 'Third-party notices', href: info.notices.thirdParty, note: 'the licences of the components Kainow includes, plain text', external: false });
  return links;
}
