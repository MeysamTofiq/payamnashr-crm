import { z } from 'zod';
import { apiKey, label } from '../metadata/primitives';

export const catalogSchema = z.object({ kind: z.literal('catalog'), key: apiKey, label,
  moduleKey: apiKey, moduleVersion: z.number().int().positive(), skuField: apiKey,
  maximumDepth: z.number().int().min(1).max(12).default(6), maximumCategories: z.number().int().min(1).max(1000).default(200),
  duplicateNames: z.enum(['allow', 'denyWithinParent']).default('denyWithinParent'),
  categories: z.array(z.object({ key: apiKey, label, parent: apiKey.nullable().default(null), active: z.boolean().default(true), order: z.number().int().min(0).max(10000).default(0),
    validFrom: z.iso.datetime().optional(), validUntil: z.iso.datetime().optional(),
  }).strict()).max(1000),
  groups: z.array(z.object({ key: apiKey, label, categoryKey: apiKey, fields: z.array(apiKey).min(1).max(100), order: z.number().int().min(0).max(1000).default(0) }).strict()).max(100),
  variantFields: z.array(apiKey).max(8).default([]),
}).strict().superRefine((catalog, context) => {
  const issue = (message: string) => context.addIssue({ code: 'custom', message });
  if (catalog.categories.length > catalog.maximumCategories || new Set(catalog.categories.map((category) => category.key)).size !== catalog.categories.length) issue('تعداد دسته‌ها یا کلید تکراری معتبر نیست');
  if (new Set(catalog.groups.map((group) => group.key)).size !== catalog.groups.length || new Set(catalog.variantFields).size !== catalog.variantFields.length) issue('گروه یا ویژگی گونه تکراری است');
  for (const category of catalog.categories) {
    const seen = new Set<string>([category.key]); let parent = category.parent;
    while (parent) {
      if (seen.has(parent)) { issue('درخت دسته چرخه دارد'); break; }
      seen.add(parent); const node = catalog.categories.find((item) => item.key === parent);
      if (!node || seen.size > catalog.maximumDepth) { issue('والد یا عمق دسته معتبر نیست'); break; }
      parent = node.parent;
    }
    if (catalog.duplicateNames === 'denyWithinParent' && catalog.categories.some((other) => other.key !== category.key && other.parent === category.parent && other.label.trim().toLocaleLowerCase() === category.label.trim().toLocaleLowerCase())) issue('نام تکراری در یک والد مجاز نیست');
    if (category.validFrom && category.validUntil && category.validFrom >= category.validUntil) issue('بازه اعتبار دسته معتبر نیست');
  }
  if (catalog.groups.some((group) => !catalog.categories.some((category) => category.key === group.categoryKey) || new Set(group.fields).size !== group.fields.length)) issue('دسته یا فیلد گروه معتبر نیست');
});
export type CatalogDefinition = z.infer<typeof catalogSchema>;
export function categoryPath(catalog: CatalogDefinition, key: string): string[] {
  const node = catalog.categories.find((category) => category.key === key);
  if (!node) return [];
  return [...(node.parent ? categoryPath(catalog, node.parent) : []), key];
}
