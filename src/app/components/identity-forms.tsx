'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { palettes, type Preferences } from '@/identity/preferences';
import { identityRequest } from './identity-client';

function errorMessage(error: unknown) { return error instanceof Error ? error.message : 'ارتباط با سرور برقرار نشد'; }
export function CredentialsForm({ setup = false }: { setup?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const token = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!setup) return;
    const value = new URLSearchParams(location.hash.slice(1)).get('token');
    if (value && token.current) { token.current.value = value; history.replaceState(null, '', location.pathname); }
  }, [setup]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      await identityRequest(`/api/v1/auth/${setup ? 'bootstrap' : 'login'}`, 'POST', {
        username: data.get('username'), password: data.get('password'),
        ...(setup ? { displayName: data.get('displayName'), token: data.get('token') } : {}),
      });
      location.assign('/workspace');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="identity-form">
    {setup && <><label htmlFor="bootstrap-token">کلید یک‌بارمصرف محلی<input ref={token} id="bootstrap-token" name="token" type="password" autoComplete="off" required maxLength={43} /></label>
      <label htmlFor="displayName">نام نمایشی<input id="displayName" name="displayName" autoComplete="name" required maxLength={120} /></label></>}
    <label htmlFor="username">نام کاربری لاتین<input id="username" name="username" dir="ltr" autoComplete="username" required maxLength={64} minLength={3} pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{2,63}" /></label>
    <label htmlFor="password">رمز عبور<input id="password" name="password" type="password" dir="auto" autoComplete={setup ? 'new-password' : 'current-password'} required minLength={setup ? 12 : 1} maxLength={128} /></label>
    {setup && <p className="field-help">رمزی با دست‌کم ۱۲ نویسه انتخاب کنید. نام کاربری با حروف لاتین، عدد، نقطه، خط تیره یا زیرخط ساخته می‌شود.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="button" disabled={busy}>{busy ? 'در حال بررسی…' : setup ? 'ساخت مدیر و ورود' : 'ورود به حساب'}</button>
  </form>;
}
export function LogoutButton({ csrf }: { csrf: string }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  return <div className="logout-control"><button className="button secondary" disabled={busy} onClick={async () => {
    setBusy(true); setError('');
    try { await identityRequest('/api/v1/auth/logout', 'POST', {}, csrf); location.assign('/login'); }
    catch (failure) { setError(errorMessage(failure)); setBusy(false); }
  }}>خروج از حساب</button>{error && <p role="alert" className="form-error">{error}</p>}</div>;
}
export function PasswordForm({ csrf, required }: { csrf: string; required: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <form className="identity-form" onSubmit={async (event) => {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    if (data.get('password') !== data.get('confirmation')) { setError('تکرار رمز با رمز تازه برابر نیست'); return; }
    setBusy(true); setError('');
    try { await identityRequest('/api/v1/auth/password', 'POST', { currentPassword: data.get('currentPassword'), password: data.get('password') }, csrf); location.assign('/login'); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }}>
    {required && <p className="notice">برای ادامه باید رمز اولیه‌ی حساب را تغییر دهید.</p>}
    <label>رمز فعلی<input name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} /></label>
    <label>رمز تازه<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
    <label>تکرار رمز تازه<input name="confirmation" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
    <p className="field-help">با تغییر رمز، همه‌ی نشست‌های این حساب بسته می‌شوند و باید دوباره وارد شوید.</p>
    {error && <p role="alert" className="form-error">{error}</p>}
    <button className="button" disabled={busy}>{busy ? 'در حال ثبت…' : 'ثبت رمز تازه'}</button>
  </form>;
}
export function PreferencesForm({ value, version, csrf, source }: { value: Preferences; version: number; csrf: string; source: string }) {
  const [preferences, setPreferences] = useState(value), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const palette = palettes.find((item) => item.id === preferences.preset)!;
  return <form className="identity-form" onSubmit={async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try { await identityRequest('/api/v1/me/preferences', 'PUT', { value: preferences, version }, csrf); location.reload(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }}>
    <p className="field-help">منبع فعلی: {source === 'user' ? 'تنظیم شخصی ذخیره‌شده' : 'پیش‌فرض نقش یا نصب'}. تغییرها پس از ذخیره اعمال می‌شوند.</p>
    <label>پروفایل تجربه<select value={preferences.profile} onChange={(event) => setPreferences({ ...preferences, profile: event.target.value as Preferences['profile'] })}>
      <option value="simple">ساده</option><option value="advanced">پیشرفته</option><option value="professional">حرفه‌ای</option>
    </select></label>
    <label>حالت نمایش<select value={preferences.appearance} onChange={(event) => setPreferences({ ...preferences, appearance: event.target.value as Preferences['appearance'] })}>
      <option value="light">روشن</option><option value="dark">تیره</option></select></label>
    <label>پالت اصلی<select value={preferences.preset} onChange={(event) => setPreferences({ ...preferences, preset: event.target.value as Preferences['preset'], colors: {} })}>
      {palettes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    <fieldset><legend>رنگ‌های قابل تغییر</legend><div className="color-inputs">{(['menu', 'button', 'section', 'bg'] as const).map((slot) =>
      <label key={slot}>{{ menu: 'منو', button: 'دکمه‌های عمومی', section: 'تأکید بخش‌ها', bg: 'ته‌رنگ زمینه' }[slot]}
        <input type="color" value={preferences.colors[slot] ?? (slot === 'section' ? palette.section : palette.main)} onChange={(event) =>
          setPreferences({ ...preferences, colors: { ...preferences.colors, [slot]: event.target.value } })} /></label>)}
    </div></fieldset>
    <p className="field-help">رنگ وضعیت‌ها و رنگ دکمه‌های تعیین‌شده توسط طراح فرم، با این تنظیم‌ها تغییر نمی‌کنند. پروفایل تجربه مجوز حساب را تغییر نمی‌دهد.</p>
    {error && <p role="alert" className="form-error">{error}</p>}
    <button className="button" disabled={busy}>{busy ? 'در حال ذخیره…' : 'ذخیره و اعمال نمایش'}</button>
  </form>;
}
