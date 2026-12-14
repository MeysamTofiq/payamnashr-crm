import type { Document } from 'mongodb';
import type { IdentityService } from '../identity/service';
import type { IdentityContext } from '../identity/types';
import { canRecord, fieldQueryFilter } from '../identity/permissions';
import { ApplicationError } from '../runtime/http';
import { RecordService } from '../records/service';
import { missing } from '../metadata/service';
import { csvCell } from '../imports/parse';
import type { ReportDefinition } from './schema';
import { exactDecimal } from '../metadata/primitives';

function serialize(value: unknown): unknown {
  if (value && typeof value === 'object' && '_bsontype' in value && value._bsontype === 'Decimal128') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, value]) => [key, serialize(value)]));
  return value;
}
export class ReportService {
  readonly records;
  constructor(readonly identity: IdentityService) { this.records = new RecordService(identity); }
  async definition(context: IdentityContext, key: string) {
    const release = await this.records.metadata.published(context.principal.tenantId, 'report', key);
    if (release.payload.kind !== 'report' || !this.records.metadata.inScope(context, release)) missing();
    const schema = await this.records.metadata.module(context.principal.tenantId, release.payload.moduleKey);
    if (schema.version !== release.payload.moduleVersion) throw new ApplicationError('REPORT_SCHEMA_CONFLICT', 409, 'گزارش به نسخه قدیمی ماژول متصل است؛ تعریف را اصلاح و منتشر کنید');
    return { definition: release.payload, version: release.version, module: schema.definition };
  }
  async run(context: IdentityContext, key: string, exportMode = false) {
    await this.identity.budget(exportMode ? 'reports.export' : 'reports.run', context.user._id, exportMode ? 10 : 120, 60000);
    const { definition, version, module: source } = await this.definition(context, key), action = exportMode ? 'export' : 'read';
    const resource = this.records.resource(definition.moduleKey), envelope = { _id: 'report', tenantId: context.principal.tenantId, ownerId: context.user._id, teamIds: context.principal.teamIds };
    if (!canRecord(context.principal, resource, action, envelope)) throw new ApplicationError('FORBIDDEN', 403, 'اجرای گزارش یا خروجی مجاز نیست');
    const fields = [...new Set([...definition.columns, ...definition.groupBy, ...definition.measures.flatMap((measure) => measure.field ? [measure.field] : [])])];
    const match = { $and: [await this.records.filter(context, definition.moduleKey, { filters: definition.filters }, action), ...fields.map((field) => fieldQueryFilter(context.principal, resource, action, field))] };
    const pipeline: Document[] = [{ $match: match }], maximum = exportMode ? 5000 : definition.limit;
    if (definition.measures.length) {
      const group: Document = { _id: Object.fromEntries(definition.groupBy.map((field) => [field, `$data.${field}`])) };
      for (const measure of definition.measures) {
        if (measure.operation === 'count') group[measure.key] = { $sum: 1 };
        else {
          const field = source.fields.find((field) => field.apiKey === measure.field);
          if (!field || !['integer', 'decimal', 'currency', 'percentage', 'computed'].includes(field.type)) throw new ApplicationError('INVALID_REPORT', 400, 'شاخص عددی معتبر نیست');
          group[measure.key] = { [`$${measure.operation}`]: { $convert: { input: `$data.${field.apiKey}`, to: 'decimal', onError: null, onNull: null } } };
        }
      }
      pipeline.push({ $group: group }, { $sort: { _id: 1 } }, { $limit: maximum + 1 });
    } else pipeline.push({ $sort: { _id: 1 } }, { $limit: maximum + 1 }, { $project: { _id: 1, ...Object.fromEntries(definition.columns.map((field) => [`data.${field}`, 1])) } });
    const raw = await this.records.collection.aggregate(pipeline, { maxTimeMS: 5000, allowDiskUse: false }).toArray();
    if (raw.length > maximum && exportMode) throw new ApplicationError('REPORT_EXPORT_LIMIT', 413, 'خروجی بیش از ۵۰۰۰ ردیف است؛ فیلتر گزارش را محدود کنید');
    await this.identity.audit(context.principal.tenantId, context.user._id, exportMode ? 'report.exported' : 'report.executed', key, 'report', [], undefined);
    const rows = raw.slice(0, maximum).map((row) => serialize(row) as Record<string, unknown>);
    const units = Object.fromEntries(definition.measures.filter((measure) => measure.field).map((measure) => [measure.key, source.fields.find((field) => field.apiKey === measure.field)?.currency ?? null]));
    const labels = Object.fromEntries([...definition.columns, ...definition.groupBy].map((key) => [key, source.fields.find((field) => field.apiKey === key)?.label ?? key]));
    return { definition, version, rows, truncated: raw.length > maximum, units, labels, drilldown: { moduleKey: definition.moduleKey, filters: definition.filters }, timezone: definition.timezone };
  }
  async export(context: IdentityContext, key: string) {
    const result = await this.run(context, key, true), columns = result.definition.measures.length ? [...result.definition.groupBy, ...result.definition.measures.map((measure) => measure.key)] : result.definition.columns;
    const text = [columns.map(csvCell).join(','), ...result.rows.map((row) => columns.map((key) => csvCell(key in row ? row[key] : row.data && typeof row.data === 'object' ? (row.data as Record<string, unknown>)[key] : row._id && typeof row._id === 'object' ? (row._id as Record<string, unknown>)[key] : null)).join(','))].join('\r\n');
    return '\uFEFF' + text;
  }
  async dashboard(context: IdentityContext, key: string) {
    const release = await this.records.metadata.published(context.principal.tenantId, 'dashboard', key);
    if (release.payload.kind !== 'dashboard' || !this.records.metadata.inScope(context, release)) missing();
    const widgets = [];
    for (const widget of release.payload.widgets) {
      try { widgets.push({ widget, result: await this.run(context, widget.reportKey) }); }
      catch (error) { if (!(error instanceof ApplicationError)) throw error; widgets.push({ widget, error: { code: error.code, message: error.message } }); }
    }
    return { definition: release.payload, version: release.version, widgets };
  }
}
export function metricValue(value: unknown): string | null { return typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : exactDecimal.safeParse(value).success ? value as string : null; }
export function reportFields(definition: ReportDefinition) { return [...definition.columns, ...definition.groupBy, ...definition.measures.flatMap((measure) => measure.field ? [measure.field] : []), ...definition.filters.map((filter) => filter.field)]; }
