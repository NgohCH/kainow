// Verifies a .xlsx's parts before any library reads it. Everything is checked by walking the central directory
// ourselves and inflating each part with a hard output cap, because the declared sizes can lie and the library only
// compares them after it has inflated everything. Total work per file is bounded by MAX_XLSX_UNCOMPRESSED.
import { inflateRawSync } from 'node:zlib';

export const MAX_XLSX_ENTRIES = 1000;
export const MAX_XLSX_UNCOMPRESSED = 20 * 1024 * 1024;

export const XLSX_UNREADABLE = "This file isn't a readable .xlsx file.";
export const XLSX_TOO_BIG = 'The spreadsheet expands to more than 20 MB. Save it with fewer sheets or rows, or as .csv.';
export const XLSX_TOO_MANY_PARTS = 'The spreadsheet has too many parts to read. Save it again as a plain .xlsx or .csv.';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** null when the zip is within limits and every part inflates to exactly its declared size, otherwise the plain reason. */
export function checkZipLimits(buf: Buffer): string | null {
  const lowest = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= lowest; i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return XLSX_UNREADABLE;
  const declared = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (declared === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) return XLSX_TOO_MANY_PARTS; // zip64
  if (declared > MAX_XLSX_ENTRIES) return XLSX_TOO_MANY_PARTS;
  // No bytes before the zip or between the directory and its end record.
  if (declared === 0 || dirOffset + dirSize !== eocd) return XLSX_UNREADABLE;

  const parts: Array<{ flags: number; method: number; compressed: number; size: number; local: number }> = [];
  let pos = dirOffset;
  while (pos < eocd) {
    if (pos + 46 > eocd || buf.readUInt32LE(pos) !== CENTRAL) return XLSX_UNREADABLE;
    if (parts.length >= MAX_XLSX_ENTRIES) return XLSX_TOO_MANY_PARTS;
    parts.push({ flags: buf.readUInt16LE(pos + 8), method: buf.readUInt16LE(pos + 10), compressed: buf.readUInt32LE(pos + 20), size: buf.readUInt32LE(pos + 24), local: buf.readUInt32LE(pos + 42) });
    pos += 46 + buf.readUInt16LE(pos + 28) + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  if (pos !== eocd || parts.length !== declared) return XLSX_UNREADABLE;

  // The local file headers, walked from the first byte, must be the ones the directory names: nothing before them,
  // nothing hidden between them (a data descriptor of 12 or 16 bytes is allowed where the entry says it has one).
  const ordered = [...parts].sort((a, b) => a.local - b.local);
  let next = 0;
  for (const p of ordered) {
    const gap = p.local - next;
    if (gap < 0 || (gap !== 0 && !(p.flags & 8 && (gap === 12 || gap === 16 || gap === 4 || gap === 8)))) return XLSX_UNREADABLE;
    if (p.local + 30 > dirOffset || buf.readUInt32LE(p.local) !== LOCAL) return XLSX_UNREADABLE;
    next = p.local + 30 + buf.readUInt16LE(p.local + 26) + buf.readUInt16LE(p.local + 28) + p.compressed;
    if (next > dirOffset) return XLSX_UNREADABLE;
  }
  const tail = dirOffset - next;
  const last = ordered[ordered.length - 1];
  if (tail < 0 || (tail !== 0 && !(last.flags & 8 && tail <= 16))) return XLSX_UNREADABLE;

  let total = 0;
  for (const p of parts) {
    if (p.size === 0xffffffff || p.compressed === 0xffffffff) return XLSX_TOO_BIG;
    const remaining = MAX_XLSX_UNCOMPRESSED - total;
    if (p.size > remaining) return XLSX_TOO_BIG;
    const start = p.local + 30 + buf.readUInt16LE(p.local + 26) + buf.readUInt16LE(p.local + 28);
    const data = buf.subarray(start, start + p.compressed);
    if (p.method === 0) {
      if (data.length !== p.size) return XLSX_UNREADABLE;
      total += data.length;
    } else if (p.method === 8) {
      if (p.compressed === 0) {
        if (p.size !== 0) return XLSX_UNREADABLE;
        continue;
      }
      let out: Buffer;
      try {
        out = inflateRawSync(data, { maxOutputLength: Math.min(p.size, remaining) + 1 });
      } catch {
        return XLSX_UNREADABLE; // damaged, or inflates past what it declares
      }
      if (out.length !== p.size) return XLSX_UNREADABLE;
      total += out.length;
    } else return XLSX_UNREADABLE;
  }
  return null;
}
