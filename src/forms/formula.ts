import Decimal from 'decimal.js';
import { ApplicationError } from '../runtime/http';
import type { SpreadsheetSheet } from '../files/xlsx';

export const Exact = Decimal.clone({ precision: 48, rounding: Decimal.ROUND_HALF_UP, maxE: 100, minE: -100 });
function failure(): never { throw new ApplicationError('CALCULATION_FAILED', 400, 'فرمول پشتیبانی نمی‌شود یا نتیجه‌ی معتبر ندارد؛ خروجی پیشین تازه محسوب نمی‌شود'); }
export function calculateCell(sheet: SpreadsheetSheet, output: string, inputs: Readonly<Record<string, string>>, precision: number): string {
  if (!Number.isInteger(precision) || precision < 0 || precision > 8) failure();
  const visiting = new Set<string>(), cache = new Map<string, Decimal>(); let fuel = 10000;
  function bounded(value: Decimal) { if (!value.isFinite() || value.abs().gt('1e32') || --fuel < 0) failure(); return value; }
  function cell(address: string): Decimal {
    if (visiting.has(address) || visiting.size >= 32) failure();
    const cached = cache.get(address); if (cached) return cached;
    const input = inputs[address], data = sheet.cells[address];
    if (input !== undefined) { if (!/^-?(?:0|[1-9]\d{0,23})(?:\.\d{1,8})?$/.test(input)) failure(); return bounded(new Exact(input)); }
    if (!data) failure();
    visiting.add(address);
    try { const result = data.formula === undefined ? /^-?\d{1,24}(?:\.\d{1,8})?$/.test(data.value) ? new Exact(data.value) : failure() : expression(data.formula); cache.set(address, bounded(result)); return result; }
    finally { visiting.delete(address); }
  }
  function expression(source: string): Decimal {
    if (source.length > 2048) failure();
    const tokens = source.replace(/^=/, '').toUpperCase().match(/\d+(?:\.\d+)?|[A-Z][A-Z0-9]*|[()+*/,\-]|\S/g) ?? [];
    if (tokens.length > 512) failure(); let position = 0, depth = 0;
    const take = (token: string) => { if (tokens[position++] !== token) failure(); };
    function atom(): Decimal {
      if (++depth > 32 || --fuel < 0) failure();
      try {
        const token = tokens[position++];
        if (token === '-') return bounded(atom().negated()); if (token === '+') return atom();
        if (token === '(') { const value = sum(); take(')'); return value; }
        if (/^\d{1,24}(?:\.\d{1,8})?$/.test(token ?? '')) return bounded(new Exact(token!));
        if (/^[A-Z]{1,3}[1-9]\d{0,4}$/.test(token ?? '')) return cell(token!);
        if (token !== 'SUM' && token !== 'ROUND') failure();
        take('('); const args = [sum()];
        while (tokens[position] === ',') { position++; if (args.length >= 100) failure(); args.push(sum()); }
        take(')');
        if (token === 'SUM') return bounded(args.reduce((total, value) => total.plus(value), new Exact(0)));
        if (args.length !== 2 || !args[1]!.isInteger() || args[1]!.lt(0) || args[1]!.gt(8)) failure();
        return bounded(args[0]!.toDecimalPlaces(args[1]!.toNumber()));
      } finally { depth--; }
    }
    function product(): Decimal { let value = atom(); while (tokens[position] === '*' || tokens[position] === '/') { const operator = tokens[position++], right = atom(); if (operator === '/' && right.isZero()) failure(); value = bounded(operator === '*' ? value.times(right) : value.dividedBy(right)); } return value; }
    function sum(): Decimal { let value = product(); while (tokens[position] === '+' || tokens[position] === '-') { const operator = tokens[position++], right = product(); value = bounded(operator === '+' ? value.plus(right) : value.minus(right)); } return value; }
    const result = sum(); if (position !== tokens.length) failure(); return bounded(result);
  }
  return cell(output).toDecimalPlaces(precision).toFixed(precision);
}
