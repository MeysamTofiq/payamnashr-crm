import { z } from 'zod';
import { apiKey, label } from '../metadata/primitives';
export const importProfileSchema = z.object({ kind: z.literal('importProfile'), key: apiKey, label,
  moduleKey: apiKey, moduleVersion: z.number().int().positive(), catalogKey: apiKey.optional(), categoryColumn: z.string().min(1).max(200).optional(),
  mappings: z.array(z.object({ column: z.string().min(1).max(200), field: apiKey, transform: z.enum(['none', 'trim', 'digits']).default('none') }).strict()).min(1).max(100),
  duplicateField: apiKey.optional(), duplicatePolicy: z.enum(['create', 'skip', 'update']).default('create'),
  formKey: apiKey.optional(), formVersion: z.number().int().positive().optional(),
}).strict().superRefine((profile, context) => {
  if (new Set(profile.mappings.map((mapping) => mapping.field)).size !== profile.mappings.length || profile.duplicatePolicy !== 'create' && !profile.duplicateField || Boolean(profile.catalogKey) !== Boolean(profile.categoryColumn) || Boolean(profile.formKey) !== Boolean(profile.formVersion))
    context.addIssue({ code: 'custom', message: 'نگاشت، کلید تشخیص تکرار یا اتصال فرم/کاتالوگ معتبر نیست' });
  if (profile.catalogKey && profile.duplicatePolicy === 'update') context.addIssue({ code: 'custom', message: 'به‌روزرسانی محصول از import به مهاجرت صریح دسته/SKU نیاز دارد' });
});
export type ImportProfile = z.infer<typeof importProfileSchema>;
