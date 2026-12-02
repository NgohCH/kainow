// Tests for scripts/history/rewrite.mjs and scan.mjs. Throwaway repositories in the OS
// temp folder only, with the fake terms examplecorp.test and EXC; never this repository.
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { LineSplitter, parseInput } from './terms.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REWRITE = join(HERE, 'rewrite.mjs');
const SCAN = join(HERE, 'scan.mjs');
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';
const BASE_ENV = { ...process.env, GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
// Two terms, the empty line that ends them, and y to the count confirmation.
const TERMS_IN = 'examplecorp.test\nEXC\n\ny\n';
const NOREPLY = '12345+NgohCH@users.noreply.github.com';
// The same matching the tools use: the domain anywhere, the short form not inside a longer word.
const TRACE = /examplecorp\.test|(?<![A-Za-z])EXC(?![A-Za-z])/i;

function sh(cmd, args, { cwd, input, env } = {}) {
  const r = spawnSync(cmd, args, { cwd, env: env ?? BASE_ENV, encoding: 'utf8', input, windowsHide: true, maxBuffer: 1 << 28 });
  return { code: r.error ? 127 : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '', missing: r.error?.code === 'ENOENT' };
}
function git(cwd, ...args) {
  const r = sh('git', args, { cwd });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function filterRepoMissing() {
  if (sh('git', ['filter-repo', '--version']).code === 0) return false;
  for (const py of ['python', 'python3']) if (sh(py, ['-m', 'git_filter_repo', '--version']).code === 0) return false;
  return 'git filter-repo is not installed (pip install git-filter-repo); skipping the rewrite tests';
}
const noGit = sh('git', ['--version']).missing ? 'git is not installed' : false;
const noFilterRepo = noGit || filterRepoMissing();
const hasPdftotext = !sh('pdftotext', ['-v']).missing;

/** A minimal zip (deflated entries) for the .docx fixture. */
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const docx = (text) =>
  zip([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="x"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`],
  ]);

/** A one-page PDF whose text sits in a compressed stream (so only pdftotext can see it). */
function pdf(text) {
  const content = deflateSync(Buffer.from(`BT /F1 12 Tf 72 720 Td (${text}) Tj ET`, 'latin1'));
  const objs = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'),
    Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`), content, Buffer.from('\nendstream')]),
    Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'),
  ];
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets = [];
  let pos = parts[0].length;
  objs.forEach((o, i) => {
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')]);
    offsets.push(pos);
    parts.push(b);
    pos += b.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
  return Buffer.concat(parts);
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 0), Buffer.from('IEND')]);

function commit(repo, message, who = { name: 'Dev One', email: 'dev@example.net' }) {
  git(repo, 'add', '-A');
  const env = { ...BASE_ENV, GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.email };
  const r = sh('git', ['commit', '-q', '-m', message], { cwd: repo, env });
  if (r.code !== 0) throw new Error(r.stderr);
}

/** A repository with the terms in a file, a message, an author email, a .docx, an SVG and a path. */
function makeRepo(root, name = 'clone') {
  const repo = join(root, name);
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  mkdirSync(join(repo, 'docs'));
  writeFileSync(join(repo, 'README.md'), '# Demo\n');
  writeFileSync(join(repo, 'code.js'), "throw new Exception('excluded');\n");
  commit(repo, 'Initial commit');
  writeFileSync(join(repo, 'notes.txt'), 'Contact ops@ExampleCorp.Test for access.\nThe EXC team owns this.\n');
  commit(repo, 'Add notes', { name: 'Ada Lovelace', email: 'ada@examplecorp.test' });
  writeFileSync(join(repo, 'docs', 'report.docx'), docx('Prepared for EXC'));
  writeFileSync(join(repo, 'docs', 'diagram.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><text>examplecorp.test</text></svg>\n');
  writeFileSync(join(repo, 'docs', 'screenshot.png'), PNG);
  commit(repo, 'Rollout for exc users');
  writeFileSync(join(repo, 'docs', 'examplecorp.test-plan.md'), 'Plan.\n');
  commit(repo, 'Add plan');
  const tagger = { ...BASE_ENV, GIT_COMMITTER_NAME: 'Release Bot', GIT_COMMITTER_EMAIL: 'rel@examplecorp.test' };
  assert.equal(sh('git', ['tag', '-a', 'v0.0.1', '-m', 'First tag'], { cwd: repo, env: tagger }).code, 0);
  git(repo, 'tag', 'other-tag');
  git(repo, 'tag', 'vendor-x'); // starts with v but is not a release tag
  git(repo, 'branch', 'exc-feature');
  return repo;
}

let root;
before(() => {
  root = mkdtempSync(join(tmpdir(), 'kainow-history-test-'));
});
after(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

const noTerm = (text, where) => assert.ok(!TRACE.test(text), `a term appeared in ${where}`);
function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe('scan.mjs', { skip: noGit }, () => {
  it('finds the terms in a file, a message, an author, a .docx, an SVG and a path; lists the PNG; never prints a term', () => {
    const repo = makeRepo(root, 'scan-hits');
    const r = sh('node', [SCAN, repo], { input: TERMS_IN });
    const out = r.stdout + r.stderr;
    assert.equal(r.code, 1, out);
    noTerm(out, 'scan output');
    const head = (subject) => git(repo, 'log', '--all', '--format=%H', `--grep=^${subject}$`).split('\n')[0];
    const notesC = head('Add notes');
    const rolloutC = head('Rollout for exc users');
    const planC = head('Add plan');
    assert.match(out, new RegExp(`${notesC} notes\\.txt`));
    assert.match(out, new RegExp(`${notesC} author`));
    assert.match(out, new RegExp(`${notesC} committer`));
    assert.match(out, new RegExp(`${rolloutC} message`));
    assert.match(out, new RegExp(`${rolloutC} docs/report\\.docx`));
    assert.match(out, new RegExp(`${rolloutC} docs/diagram\\.svg`));
    assert.match(out, new RegExp(`${planC} docs/\\[term\\]-plan\\.md`));
    assert.match(out, /docs\/screenshot\.png.*check by eye/);
    assert.match(out, /refs\/tags\/v0\.0\.1 tagger/);
    assert.doesNotMatch(out, /code\.js/, 'Exception is not the short form');
    assert.doesNotMatch(out, /README\.md/);
  });

  it('reads a PDF with pdftotext, and lists it for checking by eye when pdftotext is missing', () => {
    const repo = join(root, 'scan-pdf');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'brief.pdf'), pdf('Prepared for examplecorp.test'));
    commit(repo, 'Add brief');
    const missing = sh('node', [SCAN, repo], { input: TERMS_IN, env: { ...BASE_ENV, PDFTOTEXT: join(root, 'no-such-pdftotext') } });
    assert.equal(missing.code, 0, missing.stdout + missing.stderr);
    assert.match(missing.stdout, /brief\.pdf.*could not read: check by eye/);
    noTerm(missing.stdout + missing.stderr, 'scan output');
    if (hasPdftotext) {
      const found = sh('node', [SCAN, repo], { input: TERMS_IN });
      assert.equal(found.code, 1, found.stdout + found.stderr);
      assert.match(found.stdout, /brief\.pdf/);
      noTerm(found.stdout + found.stderr, 'scan output');
    }
  });

  it('reads a .gz by gunzipping it, and lists a .gz it cannot gunzip for checking by eye', () => {
    const repo = join(root, 'scan-gz');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'clean.sql.gz'), gzipSync(Buffer.from('INSERT INTO t VALUES (1);\n')));
    commit(repo, 'Add clean dump');
    const clean = sh('node', [SCAN, repo], { input: TERMS_IN });
    assert.equal(clean.code, 0, clean.stdout + clean.stderr);
    assert.doesNotMatch(clean.stdout, /clean\.sql\.gz/);
    writeFileSync(join(repo, 'reference.sql.gz'), gzipSync(Buffer.from("INSERT INTO users VALUES ('ops@examplecorp.test');\n")));
    writeFileSync(join(repo, 'broken.gz'), Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02, 0x03]));
    commit(repo, 'Add dumps');
    const r = sh('node', [SCAN, repo], { input: TERMS_IN });
    const out = r.stdout + r.stderr;
    assert.equal(r.code, 1, out);
    assert.match(out, /reference\.sql\.gz/);
    assert.match(out, /broken\.gz.*could not read: check by eye/);
    noTerm(out, 'scan output');
  });

  it('exits 2 with no terms or no directory', () => {
    const repo = makeRepo(root, 'scan-usage');
    assert.equal(sh('node', [SCAN, repo], { input: '\n' }).code, 2);
    assert.equal(sh('node', [SCAN], { input: TERMS_IN }).code, 2);
  });
});

describe('term input', { skip: noGit }, () => {
  it('treats \\r\\n (Enter on some terminals, or a paste) as one line end, also split across chunks', () => {
    const split = new LineSplitter();
    split.feed('examplecorp.test\r');
    split.feed('\nEXC\r\n');
    split.feed('\r\ny\r\n');
    assert.deepEqual(split.lines, ['examplecorp.test', 'EXC', '', 'y']);
    assert.deepEqual(parseInput(split.lines), { terms: ['examplecorp.test', 'EXC'], answer: 'y' });
    const lone = new LineSplitter();
    lone.feed('a\rb\n\n');
    assert.deepEqual(lone.lines, ['a', 'b', '']);
    assert.equal(new LineSplitter().feed('x\u0003'), 'interrupt');
  });

  it('reads every term from CRLF input, shows the count, and uses them all', () => {
    const repo = makeRepo(root, 'input-crlf');
    const r = sh('node', [SCAN, repo], { input: 'examplecorp.test\r\nEXC\r\n\r\ny\r\n' });
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /2 term\(s\) read\. Continue with 2 term\(s\)\? \[y\/N\]/);
    const rolloutC = git(repo, 'log', '--all', '--format=%H', '--grep=^Rollout for exc users$');
    assert.match(r.stdout, new RegExp(`${rolloutC} message`), 'the second term (only in that message) was used');
    noTerm(r.stdout + r.stderr, 'scan output');
  });

  it('stops with nothing done unless the count is confirmed with y', () => {
    const repo = makeRepo(root, 'input-unconfirmed');
    for (const answer of ['n\n', '', 'yes please\n']) {
      const scan = sh('node', [SCAN, repo], { input: `examplecorp.test\nEXC\n\n${answer}` });
      assert.equal(scan.code, 1);
      assert.match(scan.stderr, /2 term\(s\) not confirmed/);
      assert.doesNotMatch(scan.stdout, /Scanned/);
    }
    if (!noFilterRepo) {
      const before = git(repo, 'for-each-ref', '--format=%(refname) %(objectname)');
      const r = sh('node', [REWRITE, repo, '--noreply', NOREPLY], { input: 'examplecorp.test\nEXC\n\nn\n' });
      assert.equal(r.code, 1);
      assert.match(r.stderr, /not confirmed/);
      assert.equal(git(repo, 'for-each-ref', '--format=%(refname) %(objectname)'), before, 'no ref was changed');
    }
  });

  it('refuses a term holding ==> without echoing it', () => {
    const repo = makeRepo(root, 'input-arrow');
    const r = sh('node', [SCAN, repo], { input: 'examplecorp.test==>zzsecretzz\n\ny\n' });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /"==>"/);
    assert.doesNotMatch(r.stdout + r.stderr, /zzsecretzz/);
  });
});

describe('rewrite.mjs', { skip: noFilterRepo }, () => {
  it('rewrites a clone so the scan exits 0; emails become the no-reply address; terms never stored', () => {
    const repo = makeRepo(root, 'rewrite-ok');
    const tmp = join(root, 'rewrite-ok-tmp');
    mkdirSync(tmp);
    const env = { ...BASE_ENV, TEMP: tmp, TMP: tmp, TMPDIR: tmp };
    const r = sh('node', [REWRITE, repo, '--noreply', NOREPLY], { input: TERMS_IN, env });
    const out = r.stdout + r.stderr;
    assert.equal(r.code, 0, out);
    noTerm(out, 'rewrite output');

    assert.deepEqual(readdirSync(tmp), [], 'the temp folder is empty after the run');

    const refs = git(repo, 'for-each-ref', '--format=%(refname)').split('\n').sort();
    assert.deepEqual(refs, ['refs/heads/main', 'refs/tags/v0.0.1'], 'vendor-x, other-tag and exc-feature are gone');

    const authors = git(repo, 'log', '--all', '--format=%an <%ae>|%cn <%ce>').split('\n');
    assert.ok(authors.includes(`Ada Lovelace <${NOREPLY}>|Ada Lovelace <${NOREPLY}>`), authors.join('\n'));
    assert.ok(authors.includes('Dev One <dev@example.net>|Dev One <dev@example.net>'));

    assert.equal(readFileSync(join(repo, 'code.js'), 'utf8'), "throw new Exception('excluded');\n");
    assert.match(readFileSync(join(repo, 'notes.txt'), 'utf8'), /ops@example\.org[\s\S]*The ORG team/);
    assert.ok(existsSync(join(repo, 'docs', 'example.org-plan.md')));

    const scan = sh('node', [SCAN, repo], { input: TERMS_IN });
    assert.equal(scan.code, 0, scan.stdout + scan.stderr);
    assert.match(scan.stdout, /docs\/screenshot\.png.*check by eye/);
    noTerm(scan.stdout + scan.stderr, 'scan output');

    // Nothing left behind holds a term: no plain file in the clone, no git object at all.
    for (const f of walk(repo)) {
      if (statSync(f).size > 1 << 24) continue;
      noTerm(readFileSync(f).toString('latin1'), f);
    }
    const objects = sh('git', ['cat-file', '--batch-all-objects', '--batch'], { cwd: repo });
    assert.equal(objects.code, 0);
    noTerm(objects.stdout, 'a git object');
  });

  it('refuses a clone whose remote is NgohCH/kainow (URL, insteadOf alias, local path, file:// URL, relative path), a checkout with worktrees, and its own repository', () => {
    const viaOrigin = makeRepo(root, 'refuse-origin');
    git(viaOrigin, 'remote', 'add', 'origin', 'https://github.com/NgohCH/kainow.git');
    const withWorktree = makeRepo(root, 'refuse-worktree');
    git(withWorktree, 'worktree', 'add', '-q', join(root, 'refuse-worktree-wt'), 'exc-feature');
    const own = makeRepo(root, 'refuse-own');
    mkdirSync(join(own, 'scripts', 'history'), { recursive: true });
    for (const f of readdirSync(HERE)) if (f.endsWith('.mjs') && !f.endsWith('.test.mjs')) copyFileSync(join(HERE, f), join(own, 'scripts', 'history', f));
    commit(own, 'Add the scripts');
    const viaLocal = join(root, 'refuse-local');
    git(root, 'clone', '-q', own, viaLocal); // origin is a local path to the script's own repository
    const viaFileUrl = join(root, 'refuse-file-url');
    git(root, 'clone', '-q', own, viaFileUrl);
    git(viaFileUrl, 'remote', 'set-url', 'origin', pathToFileURL(own).href); // file:///C:/... on Windows
    const viaRelative = join(root, 'refuse-relative');
    git(root, 'clone', '-q', own, viaRelative);
    git(viaRelative, 'remote', 'set-url', 'origin', '../refuse-own'); // relative to the clone, not to the cwd
    const viaAlias = makeRepo(root, 'refuse-alias');
    git(viaAlias, 'config', 'url.https://github.com/.insteadOf', 'gh:');
    git(viaAlias, 'remote', 'add', 'upstream', 'gh:NgohCH/kainow.git');

    for (const [repo, script, why] of [
      [viaOrigin, REWRITE, /NgohCH\/kainow/],
      [withWorktree, REWRITE, /worktree/i],
      [own, join(own, 'scripts', 'history', 'rewrite.mjs'), /repository this script lives in/],
      [viaLocal, join(own, 'scripts', 'history', 'rewrite.mjs'), /NgohCH\/kainow/],
      [viaFileUrl, join(own, 'scripts', 'history', 'rewrite.mjs'), /NgohCH\/kainow/],
      [viaRelative, join(own, 'scripts', 'history', 'rewrite.mjs'), /NgohCH\/kainow/],
      [viaAlias, REWRITE, /remote "upstream" points at NgohCH\/kainow/],
    ]) {
      const before = git(repo, 'rev-parse', 'HEAD');
      const r = sh('node', [script, repo, '--noreply', NOREPLY], { input: TERMS_IN });
      assert.equal(r.code, 1, r.stdout + r.stderr);
      assert.match(r.stderr, why);
      noTerm(r.stdout + r.stderr, 'refusal');
      assert.equal(git(repo, 'rev-parse', 'HEAD'), before);
      assert.ok(git(repo, 'for-each-ref', '--format=%(refname)').includes('refs/tags/other-tag'), 'nothing was changed');
    }
  });

  it('exits 2 without --noreply or with a bad address', () => {
    const repo = makeRepo(root, 'rewrite-usage');
    assert.equal(sh('node', [REWRITE, repo], { input: TERMS_IN }).code, 2);
    assert.equal(sh('node', [REWRITE, repo, '--noreply', 'not-an-address'], { input: TERMS_IN }).code, 2);
  });
});
