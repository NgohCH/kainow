// Bounds a .xlsx before any library inflates it: reads only the zip's central directory (the entry count and each
// entry's declared uncompressed size). The library checks declared sizes against what it actually inflates.

export const MAX_XLSX_ENTRIES = 1000;
export const MAX_XLSX_UNCOMPRESSED = 20 * 1024 * 1024;

export const XLSX_UNREADABLE = "This file isn't a readable .xlsx file.";
export const XLSX_TOO_BIG = 'The spreadsheet expands to more than 20 MB. Save it with fewer sheets or rows, or as .csv.';
export const XLSX_TOO_MANY_PARTS = 'The spreadsheet has too many parts to read. Save it again as a plain .xlsx or .csv.';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;

/** null when the zip is within limits, otherwise the plain reason to show. */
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
  const entries = buf.readUInt16LE(eocd + 10);
  const dirSize = buf.readUInt32LE(eocd + 12);
  const dirOffset = buf.readUInt32LE(eocd + 16);
  if (entries === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) return XLSX_TOO_MANY_PARTS; // zip64
  if (entries > MAX_XLSX_ENTRIES) return XLSX_TOO_MANY_PARTS;
  if (entries === 0 || dirOffset + dirSize > eocd) return XLSX_UNREADABLE;
  let pos = dirOffset;
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CENTRAL) return XLSX_UNREADABLE;
    const size = buf.readUInt32LE(pos + 24);
    if (size === 0xffffffff) return XLSX_TOO_BIG;
    total += size;
    if (total > MAX_XLSX_UNCOMPRESSED) return XLSX_TOO_BIG;
    pos += 46 + buf.readUInt16LE(pos + 28) + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  return null;
}
