'use client';

import { useState, type FormEvent } from 'react';
import type { Definition, ModuleDefinition } from '@/metadata/schema';
import type { FormDefinition } from '@/forms/schema';
import type { DefinitionRelease } from '@/metadata/service';
import { identityRequest } from './identity-client';
import { RecordField } from './record-field';
import { buttonColors, defaultPreferences } from '@/identity/preferences';
import type { RecordQuery } from '@/records/service';
import { ConversionPanel } from './conversion-panel';
import { RecordHierarchy } from './record-hierarchy';
import { RecordNotes } from './record-notes';
import { RecordFileIntegrity } from './record-file-integrity';
import { RecordCalendar } from './record-calendar';

function formOf(release: DefinitionRelease): FormDefinition | null { return release.payload.kind === 'form' ? release.payload : null; }
export function CrmWorkspace({ module, schemaVersion, initialRecords, releases, conversions, csrf, initialRecord = null, filters = [] }: {
  module: ModuleDefinition; schemaVersion: number; initialRecords: { items: { id: string; version: number; values: Record<string, unknown>; updatedAt?: string }[]; nextCursor: string | null };
  releases: DefinitionRelease[]; conversions: Extract<Definition, { kind: 'conversion' }>[]; csrf: string;
  initialRecord?: { id: string; version: number; values: Record<string, unknown>; formKey?: string } | null; filters?: RecordQuery['filters'];
}) {
  const forms = releases.map(formOf).filter((form): form is FormDefinition => form !== null);
  const initialForm = initialRecord ? forms.find((form) => form.key === initialRecord.formKey) ?? null : forms[0] ?? null;
  const [selectedForm, setSelectedForm] = useState(initialForm), [data, setData] = useState<Record<string, unknown>>(initialRecord?.values ?? {});
  const [record, setRecord] = useState<Record<string, unknown> | null>(initialRecord), [items, setItems] = useState(initialRecords.items);
  const formRelease = releases.find((release) => release.payload.key === selectedForm?.key);
  const [cursor, setCursor] = useState(initialRecords.nextCursor), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [dirty, setDirty] = useState<string[]>([]), [search, setSearch] = useState('');
  const [timeline, setTimeline] = useState<{ _id: string; event: string; at: string }[]>([]);
  const [convertedTargets, setConvertedTargets] = useState<{ moduleKey: string; id: string }[]>([]);
  const available = selectedForm ? selectedForm.fields : module.fields.filter((field) => field.lifecycle === 'active').map((field) => ({ fieldKey: field.apiKey, section: 'main', width: 'full' as const }));
  const visible = (entry: FormDefinition['fields'][number]) => {
    if (!entry.visibleWhen) return true;
    const value = data[entry.visibleWhen.field];
    return entry.visibleWhen.operator === 'filled' ? value !== undefined && value !== null && value !== '' : entry.visibleWhen.operator === 'eq' ? value === entry.visibleWhen.value : value !== entry.visibleWhen.value;
  };
  function setValue(key: string, value: unknown) { setData((current) => ({ ...current, [key]: value })); setDirty((current) => [...new Set([...current, key])]); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    const values = Object.fromEntries(Object.entries(data).filter(([key]) => (!record || dirty.includes(key)) && available.some((entry) => entry.fieldKey === key && visible(entry)) && module.fields.some((field) => field.apiKey === key && !field.readOnly && field.type !== 'computed')));
    const payload = { schemaVersion, values, ...(selectedForm && formRelease ? { formKey: selectedForm.key, formVersion: formRelease.version } : {}), ...(record ? { version: record.version } : {}) };
    try {
      const result = await identityRequest<{ id: string; version: number; values: Record<string, unknown> }>(`/api/v1/crm/${module.key}${record ? `/${record.id}` : ''}`, record ? 'PATCH' : 'POST', payload, csrf);
      setRecord(result); setData(result.values); setDirty([]); setItems((current) => [result, ...current.filter((item) => item.id !== result.id)]); setMessage('رکورد با موفقیت ذخیره شد؛ دسترسی فیلدها روی سرور کنترل شد.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'ذخیره‌ی رکورد انجام نشد'); }
    finally { setBusy(false); }
  }
  async function loadNext() {
    if (!cursor) return; setBusy(true);
    try { const page = await identityRequest<{ items: typeof items; nextCursor: string | null }>(`/api/v1/crm/${module.key}?after=${encodeURIComponent(cursor)}&q=${encodeURIComponent(search)}&filters=${encodeURIComponent(JSON.stringify(filters))}`, 'GET'); setItems((current) => [...current, ...page.items]); setCursor(page.nextCursor); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'دریافت ادامه‌ی فهرست ناموفق بود'); } finally { setBusy(false); }
  }
  async function openItem(id: string) {
    setBusy(true); setError('');
    try { const result = await identityRequest<{ id: string; version: number; values: Record<string, unknown>; formKey?: string }>(`/api/v1/crm/${module.key}/${id}`, 'GET'); setRecord(result); setData(result.values); setSelectedForm(forms.find((form) => form.key === result.formKey) ?? null); setDirty([]); setTimeline([]); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'دریافت رکورد ناموفق بود'); } finally { setBusy(false); }
  }
  return <div className="crm-workspace">
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="success-message" role="status">{message}</p>}
    {convertedTargets.length > 0 && <ul>{convertedTargets.map((target) => <li key={`${target.moduleKey}:${target.id}`}><a href={`/workspace/modules/${target.moduleKey}?record=${target.id}`}>نمایش مقصد {target.moduleKey}</a></li>)}</ul>}
    <div className="crm-columns"><section className="card"><div className="section-heading"><h2>{module.label} · فهرست مجاز</h2><button className="text-button" disabled={busy} onClick={() => { setRecord(null); setData({}); setDirty([]); setTimeline([]); setMessage(''); }}>رکورد تازه</button></div>
      <form className="form-columns" onSubmit={async (event) => { event.preventDefault(); setBusy(true); setError(''); try { const page = await identityRequest<{ items: typeof items; nextCursor: string | null }>(`/api/v1/crm/${module.key}?q=${encodeURIComponent(search)}&filters=${encodeURIComponent(JSON.stringify(filters))}`, 'GET'); setItems(page.items); setCursor(page.nextCursor); } catch (error) { setError(error instanceof Error ? error.message : 'جست‌وجو ناموفق بود'); } finally { setBusy(false); } }}><label>جست‌وجوی مجاز<input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={80} /></label><button className="button secondary" disabled={busy}>جست‌وجو</button></form>
      <div className="table-scroll"><table className="directory-table"><thead><tr><th>{module.fields.find((field) => field.apiKey === module.titleField)?.label ?? 'عنوان'}</th><th>به‌روزرسانی</th></tr></thead>
        <tbody>{items.map((item) => <tr key={item.id}><td><button className="text-button" disabled={busy} onClick={() => void openItem(item.id)}>{String(item.values[module.titleField] ?? item.id)}</button></td><td>{item.updatedAt ? new Date(String(item.updatedAt)).toLocaleDateString('fa-IR') : '—'}</td></tr>)}</tbody></table></div>
      {!items.length && <p className="empty-state">رکورد مجازی در محدوده‌ی دسترسی شما پیدا نشد.</p>}{cursor && <button className="button secondary" disabled={busy} onClick={() => void loadNext()}>نمایش بیشتر</button>}
    </section><section className="card"><h2>{record ? 'ویرایش رکورد' : 'ثبت رکورد'}</h2>
      {forms.length > 0 && <label>فرم انتشار‌یافته<select value={selectedForm?.key ?? ''} disabled={Boolean(record)} onChange={(event) => setSelectedForm(forms.find((form) => form.key === event.target.value) ?? null)}><option value="">فرم پیش‌فرض ماژول</option>{forms.map((form) => <option key={form.key} value={form.key}>{form.label}</option>)}</select></label>}
      <form className="identity-form" onSubmit={submit}>{available.filter(visible).map((entry) => {
        const field = module.fields.find((candidate) => candidate.apiKey === entry.fieldKey); if (!field || field.lifecycle !== 'active') return null;
        return <div key={field.apiKey} className={entry.width === 'half' ? 'half-field' : 'full-field'}><label htmlFor={field.apiKey}>{field.label}{field.required ? ' *' : ''}</label>
          <RecordField field={field} value={data[field.apiKey]} disabled={busy} moduleKey={module.key} csrf={csrf} recordId={record ? String(record.id) : undefined} onChange={(value) => setValue(field.apiKey, value)} />
          {field.help && <small className="field-help">{field.help}</small>}</div>;
      })}
      {selectedForm?.calculation && <p className="field-help">خروجی محاسبه‌ی تاییدشده پس از ثبت و اعتبارسنجی ورودی‌ها سمت سرور تولید می‌شود؛ مقدار خروجی از درخواست کاربر پذیرفته نیست.</p>}
      <div className="form-actions">{(selectedForm?.buttons ?? [{ key: 'save', label: 'ذخیره', action: 'save' as const }]).map((button) => button.action === 'save' ? <button key={button.key} className="button" style={button.color ? { backgroundColor: button.color, borderColor: button.color, color: buttonColors(defaultPreferences, button.color).color } : undefined} disabled={busy}>{busy ? 'در حال ذخیره…' : button.label}</button> : <button key={button.key} type="button" className="button secondary" disabled={busy} onClick={() => { setRecord(null); setData({}); }}>{button.label}</button>)}</div></form>
      {record && <section><h3>تاریخچه رکورد</h3><button className="button secondary" disabled={busy} onClick={async () => { try { const result = await identityRequest<{ items: typeof timeline }>(`/api/v1/crm/${module.key}/${record.id}/timeline`, 'GET'); setTimeline(result.items); } catch (error) { setError(error instanceof Error ? error.message : 'تاریخچه در دسترس نیست'); } }}>نمایش تاریخچه</button><ul>{timeline.map((event) => <li key={event._id}>{event.event} · {new Date(event.at).toLocaleString('fa-IR')}</li>)}</ul></section>}
      {record && <ConversionPanel key={String(record.id)} definitions={conversions} record={{ id: String(record.id), version: Number(record.version) }} csrf={csrf} disabled={busy || dirty.length > 0} onComplete={(targets) => { setItems((current) => current.filter((item) => item.id !== record.id)); setRecord(null); setData({}); setDirty([]); setTimeline([]); setConvertedTargets(targets); setMessage('تبدیل با موفقیت ثبت شد.'); }} />}
      {record && module.hierarchy && <RecordHierarchy key={`${record.id}:${record.version}`} moduleKey={module.key} recordId={String(record.id)} disabled={busy || dirty.length > 0} />}
      {record && <RecordNotes key={String(record.id)} moduleKey={module.key} recordId={String(record.id)} csrf={csrf} disabled={busy || dirty.length > 0} />}
      {record && <RecordFileIntegrity key={`${record.id}:${record.version}`} files={module.fields.filter((field) => ['file', 'image', 'signature'].includes(field.type) && typeof data[field.apiKey] === 'string' && /^[a-f0-9-]{36}$/i.test(String(data[field.apiKey]))).map((field) => ({ id: String(data[field.apiKey]), label: field.label }))} csrf={csrf} disabled={busy || dirty.length > 0} />}
      {record && <RecordCalendar key={`${record.id}:${record.version}`} moduleKey={module.key} recordId={String(record.id)} csrf={csrf} disabled={busy || dirty.length > 0} />}
    </section></div></div>;
}
