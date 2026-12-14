import type { IdentityContext } from '../identity/types';
import { canField, canRecord, hasTenantPermission, isFieldMasked, permissionFilter, requireTenantPermission } from '../identity/permissions';
import { invalidInput, conflict } from '../identity/service';
import { ApplicationError } from '../runtime/http';
import { RecordService } from './service';
import { z } from 'zod';
import { missing, type DefinitionHead } from '../metadata/service';
import { parseField } from './values';
import { assertHierarchyLeaf } from './hierarchy';

export async function availableConversions(records: RecordService, context: IdentityContext, moduleKey: string) {
  const heads = await records.identity.db.collection<DefinitionHead>('metadata_definitions').find({ tenantId: context.principal.tenantId, kind: 'conversion', publishedVersion: { $ne: null } }).sort({ key: 1 }).limit(200).toArray();
  const items = [];
  for (const head of heads) {
    if (!hasTenantPermission(context.principal, `crm.convert.${head.key}`, 'create')) continue;
    const release = await records.metadata.published(context.principal.tenantId, 'conversion', head.key);
    if (release.payload.kind === 'conversion' && release.payload.sourceModule === moduleKey) items.push(release.payload);
  }
  return items;
}

export async function convertRecord(records: RecordService, context: IdentityContext, definitionKey: string, id: string, version: number, requestId: string, existingTargets: Record<string, string> = {}) {
  if (!z.uuid().safeParse(id).success || !Number.isSafeInteger(version) || version < 1) invalidInput();
  requireTenantPermission(context.principal, `crm.convert.${definitionKey}`, 'create');
  return records.identity.transaction(async (session) => {
    const release = await records.metadata.published(context.principal.tenantId, 'conversion', definitionKey, session);
    if (release.payload.kind !== 'conversion') missing();
    const definition = release.payload, source = await records.raw(context, definition.sourceModule, id, 'update', session);
    if (source.version !== version || source.schemaVersion !== definition.sourceVersion || !canRecord(context.principal, records.resource(source.moduleKey), 'read', source)) conflict();
    const schema = await records.metadata.module(context.principal.tenantId, source.moduleKey, session);
    if (schema.version !== definition.sourceVersion) conflict();
    await assertHierarchyLeaf(records, context, schema.definition, source._id, session);
    if (Object.keys(existingTargets).some((key) => !definition.targets.some((target) => target.moduleKey === key)) || Object.values(existingTargets).some((id) => !z.uuid().safeParse(id).success)) invalidInput();
    for (const condition of definition.allowedWhen) {
      if (!canField(context.principal, records.resource(source.moduleKey), 'read', source, condition.field) || isFieldMasked(context.principal, records.resource(source.moduleKey), 'read', source, condition.field)) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی شرط تبدیل کافی نیست');
      const field = schema.definition.fields.find((field) => field.apiKey === condition.field && field.lifecycle === 'active');
      if (!field) conflict();
      const options = await records.options(context, field, session);
      if (!condition.values.some((value) => parseField(field, value, options) === source.data[condition.field])) throw new ApplicationError('CONVERSION_STATE_FORBIDDEN', 409, 'وضعیت فعلی رکورد برای تبدیل مجاز نیست');
    }
    const targets: { moduleKey: string; id: string }[] = [];
    for (const target of definition.targets) {
      const values = Object.create(null) as Record<string, unknown>;
      for (const mapping of target.mappings) {
        if (!canField(context.principal, records.resource(source.moduleKey), 'read', source, mapping.source) || isFieldMasked(context.principal, records.resource(source.moduleKey), 'read', source, mapping.source))
          throw new ApplicationError('FORBIDDEN', 403, 'دسترسی به فیلد مبدا تبدیل کافی نیست');
        if (source.data[mapping.source] !== undefined) values[mapping.target] = source.data[mapping.source];
      }
      const existingId = existingTargets[target.moduleKey];
      if (existingId) {
        const existing = await records.raw(context, target.moduleKey, existingId, target.existingPolicy === 'fillEmpty' ? 'update' : 'read', session);
        if (!canRecord(context.principal, records.resource(target.moduleKey), 'read', existing) || existing.schemaVersion !== target.moduleVersion) conflict();
        if (target.existingPolicy === 'fillEmpty') {
          if (target.mappings.some((mapping) => !canField(context.principal, records.resource(target.moduleKey), 'read', existing, mapping.target) || isFieldMasked(context.principal, records.resource(target.moduleKey), 'read', existing, mapping.target))) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی فیلد مقصد تبدیل کافی نیست');
          const empty = Object.fromEntries(Object.entries(values).filter(([key]) => existing.data[key] === null || existing.data[key] === undefined || existing.data[key] === ''));
          const updated = await records.build(context, target.moduleKey, { schemaVersion: target.moduleVersion, version: existing.version, values: empty, ...(existing.formKey ? { formKey: existing.formKey, formVersion: existing.formVersion } : {}) }, existing, session);
          const result = await records.collection.replaceOne({ _id: existingId, tenantId: existing.tenantId, version: existing.version }, updated, { session }); if (!result.matchedCount) conflict();
          await records.identity.audit(existing.tenantId, context.user._id, 'record.updated', existingId, requestId, Object.keys(empty), session);
        }
        targets.push({ moduleKey: target.moduleKey, id: existingId });
      } else {
        const created = await records.createInSession(context, target.moduleKey, { schemaVersion: target.moduleVersion, values }, requestId, session);
        targets.push({ moduleKey: target.moduleKey, id: created._id });
      }
    }
    const result = await records.collection.updateOne({ _id: id, tenantId: source.tenantId, version }, { $set: { convertedTo: targets[0]!, conversion: { key: definitionKey, version: release.version, targets }, updatedAt: records.identity.now(), updatedBy: context.user._id }, $inc: { version: 1 } }, { session });
    if (!result.matchedCount) conflict();
    await records.identity.audit(source.tenantId, context.user._id, 'record.converted', id, requestId, [], session);
    return { targets };
  });
}

export async function recordTimeline(records: RecordService, context: IdentityContext, moduleKey: string, id: string) {
  const record = await records.collection.findOne({ ...permissionFilter(context.principal, records.resource(moduleKey), 'read'), _id: id, moduleKey });
  if (!record) missing();
  return records.identity.db.collection('identity_audit').find({ tenantId: context.principal.tenantId, entityId: id, event: { $in: ['record.created', 'record.updated', 'record.deleted', 'record.converted'] } }, { projection: { _id: 1, event: 1, at: 1, actorId: 1 } }).sort({ at: -1 }).limit(100).toArray();
}
