import { z } from 'zod';
import type { FieldDefinition } from '../metadata/schema';
import { exactDecimal } from '../metadata/primitives';
import { Exact } from '../forms/formula';
import { ApplicationError } from '../runtime/http';

export function invalidField(field: Pick<FieldDefinition, 'label'>): never { throw new ApplicationError('INVALID_FIELD_VALUE', 400, `مقدار «${field.label}» معتبر نیست`); }
export function parseField(field: FieldDefinition, value: unknown, allowedOptions = field.options.filter((option) => option.active).map((option) => option.key)): unknown {
  if (value === null || value === '') return null;
  let parsed: unknown = value;
  const text = (maximum = field.maxLength) => { if (typeof value !== 'string' || value.length > maximum || value.includes('\u0000')) invalidField(field); return value; };
  switch (field.type) {
    case 'text': case 'longText': parsed = text(); break;
    case 'integer': if (typeof value !== 'number' || !Number.isSafeInteger(value)) invalidField(field); break;
    case 'decimal': case 'currency': case 'percentage': case 'computed': {
      if (!exactDecimal.safeParse(value).success) invalidField(field);
      const decimal = new Exact(value as string);
      if (decimal.decimalPlaces() > field.precision) invalidField(field);
      parsed = decimal.toFixed(field.precision); break;
    }
    case 'boolean': if (typeof value !== 'boolean') invalidField(field); break;
    case 'date': {
      const date = text(10); if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) invalidField(field); break;
    }
    case 'time': if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(text(8))) invalidField(field); break;
    case 'datetime': { const date = text(35); if (!z.iso.datetime({ offset: true }).safeParse(date).success || !Number.isFinite(Date.parse(date))) invalidField(field); parsed = new Date(date).toISOString(); break; }
    case 'email': if (!z.email().safeParse(text(254)).success) invalidField(field); break;
    case 'phone': if (!/^\+?[\d۰-۹٠-٩ ()-]{3,40}$/.test(text(40))) invalidField(field); break;
    case 'url': { try { const url = new URL(text(2048)); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) invalidField(field); } catch { invalidField(field); } break; }
    case 'picklist': case 'radio': if (typeof value !== 'string' || !allowedOptions.includes(value)) invalidField(field); break;
    case 'multiPicklist': if (!Array.isArray(value) || value.length > 100 || new Set(value).size !== value.length || value.some((item) => typeof item !== 'string' || !allowedOptions.includes(item))) invalidField(field); break;
    case 'relation': case 'person': case 'team': case 'queue': case 'file': case 'image': case 'signature': if (!z.uuid().safeParse(value).success) invalidField(field); break;
    case 'address': { const result = z.object({ line1: z.string().max(300), line2: z.string().max(300).optional(), city: z.string().max(100).optional(), region: z.string().max(100).optional(), country: z.string().max(100).optional(), postalCode: z.string().max(30).optional() }).strict().safeParse(value); if (!result.success) invalidField(field); parsed = result.data; break; }
    case 'rows': {
      if (!Array.isArray(value) || value.length > 100) invalidField(field);
      parsed = value.map((row: unknown) => {
        if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some((key) => !field.columns.some((column) => column.apiKey === key))) invalidField(field);
        const output = Object.create(null) as Record<string, unknown>;
        for (const column of field.columns) {
          const item = (row as Record<string, unknown>)[column.apiKey];
          if (item === undefined || item === null || item === '') { if (column.required) invalidField({ label: `${field.label}: ${column.label}` }); continue; }
          output[column.apiKey] = parseField({ ...field, ...column, precision: 8, columns: [] }, item);
        }
        return output;
      }); break;
    }
  }
  if (['integer', 'decimal', 'currency', 'percentage', 'computed'].includes(field.type)) {
    const number = new Exact(parsed as string | number);
    if (field.min !== undefined && number.lt(field.min) || field.max !== undefined && number.gt(field.max)) invalidField(field);
  }
  return parsed;
}
export function emptyValue(value: unknown) { return value === undefined || value === null || value === '' || Array.isArray(value) && !value.length; }
