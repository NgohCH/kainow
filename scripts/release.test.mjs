// Tests for scripts/release.mjs. Throwaway ed25519 keys and temp repositories only;
// nothing is pushed anywhere except to a temp bare "origin".
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'release.mjs');
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const SAWITCLEAN = 'https://github.com/NgohCH/sawitclean.git';
const slash = (p) => p.replace(/\\/g, '/');

function sh(cmd, args, cwd, input) {
  const r = spawnSync(cmd, args, { cwd, env: ENV, encoding: 'utf8', input, windowsHide: true });
  return { code: r.error ? 127 : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '', missing: r.error?.code === 'ENOENT' };
}
function git(cwd, ...args) {
  const r = sh('git', args, cwd);
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function toolsMissing() {
  if (sh('git', ['--version']).missing) return 'git is not installed';
  const dir = mkdtempSync(join(tmpdir(), 'kainow-rel-probe-'));
  try {
    const k = sh('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(dir, 'k')]);
    if (k.missing) return 'ssh-keygen is not installed';
    return k.code === 0 ? null : 'ssh-keygen cannot make an ed25519 key';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const skip = toolsMissing() ?? false;

const COMPOSE = `services:
  app:
    image: kainow-app:0.0.0
  db:
    image: postgres:16
  ops:
    image: kainow-ops:0.0.0
  updater:
    image: kainow-updater:0.0.0
`;
const CHANGELOG = `# Changelog

## Unreleased

- later

## 1.2.0

### Added

- the new thing

## 1.1.0

- older
`;

describe('scripts/release.mjs', { skip }, () => {
  let root;
  let n = 0;
  const made = [];
  before(() => {
    root = mkdtempSync(join(tmpdir(), 'kainow-rel-'));
  });
  after(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function newKey(name) {
    const priv = join(root, name);
    const r = sh('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', priv]);
    assert.equal(r.code, 0, r.stderr);
    const [type, b64] = readFileSync(`${priv}.pub`, 'utf8').trim().split(/\s+/);
    return { priv: slash(priv), line: `kainow-release namespaces="git" ${type} ${b64}` };
  }

  /** A bare origin plus a work clone on main with a signed-release-ready layout. */
  function setup({ signers, key, changelog = CHANGELOG, tags = [], email = 'feedback@example.org', security, remote = SAWITCLEAN }) {
    const id = ++n;
    const origin = join(root, `origin${id}.git`);
    const work = join(root, `work${id}`);
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'init', '-q', '-b', 'main', work);
    for (const [k, v] of [
      ['user.name', 'Release Test'],
      ['user.email', 'release@example.org'],
      ['core.autocrlf', 'false'],
      ['commit.gpgsign', 'false'],
      ['tag.gpgsign', 'false'],
      ['user.signingkey', key.priv],
    ]) git(work, 'config', k, v);
    // origin is configured as the real release repository; insteadOf sends its traffic to the temp bare repository.
    git(work, 'remote', 'add', 'origin', remote);
    git(work, 'config', `url.${slash(origin)}.insteadOf`, remote);
    const put = (rel, text) => {
      mkdirSync(dirname(join(work, rel)), { recursive: true });
      writeFileSync(join(work, rel), text);
    };
    put('app/package.json', JSON.stringify({ name: 'kainow-app', version: '1.1.0', private: true }, null, 2) + '\n');
    put('app/package-lock.json', JSON.stringify({ name: 'kainow-app', version: '1.1.0', lockfileVersion: 3, packages: { '': { name: 'kainow-app', version: '1.1.0' } } }, null, 2) + '\n');
    put('app/web/package.json', JSON.stringify({ name: 'kainow-web', version: '1.1.0' }, null, 2) + '\n');
    put('app/web/package-lock.json', JSON.stringify({ name: 'kainow-web', version: '1.1.0', lockfileVersion: 3, packages: { '': { name: 'kainow-web', version: '1.1.0' } } }, null, 2) + '\n');
    put('compose.yaml', COMPOSE.replace(/0\.0\.0/g, '1.1.0'));
    put('CHANGELOG.md', changelog);
    put('app/web/src/release-info.ts', `export const RELEASE_FEEDBACK = { issuesUrl: 'https://example.org/issues', email: '${email}' } as const;
`);
    put('SECURITY.md', security ?? `Email ${email || 'x'}\n`);
    put('release/release-signers', signers.map((k) => k.line).join('\n') + '\n');
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '-m', 'initial');
    git(work, 'push', '-q', 'origin', 'main');
    for (const t of tags) git(work, 'tag', t);
    made.push(work);
    return { origin, work };
  }

  const release = (work, ...args) => sh('node', [SCRIPT, ...args], work);

  it('refuses when not on main', () => {
    const key = newKey('k1');
    const { work } = setup({ signers: [key], key });
    git(work, 'checkout', '-q', '-b', 'topic');
    const r = release(work, '1.2.0', '--dry-run');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /main/);
  });

  it('refuses with a dirty tree', () => {
    const key = newKey('k2');
    const { work } = setup({ signers: [key], key });
    writeFileSync(join(work, 'README.md'), 'x\n');
    git(work, 'add', 'README.md');
    const r = release(work, '1.2.0', '--dry-run');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /uncommitted/);
  });

  it('refuses when the version is not greater than the last tag', () => {
    const key = newKey('k3');
    const { work } = setup({ signers: [key], key, tags: ['v1.2.0', 'v1.10.0'] });
    const r = release(work, '1.2.0', '--dry-run');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /not greater/);
    // 1.9.0 is below v1.10.0 (numeric, not text, comparison).
    assert.equal(release(work, '1.9.0', '--dry-run').code, 1);
  });

  it('refuses when user.signingkey is not in release/release-signers', () => {
    const listed = newKey('k4a');
    const other = newKey('k4b');
    const { work } = setup({ signers: [listed], key: other });
    const r = release(work, '1.2.0', '--dry-run');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /not listed/);
  });

  it('refuses when the signers file holds no key (as in the repository today)', () => {
    const key = newKey('k4c');
    const { work } = setup({ signers: [], key });
    writeFileSync(join(work, 'release/release-signers'), '# no key yet\n');
    git(work, 'commit', '-q', '-am', 'comment only');
    git(work, 'push', '-q', 'origin', 'main');
    const r = release(work, '1.2.0', '--dry-run');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /not listed/);
  });

  it('refuses without a CHANGELOG section for the version', () => {
    const key = newKey('k5');
    const { work } = setup({ signers: [key], key });
    const r = release(work, '1.3.0', '--dry-run');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /CHANGELOG/);
  });

  it('refuses a malformed version with a usage error', () => {
    const key = newKey('k5b');
    const { work } = setup({ signers: [key], key });
    assert.equal(release(work, '1.2', '--dry-run').code, 2);
    assert.equal(release(work, 'v1.2.0', '--dry-run').code, 2);
  });

  it('--dry-run sets versions and compose tags, commits, signs, verifies and pushes nothing', () => {
    const key = newKey('k6');
    const { origin, work } = setup({ signers: [key], key });
    const headBefore = git(work, 'rev-parse', 'HEAD');
    const clone = join(root, 'dry-clone');
    const r = release(work, '1.2.0', '--dry-run', '--clone-dir', clone);
    assert.equal(r.code, 0, r.stderr + r.stdout);

    for (const f of ['app/package.json', 'app/web/package.json']) {
      assert.equal(JSON.parse(readFileSync(join(clone, f), 'utf8')).version, '1.2.0', f);
    }
    for (const f of ['app/package-lock.json', 'app/web/package-lock.json']) {
      const lock = JSON.parse(readFileSync(join(clone, f), 'utf8'));
      assert.equal(lock.version, '1.2.0', f);
      assert.equal(lock.packages[''].version, '1.2.0', f);
    }
    assert.equal(git(clone, 'status', '--porcelain'), '', 'every versioned file is in the release commit');
    const compose = readFileSync(join(clone, 'compose.yaml'), 'utf8');
    for (const name of ['kainow-app', 'kainow-ops', 'kainow-updater']) assert.match(compose, new RegExp(`image: ${name}:1\\.2\\.0\\b`));
    assert.match(compose, /image: postgres:16\b/);

    assert.equal(git(clone, 'log', '-1', '--format=%s'), 'Release v1.2.0');
    assert.equal(git(clone, 'cat-file', '-t', 'v1.2.0'), 'tag');
    const raw = git(clone, 'cat-file', 'tag', 'v1.2.0');
    const message = raw.slice(raw.indexOf('\n\n') + 2, raw.indexOf('-----BEGIN SSH SIGNATURE-----')).trim();
    assert.equal(message, '### Added\n\n- the new thing');
    assert.equal(git(clone, 'rev-parse', 'v1.2.0^{commit}'), git(clone, 'rev-parse', 'HEAD'));

    // Verifies the way an installation does.
    const signers = join(clone, 'release/release-signers');
    const v = sh('git', ['-c', 'gpg.format=ssh', '-c', `gpg.ssh.allowedSignersFile=${slash(signers)}`, 'verify-tag', '--raw', 'v1.2.0'], clone);
    assert.equal(v.code, 0, v.stderr);
    assert.match(v.stdout + v.stderr, /Good "git" signature for kainow-release/);

    // Pushed nothing; the original repository is untouched.
    assert.equal(sh('git', ['tag', '-l'], origin).stdout.trim(), '');
    assert.equal(git(origin, 'rev-parse', 'main'), headBefore);
    assert.equal(git(work, 'rev-parse', 'HEAD'), headBefore);
    assert.equal(git(work, 'tag', '-l'), '');
  });

  it('refuses when an image: kainow- line would keep its old version, before committing anything', () => {
    const key = newKey('k8');
    const { work } = setup({ signers: [key], key });
    writeFileSync(join(work, 'compose.yaml'), COMPOSE.replace(/0\.0\.0/g, '1.1.0').replace('image: kainow-ops:1.1.0', 'image: "kainow-ops:1.1.0"'));
    git(work, 'commit', '-q', '-am', 'quoted image');
    git(work, 'push', '-q', 'origin', 'main');
    const clone = join(root, 'stale-clone');
    const r = release(work, '1.2.0', '--dry-run', '--clone-dir', clone);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /compose\.yaml has image lines that would not carry 1\.2\.0: image: "kainow-ops:1\.1\.0"/);
    assert.equal(git(clone, 'log', '-1', '--format=%s'), 'quoted image', 'no release commit');
    assert.equal(JSON.parse(readFileSync(join(clone, 'app/package.json'), 'utf8')).version, '1.1.0', 'nothing written');
  });

  it('refuses a release signed only by a key the previous release does not trust (final review #7)', () => {
    const old = newKey('k9a');
    const fresh = newKey('k9b');
    const { work } = setup({ signers: [old], key: fresh, tags: ['v1.1.0'] });
    // After v1.1.0 the new key replaces the old one in the file; installations on v1.1.0 still trust only the old key.
    writeFileSync(join(work, 'release/release-signers'), fresh.line + '\n');
    git(work, 'commit', '-q', '-am', 'rotate to the new key only');
    git(work, 'push', '-q', 'origin', 'main');
    const r = release(work, '1.2.0', '--dry-run');
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /does not verify against release\/release-signers of v1\.1\.0/);

    // Signed by the old key while the file lists both: accepted.
    const both = setup({ signers: [old], key: old, tags: ['v1.1.0'] });
    writeFileSync(join(both.work, 'release/release-signers'), [old.line, fresh.line].join('\n') + '\n');
    git(both.work, 'commit', '-q', '-am', 'add the new key');
    git(both.work, 'push', '-q', 'origin', 'main');
    const ok = release(both.work, '1.2.0', '--dry-run');
    assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  });

  it('answering no makes no push', () => {
    const key = newKey('k7');
    const { origin, work } = setup({ signers: [key], key });
    const headBefore = git(work, 'rev-parse', 'HEAD');
    const r = sh('node', [SCRIPT, '1.2.0'], work, 'no\n');
    assert.equal(r.code, 1);
    assert.match(r.stdout, /Push v1\.2\.0 to origin and create the GitHub release\? \(yes\/no\)/);
    assert.equal(sh('git', ['tag', '-l'], origin).stdout.trim(), '');
    assert.equal(git(origin, 'rev-parse', 'main'), headBefore);
  });

  const RC_LOG = '# Changelog\n\n## 0.1.0-rc.1\n\n- the test release\n\n## 0.1.0\n\n- final\n';

  it('accepts a release candidate version, refuses rc.0 and other suffixes', () => {
    const key = newKey('k10');
    const { work } = setup({ signers: [key], key, changelog: RC_LOG, email: '' });
    assert.equal(release(work, '0.1.0-rc.0', '--dry-run').code, 2);
    assert.equal(release(work, '0.1.0-rc.01', '--dry-run').code, 2);
    assert.equal(release(work, '0.1.0-beta.1', '--dry-run').code, 2);
    const clone = join(root, 'rc-clone');
    const r = release(work, '0.1.0-rc.1', '--dry-run', '--clone-dir', clone);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(JSON.parse(readFileSync(join(clone, 'app/package.json'), 'utf8')).version, '0.1.0-rc.1');
    assert.equal(JSON.parse(readFileSync(join(clone, 'app/package-lock.json'), 'utf8')).packages[''].version, '0.1.0-rc.1');
    assert.match(readFileSync(join(clone, 'compose.yaml'), 'utf8'), /image: kainow-app:0\.1\.0-rc\.1\b/);
    assert.equal(git(clone, 'log', '-1', '--format=%s'), 'Release v0.1.0-rc.1');
    const raw = git(clone, 'cat-file', 'tag', 'v0.1.0-rc.1');
    assert.match(raw, /- the test release/);
  });

  it('a final release is refused while the feedback email is empty; a candidate is not', () => {
    const key = newKey('k11');
    const { work } = setup({ signers: [key], key, changelog: RC_LOG, email: '' });
    const r = release(work, '0.1.0', '--dry-run');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Set the feedback email in app\/web\/src\/release-info\.ts before a final release/);
    const withEmail = setup({ signers: [key], key, changelog: RC_LOG });
    assert.equal(release(withEmail.work, '0.1.0', '--dry-run').code, 0);
  });

  it('a final release is refused while SECURITY.md has the placeholder or another address; a candidate is not', () => {
    const key = newKey('k11b');
    const marker = 'Email `<feedback email: to be added before v0.1.0>`\n';
    const a = setup({ signers: [key], key, changelog: RC_LOG, security: marker });
    const r = release(a.work, '0.1.0', '--dry-run');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Put the feedback email in SECURITY\.md before a final release/);
    const b = setup({ signers: [key], key, changelog: RC_LOG, security: 'Email other@example.org\n' });
    assert.match(release(b.work, '0.1.0', '--dry-run').stderr, /Put the feedback email in SECURITY\.md/);
    const c = setup({ signers: [key], key, changelog: RC_LOG, security: marker });
    assert.equal(release(c.work, '0.1.0-rc.1', '--dry-run').code, 0);
  });

  it('refuses when origin is not NgohCH/sawitclean (https or ssh), and accepts the ssh form of sawitclean', () => {
    const key = newKey('k15');
    for (const remote of ['https://github.com/NgohCH/kainow.git', 'git@github.com:NgohCH/kainow.git', 'https://github.com/NgohCH/sawitclean-old.git']) {
      const { work } = setup({ signers: [key], key, changelog: RC_LOG, remote });
      const r = release(work, '0.1.0-rc.1', '--dry-run');
      assert.equal(r.code, 1, r.stdout + r.stderr);
      assert.match(r.stderr, /not NgohCH\/sawitclean/);
    }
    const pushElsewhere = setup({ signers: [key], key, changelog: RC_LOG });
    git(pushElsewhere.work, 'config', 'remote.origin.pushurl', 'https://github.com/NgohCH/kainow.git');
    assert.match(release(pushElsewhere.work, '0.1.0-rc.1', '--dry-run').stderr, /pushurl.*not NgohCH\/sawitclean/);
    const ssh = setup({ signers: [key], key, changelog: RC_LOG, remote: 'git@github.com:NgohCH/sawitclean.git' });
    const ok = release(ssh.work, '0.1.0-rc.1', '--dry-run');
    assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  });

  it('orders candidates numerically and a final after its candidates', () => {
    const key = newKey('k12');
    const { work } = setup({ signers: [key], key, changelog: RC_LOG.replace('0.1.0-rc.1', '0.1.0-rc.11'), tags: ['v0.1.0-rc.9', 'v0.1.0-rc.10'] });
    assert.match(release(work, '0.1.0-rc.10', '--dry-run').stderr, /not greater/);
    assert.equal(release(work, '0.1.0-rc.11', '--dry-run').code, 0);
    const after = setup({ signers: [key], key, changelog: RC_LOG, tags: ['v0.1.0-rc.1', 'v0.1.0'] });
    assert.match(release(after.work, '0.1.0-rc.2', '--dry-run').stderr, /not greater/);
  });

  it('the previous tag is the highest by number (rc.10 after rc.9)', () => {
    const old = newKey('k13a');
    const fresh = newKey('k13b');
    const { work } = setup({ signers: [old], key: fresh, changelog: RC_LOG.replace('0.1.0-rc.1', '0.1.0-rc.11') });
    git(work, 'tag', 'v0.1.0-rc.9');
    writeFileSync(join(work, 'release/release-signers'), fresh.line + '\n');
    git(work, 'commit', '-q', '-am', 'fresh key only');
    git(work, 'tag', 'v0.1.0-rc.10');
    git(work, 'push', '-q', 'origin', 'main');
    const r = release(work, '0.1.0-rc.11', '--dry-run');
    assert.equal(r.code, 0, r.stdout + r.stderr);
  });

  it('gh release create gets --prerelease for a candidate and not for a final', () => {
    const key = newKey('k14');
    const fake = join(root, 'fake-gh.mjs');
    const out = join(root, 'gh-args.txt');
    writeFileSync(fake, `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(out)}, JSON.stringify(process.argv.slice(2)) + String.fromCharCode(10));\n`);
    const run = (work, v) => spawnSync('node', [SCRIPT, v], { cwd: work, env: { ...ENV, KAINOW_RELEASE_GH_SCRIPT: fake }, input: 'yes\n', encoding: 'utf8', windowsHide: true });
    const a = setup({ signers: [key], key, changelog: RC_LOG });
    const ra = run(a.work, '0.1.0-rc.1');
    assert.equal(ra.status, 0, ra.stdout + ra.stderr);
    const b = setup({ signers: [key], key, changelog: RC_LOG });
    const rb = run(b.work, '0.1.0');
    assert.equal(rb.status, 0, rb.stdout + rb.stderr);
    const calls = readFileSync(out, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(calls[0].slice(0, 3), ['release', 'create', 'v0.1.0-rc.1']);
    assert.ok(calls[0].includes('--prerelease'));
    assert.deepEqual(calls[1].slice(0, 3), ['release', 'create', 'v0.1.0']);
    assert.ok(!calls[1].includes('--prerelease'));
  });
});
