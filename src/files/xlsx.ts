import { fromBuffer, type Entry, type ZipFile } from 'yauzl';
import { SaxesParser, type SaxesTagPlain } from 'saxes';
import path from 'node:path';
import { ApplicationError } from '../runtime/http';

export interface SpreadsheetCell { value: string; formula?: string }
export interface SpreadsheetSheet { name: string; cells: Record<string, SpreadsheetCell> }
export interface Spreadsheet { sheets: SpreadsheetSheet[]; names: Record<string, { sheet: string; cell: string }> }
const limits = { compressed: 2 * 1024 * 1024, expanded: 16 * 1024 * 1024, entry: 8 * 1024 * 1024, entries: 200, cells: 200000, rows: 10000, columns: 100 };
function bad(message = 'فایل Excel معتبر یا پشتیبانی‌شده نیست'): never { throw new ApplicationError('INVALID_WORKBOOK', 400, message); }

async function archive(buffer: Buffer) {
  if (buffer.length > limits.compressed) bad('حداکثر حجم فشرده‌ی Excel دو مگابایت است');
  const zip = await new Promise<ZipFile>((resolve, reject) => fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, value) => error ? reject(error) : resolve(value)));
  return new Promise<Map<string, string>>((resolve, reject) => {
    const files = new Map<string, string>(); let expanded = 0, count = 0, settled = false;
    const fail = (error: unknown) => { if (settled) return; settled = true; zip.close(); reject(error instanceof ApplicationError ? error : new ApplicationError('INVALID_WORKBOOK', 400, 'ساختار فایل Excel معتبر نیست')); };
    zip.on('error', fail);
    zip.on('entry', (entry: Entry) => {
      try {
        const name = entry.fileName;
        if (++count > limits.entries || entry.uncompressedSize > limits.entry || expanded + entry.uncompressedSize > limits.expanded) bad('حجم بازشده‌ی Excel بیش از حد مجاز است');
        if (files.has(name) || /(^\/|\\|(^|\/)\.\.?\/|\x00|:)/.test(name) || /vba|externalLinks|embeddings|activeX|\.bin$/i.test(name) || (entry.generalPurposeBitFlag & 1)) bad('محتوای فعال، رمزدار یا مسیر نامعتبر مجاز نیست');
        expanded += entry.uncompressedSize;
        if (name.endsWith('/')) { files.set(name, ''); zip.readEntry(); return; }
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) { fail(error); return; }
          const chunks: Buffer[] = []; let size = 0;
          stream.on('data', (chunk: Buffer) => { size += chunk.length; if (size > entry.uncompressedSize || size > limits.entry) { stream.destroy(); fail(new ApplicationError('INVALID_WORKBOOK', 400, 'حجم عضو فایل بیش از حد مجاز است')); } else chunks.push(chunk); });
          stream.on('error', fail);
          stream.on('end', () => { if (settled) return; files.set(name, Buffer.concat(chunks).toString('utf8')); zip.readEntry(); });
        });
      } catch (error) { fail(error); }
    });
    zip.on('end', () => { if (!settled) { settled = true; resolve(files); } });
    zip.readEntry();
  });
}
function xml(text: string, handlers: { open?: (tag: SaxesTagPlain) => void; close?: (name: string) => void; text?: (text: string) => void }) {
  let depth = 0, nodes = 0;
  const parser = new SaxesParser({ xmlns: false });
  parser.on('doctype', () => bad('DTD و entity سفارشی مجاز نیست'));
  parser.on('opentag', (tag) => { if (++depth > 64 || ++nodes > 800000) bad('پیچیدگی XML بیش از حد مجاز است'); handlers.open?.(tag); });
  parser.on('closetag', (tag) => { handlers.close?.(tag.name); depth--; });
  parser.on('text', (value) => handlers.text?.(value)); parser.on('cdata', (value) => handlers.text?.(value));
  parser.on('error', () => bad());
  parser.write(text).close();
}
export function cellCoordinates(address: string) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,4})$/.exec(address);
  if (!match) bad('نشانی سلول معتبر نیست');
  const column = [...match[1]!].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0), row = Number(match[2]);
  if (row > limits.rows || column > limits.columns) bad('سلول خارج از محدوده‌ی مجاز است');
  return { row, column };
}
export async function readSpreadsheet(buffer: Buffer): Promise<Spreadsheet> {
  try {
    const files = await archive(buffer), relationships = new Map<string, string>();
    for (const [name, text] of files) if (name.endsWith('.rels')) xml(text, { open(tag) {
      if (tag.name.split(':').pop() !== 'Relationship') return;
      if (tag.attributes.TargetMode?.toLowerCase() === 'external') bad('پیوند خارجی مجاز نیست');
      if (name === 'xl/_rels/workbook.xml.rels' && tag.attributes.Id && tag.attributes.Target)
        relationships.set(tag.attributes.Id, path.posix.normalize(path.posix.join('xl', tag.attributes.Target)));
    } });
    const workbook = files.get('xl/workbook.xml'); if (!workbook) bad();
    const sheets: { name: string; id: string }[] = [], names: Spreadsheet['names'] = Object.create(null) as Spreadsheet['names'];
    let defined = '', definedText = '';
    xml(workbook, { open(tag) {
      const name = tag.name.split(':').pop();
      if (name === 'sheet') { if (sheets.length >= 10) bad('حداکثر ده برگه مجاز است'); sheets.push({ name: tag.attributes.name ?? '', id: tag.attributes['r:id'] ?? '' }); }
      if (name === 'definedName') { defined = tag.attributes.name ?? ''; definedText = ''; }
    }, text(value) { if (defined) definedText += value; }, close(name) {
      if (name.split(':').pop() !== 'definedName' || !defined) return;
      const match = /^(?:'([^']+)'|([A-Za-z0-9_]+))!\$?([A-Z]{1,3})\$?([1-9]\d{0,4})$/.exec(definedText);
      if (match && /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(defined) && !['__proto__', 'constructor', 'prototype'].includes(defined))
        names[defined] = { sheet: match[1] ?? match[2]!, cell: `${match[3]}${match[4]}` };
      defined = '';
    } });
    const strings: string[] = []; let current = '', inString = false, inText = false;
    const shared = files.get('xl/sharedStrings.xml');
    if (shared) xml(shared, { open(tag) { if (tag.name === 'si') { current = ''; inString = true; } if (tag.name === 't') inText = true; },
      text(value) { if (inString && inText) { current += value; if (current.length > 10000) bad('متن سلول بیش از حد مجاز است'); } },
      close(name) { if (name === 't') inText = false; if (name === 'si') { if (strings.length >= limits.cells) bad(); strings.push(current); inString = false; } } });
    let cellCount = 0;
    const output: SpreadsheetSheet[] = sheets.map((sheet) => {
      const target = relationships.get(sheet.id); if (!target || !/^xl\/worksheets\/[^/]+\.xml$/.test(target)) bad();
      const text = files.get(target); if (!text) bad();
      const cells = Object.create(null) as SpreadsheetSheet['cells']; let address = '', type = '', value = '', formula = '', reading = '', formulaPresent = false;
      xml(text, { open(tag) {
        const name = tag.name.split(':').pop();
        if (name === 'c') { address = tag.attributes.r ?? ''; cellCoordinates(address); type = tag.attributes.t ?? ''; value = ''; formula = ''; formulaPresent = false; if (++cellCount > limits.cells || Object.hasOwn(cells, address)) bad(); }
        if (name === 'f') { formulaPresent = true; if (tag.attributes.t && tag.attributes.t !== 'normal') bad('فرمول آرایه‌ای یا اشتراکی پشتیبانی نمی‌شود'); }
        if (name === 'v' || name === 't' || name === 'f') reading = name;
      }, text(chunk) {
        if (!address) return;
        if (reading === 'f') formula += chunk; else if (reading === 'v' || reading === 't') value += chunk;
        if (value.length > 10000 || formula.length > 2048) bad('محتوای سلول بیش از حد مجاز است');
      }, close(tag) {
        const name = tag.split(':').pop();
        if (name === 'v' || name === 't' || name === 'f') reading = '';
        if (name !== 'c') return;
        if (type === 's') { if (!/^\d+$/.test(value) || !strings[Number(value)] && strings[Number(value)] !== '') bad(); value = strings[Number(value)]!; }
        if (type === 'e') bad('سلول خطادار در فایل وجود دارد');
        cells[address] = { value, ...(formulaPresent ? { formula } : {}) }; address = '';
      } });
      return { name: sheet.name, cells };
    });
    if (!output.length) bad();
    return { sheets: output, names };
  } catch (error) { if (error instanceof ApplicationError) throw error; bad(); }
}
