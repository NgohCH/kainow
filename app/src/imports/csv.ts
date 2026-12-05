// A small RFC 4180 reader for task lists: comma separated, double quotes, "" for a quote, newlines allowed inside quotes.

/** The records of a CSV text, each a list of fields. A leading byte order mark is dropped; CRLF, LF and CR end a record. */
export function parseCsv(input: string): string[][] {
  return parseCsvChecked(input).records;
}

/** As parseCsv; `unclosed` is the number of the record where a quotation mark was opened and never closed. */
export function parseCsvChecked(input: string): { records: string[][]; unclosed: number | null } {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let openedAt = 0;
  let started = false; // anything seen in the current record, so a trailing newline does not add an empty record
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') {
      quoted = true;
      openedAt = records.length + 1;
      started = true;
    } else if (c === ',') {
      record.push(field);
      field = '';
      started = true;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      started = false;
    } else {
      field += c;
      started = true;
    }
  }
  if (started || field !== '') {
    record.push(field);
    records.push(record);
  }
  return { records, unclosed: quoted ? openedAt : null };
}
