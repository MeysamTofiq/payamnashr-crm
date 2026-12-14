'use client';

import { useState } from 'react';
import { identityRequest } from './identity-client';

type Result = { items: { id: string; status: 'valid' | 'missing' | 'corrupt' | 'unavailable' }[] };
const labels = { valid: 'سالم؛ اندازه و محتوای فایل مطابق نسخه ثبت‌شده است.', missing: 'فایل ثبت‌شده در محل نگهداری پیدا نشد.',
  corrupt: 'محتوای فایل با نسخه ثبت‌شده مطابقت ندارد.', unavailable: 'فایل در محدوده دسترسی شما در دسترس نیست.' };
export function RecordFileIntegrity({ files, csrf, disabled }: { files: { id: string; label: string }[]; csrf: string; disabled: boolean }) {
  const [result, setResult] = useState<Result | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ids = [...new Set(files.map((file) => file.id))];
  if (!files.length) return null;
  return <section className="stack" aria-label="سلامت پیوست‌های پرونده"><h3>سلامت پیوست‌ها</h3>
    <button type="button" className="button secondary" disabled={disabled || busy} onClick={async () => {
      setBusy(true); setError(''); setResult(null);
      try {
        const items: Result['items'] = [];
        for (let offset = 0; offset < ids.length; offset += 50) items.push(...(await identityRequest<Result>('/api/v1/files/integrity', 'POST', { ids: ids.slice(offset, offset + 50) }, csrf)).items);
        setResult({ items });
      }
      catch (failure) { setError(failure instanceof Error ? failure.message : 'بررسی سلامت فایل انجام نشد'); }
      finally { setBusy(false); }
    }}>{busy ? 'در حال بررسی پیوست‌ها…' : 'بررسی سلامت پیوست‌ها'}</button>
    {error && <p role="alert" className="form-error">{error}</p>}
    {result && <ul aria-live="polite">{files.map((file) => { const item = result.items.find((item) => item.id === file.id); return <li key={`${file.label}:${file.id}`}>{file.label}: {item ? labels[item.status] : 'نتیجه بررسی دریافت نشد.'}</li>; })}</ul>}
  </section>;
}
