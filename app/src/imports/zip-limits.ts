// Verifies a .xlsx's parts and rebuilds it before any library reads it. We walk the central directory ourselves and
// inflate each part with a hard output cap (declared sizes can lie, and the library only compares them after it has
// inflated everything). The uploaded bytes are then never handed on: a clean zip is rebuilt from the parts we measured
// (stored, correct CRC, no extra fields, comments, descriptors or zip64), so a reader can only see what we saw.
// Total work per file is bounded by MAX_XLSX_UNCOMPRESSED.
import { crc32, inflateRawSync } from 'node:zlib';

export const MAX_XLSX_ENTRIES = 1000;
export const MAX_XLSX_UNCOMPRESSED = 20 * 1024 * 1024;

export const XLSX_UNREADABLE = "This file isn't a readable .xlsx file.";
export const XLSX_TOO_BIG = 'The spreadsheet expands to more than 20 MB. Save it with fewer sheets or rows, or as .csv.';
export const XLSX_TOO_MANY_PARTS = 'The spreadsheet has too many parts to read. Save it again as a plain .xlsx or .csv.';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** A clean zip holding exactly the verified parts, or the plain reason the file is refused. */
export function verifiedXlsx(buf: Buffer): { buffer: Buffer } | { error: string } {
  const lowest = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { error: XLSX_UNREADABLE };
  // One disk, one directory, no comment and nothing after the end record: a reader that is given anything else (zip64
  // markers, a comment holding another zip) may look somewhere we did not.
  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0 || buf.readUInt16LE(eocd + 8) !== buf.readUInt16LE(eocd + 10)) return { error: XLSX_UNREADABLE };
  if (buf.readUInt16LE(eocd + 20) !== buf.length - eocd - 22) return { error: XLSX_UNREADABLE };
  const declared = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (declared === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) return { error: XLSX_TOO_MANY_PARTS }; // zip64
  if (declared > MAX_XLSX_ENTRIES) return { error: XLSX_TOO_MANY_PARTS };
  // No bytes before the zip or between the directory and its end record.
  if (declared === 0 || dirOffset + dirSize !== eocd) return { error: XLSX_UNREADABLE };

  const parts: Array<{ name: Buffer; flags: number; method: number; compressed: number; size: number; local: number }> = [];
  let pos = dirOffset;
  while (pos < eocd) {
    if (pos + 46 > eocd || buf.readUInt32LE(pos) !== CENTRAL) return { error: XLSX_UNREADABLE };
    if (parts.length >= MAX_XLSX_ENTRIES) return { error: XLSX_TOO_MANY_PARTS };
    parts.push({ name: buf.subarray(pos + 46, pos + 46 + buf.readUInt16LE(pos + 28)), flags: buf.readUInt16LE(pos + 8), method: buf.readUInt16LE(pos + 10), compressed: buf.readUInt32LE(pos + 20), size: buf.readUInt32LE(pos + 24), local: buf.readUInt32LE(pos + 42) });
    pos += 46 + buf.readUInt16LE(pos + 28) + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  if (pos !== eocd || parts.length !== declared) return { error: XLSX_UNREADABLE };

  // The local file headers, walked from the first byte, must be the ones the directory names: nothing before them,
  // nothing hidden between them (a data descriptor of 12 or 16 bytes is allowed where the entry says it has one).
  const ordered = [...parts].sort((a, b) => a.local - b.local);
  let next = 0;
  for (const p of ordered) {
    const gap = p.local - next;
    if (gap < 0 || (gap !== 0 && !(p.flags & 8 && (gap === 12 || gap === 16 || gap === 4 || gap === 8)))) return { error: XLSX_UNREADABLE };
    if (p.local + 30 > dirOffset || buf.readUInt32LE(p.local) !== LOCAL) return { error: XLSX_UNREADABLE };
    next = p.local + 30 + buf.readUInt16LE(p.local + 26) + buf.readUInt16LE(p.local + 28) + p.compressed;
    if (next > dirOffset) return { error: XLSX_UNREADABLE };
  }
  const tail = dirOffset - next;
  const last = ordered[ordered.length - 1];
  if (tail < 0 || (tail !== 0 && !(last.flags & 8 && tail <= 16))) return { error: XLSX_UNREADABLE };

  let total = 0;
  const contents: Buffer[] = [];
  for (const p of parts) {
    if (p.size === 0xffffffff || p.compressed === 0xffffffff) return { error: XLSX_TOO_BIG };
    const remaining = MAX_XLSX_UNCOMPRESSED - total;
    if (p.size > remaining) return { error: XLSX_TOO_BIG };
    const start = p.local + 30 + buf.readUInt16LE(p.local + 26) + buf.readUInt16LE(p.local + 28);
    const data = buf.subarray(start, start + p.compressed);
    let out: Buffer;
    if (p.method === 0) out = data;
    else if (p.method === 8) {
      if (p.compressed === 0) out = Buffer.alloc(0);
      else {
        try {
          out = inflateRawSync(data, { maxOutputLength: Math.min(p.size, remaining) + 1 });
        } catch {
          return { error: XLSX_UNREADABLE }; // damaged, or inflates past what it declares
        }
      }
    } else return { error: XLSX_UNREADABLE };
    if (out.length !== p.size) return { error: XLSX_UNREADABLE };
    total += out.length;
    contents.push(out);
  }
  return { buffer: rebuild(parts.map((p) => p.name), contents) };
}

/** A new zip of stored parts with correct CRCs: no extra fields, comments, descriptors or zip64. */
function rebuild(names: Buffer[], contents: Buffer[]): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  names.forEach((name, i) => {
    const data = contents[i];
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(LOCAL, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(CENTRAL, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    chunks.push(lh, name, data);
    central.push(ch, name);
    offset += 30 + name.length + data.length;
  });
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, dir, end]);
}

/** The text of one part of a zip made by `verifiedXlsx`, or null when it has none by that name. */
export function storedPart(verified: Buffer, name: string): string | null {
  let pos = 0;
  while (verified.readUInt32LE(pos) === LOCAL) {
    const start = pos + 30 + verified.readUInt16LE(pos + 26);
    const end = start + verified.readUInt32LE(pos + 22);
    // The library takes a name with or without a leading slash.
    if (verified.toString('utf8', pos + 30, start).replace(/^\//, '') === name) return verified.toString('utf8', start, end);
    pos = end;
  }
  return null;
}

/** Compatibility for scripts: null when the file passes, otherwise the reason. */
export function checkZipLimits(buf: Buffer): string | null {
  const r = verifiedXlsx(buf);
  return 'error' in r ? r.error : null;
}
