import writeWorkbook, { type Cell, type Row } from 'write-excel-file/universal-single-thread';
import { httpError } from './auth.js';

export const workbookMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const workbookLimit = 10_000;

// All imported text is explicitly a string. Preserve leading "=" and zeroes without
// creating a spreadsheet formula, external reference, date, or clickable hyperlink.
export async function workbook(title: string, headers: string[], records: unknown[][]) {
  let bytes = 0;
  const cell = (value: unknown): Cell => {
    if (value == null) return null;
    if (typeof value === 'number') return { type:Number, value };
    if (typeof value === 'boolean') return { type:Boolean, value };
    const text = String(value);
    bytes += Buffer.byteLength(text);
    if (text.length > 32767 || bytes > 8_000_000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) {
      throw httpError(413, 'Workbook text exceeds the spreadsheet limits. Use CSV.');
    }
    return {type:String,value:text};
  };
  if (records.length > workbookLimit) throw httpError(413,'XLSX supports up to 10,000 rows. Use CSV for the full dataset.');
  const data: Row[] = [
    [cell(title),cell('Created UTC'),cell(new Date().toISOString())],
    headers.map(value => ({type:String, value, fontWeight:'bold' as const})),
    ...records.map(row => row.map(cell)),
  ];
  const file = writeWorkbook(data, { sheet:'Evidence', stickyRowsCount:2,
    columns:headers.map((h,i) => ({width: i === 0 || /url|prompt|solution|title/i.test(h) ? 46 : Math.max(26,h.length+2)})) });
  return Buffer.from(await file.toArrayBuffer());
}
