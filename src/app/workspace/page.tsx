import Link from 'next/link';
import { requireIdentityPage } from '@/server/identity';
import { installationBrand } from '@/server/brand';
import { hasTenantPermission } from '@/identity/permissions';
import { IdentityNavigation } from '../components/identity-navigation';
import { identityService } from '@/server/identity';
import { RecordService } from '@/records/service';

export const metadata = { title: 'فضای کار' };
export default async function Workspace() {
  const context = await requireIdentityPage();
  const manager = hasTenantPermission(context.principal, 'identity.manage', 'configure');
  const metadata = hasTenantPermission(context.principal, 'metadata', 'configure');
  const modules = await new RecordService(await identityService()).modules(context);
  return <main id="main" className="identity-page"><IdentityNavigation context={context} />
    <span className="eyebrow">{await installationBrand()}</span><h1>فضای کار {context.user.displayName}</h1>
    <p className="intro">ماژول‌های منتشرشده و مجاز برای شما بر اساس تنظیمات metadata نمایش داده می‌شوند. فهرست خالی یعنی هنوز ماژولی منتشر نشده یا مجوز آن به حساب شما داده نشده است.</p>
    {modules.length > 0 && <section className="service-grid" aria-label="ماژول‌های CRM">{modules.map((module) => <article className="card" key={module.key}><h2>{module.label}</h2>
      <p>ثبت و جست‌وجوی رکورد با فیلدهای تعریف‌شده توسط مدیر.</p><Link className="button card-action" href={`/workspace/modules/${encodeURIComponent(module.key)}`}>بازکردن ماژول</Link></article>)}</section>}
    <div className="service-grid"><section className="card"><h2>حساب شما</h2><dl className="account-details">
      <dt>نام کاربری</dt><dd dir="ltr">{context.user.username}</dd><dt>نقش‌های فعال</dt><dd>{context.roles.map((role) => role.name).join('، ') || 'نقشی تخصیص نیافته است'}</dd>
      <dt>تیم‌های فعال</dt><dd>{context.principal.teamIds.length.toLocaleString('fa-IR')}</dd></dl>
      <Link href="/account/password">تغییر رمز حساب</Link></section>
      <section className="card"><h2>{manager ? 'مدیریت هویت و دسترسی' : 'نمایش شخصی'}</h2>
        <p>{manager ? 'کاربران، نقش‌ها، تیم‌ها و صف‌های کاری را با ثبت تاریخچه مدیریت کنید.' : 'پروفایل، حالت روشن یا تیره و رنگ‌های مجاز را در حساب خود ذخیره کنید.'}</p>
        <Link className="button card-action" href={manager ? '/admin/identity' : '/account/preferences'}>{manager ? 'مدیریت کاربران و دسترسی‌ها' : 'تنظیم نمایش'}</Link>
       </section></div>
      {metadata && <section className="card"><h2>اطلاعات پایه، فیلدها و فرم‌ساز</h2><p>تعریف ماژول و رجیستری، ساخت فرم پویا و قالب محاسبه‌ی کنترل‌شده.</p>
        <Link className="button card-action" href="/admin/metadata">مدیریت اطلاعات پایه</Link></section>}
  </main>;
}
