/**
 * Writes THIRD-PARTY-NOTICES.txt to standard output: the production dependencies of one or more installed projects, and
 * any other bundled files with their own licence. Usage:
 *   node dist/notices/notices-cli.js "Server=/path/to/app" "Web app=/path/to/web" \
 *     "file:Noto Sans fonts|OFL-1.1=/path/to/OFL.txt"
 * A "file:" argument adds an entry to a section "Other bundled files"; its notice is that file.
 */
import { noticeFor, noticeForFile, productionPackageDirs, renderNotices, type PackageNotice } from './notices';

const sections: Array<{ title: string; packages: PackageNotice[] }> = [];
const files: PackageNotice[] = [];
for (const arg of process.argv.slice(2)) {
  const at = arg.indexOf('=');
  if (at < 1) throw new Error(`Expected "Title=/path/to/project" or "file:Name|Licence=/path/to/file", got: ${arg}`);
  const left = arg.slice(0, at);
  const path = arg.slice(at + 1);
  if (left.startsWith('file:')) {
    const [name, license] = left.slice('file:'.length).split('|');
    if (!name || !license) throw new Error(`Expected "file:Name|Licence=/path/to/file", got: ${arg}`);
    files.push(noticeForFile(name, license, path));
  } else {
    sections.push({ title: left, packages: productionPackageDirs(path).map(noticeFor) });
  }
}
if (files.length > 0) sections.push({ title: 'Other bundled files', packages: files });
if (sections.length === 0) {
  console.error('Usage: notices-cli "Title=/path/to/project" ... ["file:Name|Licence=/path/to/file" ...]');
  process.exit(2);
}
process.stdout.write(renderNotices(sections));
