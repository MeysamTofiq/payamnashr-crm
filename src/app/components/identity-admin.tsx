'use client';

import { useState, type FormEvent } from 'react';
import type { PermissionRule, PermissionAction } from '@/identity/permissions';
import { palettes, type Preferences } from '@/identity/preferences';
import { identityRequest } from './identity-client';

type Kind = 'users' | 'roles' | 'teams' | 'queues' | 'audit';
export interface DirectoryItem {
  id?: string; _id?: string; name?: string; displayName?: string; username?: string; active?: boolean; version?: number;
  roleIds?: string[]; teamIds?: string[]; overrides?: PermissionRule[]; rules?: PermissionRule[]; priority?: number;
  memberUserIds?: string[]; memberTeamIds?: string[]; system?: boolean; defaultPreferences?: Preferences;
  event?: string; at?: string; actorId?: string | null; changedFields?: string[];
}
type References = { users: DirectoryItem[]; roles: DirectoryItem[]; teams: DirectoryItem[] };
const labels: Record<Kind, string> = { users: 'کاربران', roles: 'نقش‌ها', teams: 'تیم‌ها', queues: 'صف‌های کاری', audit: 'تاریخچه‌ی امنیتی' };
const actions: Record<PermissionAction, string> = { read: 'خواندن', create: 'ایجاد', update: 'ویرایش', delete: 'حذف', export: 'خروجی', import: 'واردسازی', configure: 'پیکربندی', publish: 'انتشار', assign: 'تخصیص' };
function id(item: DirectoryItem) { return item.id ?? item._id ?? ''; }
function name(item: DirectoryItem) { return item.displayName ?? item.name ?? item.username ?? id(item); }
const csv = (value: string) => value.split(',').map((part) => part.trim()).filter(Boolean);
type DraftRule = Omit<PermissionRule, 'fields' | 'maskedFields'> & { fieldsText: string; maskedText: string };
function RulesEditor({ initial, fieldName, disabled = false }: { initial: PermissionRule[]; fieldName: string; disabled?: boolean }) {
  const [rules, setRules] = useState<DraftRule[]>(initial.map(({ fields, maskedFields, ...rule }) => ({ ...rule, fieldsText: fields.join(', '), maskedText: maskedFields.join(', ') })));
  const update = (index: number, change: Partial<DraftRule>) => setRules(rules.map((rule, position) => position === index ? { ...rule, ...change } : rule));
  return <div className="rules-editor"><input type="hidden" name={fieldName} value={JSON.stringify(rules.map(({ fieldsText, maskedText, ...rule }) =>
    ({ ...rule, fields: csv(fieldsText), maskedFields: csv(maskedText) })))} />
    {rules.map((rule, index) => <fieldset key={index} disabled={disabled} className="permission-rule"><legend>قاعده‌ی {(index + 1).toLocaleString('fa-IR')}</legend>
      <div className="form-columns"><label>کلید منبع<input value={rule.resource} dir="ltr" required maxLength={100} placeholder="module-key" onChange={(event) => update(index, { resource: event.target.value })} /></label>
        <label>اثر<select value={rule.effect} onChange={(event) => update(index, { effect: event.target.value as PermissionRule['effect'] })}><option value="allow">اجازه</option><option value="deny">منع</option></select></label>
        <label>دامنه<select value={rule.scope} onChange={(event) => update(index, { scope: event.target.value as PermissionRule['scope'] })}>
          <option value="own">رکوردهای خود</option><option value="team">تیم‌های عضو</option><option value="queue">صف‌های عضو</option><option value="shared">اشتراک صریح</option><option value="tenant">سازمان جاری</option>
        </select></label></div>
      <div className="checkbox-grid">{(Object.entries(actions) as [PermissionAction, string][]).map(([action, title]) => <label key={action}>
        <input type="checkbox" checked={rule.actions.includes(action)} onChange={(event) => update(index, { actions: event.target.checked ? [...rule.actions, action] : rule.actions.filter((value) => value !== action) })} />{title}</label>)}</div>
      <div className="form-columns"><label>کلید فیلدها؛ جداشده با ویرگول<input dir="ltr" value={rule.fieldsText} required onChange={(event) => update(index, { fieldsText: event.target.value })} /></label>
        <label>فیلدهای پوشانده‌شده<input dir="ltr" value={rule.maskedText} onChange={(event) => update(index, { maskedText: event.target.value })} /></label></div>
      <button type="button" className="text-button" onClick={() => setRules(rules.filter((_, position) => position !== index))}>حذف این قاعده</button>
    </fieldset>)}
    {!disabled && <button type="button" className="button secondary" onClick={() => setRules([...rules, { resource: '', actions: ['read'], effect: 'allow', scope: 'own', fieldsText: '*', maskedText: '' }])}>افزودن قاعده‌ی دسترسی</button>}
    <p className="field-help">نبود قاعده یعنی عدم دسترسی. منع بر اجازه مقدم است. * همه‌ی فیلدهای منبع را مشخص می‌کند؛ کلید فیلد با عنوان نمایشی فرق دارد.</p>
  </div>;
}
function ReferenceChecks({ title, fieldName, values, selected }: { title: string; fieldName: string; values: DirectoryItem[]; selected: string[] }) {
  return <fieldset><legend>{title}</legend><div className="checkbox-grid">{values.map((item) => <label key={id(item)}>
    <input type="checkbox" name={fieldName} value={id(item)} defaultChecked={selected.includes(id(item))} />{name(item)}{item.active === false ? ' (غیرفعال)' : ''}
  </label>)}</div>{!values.length && <p className="field-help">موردی برای انتخاب در دسترس نیست.</p>}</fieldset>;
}
export function IdentityAdmin({ kinds, initial, references, csrf, canManage, actorId }: {
  kinds: Kind[]; initial: { items: DirectoryItem[]; nextCursor: string | null }; references: References; csrf: string; canManage: boolean; actorId: string;
}) {
  const [kind, setKind] = useState<Kind>(kinds[0] ?? 'audit');
  const [items, setItems] = useState(initial.items), [nextCursor, setNextCursor] = useState(initial.nextCursor);
  const [related, setRelated] = useState(references), [editing, setEditing] = useState<DirectoryItem | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  async function load(selected: Kind, append = false) {
    setBusy(true); setError('');
    try {
      const result = await identityRequest<{ items: DirectoryItem[]; nextCursor: string | null }>(`/api/v1/admin/${selected}${append && nextCursor ? `?after=${encodeURIComponent(nextCursor)}` : ''}`, 'GET');
      setItems((previous) => append ? [...previous, ...result.items] : result.items); setNextCursor(result.nextCursor);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'دریافت اطلاعات انجام نشد'); }
    finally { setBusy(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const values = (key: string) => form.getAll(key).map(String);
    let input: Record<string, unknown>;
    if (kind === 'users') {
      input = { displayName: form.get('displayName'), roleIds: values('roleIds'), teamIds: values('teamIds'), overrides: JSON.parse(String(form.get('overrides') ?? '[]')) };
      if (editing) { input.version = editing.version; input.active = form.get('active') === 'on'; }
      else { input.username = form.get('username'); }
      if (form.get('password')) input.password = form.get('password');
    } else if (kind === 'roles') {
      input = { name: form.get('name'), active: form.get('active') === 'on', priority: Number(form.get('priority')), rules: JSON.parse(String(form.get('rules') ?? '[]')) };
      if (form.get('useDefaults') === 'on') input.defaultPreferences = { profile: form.get('profile'), appearance: form.get('appearance'), preset: form.get('preset'), colors: editing?.defaultPreferences?.colors ?? {} };
    } else {
      input = { name: form.get('name'), active: form.get('active') === 'on', ...(kind === 'queues' ? { memberUserIds: values('memberUserIds'), memberTeamIds: values('memberTeamIds') } : {}) };
    }
    if (editing) input.version = editing.version;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await identityRequest<DirectoryItem>(`/api/v1/admin/${kind}${editing ? `/${id(editing)}` : ''}`, editing ? 'PATCH' : 'POST', input, csrf);
      if (kind === 'users' && id(result) === actorId) { location.assign('/login'); return; }
      if (kind === 'users' || kind === 'roles' || kind === 'teams') setRelated((previous) => ({ ...previous,
        [kind]: [...previous[kind].filter((item) => id(item) !== id(result)), result] }));
      setEditing(null); setMessage('تغییرات ثبت و در تاریخچه ذخیره شد.'); await load(kind);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'ثبت اطلاعات انجام نشد'); }
    finally { setBusy(false); }
  }
  return <div className="directory"><div className="directory-tabs" role="group" aria-label="بخش مدیریت هویت">{kinds.map((value) =>
    <button key={value} type="button" className={`button ${kind === value ? '' : 'secondary'}`} aria-pressed={kind === value} disabled={busy} onClick={() => {
      setKind(value); setEditing(null); setItems([]); setMessage(''); void load(value);
    }}>{labels[value]}</button>)}</div>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="success-message" role="status">{message}</p>}
    <section className="card"><div className="section-heading"><h2>{labels[kind]}</h2><button className="text-button" disabled={busy} onClick={() => void load(kind)}>تازه‌سازی</button></div>
      {kind === 'audit' && <p className="field-help">۱۰۰ رخداد اخیر؛ رمز و نشانه‌ی نشست در این تاریخچه ثبت نمی‌شوند.</p>}
      <div className="table-scroll"><table className="directory-table"><thead><tr>{kind === 'audit' ? <><th>زمان</th><th>رخداد</th><th>عامل</th><th>فیلدهای تغییر</th></> : <><th>عنوان</th><th>وضعیت</th><th>نسخه</th>{canManage && <th>عملیات</th>}</>}</tr></thead>
        <tbody>{items.map((item) => <tr key={id(item)}>{kind === 'audit' ? <><td>{item.at ? new Date(item.at).toLocaleString('fa-IR') : '—'}</td><td dir="ltr">{item.event}</td><td dir="ltr">{item.actorId?.slice(0, 8) ?? '—'}</td><td>{item.changedFields?.join('، ') || '—'}</td></> :
          <><td>{name(item)}{item.username && <small dir="ltr">{item.username}</small>}{item.system && <small>نقش سیستمی محافظت‌شده</small>}</td><td><span className={`status ${item.active ? 'success' : 'inactive'}`}>{item.active ? 'فعال' : 'غیرفعال'}</span></td><td>{item.version?.toLocaleString('fa-IR')}</td>{canManage && <td><button className="text-button" disabled={busy} onClick={() => { setEditing(item); setError(''); setMessage(''); }}>ویرایش {name(item)}</button></td>}</>}
        </tr>)}</tbody></table></div>
      {!items.length && <p className="empty-state">{busy ? 'در حال دریافت…' : 'هنوز موردی ثبت نشده است.'}</p>}
      {nextCursor && <button className="button secondary" disabled={busy} onClick={() => void load(kind, true)}>نمایش موارد بیشتر</button>}
    </section>
    {canManage && kind !== 'audit' && <section className="card editor-card"><h2>{editing ? `ویرایش ${name(editing)}` : `افزودن ${labels[kind]}`}</h2>
      <form className="identity-form" key={`${kind}:${editing ? id(editing) + ':' + editing.version : 'new'}`} onSubmit={save}>
        <label>{kind === 'users' ? 'نام نمایشی' : 'عنوان'}<input name={kind === 'users' ? 'displayName' : 'name'} required maxLength={120} defaultValue={editing ? name(editing) : ''} /></label>
        {kind === 'users' && <><label>نام کاربری لاتین<input name="username" dir="ltr" required={!editing} minLength={3} maxLength={64} defaultValue={editing?.username ?? ''} disabled={Boolean(editing)} /></label>
          <label>{editing ? 'رمز اولیه‌ی تازه؛ برای حفظ رمز خالی بماند' : 'رمز اولیه'}<input name="password" type="password" autoComplete="new-password" required={!editing} minLength={12} maxLength={128} /></label>
          <p className="field-help">کاربر در نخستین ورود یا پس از بازنشانی رمز باید رمز اولیه را عوض کند. ویرایش دسترسی، نشست‌های قبلی او را می‌بندد.</p>
          <ReferenceChecks title="نقش‌ها" fieldName="roleIds" values={related.roles} selected={editing?.roleIds ?? []} />
          <ReferenceChecks title="تیم‌ها" fieldName="teamIds" values={related.teams} selected={editing?.teamIds ?? []} />
          <details><summary>قواعد دسترسی اختصاصی کاربر</summary><RulesEditor fieldName="overrides" initial={editing?.overrides ?? []} /></details></>}
        {kind === 'roles' && <><label>اولویت پیش‌فرض نمایش<input type="number" name="priority" min={0} max={1000} defaultValue={editing?.priority ?? 0} required /></label>
          <RulesEditor fieldName="rules" initial={editing?.rules ?? []} disabled={Boolean(editing?.system)} />
          <fieldset><legend>پیش‌فرض نمایش این نقش</legend><label className="check-label"><input type="checkbox" name="useDefaults" defaultChecked={Boolean(editing?.defaultPreferences)} />اعمال پیش‌فرض نقش</label>
            <div className="form-columns"><label>پروفایل<select name="profile" defaultValue={editing?.defaultPreferences?.profile ?? 'advanced'}><option value="simple">ساده</option><option value="advanced">پیشرفته</option><option value="professional">حرفه‌ای</option></select></label>
              <label>حالت<select name="appearance" defaultValue={editing?.defaultPreferences?.appearance ?? 'light'}><option value="light">روشن</option><option value="dark">تیره</option></select></label>
              <label>پالت<select name="preset" defaultValue={editing?.defaultPreferences?.preset ?? 'violet'}>{palettes.map((palette) => <option key={palette.id} value={palette.id}>{palette.name}</option>)}</select></label></div>
          </fieldset></>}
        {kind === 'queues' && <><ReferenceChecks title="کاربران عضو صف" fieldName="memberUserIds" values={related.users} selected={editing?.memberUserIds ?? []} />
          <ReferenceChecks title="تیم‌های عضو صف" fieldName="memberTeamIds" values={related.teams} selected={editing?.memberTeamIds ?? []} /></>}
        {(kind !== 'users' || editing) && <label className="check-label"><input type="checkbox" name="active" defaultChecked={editing?.active ?? true} disabled={Boolean(editing?.system)} />فعال</label>}
        {editing?.system && <input type="hidden" name="active" value="on" />}
        <div className="form-actions"><button className="button" disabled={busy}>{busy ? 'در حال ثبت…' : editing ? 'ثبت ویرایش' : 'ایجاد'}</button>
          {editing && <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(null)}>انصراف از ویرایش</button>}</div>
      </form></section>}
  </div>;
}
