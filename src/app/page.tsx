import { installationBrand } from '@/server/brand';
import { readiness } from '@/runtime/health';
import Link from 'next/link';

export default async function Home() {
  const [brand, health] = await Promise.all([installationBrand(), readiness()]);
  const ready = health.status === 'ready';
  return <div className="app-shell">
    <aside className="sidebar" aria-label="هویت سامانه">
      <div className="brand-symbol" aria-hidden="true">پ</div><strong className="brand-name">{brand}</strong>
      <p>پلتفرم ارتباط با مشتری<br />و مدیریت فرایند</p>
      <div className="sidebar-current">وضعیت زیرساخت</div>
      <span className="sidebar-note">نسخه‌ی توسعه · هسته‌ی اولیه</span>
    </aside>
    <div className="main-shell"><header className="topbar"><span>محیط توسعه‌ی CRM</span><span className="quiet">P01 / P02 / P03</span></header>
      <main id="main" className="content">
        <nav className="public-account-nav" aria-label="حساب کاربری"><Link href="/login">ورود به حساب و فضای کار</Link></nav>
        <span className="eyebrow">شروع پلتفرم</span><h1>زیرساخت {brand}</h1>
        <p className="intro">وضعیت اتصال و سرویس‌های پایه را از این صفحه بررسی کنید. امکانات کاربران، فرم‌ساز و ماژول‌های CRM در فازهای بعدی ساخته می‌شوند.</p>
        <section className="status-card" aria-labelledby="status-title">
          <div><h2 id="status-title">آمادگی سرویس</h2><p>{ready ? 'دیتابیس و فضای ذخیره‌سازی در دسترس‌اند.' : 'برای استفاده‌ی کامل، سرویس‌های مشخص‌شده را راه‌اندازی کنید.'}</p></div>
          <span className={`status ${ready ? 'success' : 'warning'}`}>{ready ? 'آماده' : 'نیازمند راه‌اندازی'}</span>
        </section>
        <div className="service-grid">
          <section className="card"><h2>دیتابیس</h2><span className={`status ${health.dependencies.database === 'up' ? 'success' : 'warning'}`}>{health.dependencies.database === 'up' ? 'متصل · Replica Set' : 'در دسترس نیست'}</span><p>داده، تنظیمات و صف پایدار کارها؛ عملیات چندرکوردی به تراکنش وابسته‌اند.</p></section>
          <section className="card"><h2>ذخیره‌سازی فایل</h2><span className={`status ${health.dependencies.storage === 'up' ? 'success' : 'warning'}`}>{health.dependencies.storage === 'up' ? 'در دسترس' : 'نیازمند بررسی'}</span><p>فضای خصوصی خارج از مسیر عمومی وب، با شناسه‌ی تصادفی و محدودیت حجم.</p></section>
        </div>
        <section className="card actions"><div><h2>بررسی سرویس‌ها</h2><p>این مسیرها فقط وضعیت عملیاتی را گزارش می‌کنند.</p></div><a className="button" href="/api/v1/health/ready">بررسی آمادگی</a><a className="button secondary" href="/api/v1/health/live">بررسی زنده‌بودن</a></section>
        <p className="footnote">این صفحه داده‌ی فروش یا مشتری نمایش نمی‌دهد. دسترسی‌های کاربری و قابلیت‌های کسب‌وکار هنوز فعال نشده‌اند.</p>
      </main>
    </div>
  </div>;
}
