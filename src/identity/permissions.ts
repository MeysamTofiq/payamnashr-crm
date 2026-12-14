import { z } from 'zod';
import type { Filter } from 'mongodb';
import { ApplicationError } from '../runtime/http';

export const permissionActions = ['read', 'create', 'update', 'delete', 'export', 'import', 'configure', 'publish', 'assign'] as const;
export type PermissionAction = typeof permissionActions[number];
const key = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,99}$/);
const reservedFields = new Set(['__proto__', 'prototype', 'constructor', '_id', 'tenantId', 'ownerId', 'teamIds', 'queueId', 'sharedUserIds', 'sharedTeamIds']);
export const ruleSchema = z.object({
  resource: key, actions: z.array(z.enum(permissionActions)).min(1).max(permissionActions.length),
  effect: z.enum(['allow', 'deny']), scope: z.enum(['own', 'team', 'queue', 'shared', 'tenant']),
  fields: z.array(z.union([z.literal('*'), key])).min(1).max(100),
  maskedFields: z.array(key).max(100).default([]),
}).strict();
export type PermissionRule = z.infer<typeof ruleSchema>;
export interface Principal {
  userId: string; tenantId: string; teamIds: string[]; queueIds: string[]; rules: PermissionRule[];
}
export interface RecordEnvelope {
  _id: string; tenantId: string; ownerId: string; teamIds?: string[]; queueId?: string;
  sharedUserIds?: string[]; sharedTeamIds?: string[];
}
function inScope(principal: Principal, scope: PermissionRule['scope'], record: RecordEnvelope): boolean {
  if (record.tenantId !== principal.tenantId) return false;
  switch (scope) {
    case 'tenant': return true;
    case 'own': return record.ownerId === principal.userId;
    case 'team': return record.teamIds?.some((id) => principal.teamIds.includes(id)) ?? false;
    case 'queue': return Boolean(record.queueId && principal.queueIds.includes(record.queueId));
    case 'shared': return Boolean(record.sharedUserIds?.includes(principal.userId) ||
      record.sharedTeamIds?.some((id) => principal.teamIds.includes(id)));
  }
}
function matching(principal: Principal, resource: string, action: PermissionAction, record: RecordEnvelope) {
  return principal.rules.filter((rule) => rule.resource === resource && rule.actions.includes(action) && inScope(principal, rule.scope, record));
}
export function canRecord(principal: Principal, resource: string, action: PermissionAction, record: RecordEnvelope): boolean {
  const rules = matching(principal, resource, action, record);
  return rules.some((rule) => rule.effect === 'allow') && !rules.some((rule) => rule.effect === 'deny' && rule.fields.includes('*'));
}
export function canField(principal: Principal, resource: string, action: PermissionAction, record: RecordEnvelope, field: string): boolean {
  if (reservedFields.has(field) || !key.safeParse(field).success) return false;
  if (!canRecord(principal, resource, action, record)) return false;
  const rules = matching(principal, resource, action, record).filter((rule) => rule.fields.includes('*') || rule.fields.includes(field));
  return rules.some((rule) => rule.effect === 'allow') && !rules.some((rule) => rule.effect === 'deny');
}
export function isFieldMasked(principal: Principal, resource: string, action: PermissionAction, record: RecordEnvelope, field: string): boolean {
  return matching(principal, resource, action, record).some((rule) => rule.maskedFields.includes(field));
}
export function projectFields(principal: Principal, resource: string, record: RecordEnvelope,
  data: Readonly<Record<string, unknown>>, action: 'read' | 'export' = 'read') {
  if (!canRecord(principal, resource, action, record)) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی مجاز نیست');
  const output = Object.create(null) as Record<string, unknown>;
  for (const [field, value] of Object.entries(data)) {
    if (!canField(principal, resource, action, record, field)) continue;
    output[field] = isFieldMasked(principal, resource, action, record, field) ? '••••' : value;
  }
  return output;
}
export function assertWritable(principal: Principal, resource: string, record: RecordEnvelope,
  fields: readonly string[], readOnlyFields: ReadonlySet<string> = new Set()) {
  if (!canRecord(principal, resource, 'update', record) ||
    fields.some((field) => readOnlyFields.has(field) || !canField(principal, resource, 'update', record, field)))
    throw new ApplicationError('FIELD_WRITE_FORBIDDEN', 403, 'نوشتن این فیلدها مجاز نیست');
}
function scopeFilter(principal: Principal, scope: PermissionRule['scope']): Filter<RecordEnvelope> {
  switch (scope) {
    case 'tenant': return {};
    case 'own': return { ownerId: principal.userId };
    case 'team': return { teamIds: { $in: principal.teamIds } };
    case 'queue': return { queueId: { $in: principal.queueIds } };
    case 'shared': return { $or: [{ sharedUserIds: principal.userId }, { sharedTeamIds: { $in: principal.teamIds } }] };
  }
}
export function permissionFilter(principal: Principal, resource: string, action: PermissionAction): Filter<RecordEnvelope> {
  const rules = principal.rules.filter((rule) => rule.resource === resource && rule.actions.includes(action));
  const allowed = rules.filter((rule) => rule.effect === 'allow').map((rule) => scopeFilter(principal, rule.scope));
  const denied = rules.filter((rule) => rule.effect === 'deny' && rule.fields.includes('*')).map((rule) => scopeFilter(principal, rule.scope));
  return { tenantId: principal.tenantId, $and: [allowed.length ? { $or: allowed } : { _id: { $in: [] } },
    ...(denied.length ? [{ $nor: denied }] : [])] };
}
export function fieldQueryFilter(principal: Principal, resource: string, action: 'read' | 'export', field: string): Filter<RecordEnvelope> {
  if (reservedFields.has(field) || !key.safeParse(field).success) return { tenantId: principal.tenantId, _id: { $in: [] } };
  const rules = principal.rules.filter((rule) => rule.resource === resource && rule.actions.includes(action));
  const allowed = rules.filter((rule) => rule.effect === 'allow' && (rule.fields.includes('*') || rule.fields.includes(field))).map((rule) => scopeFilter(principal, rule.scope));
  const denied = rules.filter((rule) => rule.effect === 'deny' && (rule.fields.includes('*') || rule.fields.includes(field)) || rule.maskedFields.includes(field)).map((rule) => scopeFilter(principal, rule.scope));
  return { tenantId: principal.tenantId, $and: [allowed.length ? { $or: allowed } : { _id: { $in: [] } }, ...(denied.length ? [{ $nor: denied }] : [])] };
}
export function hasTenantPermission(principal: Principal, resource: string, action: PermissionAction) {
  const tenantRecord = { _id: '__capability__', ownerId: '__none__', tenantId: principal.tenantId };
  return principal.rules.some((rule) => rule.resource === resource && rule.actions.includes(action) && rule.effect === 'allow' &&
    rule.scope === 'tenant' && rule.fields.includes('*')) && canRecord(principal, resource, action, tenantRecord);
}
export function requireTenantPermission(principal: Principal, resource: string, action: PermissionAction) {
  if (!hasTenantPermission(principal, resource, action)) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی مجاز نیست');
}
