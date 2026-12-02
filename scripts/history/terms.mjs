/**
 * Shared by rewrite.mjs and scan.mjs: reading the terms (never echoed, never stored),
 * matching them, and reading git objects. A term is never printed, logged or written
 * except into rewrite.mjs's own temp files, which are deleted on exit.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const DOMAIN_PLACEHOLDER = 'example.org';
export const SHORT_PLACEHOLDER = 'ORG';
export const REDACTED = '[term]';

export class Refusal extends Error {}
export class Usage extends Error {}

export function run(cmd, args, cwd, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 1 << 30,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    ...opts,
  });
  return { code: r.error ? 127 : (r.status ?? 1), stdout: r.stdout ?? '', stderr: r.stderr ?? '', missing: r.error?.code === 'ENOENT', signal: r.signal };
}
export const git = (cwd, args, opts) => run('git', args, cwd, opts);
export function must(cwd, args) {
  const r = git(cwd, args);
  if (r.code !== 0) throw new Error(`git ${args[0]} failed (${r.code}): ${r.stderr.trim()}`);
  return r.stdout;
}

// ---------------------------------------------------------------- terms

/** A domain-shaped term (it has a dot) matches anywhere; a short form only when not inside a longer word. */
export const isDomain = (term) => term.includes('.');
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
/** Regex source valid in both JavaScript and Python (used case-insensitively). */
export const termSource = (term) => (isDomain(term) ? escape(term) : `(?<![A-Za-z])${escape(term)}(?![A-Za-z])`);
export const placeholderFor = (term) => (isDomain(term) ? DOMAIN_PLACEHOLDER : SHORT_PLACEHOLDER);

export class Terms {
  constructor(list) {
    // Longest first, so a short form inside the domain never pre-empts the domain.
    this.list = [...list].sort((a, b) => b.length - a.length);
    this.any = new RegExp(this.list.map(termSource).join('|'), 'i');
    this.each = this.list.map((t) => [new RegExp(termSource(t), 'gi'), placeholderFor(t)]);
  }
  test(text) {
    return this.any.test(text);
  }
  /** Replace every term with its placeholder (as the rewrite does). */
  replace(text) {
    return this.each.reduce((s, [re, ph]) => s.replace(re, ph), text);
  }
  /** Safe to print: every term replaced by [term]. */
  redact(text) {
    return this.each.reduce((s, [re]) => s.replace(re, REDACTED), String(text));
  }
}

/**
 * Splits typed characters into lines. Enter may send \r, \n or \r\n, and a paste may hold any
 * of them: a \n straight after a \r ends the same line, never an extra (input-ending) empty line.
 * Backspace removes the last character; other control characters are dropped.
 */
export class LineSplitter {
  constructor() {
    this.cur = '';
    this.afterCR = false;
    this.lines = [];
  }
  /** Feeds characters; returns 'interrupt' on Ctrl+C, 'eof' on Ctrl+D, otherwise null. */
  feed(chunk) {
    for (const ch of chunk) {
      const wasCR = this.afterCR;
      this.afterCR = ch === '\r';
      if (ch === '\u0003') return 'interrupt';
      if (ch === '\u0004') {
        if (this.cur) this.lines.push(this.cur);
        this.cur = '';
        return 'eof';
      }
      if (ch === '\n' && wasCR) continue;
      if (ch === '\r' || ch === '\n') {
        this.lines.push(this.cur);
        this.cur = '';
      } else if (ch === '\u007f' || ch === '\b') {
        this.cur = this.cur.slice(0, -1);
      } else if (ch >= ' ') {
        this.cur += ch;
      }
    }
    return null;
  }
}

/** Terms up to the first empty line, then the answer to the confirmation (the next line). */
export function parseInput(lines) {
  const terms = [];
  let i = 0;
  for (; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) break;
    terms.push(t);
  }
  return { terms, answer: (lines[i + 1] ?? '').trim() };
}

const confirmPrompt = (n) => process.stderr.write(`${n} term(s) read. Continue with ${n} term(s)? [y/N] `);

/** On a terminal: hidden term prompts (nothing echoed), then a visible y/N answer. */
function readFromTerminal() {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const split = new LineSplitter();
    const terms = [];
    let answering = false;
    let shown = 0;
    const ask = () => process.stderr.write(`Term ${terms.length + 1} (hidden; an empty line to finish): `);
    const finish = (answer) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      resolve({ terms, answer });
    };
    function onData(chunk) {
      const state = split.feed(chunk);
      if (state === 'interrupt') {
        stdin.setRawMode(false);
        process.stderr.write('\nStopped.\n');
        process.exit(130);
      }
      while (split.lines.length) {
        const line = split.lines.shift();
        if (answering) {
          process.stderr.write(`${line.slice(shown)}\n`);
          return finish(line.trim());
        }
        process.stderr.write('\n');
        if (line.trim()) {
          terms.push(line.trim());
          ask();
        } else {
          answering = true;
          shown = 0;
          confirmPrompt(terms.length);
        }
      }
      if (answering) {
        // The answer is not secret: echo what has been typed of it.
        if (split.cur.length > shown) process.stderr.write(split.cur.slice(shown));
        shown = split.cur.length;
      }
      if (state === 'eof') return finish('');
    }
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.resume();
    ask();
  });
}

async function readFromPipe() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const parsed = parseInput(Buffer.concat(chunks).toString('utf8').split(/\r\n|\r|\n/));
  confirmPrompt(parsed.terms.length);
  process.stderr.write(parsed.answer ? '(answered from input)\n' : '(no answer)\n');
  return parsed;
}

/**
 * Reads the terms from standard input: hidden prompts on a terminal, lines from a pipe; an
 * empty line ends them. Then shows the count and asks to continue (the next line must be y).
 * Never echoes a term; no error message holds one.
 */
export async function readTerms() {
  const { terms: raw, answer } = process.stdin.isTTY ? await readFromTerminal() : await readFromPipe();
  const seen = new Set();
  const list = [];
  for (const t of raw) {
    if (t.length < 2) throw new Usage('every term must be at least 2 characters long');
    if (/[\u0000-\u001f\u007f]/.test(t)) throw new Usage('a term contains a control character');
    if (t.includes('==>')) throw new Usage('a term contains "==>", which the rewrite rules cannot carry');
    if (seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    list.push(t);
  }
  if (list.length === 0) throw new Usage('no terms given (type each term on its own line, then an empty line)');
  const terms = new Terms(list);
  for (const ph of [DOMAIN_PLACEHOLDER, SHORT_PLACEHOLDER]) {
    if (terms.test(ph)) throw new Usage(`a term matches the placeholder "${ph}" used in its place; the result could never scan clean`);
  }
  if (!/^y(es)?$/i.test(answer)) throw new Refusal(`stopped: ${list.length} term(s) not confirmed; nothing was done.`);
  return terms;
}

// ---------------------------------------------------------------- temp folder

/** A fresh temp folder removed on exit: by the caller's finally, on process exit, and on SIGINT/SIGTERM/SIGHUP. */
export function tempFolder(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      process.stderr.write(`Could not delete the temp folder ${dir}: delete it by hand.\n`);
    }
  };
  const onSignal = (sig) => {
    remove();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  process.on('exit', remove);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, onSignal);
  return { dir, remove };
}

// ---------------------------------------------------------------- git objects

/** Reads objects into a Map id -> { type, data: Buffer }. For small objects (commits, tags). */
export function catFile(repo, ids) {
  const out = new Map();
  catFileEach(repo, ids, (id, obj) => out.set(id, obj));
  return out;
}

/**
 * Calls each(id, { type, data }) for every object, reading them with one `git cat-file --batch`
 * per chunk of about chunkBytes, so a large history is never held in memory at once.
 */
export function catFileEach(repo, ids, each, chunkBytes = 64 << 20) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const sizes = spawnSync('git', ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], {
    cwd: repo,
    input: unique.join('\n') + '\n',
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 1 << 30,
  });
  if (sizes.status !== 0) throw new Error(`git cat-file failed: ${sizes.stderr}`);
  const meta = sizes.stdout.trim().split('\n').map((l) => l.split(' '));
  let batch = [];
  let bytes = 0;
  const flush = () => {
    if (batch.length === 0) return;
    const r = spawnSync('git', ['cat-file', '--batch'], { cwd: repo, input: batch.join('\n') + '\n', windowsHide: true, maxBuffer: bytes + batch.length * 128 + (1 << 20) });
    if (r.status !== 0) throw new Error(`git cat-file failed: ${String(r.stderr)}`);
    const buf = r.stdout;
    let pos = 0;
    while (pos < buf.length) {
      const nl = buf.indexOf(0x0a, pos);
      const [id, type, size] = buf.subarray(pos, nl).toString('latin1').split(' ');
      if (type === 'missing') throw new Error(`git object ${id} is missing`);
      const n = Number(size);
      each(id, { type, data: buf.subarray(nl + 1, nl + 1 + n) });
      pos = nl + 1 + n + 1;
    }
    batch = [];
    bytes = 0;
  };
  for (const [id, type, size] of meta) {
    if (type === 'missing') throw new Error(`git object ${id} is missing`);
    if (batch.length && bytes + Number(size) > chunkBytes) flush();
    batch.push(id);
    bytes += Number(size);
  }
  flush();
}

/** Splits a raw commit or tag object into header lines and message. */
export function parseObject(data) {
  const text = data.toString('utf8');
  const i = text.indexOf('\n\n');
  const head = i < 0 ? text : text.slice(0, i);
  const message = i < 0 ? '' : text.slice(i + 2);
  return { headers: head.split('\n'), message };
}

/** Name and email from an "author A <a@x> 123 +0000" style header. */
export function identity(line) {
  const m = /^\S+ (.*?) ?<([^>]*)>/.exec(line);
  return m ? { name: m[1], email: m[2] } : null;
}
