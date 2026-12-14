import { z } from 'zod';
import { MetadataService } from '../metadata/service';
import type { IdentityContext } from '../identity/types';
import { invalidInput, conflict } from '../identity/service';
import { canField } from '../identity/permissions';
import { ApplicationError } from '../runtime/http';
import { parseField } from '../records/values';
import { apiKey } from '../metadata/primitives';
import { calculateForm } from './templates';
export async function previewForm(service: MetadataService, context: IdentityContext, id: string, input: unknown) {
  const parsed = z.object({ version: z.number().int().positive(), values: z.record(apiKey, z.json()) }).strict().safeParse(input);
  if (!parsed.success) invalidInput();
  const head = await service.get(context, id); if (head.version !== parsed.data.version) conflict();
  if (head.payload.kind !== 'form' || !head.payload.calculation) invalidInput();
  await service.validate(context, id);
  const source = await service.module(context.principal.tenantId, head.payload.moduleKey), values = Object.create(null) as Record<string, unknown>;
  const envelope = { _id: 'preview', tenantId: context.principal.tenantId, ownerId: context.user._id };
  for (const mapping of head.payload.calculation.inputs) {
    const field = source.definition.fields.find((field) => field.apiKey === mapping.fieldKey)!;
    if (!canField(context.principal, `crm.${source.definition.key}`, 'read', envelope, field.apiKey)) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی پیش‌نمایش ورودی کافی نیست');
    values[field.apiKey] = parseField(field, parsed.data.values[field.apiKey]);
  }
  if (!canField(context.principal, `crm.${source.definition.key}`, 'read', envelope, head.payload.calculation.outputField)) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی خروجی پیش‌نمایش کافی نیست');
  return { version: head.version, result: await calculateForm(service.identity, head.tenantId, head.payload, values) };
}
