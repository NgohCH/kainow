#!/usr/bin/env node
/**
 * Rewrites a fresh clone's history so the organisation terms are gone (11b, Task 10):
 *
 *   node scripts/history/rewrite.mjs <fresh clone dir> --noreply <address>
 *
 * Run it on a fresh clone whose origin has been removed, never on a working checkout.
 * Asks for the terms on standard input (hidden on a terminal; one per line from a pipe;
 * an empty line ends them). Keeps only `main` and release tags (`v` then a digit), then runs git filter-repo:
 *  - file text, file paths, text inside .docx and other zip-based files, commit and tag
 *    messages: a domain-shaped term (it has a dot) becomes example.org, any other term ORG
 *    (case-insensitive; a short form only where it is not inside a longer word);
 *  - author, committer and tagger emails holding a term become the --noreply address;
 *    names stay, except that a term inside a name becomes its placeholder.
 * The --replace-text and --mailmap files live in a fresh temp folder deleted on exit (also on
 * error and on Ctrl+C). Terms are never printed: git filter-repo's output is redacted.
 * PDFs and images are not changed: scan.mjs finds or lists them afterwards.
 * Exit 0 done, 1 refused or failed, 2 usage.
 */
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catFile, git, identity, must, parseObject, readTerms, Refusal, run, tempFolder, termSource, placeholderFor, Usage } from './terms.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FORBIDDEN_REMOTE = /github\.com[/:]ngohch\/kainow(\.git)?\/?$/i;
/** Kept: main and release tags (v followed by a digit, so not vendor-x). */
const keep = (ref) => ref === 'refs/heads/main' || /^refs\/tags\/v[0-9]/.test(ref);
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

// Runs inside git filter-repo for every file change. It holds no term: it uses the
// --replace-text rules filter-repo has already loaded (value.apply_replace_text).
const FILE_INFO_CALLBACK = `
import io, zipfile
new_name = value.apply_replace_text(filename)
new_id = blob_id
if mode in (b'100644', b'100755', b'120000'):
  data = value.get_contents_by_identifier(blob_id)
  out = data
  if not value.is_binary(data):
    out = value.apply_replace_text(data)
  elif filename.lower().endswith((b'.docx', b'.docm', b'.dotx', b'.xlsx', b'.xlsm', b'.pptx', b'.pptm', b'.odt', b'.ods', b'.odp', b'.epub', b'.zip')):
    try:
      zin = zipfile.ZipFile(io.BytesIO(data))
      buf = io.BytesIO()
      changed = False
      with zipfile.ZipFile(buf, 'w') as zout:
        for info in zin.infolist():
          member = zin.read(info)
          if not value.is_binary(member):
            fixed = value.apply_replace_text(member)
            if fixed != member:
              changed = True
              member = fixed
          zout.writestr(info, member)
      if changed:
        out = buf.getvalue()
    except Exception:
      pass
  if out != data:
    new_id = value.insert_file_with_contents(out)
return (new_name, mode, new_id)
`;

function filterRepoCommand() {
  if (run('git', ['filter-repo', '--version']).code === 0) return ['git', ['filter-repo']];
  for (const py of ['python', 'python3', 'py']) {
    if (run(py, ['-m', 'git_filter_repo', '--version']).code === 0) return [py, ['-m', 'git_filter_repo']];
  }
  throw new Refusal('git filter-repo is not installed. Install it with: pip install git-filter-repo');
}

const same = (a, b) => {
  try {
    return realpathSync.native(a).toLowerCase() === realpathSync.native(b).toLowerCase();
  } catch {
    return false;
  }
};

/** Every refusal happens before the terms are asked for and before anything changes. */
function checkTarget(repo) {
  if (!existsSync(repo)) throw new Usage(`no such folder: ${repo}`);
  const top = git(repo, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) throw new Refusal(`not a git working folder: ${repo}`);
  if (!same(top.stdout.trim(), repo)) throw new Refusal(`give the top folder of the clone, not a folder inside it: ${top.stdout.trim()}`);

  const own = git(HERE, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const ownCommon = own.code === 0 ? own.stdout.trim() : null;
  /**
   * A remote that is a local path to the repository this script lives in counts as kainow too.
   * file:// URLs are converted properly (file:///C:/... on Windows); a relative path is taken
   * from the clone, as git does.
   */
  const isOwnPath = (url) => {
    let path;
    try {
      path = /^file:\/\//i.test(url) ? fileURLToPath(url) : resolve(repo, url);
    } catch {
      return false;
    }
    if (!ownCommon || !existsSync(path)) return false;
    const r = git(path, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    return r.code === 0 && same(r.stdout.trim(), ownCommon);
  };
  // `git remote get-url` expands url.<base>.insteadOf and pushInsteadOf, so an alias such as
  // gh:NgohCH/kainow is checked as the URL git would really use, for fetch and for push.
  for (const name of must(repo, ['remote']).split('\n').filter(Boolean)) {
    const urls = [
      ...git(repo, ['remote', 'get-url', '--all', name]).stdout.split('\n'),
      ...git(repo, ['remote', 'get-url', '--push', '--all', name]).stdout.split('\n'),
    ].filter(Boolean);
    if (urls.some((url) => FORBIDDEN_REMOTE.test(url) || isOwnPath(url))) {
      throw new Refusal(`remote "${name}" points at NgohCH/kainow. Use a fresh clone and run: git -C "${repo}" remote remove ${name}`);
    }
  }

  const targetCommon = must(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
  if (ownCommon && same(ownCommon, targetCommon)) {
    throw new Refusal('that is the repository this script lives in. Make a fresh clone (see docs/release/v0.1-runbook.md) and rewrite that.');
  }
  const worktrees = must(repo, ['worktree', 'list', '--porcelain']).split('\n').filter((l) => l.startsWith('worktree '));
  if (worktrees.length > 1 || existsSync(join(repo, '.claude', 'worktrees'))) {
    throw new Refusal('that checkout has other worktrees, so it is a working checkout, not a fresh clone.');
  }
  if (must(repo, ['status', '--porcelain']).trim()) throw new Refusal('the clone has uncommitted changes; use a fresh clone.');
  if (git(repo, ['rev-parse', '--verify', '-q', 'refs/heads/main']).code !== 0) throw new Refusal('the clone has no main branch.');
}

function parseArgs(argv) {
  const args = argv.slice(2);
  let dir = null;
  let noreply = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--noreply') noreply = args[++i] ?? null;
    else if (!args[i].startsWith('-') && dir === null) dir = args[i];
    else throw new Usage(`unknown argument: ${args[i]}`);
  }
  const usage = 'usage: node scripts/history/rewrite.mjs <fresh clone dir> --noreply <id>+<user>@users.noreply.github.com';
  if (!dir || !noreply) throw new Usage(usage);
  if (!EMAIL_RE.test(noreply)) throw new Usage(`--noreply must be an email address. ${usage}`);
  return { repo: resolve(dir), noreply };
}

let redact = (s) => s;

async function main(argv) {
  const { repo, noreply } = parseArgs(argv);
  checkTarget(repo);
  const filterRepo = filterRepoCommand();

  const terms = await readTerms();
  redact = (s) => terms.redact(s);
  if (terms.test(noreply)) throw new Usage('the --noreply address contains a term');

  // Keep only main and release tags.
  must(repo, ['checkout', '-q', 'main']);
  const refs = must(repo, ['for-each-ref', '--format=%(refname)']).split('\n').filter(Boolean);
  const dropped = refs.filter((r) => !keep(r));
  for (const r of dropped) must(repo, ['update-ref', '--no-deref', '-d', r]);
  console.log(`Kept main and ${refs.length - dropped.length - 1} release tag(s) (v<digit>...); removed ${dropped.length} other ref(s).`);

  // Identities that hold a term: email -> --noreply, name -> placeholders.
  const commits = must(repo, ['rev-list', '--all']).split('\n').filter(Boolean);
  const tagIds = must(repo, ['for-each-ref', '--format=%(objecttype) %(objectname)', 'refs/tags'])
    .split('\n')
    .filter((l) => l.startsWith('tag '))
    .map((l) => l.slice(4));
  const objects = catFile(repo, [...commits, ...tagIds]);
  const people = new Map();
  for (const { data } of objects.values()) {
    for (const h of parseObject(data).headers) {
      if (!/^(author|committer|tagger) /.test(h)) continue;
      const who = identity(h);
      if (who && (terms.test(who.name) || terms.test(who.email))) people.set(`${who.name}\0${who.email}`, who);
    }
  }
  const mailmap = [...people.values()].map(({ name, email }) => {
    const newEmail = terms.test(email) ? noreply : email;
    return `${terms.replace(name)} <${newEmail}> ${name} <${email}>`;
  });
  if (mailmap.some((l) => l.includes('#'))) throw new Refusal('a name or email holds "#", which a mailmap cannot carry; fix that identity by hand.');

  const tmp = tempFolder('kainow-rewrite-');
  try {
    const replaceFile = join(tmp.dir, 'replace-text');
    const mailmapFile = join(tmp.dir, 'mailmap');
    writeFileSync(replaceFile, terms.list.map((t) => `regex:(?i)${termSource(t)}==>${placeholderFor(t)}\n`).join(''), { mode: 0o600 });
    writeFileSync(mailmapFile, mailmap.map((l) => `${l}\n`).join(''), { mode: 0o600 });

    const [cmd, pre] = filterRepo;
    const args = [
      ...pre,
      '--force',
      '--replace-text', replaceFile,
      '--replace-message', replaceFile,
      '--mailmap', mailmapFile,
      '--file-info-callback', FILE_INFO_CALLBACK,
      '--replace-refs', 'delete-no-add',
    ];
    console.log(`Rewriting ${commits.length} commits with git filter-repo (${people.size} identities to map)...`);
    const r = run(cmd, args, repo);
    const output = redact(`${r.stdout}${r.stderr}`).replace(/\r(?!\n)/g, '\n');
    const last = output.split('\n').filter((l) => l.trim()).slice(-4);
    for (const l of last) console.log(`  ${l}`);
    if (r.code !== 0) throw new Error(`git filter-repo failed (${r.signal ?? r.code}); the clone may be half-rewritten: delete it and start again from a fresh clone.`);
  } finally {
    tmp.remove();
  }

  // No old object may survive (filter-repo repacks too; this makes it certain).
  must(repo, ['reflog', 'expire', '--expire=now', '--all']);
  must(repo, ['gc', '-q', '--prune=now']);

  const left = must(repo, ['for-each-ref', '--format=%(refname)']).split('\n').filter(Boolean);
  const stray = left.filter((r) => !keep(r));
  if (stray.length) throw new Error(`unexpected refs after the rewrite: ${stray.map(redact).join(', ')}`);
  console.log('Done. Now run: node scripts/history/scan.mjs ' + repo);
  return 0;
}

main(process.argv).then(
  (code) => process.exit(code),
  (e) => {
    console.error(`rewrite: ${redact(e.message)}`);
    process.exit(e instanceof Usage ? 2 : 1);
  },
);
