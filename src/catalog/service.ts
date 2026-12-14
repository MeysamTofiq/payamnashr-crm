import { z } from 'zod';
import type { ClientSession } from 'mongodb';
import { RecordService, type CrmRecord } from '../records/service';
import type { IdentityService } from '../identity/service';
import { invalidInput, duplicate } from '../identity/service';
import type { IdentityContext } from '../identity/types';
import { ApplicationError } from '../runtime/http';
import { missing } from '../metadata/service';
import { categoryPath } from './schema';
import { permissionFilter, canField } from '../identity/permissions';

interface CatalogItem { _id: string; tenantId: string; catalogKey: string; categoryKey: string; ancestors: string[]; sku: string; parentId: string | null; variantSignature: string; definitionVersion: number }
const itemSchema = z.object({ categoryKey: z.string().min(2).max(64), parentId: z.uuid().nullable().default(null), record: z.unknown() }).strict();
export class CatalogService {
  readonly records;
  constructor(readonly identity: IdentityService) { this.records = new RecordService(identity); }
  get items() { return this.identity.db.collection<CatalogItem>('catalog_items'); }
  async initialize() {
    await this.items.createIndex({ tenantId: 1, catalogKey: 1, sku: 1 }, { unique: true });
    await this.items.createIndex({ tenantId: 1, catalogKey: 1, parentId: 1, variantSignature: 1 }, { unique: true, partialFilterExpression: { parentId: { $type: 'string' } } });
    await this.items.createIndex({ tenantId: 1, catalogKey: 1, categoryKey: 1, _id: 1 });
  }
  async definition(context: IdentityContext, key: string, session?: ClientSession) {
    const release = await this.records.metadata.published(context.principal.tenantId, 'catalog', key, session);
    if (release.payload.kind !== 'catalog') missing();
    await this.records.schema(context, release.payload.moduleKey);
    if ((await this.records.metadata.module(context.principal.tenantId, release.payload.moduleKey, session)).version !== release.payload.moduleVersion) throw new ApplicationError('SCHEMA_CONFLICT', 409, 'نسخه کاتالوگ باید با ماژول جاری هماهنگ شود');
    return { definition: release.payload, version: release.version };
  }
  async createInSession(context: IdentityContext, key: string, input: unknown, requestId: string, session: ClientSession, dryRun = false) {
    const parsed = itemSchema.safeParse(input); if (!parsed.success) invalidInput();
    const { definition, version } = await this.definition(context, key, session), now = this.identity.now().toISOString();
    const category = definition.categories.find((item) => item.key === parsed.data.categoryKey);
    const ancestors = categoryPath(definition, parsed.data.categoryKey);
    if (!category || !ancestors.length || ancestors.some((key) => { const node = definition.categories.find((item) => item.key === key)!; return !node.active || node.validFrom && node.validFrom > now || node.validUntil && node.validUntil <= now; })) invalidInput();
    const record = await this.records.build(context, definition.moduleKey, parsed.data.record, null, session), sku = record.data[definition.skuField];
    if (typeof sku !== 'string' || !sku.trim()) invalidInput();
    let signature = '';
    if (parsed.data.parentId) {
      const parent = await this.items.findOne({ _id: parsed.data.parentId, tenantId: context.principal.tenantId, catalogKey: key, parentId: null }, { session });
      if (!parent || parent.categoryKey !== category.key || !definition.variantFields.length) invalidInput();
      await this.records.raw(context, definition.moduleKey, parent._id, 'read', session);
      const values = definition.variantFields.map((key) => record.data[key]);
      if (values.some((value) => value === undefined || value === null)) invalidInput();
      signature = JSON.stringify(values);
    }
    if (await this.items.findOne({ tenantId: record.tenantId, catalogKey: key, $or: [{ sku: sku.trim().toLocaleLowerCase() }, ...(parsed.data.parentId ? [{ parentId: parsed.data.parentId, variantSignature: signature }] : [])] }, { session })) throw new ApplicationError('DUPLICATE_PRODUCT', 409, 'SKU یا گونه تکراری است');
    if (dryRun) return this.records.publicRecord(context, record);
    await this.records.collection.insertOne(record, { session });
    await this.identity.audit(record.tenantId, context.user._id, 'record.created', record._id, requestId, Object.keys(record.data), session);
    await this.items.insertOne({ _id: record._id, tenantId: record.tenantId, catalogKey: key, categoryKey: category.key, ancestors, sku: sku.trim().toLocaleLowerCase(), parentId: parsed.data.parentId, variantSignature: signature, definitionVersion: version }, { session });
    await this.identity.audit(record.tenantId, context.user._id, 'catalog.itemCreated', record._id, requestId, [], session);
    return this.records.publicRecord(context, record);
  }
  async create(context: IdentityContext, key: string, input: unknown, requestId: string) {
    try { return await this.identity.transaction((session) => this.createInSession(context, key, input, requestId, session)); }
    catch (error) { if (duplicate(error)) throw new ApplicationError('DUPLICATE_PRODUCT', 409, 'SKU یا ترکیب ویژگی گونه تکراری است'); throw error; }
  }
  async list(context: IdentityContext, key: string, input: unknown = {}) {
    const query = z.object({ categoryKey: z.string().max(64).optional(), search: z.string().max(80).optional(), after: z.uuid().optional(), filters: z.array(z.unknown()).max(12).default([]) }).strict().safeParse(input); if (!query.success) invalidInput();
    const { definition } = await this.definition(context, key);
    const descendants = query.data.categoryKey ? definition.categories.filter((category) => categoryPath(definition, category.key).includes(query.data.categoryKey!)).map((category) => category.key) : null;
    const match = await this.records.filter(context, definition.moduleKey, { search: query.data.search, filters: query.data.filters, after: query.data.after });
    const rows = await this.items.aggregate<CatalogItem & { record: CrmRecord }>([
      { $match: { tenantId: context.principal.tenantId, catalogKey: key, ...(descendants ? { categoryKey: { $in: descendants } } : {}), ...(query.data.after ? { _id: { $gt: query.data.after } } : {}) } },
      { $lookup: { from: 'crm_records', localField: '_id', foreignField: '_id', pipeline: [{ $match: match }], as: 'record' } },
      { $unwind: '$record' }, { $sort: { _id: 1 } }, { $limit: 51 },
    ], { maxTimeMS: 5000 }).toArray();
    return { items: rows.slice(0, 50).map((row) => ({ ...this.records.publicRecord(context, row.record), categoryKey: row.categoryKey, parentId: row.parentId })), nextCursor: rows.length > 50 ? rows[49]!._id : null };
  }
  async movePreview(context: IdentityContext, key: string, categoryKey: string) {
    const { definition } = await this.definition(context, key);
    const categories = definition.categories.filter((node) => categoryPath(definition, node.key).includes(categoryKey)).map((node) => node.key);
    const filter = permissionFilter(context.principal, this.records.resource(definition.moduleKey), 'read');
    const rows = await this.items.aggregate<{ count: number }>([{ $match: { tenantId: context.principal.tenantId, catalogKey: key, categoryKey: { $in: categories } } }, { $lookup: { from: 'crm_records', localField: '_id', foreignField: '_id', pipeline: [{ $match: filter }], as: 'record' } }, { $unwind: '$record' }, { $count: 'count' }], { maxTimeMS: 5000 }).toArray();
    return { categories, visibleProducts: rows[0]?.count ?? 0 };
  }
  async attributes(context: IdentityContext, key: string, id: string) {
    const { definition } = await this.definition(context, key), item = await this.items.findOne({ _id: id, tenantId: context.principal.tenantId, catalogKey: key });
    if (!item) missing();
    const record = await this.records.raw(context, definition.moduleKey, id), schema = await this.records.schema(context, definition.moduleKey), path = categoryPath(definition, item.categoryKey);
    const fields = new Set(definition.groups.filter((group) => path.includes(group.categoryKey)).flatMap((group) => group.fields));
    return schema.definition.fields.filter((field) => fields.has(field.apiKey) && canField(context.principal, this.records.resource(definition.moduleKey), 'read', record, field.apiKey)).map((field) => ({ attributeId: field.id, apiKey: field.apiKey, value: this.records.publicRecord(context, record).values[field.apiKey] }));
  }
}
