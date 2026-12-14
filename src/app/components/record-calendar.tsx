'use client';

import { useId, useState } from 'react';
import { identityRequest } from './identity-client';

type Schedule = { title: string; localStart: string; timezone: string; frequency: 'once' | 'daily' | 'weekly'; count: number };
type Occurrence = { id: string; title: string; localStart: string; timezone: string; startsAt: string; exception: boolean; completedAt: string | null };
type Activity = { id: string; kind: 'task' | 'event'; schedule: Schedule; occurrences: Occurrence[]; version: number };
type Calendar = { items: Activity[]; nextCursor: number | null; canCreate: boolean; canUpdate: boolean };

const initialSchedule = (): Schedule => ({ title: '', localStart: '', timezone: 'Asia/Tehran', frequency: 'once', count: 1 });
export function RecordCalendar({ moduleKey, recordId, csrf, disabled }: { moduleKey: string; recordId: string; csrf: string; disabled: boolean }) {
  const prefix = useId(), endpoint = `/api/v1/crm/${moduleKey}/${recordId}/calendar`;
  const [calendar, setCalendar] = useState<Calendar | null>(null), [kind, setKind] = useState<'task' | 'event'>('task');
  const [schedule, setSchedule] = useState<Schedule>(initialSchedule()), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [message, setMessage] = useState(''), [edit, setEdit] = useState<{ activity: Activity; scope: 'series' | 'occurrence'; occurrence?: Occurrence } | null>(null);
  const locked = disabled || busy;
  const id = (name: string) => `${prefix}-${name}`;
  function updateSchedule<K extends keyof Schedule>(key: K, value: Schedule[K]) { setSchedule((current) => ({ ...current, [key]: value })); }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('');
    try { await action(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'عملیات تقویم انجام نشد'); } finally { setBusy(false); }
  }
  async function load() { setCalendar(await identityRequest<Calendar>(endpoint, 'GET')); }
  function scheduleForm(label: string, onSubmit: () => void) {
    return <form className="identity-form" onSubmit={(event) => { event.preventDefault(); onSubmit(); }}><h4>{label}</h4>
      <label htmlFor={id('title')}>عنوان فعالیت<input id={id('title')} required maxLength={160} value={schedule.title} disabled={locked} onChange={(event) => updateSchedule('title', event.target.value)} /></label>
      <label htmlFor={id('start')}>شروع محلی<input id={id('start')} required type="datetime-local" value={schedule.localStart} disabled={locked} onChange={(event) => updateSchedule('localStart', event.target.value)} /></label>
      <label htmlFor={id('timezone')}>منطقه زمانی<input id={id('timezone')} required dir="ltr" value={schedule.timezone} disabled={locked} onChange={(event) => updateSchedule('timezone', event.target.value)} /></label>
      <label htmlFor={id('frequency')}>تکرار<select id={id('frequency')} value={schedule.frequency} disabled={locked} onChange={(event) => { const frequency = event.target.value as Schedule['frequency']; updateSchedule('frequency', frequency); if (frequency === 'once') updateSchedule('count', 1); }}><option value="once">یک‌بار</option><option value="daily">روزانه</option><option value="weekly">هفتگی</option></select></label>
      <label htmlFor={id('count')}>تعداد رخداد<input id={id('count')} type="number" min={1} max={52} value={schedule.count} disabled={locked || schedule.frequency === 'once'} onChange={(event) => updateSchedule('count', Number(event.target.value))} /></label>
      <button className="button" disabled={locked}>{edit ? 'ذخیره تغییر سری' : 'ثبت فعالیت'}</button>{edit && <button type="button" className="button secondary" disabled={locked} onClick={() => setEdit(null)}>انصراف</button>}
    </form>;
  }
  return <section className="stack record-calendar" aria-label="وظایف و تقویم"><h3>وظایف و تقویم</h3>
    <button type="button" className="button secondary" disabled={locked} onClick={() => void run(load)}>نمایش فعالیت‌ها</button>
    {error && <p role="alert" className="form-error">{error}</p>}{message && <p role="status" className="success-message">{message}</p>}
    {calendar && <>
      {calendar.canCreate && !edit && <fieldset><legend>فعالیت تازه</legend><label htmlFor={id('kind')}>نوع فعالیت<select id={id('kind')} value={kind} disabled={locked} onChange={(event) => { const next = event.target.value as 'task' | 'event'; setKind(next); setSchedule(initialSchedule()); }}><option value="task">وظیفه</option><option value="event">رخداد</option></select></label>{scheduleForm('الگوی تکرار', () => void run(async () => { const result = await identityRequest<Activity>(endpoint, 'POST', { kind, schedule }, csrf); setCalendar((current) => current && { ...current, items: [...current.items, result] }); setSchedule(initialSchedule()); setMessage('فعالیت با موفقیت ثبت شد.'); }))}</fieldset>}
      <ul className="note-list">{calendar.items.flatMap((activity) => activity.occurrences.map((occurrence) => <li key={`${activity.id}:${occurrence.id}`} className="note-item"><article>
        <p><strong>{occurrence.title}</strong> · {activity.kind === 'task' ? 'وظیفه' : 'رخداد'} · <time dateTime={occurrence.startsAt}>{occurrence.localStart} ({occurrence.timezone})</time>{occurrence.exception && ' · تغییر مستقل'}{occurrence.completedAt && ' · انجام‌شده'}</p>
        <div className="form-actions">{calendar.canUpdate && <button type="button" className="text-button" disabled={locked} onClick={() => { setEdit({ activity, scope: 'occurrence', occurrence }); setSchedule({ title: occurrence.title, localStart: occurrence.localStart, timezone: occurrence.timezone, frequency: 'once', count: 1 }); }}>ویرایش همین رخداد</button>}{calendar.canUpdate && <button type="button" className="text-button" disabled={locked} onClick={() => { setEdit({ activity, scope: 'series' }); setSchedule(activity.schedule); }}>ویرایش کل سری</button>}{activity.kind === 'task' && calendar.canUpdate && <button type="button" className="text-button" disabled={locked} onClick={() => void run(async () => { const result = await identityRequest<Activity>(`${endpoint}/${activity.id}`, 'PATCH', { scope: 'completion', version: activity.version, occurrenceId: occurrence.id, completed: !occurrence.completedAt }, csrf); setCalendar((current) => current && { ...current, items: current.items.map((item) => item.id === result.id ? result : item) }); setMessage('وضعیت وظیفه ذخیره شد.'); })}>{occurrence.completedAt ? 'بازگشایی وظیفه' : 'تکمیل وظیفه'}</button>}</div>
      </article></li>))}</ul>
      {edit && edit.scope === 'series' && scheduleForm('ویرایش کل سری', () => void run(async () => { const result = await identityRequest<Activity>(`${endpoint}/${edit.activity.id}`, 'PATCH', { scope: 'series', version: edit.activity.version, schedule }, csrf); setCalendar((current) => current && { ...current, items: current.items.map((item) => item.id === result.id ? result : item) }); setEdit(null); setMessage('کل سری با موفقیت تغییر کرد.'); }))}
      {edit && edit.scope === 'occurrence' && <form className="identity-form" onSubmit={(event) => { event.preventDefault(); void run(async () => { const result = await identityRequest<Activity>(`${endpoint}/${edit.activity.id}`, 'PATCH', { scope: 'occurrence', version: edit.activity.version, occurrenceId: edit.occurrence!.id, title: schedule.title, localStart: schedule.localStart, timezone: schedule.timezone }, csrf); setCalendar((current) => current && { ...current, items: current.items.map((item) => item.id === result.id ? result : item) }); setEdit(null); setMessage('همین رخداد با موفقیت تغییر کرد.'); }); }}><h4>ویرایش همین رخداد</h4><label htmlFor={id('occurrence-title')}>عنوان فعالیت<input id={id('occurrence-title')} required maxLength={160} value={schedule.title} disabled={locked} onChange={(event) => updateSchedule('title', event.target.value)} /></label><label htmlFor={id('occurrence-start')}>شروع محلی<input id={id('occurrence-start')} required type="datetime-local" value={schedule.localStart} disabled={locked} onChange={(event) => updateSchedule('localStart', event.target.value)} /></label><label htmlFor={id('occurrence-timezone')}>منطقه زمانی<input id={id('occurrence-timezone')} required dir="ltr" value={schedule.timezone} disabled={locked} onChange={(event) => updateSchedule('timezone', event.target.value)} /></label><div className="form-actions"><button className="button" disabled={locked}>ذخیره تغییر همین رخداد</button><button type="button" className="button secondary" disabled={locked} onClick={() => setEdit(null)}>انصراف</button></div></form>}
    </>}
  </section>;
}
