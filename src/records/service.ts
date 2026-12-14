import { randomUUID } from 'node:crypto';
import { Decimal128, type ClientSession, type Filter, type Document } from 'mongodb';
import { z } from 'zod';
import { canRecord, canField, permissionFilter, fieldQueryFilter, projectFields, type RecordEnvelope } from '../identity/permissions';
import { type IdentityService, invalidInput, conflict } from '../identity/service';
import type { IdentityContext } from '../identity/types';
import { MetadataService, missing, type DefinitionHead, type DefinitionRelease } from '../metadata/service';
import { apiKey, type ModuleDefinition, type FieldDefinition } from '../metadata/schema';
import { ApplicationError } from '../runtime/http';
import { visible } from '../forms/schema';
import { calculateForm } from '../forms/templates';
import { parseField, invalidField, emptyValue } from './values';
import { assertHierarchyLeaf, validateHierarchy } from './hierarchy';

export interface CrmRecord extends RecordEnvelope {
  notesRevision?: number;
  calendarRevision?: number;
  moduleKey: string; schemaVersion: number; version: number; data: Record<string, unknown>; createdAt: Date; updatedAt: Date;
  createdBy: string; updatedBy: string; deletedAt?: Date; convertedTo?: { moduleKey: string; id: string }; formKey?: string; formVersion?: number;
  calculation?: { templateId: string; checksum: string; calculatedAt: Date; rounding: string };
}
const writeSchema = z.object({ schemaVersion: z.number().int().positive(), values: z.record(apiKey, z.json()),
  formKey: apiKey.optional(), formVersion: z.number().int().positive().optional(), version: z.number().int().positive().optional() }).strict();
export const listSchema = z.object({ after: z.uuid().optional(), limit: z.number().int().min(1).max(100).default(50), search: z.string().max(80).optional(),
  filters: z.array(z.object({ field: apiKey, operator: z.enum(['eq', 'gte', 'lte', 'in']), value: z.json() }).strict()).max(12).default([]),
}).strict();
export type RecordQuery = z.input<typeof listSchema>;
export class RecordService {
  readonly metadata;
  constructor(readonly identity: IdentityService) { this.metadata = new MetadataService(identity); }
  get collection() { return this.identity.db.collection<CrmRecord>('crm_records'); }
  async initialize() {
    await this.identity.db.collection('crm_calendar').createIndex({ tenantId: 1, moduleKey: 1, recordId: 1, position: 1 }, { unique: true });
    await this.identity.db.collection('crm_calendar_revisions').createIndex({ tenantId: 1, seriesId: 1, version: 1 }, { unique: true });
    await this.identity.db.collection('crm_notes').createIndex({ tenantId: 1, moduleKey: 1, recordId: 1, position: 1 }, { unique: true });
    await this.identity.db.collection('crm_note_revisions').createIndex({ tenantId: 1, noteId: 1, version: 1 }, { unique: true });
    await this.collection.createIndex({ tenantId: 1, moduleKey: 1, _id: 1 });
    await this.collection.createIndex({ tenantId: 1, moduleKey: 1, ownerId: 1, updatedAt: -1 });
    await this.collection.createIndex({ tenantId: 1, moduleKey: 1, teamIds: 1 });
  }
  resource(moduleKey: string) { return `crm.${moduleKey}`; }
  async schema(context: IdentityContext, moduleKey: string) {
    const metadata = await this.metadata.module(context.principal.tenantId, moduleKey), resource = this.resource(moduleKey);
    const envelope = { _id: 'schema', tenantId: context.principal.tenantId, ownerId: context.user._id, teamIds: context.principal.teamIds, queueId: context.principal.queueIds[0] ?? '', sharedUserIds: [context.user._id] };
    if (!canRecord(context.principal, resource, 'read', envelope) && !canRecord(context.principal, resource, 'create', envelope)) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی به این ماژول مجاز نیست');
    const fields: FieldDefinition[] = [];
    for (const field of metadata.definition.fields) if (canField(context.principal, resource, 'read', envelope, field.apiKey) || canField(context.principal, resource, 'create', envelope, field.apiKey)) {
      if (field.registryKey) {
        const registry = await this.metadata.published(context.principal.tenantId, 'registry', field.registryKey);
        if (registry.payload.kind !== 'registry') throw new Error('Registry invariant failed');
        fields.push({ ...field, options: registry.payload.entries });
      } else fields.push(field);
    }
    return { ...metadata, definition: { ...metadata.definition, fields } };
  }
  async modules(context: IdentityContext) {
    const heads = await this.identity.db.collection<DefinitionHead>('metadata_definitions').find({ tenantId: context.principal.tenantId, kind: 'module', publishedVersion: { $ne: null } }).sort({ key: 1 }).limit(200).toArray();
    const output: { key: string; label: string }[] = [];
    for (const head of heads) { try { await this.schema(context, head.key); output.push({ key: head.key, label: head.label }); } catch (error) { if (!(error instanceof ApplicationError && error.status === 403)) throw error; } }
    return output;
  }
  publicRecord(context: IdentityContext, record: CrmRecord, action: 'read' | 'export' = 'read') {
    return { id: record._id, moduleKey: record.moduleKey, version: record.version, schemaVersion: record.schemaVersion,
      ownerId: record.ownerId, updatedAt: record.updatedAt, createdAt: record.createdAt,
      formKey: record.formKey, formVersion: record.formVersion,
      values: projectFields(context.principal, this.resource(record.moduleKey), record, record.data, action) };
  }
  async raw(context: IdentityContext, moduleKey: string, id: string, action: 'read' | 'update' | 'delete' = 'read', session?: ClientSession) {
    if (!z.uuid().safeParse(id).success || !apiKey.safeParse(moduleKey).success) invalidInput();
    const record = await this.collection.findOne({ ...permissionFilter(context.principal, this.resource(moduleKey), action), _id: id, moduleKey, deletedAt: { $exists: false }, convertedTo: { $exists: false } }, session ? { session } : {});
    if (!record) missing(); return record;
  }
  async get(context: IdentityContext, moduleKey: string, id: string) { return this.publicRecord(context, await this.raw(context, moduleKey, id)); }
  async options(context: IdentityContext, field: FieldDefinition, session?: ClientSession) {
    if (!field.registryKey) return field.options.filter((option) => option.active).map((option) => option.key);
    const registry = await this.metadata.published(context.principal.tenantId, 'registry', field.registryKey, session);
    if (registry.payload.kind !== 'registry') throw new Error('Registry invariant failed');
    return registry.payload.entries.filter((entry) => entry.active).map((entry) => entry.key);
  }
  async form(context: IdentityContext, key: string, version: number | undefined, module: ModuleDefinition, moduleVersion: number) {
    const release = await this.metadata.published(context.principal.tenantId, 'form', key);
    if (release.payload.kind !== 'form' || release.payload.moduleKey !== module.key || release.payload.moduleVersion !== moduleVersion || release.version !== version)
      throw new ApplicationError('SCHEMA_CONFLICT', 409, 'نسخه‌ی فرم یا ماژول تغییر کرده است؛ فرم تازه را باز کنید');
    if (!this.metadata.inScope(context, release)) throw new ApplicationError('FORBIDDEN', 403, 'استفاده از فرم مجاز نیست');
    return release.payload;
  }
  private async references(context: IdentityContext, field: FieldDefinition, value: unknown, session: ClientSession) {
    if (value === null) return;
    if (field.type === 'relation') { await this.raw(context, field.targetModule!, value as string, 'read', session); return; }
    const collection = ({ person: 'identity_users', team: 'identity_teams', queue: 'identity_queues' } as Record<string, string>)[field.type];
    if (collection && !await this.identity.db.collection<{ _id: string; tenantId: string; active: boolean }>(collection).findOne({ _id: value as string, tenantId: context.principal.tenantId, active: true }, { session })) invalidField(field);
    if (['file', 'image', 'signature'].includes(field.type)) {
      const artifact = await this.identity.db.collection<{ _id: string; tenantId: string; ownerId: string; fieldKey: string; mediaType: string }>('file_artifacts').findOne({ _id: value as string, tenantId: context.principal.tenantId, ownerId: context.user._id, fieldKey: field.apiKey }, { session });
      if (!artifact || ['image', 'signature'].includes(field.type) && !['image/png', 'image/jpeg', 'image/webp'].includes(artifact.mediaType)) invalidField(field);
    }
  }
  async build(context: IdentityContext, moduleKey: string, input: unknown, previous: CrmRecord | null, session: ClientSession): Promise<CrmRecord> {
    const parsed = writeSchema.safeParse(input); if (!parsed.success) invalidInput();
    if (Buffer.byteLength(JSON.stringify(parsed.data)) > 65536) throw new ApplicationError('BODY_TOO_LARGE', 413, 'حجم رکورد بیش از حد مجاز است');
    const { definition: module, version: schemaVersion } = await this.metadata.module(context.principal.tenantId, moduleKey, session);
    if (parsed.data.schemaVersion !== schemaVersion || previous && parsed.data.version !== previous.version) conflict();
    if (previous) {
      const item = await this.identity.db.collection<{ _id: string; tenantId: string; catalogKey: string }>('catalog_items').findOne({ _id: previous._id, tenantId: previous.tenantId }, { session });
      if (item) {
        const release = await this.metadata.published(previous.tenantId, 'catalog', item.catalogKey, session);
        if (release.payload.kind !== 'catalog') throw new Error('Catalog invariant failed');
        const protectedKeys = [release.payload.skuField, ...release.payload.variantFields];
        if (protectedKeys.some((key) => Object.hasOwn(parsed.data.values, key) && parsed.data.values[key] !== previous.data[key])) throw new ApplicationError('CATALOG_UPDATE_REQUIRED', 409, 'SKU و ویژگی گونه پس از ایجاد ثابت‌اند؛ گونه تازه بسازید');
      }
    }
    const record: CrmRecord = previous ? { ...previous, data: { ...previous.data }, version: previous.version + 1, schemaVersion } : {
      _id: randomUUID(), tenantId: context.principal.tenantId, moduleKey, ownerId: context.user._id, version: 1, schemaVersion, data: {},
      createdBy: context.user._id, updatedBy: context.user._id, createdAt: this.identity.now(), updatedAt: this.identity.now(),
    };
    const action = previous ? 'update' : 'create', resource = this.resource(moduleKey);
    if (!canRecord(context.principal, resource, action, record)) throw new ApplicationError('FORBIDDEN', 403, 'ثبت یا تغییر این رکورد مجاز نیست');
    const form = parsed.data.formKey ? await this.form(context, parsed.data.formKey, parsed.data.formVersion, module, schemaVersion) : null;
    if (previous?.formKey && (parsed.data.formKey !== previous.formKey || parsed.data.formVersion !== previous.formVersion)) throw new ApplicationError('FORM_UPGRADE_REQUIRED', 409, 'این رکورد به نسخه مشخص فرم متصل است؛ تغییر فرم نیازمند مهاجرت صریح است');
    for (const [key, value] of Object.entries(parsed.data.values)) {
      const field = module.fields.find((field) => field.apiKey === key && field.lifecycle === 'active');
      if (!field || field.readOnly || field.type === 'computed' || !canField(context.principal, resource, action, record, key))
        throw new ApplicationError('FIELD_WRITE_FORBIDDEN', 403, 'فیلد ناشناخته، فقط خواندنی یا خارج از مجوز است');
      if (form && !form.fields.some((entry) => entry.fieldKey === key)) throw new ApplicationError('FIELD_WRITE_FORBIDDEN', 403, 'فیلد در این فرم قابل ثبت نیست');
      const normalized = parseField(field, value, await this.options(context, field, session));
      await this.references(context, field, normalized, session); record.data[key] = normalized;
    }
    for (const field of module.fields.filter((field) => field.lifecycle === 'active')) {
      if (!previous && record.data[field.apiKey] === undefined && field.defaultValue !== undefined && !field.readOnly && field.type !== 'computed' && canField(context.principal, resource, action, record, field.apiKey)) {
        const normalized = parseField(field, field.defaultValue, await this.options(context, field, session)); await this.references(context, field, normalized, session); record.data[field.apiKey] = normalized;
      }
      const entry = form?.fields.find((entry) => entry.fieldKey === field.apiKey);
      if (form && entry && !visible(entry.visibleWhen, record.data)) {
        if (Object.hasOwn(parsed.data.values, field.apiKey)) throw new ApplicationError('HIDDEN_FIELD_WRITE', 403, 'نوشتن فیلد پنهان مجاز نیست');
        continue;
      }
      if (field.required && !field.readOnly && field.type !== 'computed' && emptyValue(record.data[field.apiKey])) invalidField(field);
    }
    if (form?.calculation) {
      for (const input of form.calculation.inputs) if (!canField(context.principal, resource, 'read', record, input.fieldKey) || !canField(context.principal, resource, action, record, input.fieldKey))
        throw new ApplicationError('FORBIDDEN', 403, 'دسترسی ورودی محاسبه کافی نیست');
      const result = await calculateForm(this.identity, record.tenantId, form, record.data);
      if (result) { const { fieldKey, value, ...calculation } = result; record.data[fieldKey] = value; record.calculation = calculation; }
    } else if (previous?.calculation && Object.keys(parsed.data.values).length) {
      throw new ApplicationError('CALCULATION_FORM_REQUIRED', 409, 'این رکورد محاسباتی باید با فرم و نسخه‌ی محاسبه‌ی معتبر ویرایش شود');
    }
    if (form) { record.formKey = form.key; record.formVersion = parsed.data.formVersion!; }
    await validateHierarchy(this, context, module, record, previous, session);
    record.updatedAt = this.identity.now(); record.updatedBy = context.user._id;
    return record;
  }
  async createInSession(context: IdentityContext, moduleKey: string, input: unknown, requestId: string, session: ClientSession) {
    const record = await this.build(context, moduleKey, input, null, session);
    await this.collection.insertOne(record, { session });
    await this.identity.audit(record.tenantId, context.user._id, 'record.created', record._id, requestId, Object.keys(record.data), session);
    return record;
  }
  async create(context: IdentityContext, moduleKey: string, input: unknown, requestId: string) {
    const record = await this.identity.transaction((session) => this.createInSession(context, moduleKey, input, requestId, session));
    return this.publicRecord(context, record);
  }
  async update(context: IdentityContext, moduleKey: string, id: string, input: unknown, requestId: string) {
    const record = await this.identity.transaction(async (session) => {
      const previous = await this.raw(context, moduleKey, id, 'update', session), updated = await this.build(context, moduleKey, input, previous, session);
      const result = await this.collection.replaceOne({ _id: id, tenantId: previous.tenantId, version: previous.version }, updated, { session });
      if (!result.matchedCount) conflict();
      await this.identity.audit(updated.tenantId, context.user._id, 'record.updated', id, requestId, Object.keys((input as { values: Record<string, unknown> }).values), session);
      return updated;
    });
    return this.publicRecord(context, record);
  }
  async remove(context: IdentityContext, moduleKey: string, id: string, version: number, requestId: string) {
    if (!Number.isSafeInteger(version) || version < 1) invalidInput();
    await this.identity.transaction(async (session) => {
      const previous = await this.raw(context, moduleKey, id, 'delete', session);
      const { definition } = await this.metadata.module(context.principal.tenantId, moduleKey, session);
      await assertHierarchyLeaf(this, context, definition, id, session);
      const result = await this.collection.updateOne({ _id: id, tenantId: previous.tenantId, version }, { $set: { deletedAt: this.identity.now(), updatedBy: context.user._id }, $inc: { version: 1 } }, { session });
      if (!result.matchedCount) conflict();
      await this.identity.audit(previous.tenantId, context.user._id, 'record.deleted', id, requestId, [], session);
    });
  }
  async filter(context: IdentityContext, moduleKey: string, input: unknown, action: 'read' | 'export' = 'read'): Promise<Filter<CrmRecord>> {
    const query = listSchema.safeParse(input); if (!query.success) invalidInput();
    const { definition: module } = await this.metadata.module(context.principal.tenantId, moduleKey), resource = this.resource(moduleKey);
    const clauses: Document[] = [permissionFilter(context.principal, resource, action), { moduleKey, deletedAt: { $exists: false }, convertedTo: { $exists: false } }];
    if (query.data.after) clauses.push({ _id: { $gt: query.data.after } });
    if (query.data.search) {
      const regex = query.data.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchable = module.fields.filter((field) => field.searchable && ['text', 'longText', 'phone', 'email'].includes(field.type));
      clauses.push({ $or: searchable.length ? searchable.map((field) => ({ $and: [fieldQueryFilter(context.principal, resource, action, field.apiKey), { [`data.${field.apiKey}`]: { $regex: regex, $options: 'i' } }] })) : [{ _id: { $in: [] } }] });
    }
    for (const filter of query.data.filters) {
      const field = module.fields.find((field) => field.apiKey === filter.field && field.lifecycle === 'active');
      if (!field || ['rows', 'address', 'file', 'image', 'signature', 'multiPicklist'].includes(field.type)) invalidInput();
      const values = filter.operator === 'in' ? filter.value : [filter.value];
      if (!Array.isArray(values) || !values.length || values.length > 100) invalidInput();
      const normalized = values.map((value) => parseField(field, value, field.options.map((option) => option.key)));
      clauses.push(fieldQueryFilter(context.principal, resource, action, field.apiKey));
      const operator = ({ eq: '$eq', gte: '$gte', lte: '$lte', in: '$in' } as const)[filter.operator];
      if (['decimal', 'currency', 'percentage', 'computed'].includes(field.type)) {
        const amounts = normalized.map((value) => Decimal128.fromString(String(value)));
        clauses.push({ $expr: { [operator]: [{ $convert: { input: `$data.${field.apiKey}`, to: 'decimal', onError: null, onNull: null } }, filter.operator === 'in' ? amounts : amounts[0]] } });
      } else clauses.push({ [`data.${field.apiKey}`]: { [operator]: filter.operator === 'in' ? normalized : normalized[0] } });
    }
    return { $and: clauses };
  }
  async list(context: IdentityContext, moduleKey: string, input: unknown = {}) {
    const query = listSchema.safeParse(input); if (!query.success) invalidInput();
    const records = await this.collection.find(await this.filter(context, moduleKey, query.data)).sort({ _id: 1 }).limit(query.data.limit + 1).maxTimeMS(5000).toArray();
    return { items: records.slice(0, query.data.limit).map((record) => this.publicRecord(context, record)), nextCursor: records.length > query.data.limit ? records[query.data.limit - 1]!._id : null };
  }
  async publishedForms(context: IdentityContext, moduleKey: string) {
    const schema = await this.schema(context, moduleKey);
    const heads = await this.identity.db.collection<DefinitionHead>('metadata_definitions').find({ tenantId: context.principal.tenantId, kind: 'form', publishedVersion: { $ne: null } }).limit(200).toArray();
    const output: DefinitionRelease[] = [];
    for (const head of heads) {
      const release = await this.metadata.published(context.principal.tenantId, 'form', head.key);
      if (this.metadata.inScope(context, release) && release.payload.kind === 'form' && release.payload.moduleKey === moduleKey && release.payload.moduleVersion === schema.version) output.push(release);
    }
    return output;
  }
}
