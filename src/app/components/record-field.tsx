'use client';

import type { FieldDefinition } from '@/metadata/schema';
import { useState } from 'react';
import { identityRequest } from './identity-client';

function ReferenceInput({ field, moduleKey, value, disabled, onChange }: { field: FieldDefinition; moduleKey: string; value: unknown; disabled: boolean; onChange: (value: unknown) => void }) {
  const [items, setItems] = useState<{ id: string; label: string }[]>([]), [search, setSearch] = useState(''), [error, setError] = useState('');
  return <div className="stack"><input aria-label={`جست‌وجوی ${field.label}`} value={search} onChange={(event) => setSearch(event.target.value)} disabled={disabled} /><button type="button" className="button secondary" disabled={disabled} onClick={async () => { setError(''); try { const result = await identityRequest<{ items: typeof items }>(`/api/v1/crm/${moduleKey}/references?field=${field.apiKey}&q=${encodeURIComponent(search)}`, 'GET'); setItems(result.items); } catch (error) { setError(error instanceof Error ? error.message : 'دریافت مرجع ناموفق بود'); } }}>جست‌وجوی مرجع مجاز</button><select id={field.apiKey} aria-label={field.label} disabled={disabled} required={field.required} value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value || null)}><option value="">انتخاب کنید</option>{typeof value === 'string' && value && !items.some((item) => item.id === value) && <option value={value}>{value}</option>}{items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>{error && <p role="alert">{error}</p>}</div>;
}
function FileInput({ field, moduleKey, csrf, recordId, value, disabled, onChange }: { field: FieldDefinition; moduleKey: string; csrf: string; recordId?: string | undefined; value: unknown; disabled: boolean; onChange: (value: unknown) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <div className="stack"><input id={field.apiKey} aria-label={field.label} type="file" accept={field.type === 'file' ? undefined : 'image/png,image/jpeg,image/webp'} disabled={busy || disabled} onChange={async (event) => {
    const file = event.target.files?.[0]; if (!file) return; setBusy(true); setError('');
    try { if (file.size > 2 * 1024 * 1024) throw new Error('حداکثر حجم فایل دو مگابایت است.'); const bytes = new Uint8Array(await file.arrayBuffer()); let binary = ''; for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
      const result = await identityRequest<{ id: string }>('/api/v1/files', 'POST', { moduleKey, fieldKey: field.apiKey, ...(recordId ? { recordId } : {}), name: file.name, base64: btoa(binary) }, csrf); onChange(result.id);
    } catch (error) { setError(error instanceof Error ? error.message : 'بارگذاری انجام نشد'); } finally { setBusy(false); }
  }} />{typeof value === 'string' && value && <a href={`/api/v1/files/${encodeURIComponent(value)}`}>دریافت فایل ثبت‌شده</a>}{busy && <span role="status">در حال بارگذاری…</span>}{error && <p role="alert">{error}</p>}</div>;
}

export function RecordField({ field, value, disabled, onChange, moduleKey, csrf, recordId }: { field: FieldDefinition; value: unknown; disabled: boolean; onChange: (value: unknown) => void; moduleKey?: string; csrf?: string; recordId?: string | undefined }) {
  const common = { id: field.apiKey, name: field.apiKey, required: field.required, disabled: disabled || field.readOnly || field.type === 'computed', 'aria-label': field.label };
  const textValue = typeof value === 'string' || typeof value === 'number' ? value : '';
  if (moduleKey && ['relation', 'person', 'team', 'queue'].includes(field.type)) return <ReferenceInput field={field} moduleKey={moduleKey} value={value} disabled={common.disabled} onChange={onChange} />;
  if (moduleKey && csrf && ['file', 'image', 'signature'].includes(field.type)) return <FileInput field={field} moduleKey={moduleKey} csrf={csrf} recordId={recordId} value={value} disabled={common.disabled} onChange={onChange} />;
  if (field.type === 'address') {
    const address = value && typeof value === 'object' ? value as Record<string, string> : {};
    return <div className="form-columns">{([['line1', 'نشانی'], ['line2', 'ادامه نشانی'], ['city', 'شهر'], ['region', 'استان'], ['country', 'کشور'], ['postalCode', 'کد پستی']] as const).map(([key, title]) => <label key={key}>{title}<input disabled={common.disabled} required={field.required && key === 'line1'} value={address[key] ?? ''} onChange={(event) => onChange({ ...address, [key]: event.target.value })} /></label>)}</div>;
  }
  if (field.type === 'rows') {
    const rows = Array.isArray(value) ? value as Record<string, unknown>[] : [];
    return <div className="stack">{rows.map((row, index) => <fieldset key={index} disabled={common.disabled}><legend>ردیف {index + 1}</legend><div className="form-columns">{field.columns.map((column) => <label key={column.apiKey}>{column.label}<RecordField field={{ ...field, ...column, apiKey: `${field.apiKey}-${index}-${column.apiKey}`, precision: 8, columns: [] }} value={row[column.apiKey]} disabled={common.disabled} onChange={(next) => onChange(rows.map((old, position) => position === index ? { ...old, [column.apiKey]: next } : old))} /></label>)}</div><button type="button" className="text-button" onClick={() => onChange(rows.filter((_, position) => position !== index))}>حذف ردیف {index + 1}</button></fieldset>)}<button type="button" className="button secondary" disabled={common.disabled || rows.length >= 100} onClick={() => onChange([...rows, {}])}>افزودن ردیف</button></div>;
  }
  if (field.type === 'boolean') return <input {...common} required={false} type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} />;
  if (field.type === 'longText') return <textarea {...common} value={textValue} maxLength={field.maxLength} onChange={(event) => onChange(event.target.value)} />;
  if (['picklist', 'radio', 'multiPicklist'].includes(field.type)) {
    if (field.type === 'multiPicklist') return <select {...common} multiple value={Array.isArray(value) ? value as string[] : []} onChange={(event) => onChange(Array.from(event.target.selectedOptions, (option) => option.value))}>{field.options.filter((option) => option.active || (Array.isArray(value) && value.includes(option.key))).map((option) => <option key={option.key} value={option.key} disabled={!option.active}>{option.label}</option>)}</select>;
    return <select {...common} value={String(textValue)} onChange={(event) => onChange(event.target.value || null)}><option value="">انتخاب کنید</option>{field.options.filter((option) => option.active || option.key === value).map((option) => <option key={option.key} value={option.key} disabled={!option.active}>{option.label}</option>)}</select>;
  }
  const type = field.type === 'integer' ? 'number' : ['date', 'time', 'email', 'url'].includes(field.type) ? field.type : field.type === 'datetime' ? 'datetime-local' : 'text';
  const displayed = field.type === 'datetime' && typeof value === 'string' && value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : textValue;
  return <input {...common} type={type} value={displayed} dir={['text', 'phone'].includes(field.type) ? 'auto' : 'ltr'} inputMode={['decimal', 'currency', 'percentage'].includes(field.type) ? 'decimal' : undefined}
    maxLength={field.maxLength} onChange={(event) => onChange(event.target.value === '' ? null : field.type === 'integer' ? Number(event.target.value) : field.type === 'datetime' ? new Date(event.target.value).toISOString() : event.target.value)} />;
}
