import { z } from 'zod';
import { apiKey, label } from '../metadata/primitives';
export const conditionSchema = z.object({ field: apiKey, operator: z.enum(['eq', 'neq', 'filled']), value: z.union([z.string().max(1000), z.number().finite(), z.boolean(), z.null()]).optional() }).strict();
export const locationSchema = z.string().regex(/^(?:[A-Z]{1,3}[1-9]\d{0,4}|[a-zA-Z_][a-zA-Z0-9_]{0,63})$/);
export const formSchema = z.object({ kind: z.literal('form'), key: apiKey, label, moduleKey: apiKey, moduleVersion: z.number().int().positive(),
  sections: z.array(z.object({ key: apiKey, label }).strict()).min(1).max(20),
  fields: z.array(z.object({ fieldKey: apiKey, section: apiKey, width: z.enum(['full', 'half']).default('full'), visibleWhen: conditionSchema.optional() }).strict()).min(1).max(100),
  listFields: z.array(apiKey).min(1).max(12),
  buttons: z.array(z.object({ key: apiKey, label, action: z.enum(['save', 'cancel']), color: z.string().regex(/^#[a-fA-F0-9]{6}$/).optional() }).strict()).min(1).max(5),
  calculation: z.object({ templateId: z.uuid(), inputs: z.array(z.object({ fieldKey: apiKey, location: locationSchema }).strict()).min(1).max(20),
    outputField: apiKey, outputLocation: locationSchema, precision: z.number().int().min(0).max(8), rounding: z.literal('half-up'),
  }).strict().optional(),
}).strict().superRefine((form, context) => {
  if (new Set(form.fields.map((field) => field.fieldKey)).size !== form.fields.length || new Set(form.sections.map((section) => section.key)).size !== form.sections.length ||
    new Set(form.buttons.map((button) => button.key)).size !== form.buttons.length || form.fields.some((field) => !form.sections.some((section) => section.key === field.section)))
    context.addIssue({ code: 'custom', message: 'فیلد/بخش/دکمه تکراری یا بخش نامعتبر است' });
  if (form.listFields.some((key) => !form.fields.some((field) => field.fieldKey === key))) context.addIssue({ code: 'custom', message: 'ستون لیست باید در فرم باشد' });
  if (form.buttons.filter((button) => button.action === 'save').length !== 1) context.addIssue({ code: 'custom', message: 'یک دکمه‌ی ذخیره لازم است' });
  const visiting = new Set<string>(), visited = new Set<string>();
  function visit(key: string): boolean {
    if (visiting.has(key)) return false; if (visited.has(key)) return true;
    visiting.add(key); const dependency = form.fields.find((field) => field.fieldKey === key)?.visibleWhen?.field;
    if (dependency && (!form.fields.some((field) => field.fieldKey === dependency) || !visit(dependency))) return false;
    visiting.delete(key); visited.add(key); return true;
  }
  if (form.fields.some((field) => !visit(field.fieldKey))) context.addIssue({ code: 'custom', message: 'شرط نمایش چرخه دارد یا فیلد وابسته در فرم نیست' });
  const calculation = form.calculation;
  if (calculation && (new Set(calculation.inputs.map((input) => input.fieldKey)).size !== calculation.inputs.length ||
    new Set(calculation.inputs.map((input) => input.location)).size !== calculation.inputs.length || calculation.inputs.some((input) => input.fieldKey === calculation.outputField)))
    context.addIssue({ code: 'custom', message: 'نگاشت ورودی یا خروجی تکراری است' });
});
export type FormDefinition = z.infer<typeof formSchema>;
export function visible(condition: z.infer<typeof conditionSchema> | undefined, data: Readonly<Record<string, unknown>>) {
  if (!condition) return true;
  const value = data[condition.field];
  return condition.operator === 'filled' ? value !== undefined && value !== null && value !== '' : condition.operator === 'eq' ? value === condition.value : value !== condition.value;
}
