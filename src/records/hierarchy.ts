import type { ClientSession } from 'mongodb';
import type { IdentityContext } from '../identity/types';
import { canField, fieldQueryFilter, isFieldMasked, permissionFilter } from '../identity/permissions';
import type { ModuleDefinition } from '../metadata/schema';
import { missing } from '../metadata/service';
import { ApplicationError } from '../runtime/http';
import type { CrmRecord, RecordService } from './service';

export async function lockHierarchy(records: RecordService, tenantId: string, moduleKey: string, session: ClientSession) {
  // A shared write prevents concurrent reparentings from creating a cycle through snapshot write skew.
  await records.identity.db.collection<{ _id: string; revision: number }>('crm_hierarchy_locks').updateOne({ _id: `${tenantId}:${moduleKey}` }, { $inc: { revision: 1 } }, { upsert: true, session });
}
function readableParent(context: IdentityContext, records: RecordService, record: CrmRecord, parentField: string) {
  const resource = records.resource(record.moduleKey);
  if (!canField(context.principal, resource, 'read', record, parentField) || isFieldMasked(context.principal, resource, 'read', record, parentField))
    throw new ApplicationError('FORBIDDEN', 403, 'دسترسی به ساختار والد مجاز نیست');
  return record.data[parentField] as string | null | undefined;
}
function active(tenantId: string, moduleKey: string) { return { tenantId, moduleKey, deletedAt: { $exists: false }, convertedTo: { $exists: false } }; }

export async function validateHierarchy(records: RecordService, context: IdentityContext, module: ModuleDefinition, record: CrmRecord, previous: CrmRecord | null, session: ClientSession) {
  if (!module.hierarchy) return;
  const { parentField, maximumDepth } = module.hierarchy;
  await lockHierarchy(records, record.tenantId, module.key, session);
  if (previous && previous.data[parentField] === record.data[parentField]) return;
  let parentId = record.data[parentField] as string | null | undefined, depth = 1;
  const seen = new Set([record._id]);
  while (parentId) {
    if (seen.has(parentId)) throw new ApplicationError('HIERARCHY_CYCLE', 409, 'انتخاب این والد چرخه می‌سازد');
    if (++depth > maximumDepth) throw new ApplicationError('HIERARCHY_DEPTH_LIMIT', 409, 'عمق ساختار از حد تعریف‌شده بیشتر است');
    seen.add(parentId);
    const parent = await records.raw(context, module.key, parentId, 'read', session);
    parentId = readableParent(context, records, parent, parentField);
  }
  // Check subtree height as well as ancestors before a move. Bound the transactional scan.
  let frontier = [record._id], descendants = 0, level = depth;
  while (frontier.length) {
    const children = await records.collection.find({ ...active(record.tenantId, module.key), [`data.${parentField}`]: { $in: frontier } }, { session, projection: { _id: 1 } }).limit(1001 - descendants).toArray();
    if (!children.length) break;
    descendants += children.length;
    if (descendants > 1000) throw new ApplicationError('HIERARCHY_BULK_MOVE_REQUIRED', 409, 'جابجایی این زیرشاخه به مهاجرت گروهی نیاز دارد');
    if (++level > maximumDepth) throw new ApplicationError('HIERARCHY_DEPTH_LIMIT', 409, 'عمق زیرشاخه از حد تعریف‌شده بیشتر می‌شود');
    frontier = children.map((child) => child._id);
  }
}

export async function assertHierarchyLeaf(records: RecordService, context: IdentityContext, module: ModuleDefinition, id: string, session: ClientSession) {
  if (!module.hierarchy) return;
  await lockHierarchy(records, context.principal.tenantId, module.key, session);
  if (await records.collection.findOne({ ...active(context.principal.tenantId, module.key), [`data.${module.hierarchy.parentField}`]: id }, { session, projection: { _id: 1 } }))
    throw new ApplicationError('HIERARCHY_HAS_CHILDREN', 409, 'ابتدا ارتباط زیرشاخه‌ها را تعیین تکلیف کنید');
}

export async function recordHierarchy(records: RecordService, context: IdentityContext, moduleKey: string, id: string) {
  return records.identity.transaction(async (session) => {
    const { definition: module } = await records.metadata.module(context.principal.tenantId, moduleKey, session);
    if (!module.hierarchy) missing();
    const { parentField, maximumDepth } = module.hierarchy, current = await records.raw(context, moduleKey, id, 'read', session);
    const ancestors = [], seen = new Set([id]);
    let parentId = readableParent(context, records, current, parentField);
    const item = (record: CrmRecord) => ({ id: record._id, label: String(records.publicRecord(context, record).values[module.titleField] ?? record._id) });
    while (parentId) {
      if (seen.has(parentId) || seen.size >= maximumDepth) throw new ApplicationError('HIERARCHY_INVALID', 409, 'ساختار والد نیازمند بازبینی است');
      seen.add(parentId);
      const parent = await records.raw(context, moduleKey, parentId, 'read', session);
      ancestors.unshift(item(parent)); parentId = readableParent(context, records, parent, parentField);
    }
    const children = await records.collection.find({ $and: [active(context.principal.tenantId, moduleKey), permissionFilter(context.principal, records.resource(moduleKey), 'read'), fieldQueryFilter(context.principal, records.resource(moduleKey), 'read', parentField), { [`data.${parentField}`]: id }] }, { session }).sort({ _id: 1 }).limit(51).toArray();
    return { ancestors, current: item(current), children: children.slice(0, 50).map(item), truncated: children.length > 50, parentField };
  });
}
