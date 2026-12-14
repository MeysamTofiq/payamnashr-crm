import { z } from 'zod';
import { apiKey, label } from '../metadata/primitives';

export const conversionSchema = z.object({ kind: z.literal('conversion'), key: apiKey, label,
  sourceModule: apiKey, sourceVersion: z.number().int().positive(),
  allowedWhen: z.array(z.object({ field: apiKey, values: z.array(z.union([z.string().max(1000), z.number().finite(), z.boolean()])).min(1).max(100) }).strict()).max(12).default([]),
  targets: z.array(z.object({ moduleKey: apiKey, moduleVersion: z.number().int().positive(),
    mappings: z.array(z.object({ source: apiKey, target: apiKey }).strict()).min(1).max(100), existingPolicy: z.enum(['linkOnly', 'fillEmpty']).default('linkOnly'),
  }).strict()).min(1).max(4),
}).strict().superRefine((definition, context) => {
  if (definition.targets.some((target) => target.moduleKey === definition.sourceModule || new Set(target.mappings.map((mapping) => mapping.target)).size !== target.mappings.length) || new Set(definition.targets.map((target) => target.moduleKey)).size !== definition.targets.length)
    context.addIssue({ code: 'custom', message: 'مقصد یا نگاشت تکراری مجاز نیست' });
  if (new Set(definition.allowedWhen.map((condition) => condition.field)).size !== definition.allowedWhen.length)
    context.addIssue({ code: 'custom', message: 'فیلد شرط تبدیل تکراری است' });
});
