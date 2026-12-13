// Workbooks written by hand for the import tests.
import { deflateRawSync } from 'node:zlib';

/** A zip built by hand: entries are [name, text]. */
export function zipOf(entries: Array<[string, string]>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const n = Buffer.from(name);
    const data = deflateRawSync(Buffer.from(text));
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(Buffer.byteLength(text), 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(Buffer.byteLength(text), 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, data);
    central.push(ch, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

export const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
export const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** A one-sheet task list written by hand, with a Task heading and one row; `sheet` and `book` add to its parts. */
export function taskBook(parts: { sheet?: string; book?: string; rows?: string; styles?: string } = {}): Buffer {
  const files: Array<[string, string]> = [
    ['xl/workbook.xml', `<workbook ${NS} xmlns:r="${REL}"><sheets><sheet name="Tasks" sheetId="1" r:id="rId1"/></sheets>${parts.book ?? ''}</workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Task</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Paint</t></is></c></row>${parts.rows ?? ''}</sheetData>${parts.sheet ?? ''}</worksheet>`],
  ];
  if (parts.styles) files.push(['xl/styles.xml', parts.styles]);
  return zipOf(files);
}

/** An over-limit workbook that takes longer to read than the reader allows. */
export function slowStyles(): Buffer {
  const styles = `<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="${'['.repeat(1_000_000)}"/></numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>`;
  return taskBook({ styles, rows: '<row r="3"><c r="A3" s="1"><v>46477</v></c></row>' });
}
