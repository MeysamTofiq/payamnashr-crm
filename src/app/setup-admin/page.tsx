import Link from 'next/link';
import { redirect } from 'next/navigation';
import { identityService } from '@/server/identity';
import { installationBrand } from '@/server/brand';
import { CredentialsForm } from '../components/identity-forms';

export const metadata = { title: 'ساخت نخستین مدیر' };
export default async function SetupAdminPage() {
  if ((await (await identityService()).installation())?.completedAt) redirect('/login');
  return <main id="main" className="identity-page auth-page"><section className="card auth-card">
    <span className="eyebrow">راه‌اندازی حساب مدیر</span><h1>نخستین مدیر {await installationBrand()}</h1>
    <p className="intro">این صفحه فقط با کلید یک‌بارمصرف ساخته‌شده روی همین سرور فعال می‌شود. نام و رمز حساب را خودتان تعیین کنید.</p>
    <CredentialsForm setup /><details className="setup-help"><summary>دریافت کلید محلی</summary>
      <p>در پوشه‌ی rewrite دستور زیر را اجرا کنید و پیوند فایل محلی ساخته‌شده را باز کنید:</p>
      <code dir="ltr">npm run auth:bootstrap</code><p><code dir="ltr">.runtime/bootstrap-admin-url.txt</code></p>
      <p>کلید پس از ۳۰ دقیقه یا با تکمیل ساخت مدیر از اعتبار می‌افتد.</p></details>
    <Link href="/login">بازگشت به ورود</Link>
  </section></main>;
}
