// Checks the user guide's Markdown pages (the .md files directly in docs/user-guide/):
// relative links and images resolve, no address outside the dummy domains (example.org, example.com, any .example), no decision
// or catalogue numbers (D145, O14, Q05, C116, A12), no unfinished markers.
// Usage: node check-guide.mjs [guide folder]   (exit 1 when there are problems)
import { readdir, readFile, access } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED_HOSTS = ['example.org', 'example.com', 'github.com'];
const ALLOWED_URL_PREFIXES = ['https://github.com/NgohCH/sawitclean'];

const exists = (p) => access(p).then(() => true, () => false);

function hostAllowed(host) {
  host = host.toLowerCase();
  // The reserved .example top-level domain is never anyone's (external partners' dummy domains, such as partnerco.example).
  return host.endsWith('.example') || ALLOWED_HOSTS.some((h) => host === h || host.endsWith('.' + h));
}

export async function checkGuide(dir) {
  const problems = [];
  const files = (await readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => e.name)
    .sort();
  for (const file of files) {
    const lines = (await readFile(join(dir, file), 'utf8')).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const text = lines[i];
      const add = (rule, found) => problems.push({ file, line: i + 1, rule, text: found });

      for (const m of text.matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
        const [, bang, target] = m;
        if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue;
        const path = decodeURI(target.split('#')[0]);
        if (!(await exists(join(dir, path)))) add(bang ? 'image' : 'link', target);
      }
      for (const m of text.matchAll(/https?:\/\/([^/\s)>\]]+)[^\s)>\]]*/g)) {
        const url = m[0];
        if (ALLOWED_URL_PREFIXES.some((p) => url.startsWith(p))) continue;
        if (m[1].toLowerCase() === 'github.com' || !hostAllowed(m[1])) add('domain', url);
      }
      for (const m of text.matchAll(/\b[\w.+-]+@((?:[\w-]+\.)+[a-z]{2,})\b/gi)) {
        if (!hostAllowed(m[1])) add('domain', m[0]);
      }
      for (const m of text.matchAll(/\b[DOQCA]\d{2,3}\b/g)) add('decision-number', m[0]);
      for (const m of text.matchAll(/\b(TODO|TBD|XXX)\b/g)) add('unfinished', m[0]);
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..');
  const problems = await checkGuide(dir);
  for (const p of problems) console.log(`${p.file}:${p.line}  ${p.rule}  ${p.text}`);
  console.log(problems.length ? `${problems.length} problem(s)` : 'No problems');
  process.exit(problems.length ? 1 : 0);
}
