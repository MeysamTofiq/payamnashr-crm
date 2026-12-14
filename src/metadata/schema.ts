import { z } from 'zod';
import { apiKey, label, exactDecimal } from './primitives';
import { formSchema } from '../forms/schema';
import { conversionSchema } from '../records/conversion-schema';
import { catalogSchema } from '../catalog/schema';
import { importProfileSchema } from '../imports/schema';
import { reportSchema, dashboardSchema } from '../reports/schema';
export { apiKey, label, exactDecimal } from './primitives';
export const fieldTypes = ['text', 'longText', 'integer', 'decimal', 'currency', 'percentage', 'boolean', 'date', 'time', 'datetime',
  'email', 'phone', 'url', 'picklist', 'multiPicklist', 'radio', 'relation', 'person', 'team', 'queue', 'address', 'file', 'image', 'signature', 'rows', 'computed'] as const;
export const optionSchema = z.object({ key: apiKey, label, active: z.boolean().default(true), order: z.number().int().min(0).max(10000).default(0) }).strict();
export const fieldSchema = z.object({
  id: z.uuid(), apiKey, label, type: z.enum(fieldTypes), required: z.boolean().default(false),
  lifecycle: z.enum(['active', 'deprecated']).default('active'), readOnly: z.boolean().default(false),
  help: z.string().max(600).default(''), searchable: z.boolean().default(false),
  defaultValue: z.json().optional(), min: exactDecimal.optional(), max: exactDecimal.optional(),
  precision: z.number().int().min(0).max(8).default(2), maxLength: z.number().int().min(1).max(10000).default(1000),
  options: z.array(optionSchema).max(200).default([]), registryKey: apiKey.optional(), targetModule: apiKey.optional(),
  currency: z.enum(['IRR', 'IRT', 'USD', 'EUR']).optional(),
  columns: z.array(z.object({ apiKey, label, type: z.enum(['text', 'integer', 'decimal', 'boolean', 'date']), required: z.boolean().default(false) }).strict()).max(12).default([]),
}).strict().superRefine((field, context) => {
  if (['picklist', 'radio', 'multiPicklist'].includes(field.type) && !field.options.length && !field.registryKey)
    context.addIssue({ code: 'custom', message: 'فیلد انتخابی به گزینه یا رجیستری نیاز دارد' });
  if (new Set(field.options.map((option) => option.key)).size !== field.options.length)
    context.addIssue({ code: 'custom', message: 'کلید گزینه تکراری است' });
  if (field.type === 'relation' && !field.targetModule) context.addIssue({ code: 'custom', message: 'ماژول مقصد لازم است' });
  if (field.type === 'currency' && !field.currency) context.addIssue({ code: 'custom', message: 'واحد پول باید مشخص باشد' });
  if (field.type === 'rows' && (!field.columns.length || new Set(field.columns.map((column) => column.apiKey)).size !== field.columns.length))
    context.addIssue({ code: 'custom', message: 'ستون‌های ردیف تکراری معتبر نیستند' });
  if (field.type === 'computed' && !field.readOnly) context.addIssue({ code: 'custom', message: 'خروجی محاسبه فقط خواندنی است' });
});
export type FieldDefinition = z.infer<typeof fieldSchema>;
export const moduleSchema = z.object({ kind: z.literal('module'), key: apiKey, label,
  description: z.string().max(1000).default(''), titleField: apiKey,
  fields: z.array(fieldSchema).min(1).max(100),
  hierarchy: z.object({ parentField: apiKey, maximumDepth: z.number().int().min(2).max(50).default(20) }).strict().optional(),
}).strict().superRefine((module, context) => {
  for (const property of ['id', 'apiKey'] as const) if (new Set(module.fields.map((field) => field[property])).size !== module.fields.length)
    context.addIssue({ code: 'custom', message: 'شناسه یا کلید فیلد تکراری است' });
  if (!module.fields.some((field) => field.apiKey === module.titleField && field.lifecycle === 'active' && field.type === 'text'))
    context.addIssue({ code: 'custom', message: 'عنوان رکورد باید فیلد متن فعال باشد' });
  if (module.hierarchy && !module.fields.some((field) => field.apiKey === module.hierarchy!.parentField && field.type === 'relation' && field.targetModule === module.key && field.lifecycle === 'active' && !field.readOnly && !field.required && field.defaultValue == null))
    context.addIssue({ code: 'custom', message: 'والد سلسله‌مراتب باید رابطه‌ی اختیاری و قابل‌ویرایش با همین ماژول باشد' });
});
export type ModuleDefinition = z.infer<typeof moduleSchema>;
export const registrySchema = z.object({ kind: z.literal('registry'), key: apiKey, label,
  entries: z.array(optionSchema).max(500),
}).strict().superRefine((registry, context) => {
  if (new Set(registry.entries.map((entry) => entry.key)).size !== registry.entries.length)
    context.addIssue({ code: 'custom', message: 'کلید رجیستری تکراری است' });
});
export const definitionSchema = z.discriminatedUnion('kind', [moduleSchema, registrySchema, formSchema, conversionSchema, catalogSchema, importProfileSchema, reportSchema, dashboardSchema]);
export type Definition = z.infer<typeof definitionSchema>;
export type DefinitionKind = Definition['kind'];
