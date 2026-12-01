#!/usr/bin/env node
/**
 * Scans a whole git history for the organisation terms (11b, Task 10):
 *
 *   node scripts/history/scan.mjs <clone dir>
 *
 * Asks for the terms on standard input (hidden on a terminal; one per line from a pipe;
 * an empty line ends them). Looks at every file version in every commit reachable from any
 * ref (text; SVG as text; PDF through pdftotext; .docx and other zip-based files by
 * unzipping; .gz by gunzipping), every file path, every commit and tag message, author, committer and tagger,
 * and every ref name. Prints hits as `<commit> <path>`, `<commit> message`,
 * `<commit> author|committer`, never the term itself (a term inside a path is shown as
 * [term]). Lists images and files it cannot read for a person to check by eye.
 * Read-only. Exit 0 no hits, 1 hits (or failure), 2 usage.
 * PDFTOTEXT may name the pdftotext program (default: pdftotext on PATH).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { catFile, catFileEach, git, must, parseObject, readTerms, Refusal, tempFolder, Usage } from './terms.mjs';

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|tiff?|heic|avif|psd)$/i;
const ZIP = /\.(docx|docm|dotx|xlsx|xlsm|pptx|pptm|odt|ods|odp|epub|zip)$/i;
const PDF = /\.pdf$/i;
const GZ = /\.gz$/i;
const isBinary = (buf) => buf.subarray(0, 8192).includes(0);

/** Entries of a zip archive (stored or deflated); throws on anything else (zip64, encryption). */
function unzip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error('encrypted zip');
    if (size === 0xffffffff || local === 0xffffffff) throw new Error('zip64');
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('bad zip entry');
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (name.endsWith('/')) continue;
    if (method === 0) entries.push({ name, data: raw });
    else if (method === 8) entries.push({ name, data: inflateRawSync(raw) });
    else throw new Error(`zip method ${method}`);
  }
  return entries;
}

const XML_ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** The text of an XML document: what lies between tags, joined (so a word split across runs stays whole), entities decoded once. */
const xmlText = (s) => {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const open = s.indexOf('<', i);
    if (open === -1) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, open);
    const close = s.indexOf('>', open);
    if (close === -1) {
      out += s.slice(open); // an unclosed '<': keep the rest, so nothing goes unscanned
      break;
    }
    i = close + 1;
  }
  return out.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(lt|gt|quot|apos|amp));/gi, (m, d, h, name) =>
    d ? String.fromCodePoint(Number(d)) : h ? String.fromCodePoint(parseInt(h, 16)) : (XML_ENTITIES[name.toLowerCase()] ?? m),
  );
};

class Scanner {
  constructor(terms, tmpDir) {
    this.terms = terms;
    this.tmpDir = tmpDir;
    this.pdftotext = process.env.PDFTOTEXT || 'pdftotext';
    this.pdfOk = null;
    this.pdfCount = 0;
  }

  rawHit(buf) {
    return this.terms.test(buf.toString('latin1')) || this.terms.test(buf.toString('utf8')) || this.terms.test(buf.toString('utf16le'));
  }

  pdfText(buf) {
    if (this.pdfOk === false) return null;
    const file = join(this.tmpDir, `f${this.pdfCount++}.pdf`);
    writeFileSync(file, buf);
    const r = spawnSync(this.pdftotext, ['-q', '-enc', 'UTF-8', file, '-'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 28 });
    if (r.error) {
      this.pdfOk = false;
      return null;
    }
    this.pdfOk = true;
    return r.status === 0 ? r.stdout : null;
  }

  /**
   * Looks at one file's bytes; name decides how. Returns { hit, eye: [[subpath, reason]] }.
   * Never passes a file silently: anything not read as text is listed for a person.
   */
  file(name, buf, depth = 0) {
    const eye = [];
    let hit = false;
    if (IMAGE.test(name)) {
      hit = this.rawHit(buf);
      eye.push(['', 'image: check by eye']);
    } else if (PDF.test(name)) {
      hit = this.rawHit(buf);
      const text = this.pdfText(buf);
      if (text === null) eye.push(['', 'could not read: check by eye']);
      else hit ||= this.terms.test(text);
    } else if (ZIP.test(name) && depth < 2) {
      hit = this.rawHit(buf);
      let entries;
      try {
        entries = unzip(buf);
      } catch {
        eye.push(['', 'could not read: check by eye']);
      }
      for (const e of entries ?? []) {
        if (this.terms.test(e.name)) hit = true;
        if (/\.(xml|rels|txt|html?|csv|json|svg)$/i.test(e.name) || (!isBinary(e.data) && !IMAGE.test(e.name) && !ZIP.test(e.name))) {
          const s = e.data.toString('utf8');
          if (this.terms.test(s) || this.terms.test(xmlText(s))) hit = true;
        } else {
          const inner = this.file(e.name, e.data, depth + 1);
          hit ||= inner.hit;
          for (const [sub, why] of inner.eye) eye.push([`!/${e.name}${sub}`, why]);
        }
      }
    } else if (GZ.test(name) && depth < 2) {
      // e.g. tests/upgrade/reference.sql.gz: read what is inside, as the name without .gz says.
      hit = this.rawHit(buf);
      let data = null;
      try {
        data = gunzipSync(buf);
      } catch {
        eye.push(['', 'could not read: check by eye']);
      }
      if (data) {
        const innerName = name.replace(GZ, '');
        const inner = this.file(innerName, data, depth + 1);
        hit ||= inner.hit;
        for (const [sub, why] of inner.eye) eye.push([`!/${innerName.split('/').pop()}${sub}`, why]);
      }
    } else if (isBinary(buf)) {
      hit = this.rawHit(buf);
      eye.push(['', 'could not read: check by eye']);
    } else {
      hit = this.terms.test(buf.toString('utf8'));
    }
    return { hit, eye };
  }
}

/** Every (commit, path, blob) where a path first gets a given blob, earliest commit first. */
function fileVersions(repo) {
  const out = must(repo, ['log', '--all', '--reverse', '--raw', '--no-renames', '-m', '--root', '-z', '--no-abbrev', '--format=%x01%H']);
  const tokens = out.split('\0');
  const seen = new Set();
  const versions = [];
  let commit = null;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i].replace(/^\n/, '');
    if (t.startsWith('\u0001')) commit = t.slice(1);
    else if (t.startsWith(':')) {
      const [, newMode, , blob, status] = t.slice(1).split(' ');
      const path = tokens[++i];
      if (status === 'D' || newMode === '160000' || /^0+$/.test(blob)) continue;
      const key = `${blob}\0${path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      versions.push({ commit, path, blob });
    }
  }
  return versions;
}

let redact = (s) => s;

async function main(argv) {
  const args = argv.slice(2);
  if (args.length !== 1 || args[0].startsWith('-')) throw new Usage('usage: node scripts/history/scan.mjs <clone dir>');
  const repo = resolve(args[0]);
  if (!existsSync(repo)) throw new Usage(`no such folder: ${repo}`);
  const inside = git(repo, ['rev-parse', '--is-inside-work-tree']);
  const bare = git(repo, ['rev-parse', '--is-bare-repository']);
  if (inside.code !== 0 && bare.stdout.trim() !== 'true') throw new Refusal(`not a git repository: ${repo}`);

  const terms = await readTerms();
  const red = (s) => terms.redact(s);
  redact = red;
  const hits = [];
  const eye = [];
  const tmp = tempFolder('kainow-scan-');
  try {
    const scanner = new Scanner(terms, tmp.dir);

    // Ref names.
    const refs = must(repo, ['for-each-ref', '--format=%(refname) %(objecttype) %(objectname)'])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split(' '));
    for (const [ref] of refs) if (terms.test(ref)) hits.push(`ref ${red(ref)}`);

    // Tag objects (annotated tags, following tags of tags).
    let tagIds = refs.filter(([, type]) => type === 'tag').map(([ref, , id]) => [ref, id]);
    const tagsDone = new Set();
    while (tagIds.length) {
      const objs = catFile(repo, tagIds.map(([, id]) => id));
      const next = [];
      for (const [ref, id] of tagIds) {
        if (tagsDone.has(id)) continue;
        tagsDone.add(id);
        const { headers, message } = parseObject(objs.get(id).data);
        for (const h of headers) {
          const key = h.split(' ')[0];
          if (!terms.test(h)) continue;
          hits.push(`${ref} ${key === 'tagger' ? 'tagger' : key === 'tag' ? 'tag name' : `tag header ${key}`}`);
        }
        if (terms.test(message)) hits.push(`${ref} tag message`);
        const type = headers.find((h) => h.startsWith('type '))?.slice(5);
        if (type === 'tag') next.push([ref, headers.find((h) => h.startsWith('object ')).slice(7)]);
      }
      tagIds = next;
    }

    // Commits: message, author, committer and any other header.
    const commits = must(repo, ['rev-list', '--all', '--reverse']).split('\n').filter(Boolean);
    const commitObjs = catFile(repo, commits);
    for (const c of commits) {
      const { headers, message } = parseObject(commitObjs.get(c).data);
      for (const h of headers) {
        if (!terms.test(h)) continue;
        const key = h.split(' ')[0];
        hits.push(`${c} ${key === 'author' || key === 'committer' ? key : `header ${key}`}`);
      }
      if (terms.test(message)) hits.push(`${c} message`);
    }

    // Every file version and path.
    // Blobs are read in chunks and each is looked at once per kind of file it is stored as;
    // the results are then reported in history order.
    const versions = fileVersions(repo);
    const kindOf = (path) => path.toLowerCase().replace(/^.*(\.[^./]*)$/, '$1');
    const pathsOf = new Map();
    for (const v of versions) {
      if (!pathsOf.has(v.blob)) pathsOf.set(v.blob, new Map());
      const kinds = pathsOf.get(v.blob);
      if (!kinds.has(kindOf(v.path))) kinds.set(kindOf(v.path), v.path);
    }
    const results = new Map();
    catFileEach(repo, [...pathsOf.keys()], (id, { data }) => {
      for (const [kind, path] of pathsOf.get(id)) results.set(`${id}\0${kind}`, scanner.file(path, data));
    });
    for (const v of versions) {
      if (terms.test(v.path)) hits.push(`${v.commit} ${red(v.path)} (path name)`);
      const res = results.get(`${v.blob}\0${kindOf(v.path)}`);
      if (res.hit) hits.push(`${v.commit} ${red(v.path)}`);
      for (const [sub, why] of res.eye) eye.push(`${v.commit} ${red(v.path + sub)}  [${why}]`);
    }

    console.log(`Scanned ${commits.length} commits, ${versions.length} file versions, ${tagsDone.size} tag objects, ${refs.length} refs.`);
    if (eye.length) {
      console.log(`\nCheck by eye (${eye.length}): images and files the scan cannot read as text:`);
      for (const l of eye) console.log(`  ${l}`);
    }
    if (hits.length) {
      console.log(`\nHits (${hits.length}); the term itself is not shown:`);
      for (const l of hits) console.log(`  ${l}`);
      console.log('\nResult: terms found. Do not publish this history.');
      return 1;
    }
    console.log('\nResult: no hits.' + (eye.length ? ' Check every file listed above by eye before publishing.' : ''));
    return 0;
  } finally {
    tmp.remove();
  }
}

main(process.argv).then(
  (code) => process.exit(code),
  (e) => {
    console.error(`scan: ${redact(e.message)}`);
    process.exit(e instanceof Usage ? 2 : 1);
  },
);
