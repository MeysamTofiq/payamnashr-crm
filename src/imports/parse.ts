import { ApplicationError } from '../runtime/http';
import { readSpreadsheet, cellCoordinates } from '../files/xlsx';
export interface ImportTable { headers: string[]; rows: string[][] }
function bad(message: string): never { throw new ApplicationError('INVALID_IMPORT_FILE', 400, message); }
export function parseCsv(buffer: Buffer): ImportTable {
  if (buffer.length > 2 * 1024 * 1024) bad('حداکثر حجم CSV دو مگابایت است');
  let source: string; try { source = new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, ''); } catch { bad('فایل CSV باید UTF-8 باشد'); }
  if (source.includes('\u0000')) bad('نویسه نامعتبر در فایل');
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false, afterQuote = false;
  const pushCell = () => { if (cell.length > 10000 || row.length >= 100) bad('اندازه سلول یا تعداد ستون بیش از حد مجاز است'); row.push(cell); cell = ''; afterQuote = false; };
  const pushRow = () => { pushCell(); if (row.some((value) => value !== '')) rows.push(row); row = []; if (rows.length > 5001) bad('حداکثر ۵۰۰۰ ردیف داده مجاز است'); };
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!;
    if (quoted) { if (char === '"') { if (source[index + 1] === '"') { cell += '"'; index++; } else { quoted = false; afterQuote = true; } } else cell += char; }
    else if (char === ',') pushCell();
    else if (char === '\n' || char === '\r') { if (char === '\r' && source[index + 1] === '\n') index++; pushRow(); }
    else if (char === '"') { if (cell || afterQuote) bad('نقل‌قول CSV معتبر نیست'); quoted = true; }
    else { if (afterQuote) bad('متن بعد از نقل‌قول CSV معتبر نیست'); cell += char; }
    if (cell.length > 10000) bad('متن سلول بیش از حد مجاز است');
  }
  if (quoted) bad('نقل‌قول CSV بسته نشده است');
  if (cell || row.length || afterQuote) pushRow();
  return validateTable(rows);
}
function validateTable(rows: string[][]): ImportTable {
  const headers = rows.shift()?.map((value) => value.trim());
  if (!headers?.length || headers.some((header) => !header || header.length > 200) || new Set(headers).size !== headers.length) bad('عنوان ستون‌ها باید یکتا و غیرخالی باشند');
  if (!rows.length || rows.length > 5000 || rows.some((row) => row.length !== headers.length)) bad('ردیف خالی یا تعداد ستون ناسازگار است');
  return { headers, rows };
}
export async function parseImport(buffer: Buffer, format: 'csv' | 'xlsx', sheetName?: string): Promise<ImportTable> {
  if (format === 'csv') return parseCsv(buffer);
  const workbook = await readSpreadsheet(buffer), sheet = sheetName ? workbook.sheets.find((sheet) => sheet.name === sheetName) : workbook.sheets.length === 1 ? workbook.sheets[0] : undefined;
  if (!sheet) bad('نام برگه را صریح انتخاب کنید');
  const entries = Object.entries(sheet.cells);
  if (entries.some(([, cell]) => cell.formula !== undefined)) bad('واردسازی عمومی فرمول را اجرا نمی‌کند؛ فایل را به مقدارهای ثابت تبدیل کنید');
  let height = 0, width = 0;
  for (const [address] of entries) { const coordinates = cellCoordinates(address); height = Math.max(height, coordinates.row); width = Math.max(width, coordinates.column); }
  if (height > 5001) bad('حداکثر ۵۰۰۰ ردیف داده مجاز است');
  const rows = Array.from({ length: height }, () => Array<string>(width).fill(''));
  for (const [address, cell] of entries) { const { row, column } = cellCoordinates(address); rows[row - 1]![column - 1] = cell.value; }
  return validateTable(rows.filter((row) => row.some(Boolean)));
}
export function csvCell(value: unknown) {
  const raw = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const text = /^[\s]*[=+@-]/.test(raw) ? `'${raw}` : raw;
  return `"${text.replaceAll('"', '""')}"`;
}
