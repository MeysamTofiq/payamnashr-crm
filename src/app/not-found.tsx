import Link from 'next/link';
export default function NotFound() {
  return <main id="main" className="content"><section className="card"><h1>صفحه پیدا نشد</h1><p>مسیر درخواستی در این نسخه وجود ندارد.</p><Link className="button" href="/">بازگشت به صفحه‌ی اصلی</Link></section></main>;
}
