'use client';

import { useState } from 'react';
import type { ModuleDefinition } from '@/metadata/schema';
import type { CatalogDefinition } from '@/catalog/schema';
import type { ReportService } from '@/reports/service';
import { identityRequest } from './identity-client';
import { RecordField } from './record-field';
import { MetricChart } from './metric-chart';

type DefinitionLink = { kind: string; key: string; label: string };
type ReportResult = Awaited<ReturnType<ReportService['run']>>;
type DashboardResult = Awaited<ReturnType<ReportService['dashboard']>>;
type ImportStatus = { id: string; state: string; version: number; count: number; previewIndex: number; commitIndex: number; rows: { index: number; state: string; code?: string }[] };
type CatalogResult = { definition: CatalogDefinition; version: number; items: { id: string; values: Record<string, unknown>; categoryKey: string; parentId: string | null }[]; nextCursor: string | null };
function display(value: unknown) { return value === null || value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value); }
export function ReportView({ result, view = 'table', sequence = [] }: { result: ReportResult; view?: string; sequence?: string[] }) {
  const definition = result.definition, aggregate = definition.measures.length > 0;
  const columns = aggregate ? [...definition.groupBy, ...definition.measures.map((measure) => measure.key)] : definition.columns;
  const cell = (row: Record<string, unknown>, key: string) => Object.hasOwn(row, key) && key !== '_id' ? row[key] : aggregate ? (row._id as Record<string, unknown> | null)?.[key] : (row.data as Record<string, unknown> | null)?.[key];
  const measure = definition.measures[0];
  return <div className="stack"><p className="field-help">{definition.description} · منطقه زمانی: <span dir="ltr">{definition.timezone}</span></p>
    {view === 'kpi' && measure && result.rows.length === 1 && <p className="kpi-value">{display(result.rows[0]![measure.key])} <small>{result.units[measure.key] ?? ''}</small></p>}
    {view !== 'table' && view !== 'kpi' && measure && <MetricChart title={definition.label} view={view} sequence={sequence} labels={result.rows.map((row) => definition.groupBy.map((key) => display(cell(row, key))).join(' · '))} values={result.rows.map((row) => String(row[measure.key] ?? 0))} />}
    <div className="table-scroll"><table className="directory-table report-table"><caption>{definition.label}</caption><thead><tr>{columns.map((column) => <th key={column}>{definition.measures.find((measure) => measure.key === column)?.label ?? result.labels[column] ?? column}</th>)}<th>رکوردهای مبنا</th></tr></thead><tbody>{result.rows.map((row, index) => {
      const filters = [...definition.filters, ...definition.groupBy.map((field) => ({ field, operator: 'eq', value: (row._id as Record<string, unknown>)?.[field] ?? null }))];
      return <tr key={index}>{columns.map((column) => <td key={column} className={definition.measures.some((measure) => measure.key === column) ? 'metric-number' : undefined}><bdi>{display(cell(row, column))}</bdi> {result.units[column] ?? ''}</td>)}<td><a href={`/workspace/modules/${encodeURIComponent(definition.moduleKey)}?filters=${encodeURIComponent(JSON.stringify(filters))}`}>نمایش جزئیات</a></td></tr>;
    })}</tbody></table></div>{!result.rows.length && <p>داده‌ای در محدوده مجاز پیدا نشد.</p>}{result.truncated && <p role="status">نتیجه محدود شده است؛ برای مشاهده دقیق‌تر، فیلتر گزارش را محدود کنید.</p>}
    <a href={`/api/v1/reports/${encodeURIComponent(definition.key)}?format=csv`}>دریافت CSV با مجوز خروجی</a></div>;
}
export function BusinessWorkspace({ links, csrf }: { links: DefinitionLink[]; csrf: string }) {
  const [selection, setSelection] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<CatalogResult | null>(null), [schema, setSchema] = useState<ModuleDefinition | null>(null), [values, setValues] = useState<Record<string, unknown>>({});
  const [category, setCategory] = useState(''), [parentId, setParentId] = useState(''), [search, setSearch] = useState('');
  const [report, setReport] = useState<ReportResult | null>(null), [dashboard, setDashboard] = useState<DashboardResult | null>(null), [run, setRun] = useState<ImportStatus | null>(null), [acceptInvalid, setAcceptInvalid] = useState(false);
  const selected = links.find((link) => `${link.kind}:${link.key}` === selection);
  async function perform(action: () => Promise<void>) { setBusy(true); setError(''); try { await action(); } catch (error) { setError(error instanceof Error ? error.message : 'انجام نشد'); } finally { setBusy(false); } }
  async function load(link: DefinitionLink) {
    setReport(null); setDashboard(null); setCatalog(null); setRun(null); setValues({});
    if (link.kind === 'catalog') {
      const result = await identityRequest<CatalogResult>(`/api/v1/catalogs/${link.key}`, 'GET'); setCatalog(result); setCategory(result.definition.categories.find((category) => category.active)?.key ?? '');
      const source = await identityRequest<{ definition: ModuleDefinition }>(`/api/v1/crm/${result.definition.moduleKey}/schema`, 'GET'); setSchema(source.definition);
    }
    if (link.kind === 'report') setReport(await identityRequest<ReportResult>(`/api/v1/reports/${link.key}`, 'GET'));
    if (link.kind === 'dashboard') setDashboard(await identityRequest<DashboardResult>(`/api/v1/dashboards/${link.key}`, 'GET'));
  }
  return <div className="stack"><label>بخش منتشرشده<select value={selection} disabled={busy} onChange={(event) => { setSelection(event.target.value); const link = links.find((link) => `${link.kind}:${link.key}` === event.target.value); if (link) void perform(() => load(link)); }}><option value="">انتخاب کنید</option>{links.map((link) => <option key={`${link.kind}:${link.key}`} value={`${link.kind}:${link.key}`}>{link.label} · {{ catalog: 'کاتالوگ', importProfile: 'واردسازی', report: 'گزارش', dashboard: 'داشبورد' }[link.kind]}</option>)}</select></label>
    {error && <p className="form-error" role="alert">{error}</p>}{busy && <p role="status">در حال پردازش…</p>}{!links.length && <p>هنوز تعریف منتشرشده‌ای در محدوده دسترسی شما وجود ندارد.</p>}
    {selected?.kind === 'importProfile' && <section className="card"><h2>واردسازی {selected.label}</h2><p>ستون‌ها طبق نگاشت منتشرشده بررسی می‌شوند. فرمول workbook اجرا نمی‌شود. worker باید روشن باشد؛ پس از پیش‌نمایش، گزارش ردیف‌ها را بازبینی کنید.</p>
      <label>فایل CSV UTF-8 یا XLSX<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; void perform(async () => {
        if (file.size > 2 * 1024 * 1024) throw new Error('حداکثر حجم فایل دو مگابایت است.');
        const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''; for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
        const result = await identityRequest<{ id: string }>('/api/v1/imports', 'POST', { profileKey: selected.key, format: file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx', base64: btoa(binary) }, csrf);
        setRun(await identityRequest<ImportStatus>(`/api/v1/imports/${result.id}`, 'GET'));
      }); }} /></label>
      {run && <><p>وضعیت: {run.state} · بررسی {run.previewIndex}/{run.count} · ثبت {run.commitIndex}/{run.count}</p><div className="form-actions"><button className="button secondary" disabled={busy} onClick={() => void perform(async () => setRun(await identityRequest<ImportStatus>(`/api/v1/imports/${run.id}`, 'GET')))}>به‌روزرسانی گزارش</button>
        {run.state === 'ready' && <><label className="check-label"><input type="checkbox" checked={acceptInvalid} onChange={(event) => setAcceptInvalid(event.target.checked)} />رد شدن ردیف‌های نامعتبر را پس از بازبینی می‌پذیرم</label><button className="button" disabled={busy} onClick={() => void perform(async () => setRun(await identityRequest<ImportStatus>(`/api/v1/imports/${run.id}`, 'POST', { action: 'start', version: run.version, acceptInvalidRows: acceptInvalid }, csrf)))}>شروع ثبت</button></>}
        {['preview', 'running'].includes(run.state) && <button className="button secondary" disabled={busy} onClick={() => void perform(async () => setRun(await identityRequest<ImportStatus>(`/api/v1/imports/${run.id}`, 'POST', { action: 'resume' }, csrf)))}>ادامه از نقطه ذخیره‌شده</button>}</div>
        <div className="table-scroll"><table className="directory-table"><thead><tr><th>ردیف</th><th>وضعیت</th><th>خطا</th></tr></thead><tbody>{run.rows.map((row) => <tr key={row.index}><td>{row.index + 2}</td><td>{row.state}</td><td>{row.code ?? '—'}</td></tr>)}</tbody></table></div></>}
    </section>}
    {catalog && schema && <div className="crm-columns"><section className="card"><h2>{catalog.definition.label}</h2><label>جست‌وجو<input value={search} onChange={(event) => setSearch(event.target.value)} /></label><label>دسته<select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">همه دسته‌ها</option>{catalog.definition.categories.map((category) => <option key={category.key} value={category.key}>{category.label}</option>)}</select></label><button className="button secondary" onClick={() => void perform(async () => setCatalog(await identityRequest<CatalogResult>(`/api/v1/catalogs/${catalog.definition.key}?search=${encodeURIComponent(search)}${category ? `&categoryKey=${category}` : ''}`, 'GET')))}>اعمال فیلتر</button>
      <ul>{catalog.items.map((item) => <li key={item.id}>{display(item.values[schema.titleField])} · {item.categoryKey} <a href={`/workspace/modules/${catalog.definition.moduleKey}?record=${item.id}`}>پرونده محصول</a><button type="button" className="text-button" onClick={() => setParentId(item.id)} disabled={Boolean(item.parentId)}>ساخت گونه</button></li>)}</ul>{!catalog.items.length && <p>محصول مجازی پیدا نشد.</p>}
      {catalog.nextCursor && <button className="button secondary" onClick={() => void perform(async () => { const next = await identityRequest<CatalogResult>(`/api/v1/catalogs/${catalog.definition.key}?after=${catalog.nextCursor}${category ? `&categoryKey=${category}` : ''}&search=${encodeURIComponent(search)}`, 'GET'); setCatalog({ ...next, items: [...catalog.items, ...next.items] }); })}>نمایش بیشتر</button>}</section>
      <section className="card"><h2>{parentId ? 'گونه تازه' : 'محصول تازه'}</h2>{parentId && <button className="text-button" onClick={() => setParentId('')}>تبدیل به محصول مستقل</button>}<form className="identity-form" onSubmit={(event) => { event.preventDefault(); void perform(async () => {
        await identityRequest(`/api/v1/catalogs/${catalog.definition.key}`, 'POST', { categoryKey: category, parentId: parentId || null, record: { schemaVersion: catalog.definition.moduleVersion, values } }, csrf);
        setValues({}); setCatalog(await identityRequest<CatalogResult>(`/api/v1/catalogs/${catalog.definition.key}`, 'GET'));
      }); }}>{schema.fields.filter((field) => !field.readOnly && field.type !== 'computed').map((field) => <div key={field.id}><label htmlFor={field.apiKey}>{field.label}</label><RecordField field={field} value={values[field.apiKey]} disabled={busy} onChange={(value) => setValues({ ...values, [field.apiKey]: value })} /></div>)}<button className="button" disabled={busy || !category}>ثبت محصول</button></form></section></div>}
    {report && <section className="card"><ReportView result={report} /></section>}{dashboard && <div className="dashboard-grid">{dashboard.widgets.map((entry) => <section className={`card ${entry.widget.width === 'full' ? 'full-widget' : ''}`} key={entry.widget.key}><h2>{entry.widget.title}</h2>{entry.result ? <ReportView result={entry.result} view={entry.widget.view} sequence={entry.widget.sequence ?? []} /> : <p role="alert">{entry.error?.message}</p>}</section>)}</div>}
  </div>;
}
