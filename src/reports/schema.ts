import { z } from 'zod';
import { apiKey, label } from '../metadata/primitives';
export const reportFilterSchema = z.object({ field: apiKey, operator: z.enum(['eq', 'gte', 'lte', 'in']), value: z.json() }).strict();
export const reportSchema = z.object({ kind: z.literal('report'), key: apiKey, label,
  description: z.string().max(2000).default(''), moduleKey: apiKey, moduleVersion: z.number().int().positive(),
  columns: z.array(apiKey).max(20).default([]), filters: z.array(reportFilterSchema).max(12).default([]),
  groupBy: z.array(apiKey).max(2).default([]),
  measures: z.array(z.object({ key: apiKey, label, operation: z.enum(['count', 'sum', 'avg', 'min', 'max']), field: apiKey.optional() }).strict()).max(8).default([]),
  timezone: z.string().min(1).max(100), limit: z.number().int().min(1).max(1000).default(100),
}).strict().superRefine((report, context) => {
  if (!report.columns.length && !report.measures.length || report.groupBy.length && !report.measures.length || new Set(report.measures.map((measure) => measure.key)).size !== report.measures.length || report.measures.some((measure) => measure.operation !== 'count' && !measure.field) || new Set(report.columns).size !== report.columns.length || new Set(report.groupBy).size !== report.groupBy.length)
    context.addIssue({ code: 'custom', message: 'ستون‌ها یا شاخص گزارش معتبر نیستند' });
  if (report.measures.some((measure) => report.groupBy.includes(measure.key))) context.addIssue({ code: 'custom', message: 'کلید شاخص و گروه‌بندی باید متفاوت باشند' });
  try { new Intl.DateTimeFormat('en', { timeZone: report.timezone }).format(); } catch { context.addIssue({ code: 'custom', message: 'منطقه زمانی معتبر نیست' }); }
});
export const dashboardSchema = z.object({ kind: z.literal('dashboard'), key: apiKey, label,
  widgets: z.array(z.object({ key: apiKey, reportKey: apiKey, title: label, view: z.enum(['table', 'kpi', 'bar', 'line', 'pie', 'funnel']), width: z.enum(['half', 'full']).default('half'), sequence: z.array(z.string().min(1).max(1000)).min(1).max(100).optional() }).strict()).max(20),
}).strict().superRefine((dashboard, context) => {
  if (new Set(dashboard.widgets.map((widget) => widget.key)).size !== dashboard.widgets.length) context.addIssue({ code: 'custom', message: 'کلید ابزارک تکراری است' });
  if (dashboard.widgets.some((widget) => widget.view === 'funnel' && (!widget.sequence?.length || new Set(widget.sequence).size !== widget.sequence.length))) context.addIssue({ code: 'custom', message: 'قیف به ترتیب صریح و بدون تکرار مراحل نیاز دارد' });
});
export type ReportDefinition = z.infer<typeof reportSchema>;
export type DashboardDefinition = z.infer<typeof dashboardSchema>;
