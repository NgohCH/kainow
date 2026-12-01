/**
 * Third-party notices for what ships in a built Kainow: each production dependency's name, version,
 * licence and notice text (its licence file, or a fallback when the published package has none).
 * Used at image build time by notices-cli.ts (app/Dockerfile, stage `notices`); the running server serves the result at
 * /THIRD-PARTY-NOTICES.txt (src/about/about.ts). See docs/R20-REPOSITORY-NOTICES-CHECK-2026-12-01.md.
 */
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface PackageNotice {
  name: string;
  version: string;
  license: string;
  text: string;
}

const MIT_BODY = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

interface PackageJson {
  name?: string;
  version?: string;
  license?: unknown;
  licenses?: unknown;
  author?: unknown;
  repository?: unknown;
}

function licenceOf(pj: PackageJson): string {
  const l = pj.license ?? pj.licenses;
  if (typeof l === 'string') return l;
  if (Array.isArray(l)) return l.map((x) => (typeof x === 'string' ? x : (x as { type?: string }).type ?? '?')).join(' OR ');
  if (l && typeof l === 'object') return (l as { type?: string }).type ?? 'UNKNOWN';
  return 'UNKNOWN';
}

function authorOf(pj: PackageJson): string | null {
  const a = pj.author;
  // "Name <email> (url)": the name is everything before the first "<" or "(".
  if (typeof a === 'string') return a.split(/[<(]/, 1)[0].trim() || null;
  if (a && typeof a === 'object') return (a as { name?: string }).name ?? null;
  return null;
}

function repositoryOf(pj: PackageJson): string | null {
  const r = pj.repository;
  if (typeof r === 'string') return r;
  if (r && typeof r === 'object') return (r as { url?: string }).url ?? null;
  return null;
}

/** The notice for one installed package folder. */
export function noticeFor(pkgDir: string): PackageNotice {
  const pj = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as PackageJson;
  const name = pj.name ?? '?';
  const version = pj.version ?? '?';
  const license = licenceOf(pj);
  const file = readdirSync(pkgDir).find((f) => /^(licen[cs]e|copying)(\.|-|$)/i.test(f));
  if (file) {
    // A package that names no licence in package.json but ships the text (png-js): the text below is the licence.
    const named = license === 'UNKNOWN' ? 'licence text below; none named in package.json' : license;
    return { name, version, license: named, text: readFileSync(join(pkgDir, file), 'utf8').replace(/\r\n?/g, '\n').trim() };
  }
  if (license === 'MIT') {
    const holder = authorOf(pj) ?? `the authors of ${name}`;
    return {
      name,
      version,
      license,
      text: `Copyright (c) ${holder}\n\n${MIT_BODY}\n\n(MIT licence declared in package.json; there is no licence file in the published package.)`,
    };
  }
  const where = repositoryOf(pj) ?? `the ${name} package`;
  return { name, version, license, text: `Licence: ${license}. The published package has no licence file; see ${where}.` };
}

/** A file shipped in the image that is not an npm package (the PDF fonts in app/assets/fonts): its notice is that file. */
export function noticeForFile(name: string, license: string, file: string): PackageNotice {
  return { name, version: '', license, text: readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').trim() };
}

/** The folders of every production dependency installed under a project, as npm lists them. */
export function productionPackageDirs(projectDir: string): string[] {
  const options = { cwd: projectDir, encoding: 'utf8' as const, maxBuffer: 64 * 1024 * 1024 };
  // On Windows npm is a .cmd script, which only a shell runs; the command is fixed text, nothing from outside.
  const out =
    process.platform === 'win32'
      ? execSync('npm ls --omit=dev --all --parseable', options)
      : execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], options);
  const root = resolve(projectDir);
  return out
    .split(/\r?\n/)
    .filter((p) => p !== '' && resolve(p) !== root && existsSync(join(p, 'package.json')));
}

/** The text of THIRD-PARTY-NOTICES.txt. Each section lists its packages once, sorted by name and version. */
export function renderNotices(sections: Array<{ title: string; packages: PackageNotice[] }>): string {
  const lines = [
    'Third-party components in Kainow',
    '================================',
    '',
    'Kainow, Copyright (C) 2026 Ngoh Chee Hung, is licensed under the GNU Affero General Public License,',
    'version 3 only (AGPL-3.0-only). Source code: https://github.com/NgohCH/sawitclean',
    'It includes the components below, each under its own licence, with the notice that licence requires.',
  ];
  for (const s of sections) {
    const unique = new Map<string, PackageNotice>();
    for (const p of s.packages) unique.set(`${p.name}@${p.version}`, p);
    const sorted = [...unique.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
    lines.push('', '', `== ${s.title} (${sorted.length} ${sorted.length === 1 ? 'component' : 'components'}) ==`);
    for (const p of sorted) lines.push('', `--- ${p.version ? `${p.name} ${p.version}` : p.name} (${p.license}) ---`, '', p.text);
  }
  return lines.join('\n') + '\n';
}
