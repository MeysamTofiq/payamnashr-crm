'use client';

export default function ErrorBoundary({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main id="main" className="content"><section className="card" role="alert"><h1>بارگذاری صفحه انجام نشد</h1><p>دوباره تلاش کنید. جزئیات فنی برای جلوگیری از افشای اطلاعات نمایش داده نمی‌شوند.</p><button className="button" onClick={reset}>تلاش دوباره</button></section></main>;
}
