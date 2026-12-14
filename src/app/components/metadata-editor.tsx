'use client';

import { useState, type FormEvent } from 'react';
import { fieldTypes, type Definition, type FieldDefinition, type ModuleDefinition } from '@/metadata/schema';
import type { DefinitionHead, DefinitionRelease } from '@/metadata/service';
import type { FormDefinition } from '@/forms/schema';
import { identityRequest } from './identity-client';
import { DomainDefinitionEditor } from './domain-definition-editor';
import { AnalysisDefinitionEditor } from './analysis-definition-editor';

const typeLabels: Record<typeof fieldTypes[number], string> = { text: 'متن', longText: 'متن بلند', integer: 'عدد صحیح', decimal: 'عدد اعشاری دقیق', currency: 'مبلغ', percentage: 'درصد',
  boolean: 'بله/خیر', date: 'تاریخ', time: 'ساعت', datetime: 'تاریخ و ساعت', email: 'ایمیل', phone: 'تلفن', url: 'نشانی وب', picklist: 'انتخاب یکتا', multiPicklist: 'انتخاب چندگانه',
  radio: 'انتخاب رادیویی', relation: 'رابطه', person: 'کاربر', team: 'تیم', queue: 'صف', address: 'نشانی', file: 'فایل', image: 'تصویر', signature: 'امضا', rows: 'ردیف تکرارشونده', computed: 'خروجی محاسبه' };
const emptyModule = (): Definition => ({ kind: 'module', key: '', label: '', description: '', titleField: '', fields: [] });
// Empty drafts intentionally defer schema validation until save.
const draftField = (): FieldDefinition => ({ id: crypto.randomUUID(), apiKey: '', label: '', type: 'text', required: false, lifecycle: 'active', readOnly: false,
  help: '', searchable: false, precision: 2, maxLength: 1000, options: [], columns: [] });
export function MetadataEditor({ initial, csrf, teamIds }: { initial: DefinitionHead[]; csrf: string; teamIds: string[] }) {
  const [items, setItems] = useState(initial), [selected, setSelected] = useState<DefinitionHead | null>(null);
  const [draft, setDraft] = useState<Definition>(emptyModule), [history, setHistory] = useState<DefinitionRelease[]>([]);
  const [scope, setScope] = useState<'private' | 'team' | 'organization'>('organization');
  const [modules, setModules] = useState<{ definition: ModuleDefinition; version: number }[]>([]);
  const [templates, setTemplates] = useState<{ id: string; checksum: string; createdAt: string }[]>([]);
  const [previewValues, setPreviewValues] = useState<Record<string, string>>({}), [previewResult, setPreviewResult] = useState('');
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  function display(head: DefinitionHead) { setSelected(head); setDraft(head.payload); setScope(head.scope); setError(''); setMessage(''); setHistory([]); }
  function accept(head: DefinitionHead) { setItems((previous) => [...previous.filter((item) => item._id !== head._id), head]); display(head); }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'عملیات انجام نشد'); } finally { setBusy(false); }
  }
  async function save(event: FormEvent) { event.preventDefault(); await run(async () => {
    accept(await identityRequest<DefinitionHead>(`/api/v1/configuration/${draft.kind}${selected ? `/${selected._id}` : ''}`, selected ? 'PATCH' : 'POST',
      { version: selected?.version ?? 0, payload: draft, scope, teamIds: scope === 'team' ? teamIds : [] }, csrf)); setMessage('پیش‌نویس ذخیره شد؛ برای اجرا آن را اعتبارسنجی و منتشر کنید.');
  }); }
  function field(index: number, change: Partial<FieldDefinition>) {
    if (draft.kind !== 'module') return;
    setDraft({ ...draft, fields: draft.fields.map((value, position) => index === position ? { ...value, ...change } : value) });
  }
  function setForm(change: Partial<FormDefinition>) { if (draft.kind === 'form') setDraft({ ...draft, ...change }); }
  async function loadFormResources() {
    const available = await identityRequest<{ items: { definition: ModuleDefinition; version: number }[] }>('/api/v1/crm/modules', 'GET');
    setModules(available.items);
    const result = await identityRequest<{ items: typeof templates }>('/api/v1/calculation-templates', 'GET');
    setTemplates(result.items);
  }
  async function uploadTemplate(file: File | undefined) {
    if (!file) return;
    await run(async () => {
      if (file.size > 512 * 1024) throw new Error('حداکثر حجم قالب ۵۱۲ کیلوبایت است.');
      const bytes = new Uint8Array(await file.arrayBuffer()); let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
      const uploaded = await identityRequest<{ id: string } & Record<string, unknown>>('/api/v1/calculation-templates', 'POST', { base64: btoa(binary) }, csrf);
      const result = await identityRequest<{ items: { id: string; checksum: string; createdAt: string }[] }>('/api/v1/calculation-templates', 'GET');
      setTemplates(result.items);
      const numeric = modules.find((module) => module.definition.key === (draft.kind === 'form' ? draft.moduleKey : ''))?.definition.fields.filter((field) => ['integer', 'decimal', 'currency', 'percentage'].includes(field.type)) ?? [];
      setForm({ calculation: { templateId: uploaded.id, outputField: modules.find((module) => module.definition.key === (draft.kind === 'form' ? draft.moduleKey : ''))?.definition.fields.find((field) => field.type === 'computed')?.apiKey ?? '',
        inputs: numeric.slice(0, 4).map((field, index) => ({ fieldKey: field.apiKey, location: `A${index + 1}` })), outputLocation: 'A12', precision: 0, rounding: 'half-up' } });
      setMessage('قالب امن بارگذاری شد؛ ورودی/خروجی را بازبینی و سپس اعتبارسنجی کنید.');
    });
  }
  async function publish(rollbackVersion?: number) { if (!selected) return; await run(async () => {
    accept(await identityRequest<DefinitionHead>(`/api/v1/configuration/${selected.kind}/${selected._id}/${rollbackVersion ? 'rollback' : 'publish'}`, 'POST',
      { version: selected.version, ...(rollbackVersion ? { rollbackVersion } : {}) }, csrf)); setMessage('نسخه‌ی منتشرشده ثبت شد.');
  }); }
  return <div className="builder-grid"><aside className="card"><h2>تعریف‌های قابل تنظیم</h2><div className="stack">
    <button className="button" disabled={busy} onClick={() => { setSelected(null); setScope('organization'); setDraft(emptyModule()); setHistory([]); }}>ماژول تازه</button>
    <button className="button secondary" disabled={busy} onClick={() => { setSelected(null); setScope('organization'); setDraft({ kind: 'registry', key: '', label: '', entries: [] }); setHistory([]); }}>رجیستری تازه</button>
    <button className="button secondary" disabled={busy} onClick={() => void run(async () => {
      await loadFormResources();
      setSelected(null); setScope('private'); setDraft({ kind: 'form', key: '', label: '', moduleKey: '', moduleVersion: 1,
        sections: [{ key: 'main', label: 'اطلاعات' }], fields: [], listFields: [], buttons: [{ key: 'save', label: 'ذخیره', action: 'save' }], calculation: undefined }); setHistory([]);
    })}>فرم تازه</button>
    <button className="button secondary" disabled={busy} onClick={() => void run(async () => { await loadFormResources(); setSelected(null); setScope('organization'); setDraft({ kind: 'conversion', key: '', label: '', sourceModule: '', sourceVersion: 1, allowedWhen: [], targets: [] }); })}>تبدیل تازه</button>
    <button className="button secondary" disabled={busy} onClick={() => void run(async () => { await loadFormResources(); setSelected(null); setScope('organization'); setDraft({ kind: 'catalog', key: '', label: '', moduleKey: '', moduleVersion: 1, skuField: '', categories: [], groups: [], variantFields: [], maximumDepth: 6, maximumCategories: 200, duplicateNames: 'denyWithinParent' }); })}>کاتالوگ تازه</button>
    <button className="button secondary" disabled={busy} onClick={() => void run(async () => { await loadFormResources(); setSelected(null); setScope('organization'); setDraft({ kind: 'importProfile', key: '', label: '', moduleKey: '', moduleVersion: 1, mappings: [], duplicatePolicy: 'create' }); })}>پروفایل واردسازی تازه</button>
    <button className="button secondary" disabled={busy} onClick={() => void run(async () => { await loadFormResources(); setSelected(null); setScope('organization'); setDraft({ kind: 'report', key: '', label: '', description: '', moduleKey: '', moduleVersion: 1, columns: [], filters: [], groupBy: [], measures: [], timezone: 'Asia/Tehran', limit: 100 }); })}>گزارش تازه</button>
    <button className="button secondary" disabled={busy} onClick={() => { setSelected(null); setScope('private'); setDraft({ kind: 'dashboard', key: '', label: '', widgets: [] }); }}>داشبورد تازه</button>
    {items.map((item) => <button key={item._id} className="definition-item" aria-pressed={item._id === selected?._id} disabled={busy} onClick={() => void run(async () => { if (!['module', 'registry'].includes(item.kind)) await loadFormResources(); display(item); })}>
      <strong>{item.label}</strong><small dir="ltr">{item.key} · v{item.version}</small><small>{item.status === 'published' ? 'منتشرشده' : 'پیش‌نویس'}</small></button>)}
  </div></aside><section className="card"><h2>{selected ? `ویرایش ${selected.label}` : 'تعریف تازه'}</h2>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="success-message" role="status">{message}</p>}
    <form className="identity-form" onSubmit={save}><fieldset disabled={busy}><div className="form-columns">
      <label>عنوان<input required value={draft.label} onChange={(event) => setDraft({ ...draft, label: event.target.value })} /></label>
      <label>کلید پایدار<input required dir="ltr" value={draft.key} disabled={Boolean(selected)} pattern="[a-z][a-zA-Z0-9_]{1,63}" onChange={(event) => setDraft({ ...draft, key: event.target.value })} /></label>
    </div></fieldset>
    {(draft.kind === 'conversion' || draft.kind === 'catalog') && <DomainDefinitionEditor value={draft} modules={modules} onChange={setDraft} persisted={Boolean(selected)} />}
    {(draft.kind === 'importProfile' || draft.kind === 'report' || draft.kind === 'dashboard') && <><label>محدوده<select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}><option value="private">شخصی</option><option value="team" disabled={!teamIds.length}>تیمی</option><option value="organization">سازمانی</option></select></label><AnalysisDefinitionEditor value={draft} modules={modules} onChange={setDraft} /></>}
    {draft.kind === 'module' && <><label>توضیح<textarea value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
      <label>فیلد عنوان رکورد<select required value={draft.titleField} onChange={(event) => setDraft({ ...draft, titleField: event.target.value })}><option value="">انتخاب کنید</option>
        {draft.fields.filter((value) => value.type === 'text' && value.lifecycle === 'active').map((value) => <option key={value.id} value={value.apiKey}>{value.label || value.apiKey}</option>)}</select></label>
      <fieldset><legend>ساختار والد و فرزند (اختیاری)</legend><label>رابطه‌ی والد<select value={draft.hierarchy?.parentField ?? ''} onChange={(event) => setDraft({ ...draft, hierarchy: event.target.value ? { parentField: event.target.value, maximumDepth: draft.hierarchy?.maximumDepth ?? 20 } : undefined })}><option value="">بدون سلسله‌مراتب</option>{draft.fields.filter((field) => field.type === 'relation' && field.targetModule === draft.key && field.lifecycle === 'active' && !field.readOnly && !field.required).map((field) => <option key={field.id} value={field.apiKey}>{field.label}</option>)}</select></label>
        {draft.hierarchy && <label>حداکثر عمق ساختار<input type="number" min={2} max={50} value={draft.hierarchy.maximumDepth} onChange={(event) => setDraft({ ...draft, hierarchy: { ...draft.hierarchy!, maximumDepth: Number(event.target.value) } })} /></label>}<p className="field-help">ابتدا یک فیلد رابطه‌ی اختیاری به همین ماژول بسازید و پیش از انتشار اولیه آن را انتخاب کنید. تغییر ساختار دارای داده نیازمند مهاجرت صریح است.</p></fieldset>
      {draft.fields.map((value, index) => <fieldset key={value.id} disabled={busy} className="identity-form"><legend>فیلد {(index + 1).toLocaleString('fa-IR')}</legend>
        <div className="form-columns"><label>عنوان<input required value={value.label} onChange={(event) => field(index, { label: event.target.value })} /></label>
          <label>apiKey<input dir="ltr" required value={value.apiKey} disabled={Boolean(selected?.payload.kind === 'module' && selected.payload.fields.some((old) => old.id === value.id))} onChange={(event) => field(index, { apiKey: event.target.value })} /></label>
          <label>نوع<select value={value.type} disabled={Boolean(selected?.payload.kind === 'module' && selected.payload.fields.some((old) => old.id === value.id))} onChange={(event) => field(index, { type: event.target.value as FieldDefinition['type'], readOnly: event.target.value === 'computed' })}>
            {fieldTypes.map((type) => <option key={type} value={type}>{typeLabels[type]}</option>)}</select></label>
          <label>وضعیت<select value={value.lifecycle} onChange={(event) => field(index, { lifecycle: event.target.value as FieldDefinition['lifecycle'] })}><option value="active">فعال</option><option value="deprecated">کنارگذاشته‌شده</option></select></label></div>
        <div className="checkbox-grid"><label className="check-label"><input type="checkbox" checked={value.required} onChange={(event) => field(index, { required: event.target.checked })} />اجباری</label>
          <label className="check-label"><input type="checkbox" checked={value.searchable} onChange={(event) => field(index, { searchable: event.target.checked })} />قابل جست‌وجو</label></div>
        <label>راهنما<input value={value.help} onChange={(event) => field(index, { help: event.target.value })} /></label>
        {['picklist', 'radio', 'multiPicklist'].includes(value.type) && <label>گزینه‌ها؛ هر خط key=عنوان<textarea dir="auto" value={value.options.map((option) => `${option.key}=${option.label}`).join('\n')}
          onChange={(event) => field(index, { options: event.target.value.split('\n').filter(Boolean).map((line, order) => { const separator = line.indexOf('='); return { key: separator < 0 ? line : line.slice(0, separator), label: separator < 0 ? line : line.slice(separator + 1), active: true, order }; }) })} /></label>}
        {value.type === 'relation' && <label>کلید ماژول مقصد<input dir="ltr" required value={value.targetModule ?? ''} onChange={(event) => field(index, { targetModule: event.target.value })} /></label>}
        {value.type === 'currency' && <label>واحد پول<select value={value.currency ?? ''} required onChange={(event) => field(index, { currency: event.target.value as NonNullable<FieldDefinition['currency']> })}><option value="">انتخاب کنید</option>{['IRR', 'IRT', 'USD', 'EUR'].map((currency) => <option key={currency}>{currency}</option>)}</select></label>}
        {['decimal', 'currency', 'percentage', 'computed'].includes(value.type) && <label>تعداد اعشار<input type="number" min={0} max={8} value={value.precision} onChange={(event) => field(index, { precision: Number(event.target.value) })} /></label>}
        {value.type === 'rows' && <div className="stack"><p className="field-help">حداکثر ۱۲ ستون و ۱۰۰ ردیف؛ کلید ستون‌ها در همین فیلد یکتاست.</p>{value.columns.map((column, position) => <div key={position} className="form-columns">
          <label>عنوان ستون<input required value={column.label} onChange={(event) => field(index, { columns: value.columns.map((old, cursor) => cursor === position ? { ...old, label: event.target.value } : old) })} /></label>
          <label>کلید ستون<input required dir="ltr" value={column.apiKey} onChange={(event) => field(index, { columns: value.columns.map((old, cursor) => cursor === position ? { ...old, apiKey: event.target.value } : old) })} /></label>
          <label>نوع<select value={column.type} onChange={(event) => field(index, { columns: value.columns.map((old, cursor) => cursor === position ? { ...old, type: event.target.value as typeof column.type } : old) })}>{['text', 'integer', 'decimal', 'boolean', 'date'].map((type) => <option key={type}>{type}</option>)}</select></label>
        </div>)}<button type="button" className="button secondary" disabled={value.columns.length >= 12} onClick={() => field(index, { columns: [...value.columns, { apiKey: '', label: '', type: 'text', required: false }] })}>افزودن ستون</button></div>}
      </fieldset>)}<button type="button" className="button secondary" disabled={busy || draft.fields.length >= 100} onClick={() => setDraft({ ...draft, fields: [...draft.fields, draftField()] })}>افزودن فیلد</button></>}
    {draft.kind === 'registry' && <div className="stack">{draft.entries.map((entry, index) => <fieldset key={index}><div className="form-columns">
      <label>کلید<input required dir="ltr" value={entry.key} disabled={Boolean(selected?.payload.kind === 'registry' && selected.payload.entries[index])} onChange={(event) => setDraft({ ...draft, entries: draft.entries.map((old, position) => index === position ? { ...old, key: event.target.value } : old) })} /></label>
      <label>عنوان<input required value={entry.label} onChange={(event) => setDraft({ ...draft, entries: draft.entries.map((old, position) => index === position ? { ...old, label: event.target.value } : old) })} /></label>
      <label className="check-label"><input type="checkbox" checked={entry.active} onChange={(event) => setDraft({ ...draft, entries: draft.entries.map((old, position) => index === position ? { ...old, active: event.target.checked } : old) })} />فعال</label>
    </div></fieldset>)}<button type="button" className="button secondary" onClick={() => setDraft({ ...draft, entries: [...draft.entries, { key: '', label: '', active: true, order: draft.entries.length }] })}>افزودن مقدار</button></div>}
    {draft.kind === 'form' && <><fieldset><legend>محدوده‌ی فرم</legend><label>انتشار<select value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}><option value="private">شخصی و خصوصی</option><option value="team" disabled={!teamIds.length}>تیمی</option><option value="organization">سازمانی</option></select></label>
      {scope === 'team' && <p className="field-help">فرم با اعضای تیم‌های مجاز شما به اشتراک گذاشته می‌شود: <span dir="ltr">{teamIds.join(', ')}</span></p>}
      <p className="field-help">این گزینه دسترسی نمی‌سازد؛ سرور مجوز و عضویت تیم را کنترل می‌کند.</p></fieldset>
      <label htmlFor="form-base-module">ماژول پایه</label><select id="form-base-module" required value={draft.moduleKey} disabled={Boolean(selected)} onChange={(event) => {
        const source = modules.find((item) => item.definition.key === event.target.value); if (!source) return;
        setForm({ moduleKey: source.definition.key, moduleVersion: source.version,
          fields: source.definition.fields.filter((field) => field.lifecycle === 'active').map((field) => ({ fieldKey: field.apiKey, section: 'main', width: 'full' })),
          listFields: source.definition.fields.filter((field) => field.lifecycle === 'active' && field.type !== 'computed').slice(0, 5).map((field) => field.apiKey) });
      }}><option value="">انتخاب کنید</option>{modules.map((module) => <option key={module.definition.key} value={module.definition.key}>{module.definition.label} · نسخه {module.version}</option>)}</select>
      {draft.moduleKey && <><p className="field-help">فرم به نسخه‌ی {draft.moduleVersion} ماژول متصل است. تغییر schema نیازمند انتشار تازه‌ی فرم است.</p>
        {draft.fields.map((entry, index) => { const field = modules.find((module) => module.definition.key === draft.moduleKey)?.definition.fields.find((item) => item.apiKey === entry.fieldKey); return <fieldset key={entry.fieldKey}>
          <legend>{field?.label ?? entry.fieldKey}{field?.type === 'computed' ? ' · فقط خواندنی' : ''}</legend>
          <div className="form-columns"><label>نمایش<select value={entry.width} onChange={(event) => setForm({ fields: draft.fields.map((old, position) => position === index ? { ...old, width: event.target.value as typeof entry.width } : old) })}><option value="full">تمام عرض</option><option value="half">نیم‌عرض</option></select></label>
            <label>شرط نمایش<select value={entry.visibleWhen?.field ?? ''} onChange={(event) => setForm({ fields: draft.fields.map((old, position) => position === index ? { ...old, ...(event.target.value ? { visibleWhen: { field: event.target.value, operator: 'filled' as const } } : { visibleWhen: undefined }) } : old) })}><option value="">همیشه</option>{draft.fields.filter((option) => option.fieldKey !== entry.fieldKey).map((option) => <option key={option.fieldKey} value={option.fieldKey}>{option.fieldKey}</option>)}</select></label>
            {entry.visibleWhen && <><label>شرط<select value={entry.visibleWhen.operator} onChange={(event) => setForm({ fields: draft.fields.map((old, position) => position === index ? { ...old, visibleWhen: { ...entry.visibleWhen!, operator: event.target.value as NonNullable<typeof entry.visibleWhen>['operator'] } } : old) })}><option value="filled">دارای مقدار</option><option value="eq">برابر با</option><option value="neq">مخالف</option></select></label>{entry.visibleWhen.operator !== 'filled' && <label>مقدار مورد مقایسه<input value={typeof entry.visibleWhen.value === 'string' ? entry.visibleWhen.value : String(entry.visibleWhen.value ?? '')} onChange={(event) => setForm({ fields: draft.fields.map((old, position) => position === index ? { ...old, visibleWhen: { ...entry.visibleWhen!, value: event.target.value } } : old) })} /></label>}</>}
          </div></fieldset>; })}
        <fieldset><legend>ستون‌های فهرست</legend><div className="checkbox-grid">{draft.fields.map((entry) => <label className="check-label" key={entry.fieldKey}><input type="checkbox" checked={draft.listFields.includes(entry.fieldKey)} onChange={(event) => setForm({ listFields: event.target.checked ? [...draft.listFields, entry.fieldKey] : draft.listFields.filter((key) => key !== entry.fieldKey) })} />{entry.fieldKey}</label>)}</div></fieldset>
        <fieldset><legend>رنگ دکمه‌های فرم</legend>{draft.buttons.map((button, index) => <label key={button.key}>{button.label}<input type="color" value={button.color ?? '#5b3df0'} onChange={(event) => setForm({ buttons: draft.buttons.map((old, position) => index === position ? { ...old, color: event.target.value } : old) })} /></label>)}</fieldset>
        <fieldset><legend>محاسبه‌ی محدود با Excel (اختیاری)</legend><p className="field-help">فایل ماکرو، لینک خارجی و فرمول خارج از SUM/ROUND و arithmetic پذیرفته نیست. نتیجه‌ی A12 با دقت اعشاری ذخیره می‌شود؛ قواعد گردکردن سازمان را هنوز باید در نیازسنجی تعیین کرد.</p>
          <label>قالب Excel بارگذاری‌شده<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => void uploadTemplate(event.currentTarget.files?.[0])} /></label>
          {templates.length > 0 && <label>قالب محاسبه<select value={draft.calculation?.templateId ?? ''} onChange={(event) => setForm({ calculation: event.target.value ? { templateId: event.target.value,
            inputs: draft.calculation?.inputs ?? [], outputField: draft.calculation?.outputField ?? '', outputLocation: draft.calculation?.outputLocation ?? 'A12', precision: draft.calculation?.precision ?? 0, rounding: 'half-up' } : undefined })}><option value="">بدون محاسبه</option>{templates.map((template) => <option key={template.id} value={template.id}>{template.checksum.slice(0, 12)} · {new Date(template.createdAt).toLocaleDateString('fa-IR')}</option>)}</select></label>}
          {draft.calculation && <><label>فیلد خروجی<select required value={draft.calculation.outputField} onChange={(event) => setForm({ calculation: { ...draft.calculation!, outputField: event.target.value } })}><option value="">انتخاب خروجی computed</option>{modules.find((module) => module.definition.key === draft.moduleKey)?.definition.fields.filter((field) => field.type === 'computed').map((field) => <option key={field.apiKey} value={field.apiKey}>{field.label}</option>)}</select></label>
            {draft.calculation.inputs.map((input, index) => <div key={input.fieldKey} className="form-columns"><label>فیلد ورودی<input value={input.fieldKey} readOnly /></label><label>سلول ورودی<input dir="ltr" value={input.location} onChange={(event) => setForm({ calculation: { ...draft.calculation!, inputs: draft.calculation!.inputs.map((old, position) => position === index ? { ...old, location: event.target.value } : old) } })} /></label></div>)}
            <div className="form-columns"><label>سلول نتیجه<input dir="ltr" value={draft.calculation.outputLocation} onChange={(event) => setForm({ calculation: { ...draft.calculation!, outputLocation: event.target.value } })} /></label><label>دقت اعشار<input type="number" min={0} max={8} value={draft.calculation.precision} onChange={(event) => setForm({ calculation: { ...draft.calculation!, precision: Number(event.target.value) } })} /></label></div>
            {draft.calculation.inputs.map((input) => <label key={`preview-${input.fieldKey}`}>مقدار آزمایشی {input.fieldKey}<input dir="ltr" value={previewValues[input.fieldKey] ?? ''} onChange={(event) => setPreviewValues({ ...previewValues, [input.fieldKey]: event.target.value })} /></label>)}
            <button type="button" className="button secondary" disabled={busy || !selected || JSON.stringify(draft) !== JSON.stringify(selected.payload)} onClick={() => void run(async () => {
              if (!selected) return;
              const result = await identityRequest<{ result: { value: string } }>(`/api/v1/configuration/form/${selected._id}/preview`, 'POST', { version: selected.version, values: previewValues }, csrf);
              setPreviewResult(result.result.value);
            })}>آزمون محاسبه بدون ثبت رکورد</button>{previewResult && <output aria-label="نتیجه آزمون محاسبه">{previewResult}</output>}
          </>}
        </fieldset></>}
    </>}
    <div className="form-actions"><button className="button" disabled={busy}>ذخیره‌ی پیش‌نویس</button>
      {selected && <><button type="button" className="button secondary" disabled={busy} onClick={() => void run(async () => { await identityRequest(`/api/v1/configuration/${selected.kind}/${selected._id}/validate`, 'POST', {}, csrf); setMessage('اعتبارسنجی موفق بود.'); })}>اعتبارسنجی</button>
        <button type="button" className="button secondary" disabled={busy || JSON.stringify(draft) !== JSON.stringify(selected.payload)} onClick={() => void publish()}>انتشار نسخه‌ی ذخیره‌شده</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void run(async () => { const result = await identityRequest<{ history: DefinitionRelease[] }>(`/api/v1/configuration/${selected.kind}/${selected._id}`, 'GET'); setHistory(result.history); })}>تاریخچه و بازگشت</button></>}
    </div></form>{history.length > 0 && <section><h3>نسخه‌های تغییرناپذیر</h3><ul>{history.map((release) => <li key={release._id}>نسخه‌ی {release.version.toLocaleString('fa-IR')} · {release.payload.label} <button className="text-button" disabled={busy} onClick={() => void publish(release.version)}>بازانتشار این نسخه</button></li>)}</ul></section>}
  </section></div>;
}
