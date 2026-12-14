'use client';

import { useState } from 'react';
import type { Definition } from '@/metadata/schema';
import { identityRequest } from './identity-client';

type Conversion = Extract<Definition, { kind: 'conversion' }>;
type Candidate = { id: string; label: string };
export function ConversionPanel({ definitions, record, csrf, disabled, onComplete }: {
  definitions: Conversion[]; record: { id: string; version: number }; csrf: string; disabled: boolean;
  onComplete: (targets: { moduleKey: string; id: string }[]) => void;
}) {
  const [key, setKey] = useState(''), [targets, setTargets] = useState<Record<string, string>>({});
  const [searches, setSearches] = useState<Record<string, string>>({}), [candidates, setCandidates] = useState<Record<string, Candidate[]>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const definition = definitions.find((entry) => entry.key === key);
  async function run(action: () => Promise<void>) { setBusy(true); setError(''); try { await action(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'تبدیل انجام نشد'); } finally { setBusy(false); } }
  if (!definitions.length) return null;
  return <section className="stack"><h3>تبدیل رکورد</h3><p>مقصدها را انتخاب کنید؛ پس از ثبت تبدیل، رکورد مبدا از فهرست فعال خارج می‌شود.</p>
    {error && <p role="alert" className="form-error">{error}</p>}
    <fieldset disabled={disabled || busy}><label htmlFor="record-conversion">نوع تبدیل</label><select id="record-conversion" value={key} onChange={(event) => { setKey(event.target.value); setTargets({}); setCandidates({}); setSearches({}); setError(''); }}><option value="">انتخاب کنید</option>{definitions.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}</select>
      {definition?.targets.map((target) => <fieldset key={target.moduleKey}><legend>مقصد {target.moduleKey}</legend>
        <label>جست‌وجوی مقصد موجود<input value={searches[target.moduleKey] ?? ''} maxLength={80} onChange={(event) => setSearches({ ...searches, [target.moduleKey]: event.target.value })} /></label>
        <button type="button" className="button secondary" onClick={() => void run(async () => {
          const schema = await identityRequest<{ definition: { titleField: string } }>(`/api/v1/crm/${target.moduleKey}/schema`, 'GET');
          const result = await identityRequest<{ items: { id: string; values: Record<string, unknown> }[] }>(`/api/v1/crm/${target.moduleKey}?q=${encodeURIComponent(searches[target.moduleKey] ?? '')}&limit=30`, 'GET');
          setCandidates((previous) => ({ ...previous, [target.moduleKey]: result.items.map((item) => ({ id: item.id, label: String(item.values[schema.definition.titleField] ?? item.id) })) }));
        })}>جست‌وجوی مقصد مجاز</button>
        <label>رکورد مقصد<select value={targets[target.moduleKey] ?? ''} onChange={(event) => setTargets({ ...targets, [target.moduleKey]: event.target.value })}><option value="">ساخت رکورد تازه</option>{targets[target.moduleKey] && !candidates[target.moduleKey]?.some((item) => item.id === targets[target.moduleKey]) && <option value={targets[target.moduleKey]}>{targets[target.moduleKey]}</option>}{candidates[target.moduleKey]?.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <p className="field-help">{target.existingPolicy === 'fillEmpty' ? 'در مقصد موجود فقط فیلدهای خالی تکمیل می‌شوند.' : 'اطلاعات مقصد موجود حفظ می‌شود و فقط اتصال ثبت می‌شود.'}</p>
      </fieldset>)}
      <button type="button" className="button" disabled={!definition} onClick={() => void run(async () => {
        if (!definition) return;
        const result = await identityRequest<{ targets: { moduleKey: string; id: string }[] }>(`/api/v1/conversions/${definition.key}`, 'POST', { id: record.id, version: record.version, existingTargets: Object.fromEntries(Object.entries(targets).filter(([, id]) => id)) }, csrf);
        onComplete(result.targets);
      })}>ثبت تبدیل</button>
    </fieldset>{disabled && <p className="field-help">ابتدا تغییرات رکورد را ذخیره کنید.</p>}
  </section>;
}
