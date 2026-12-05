// The blank task list people fill in: the headings, one example row, and a note on each heading.
import ExcelJS from 'exceljs';
import { IMPORT_HEADINGS } from './parse';

const EXAMPLE: Record<(typeof IMPORT_HEADINGS)[number], string> = {
  Ref: 'A1',
  Task: 'Order the samples',
  Description: 'Two boxes for the survey team',
  'Subtask of': '',
  'Assignee email': 'jo.example@example.test',
  'Due date': '2027-01-29',
  'Planned start': '2027-01-18',
  'Starts after': '',
  Estimate: '2 d',
  Milestone: '',
};

export async function buildTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tasks');
  ws.addRow([...IMPORT_HEADINGS]);
  ws.addRow(IMPORT_HEADINGS.map((h) => EXAMPLE[h]));
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c) => {
    c.width = 22;
    // Dates and refs are text, so they are read exactly as typed.
    c.numFmt = '@';
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
