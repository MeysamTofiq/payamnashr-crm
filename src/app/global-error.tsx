'use client';

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <html lang="fa" dir="rtl"><body><main role="alert"><h1>سامانه موقتاً در دسترس نیست</h1><button onClick={reset}>تلاش دوباره</button></main></body></html>;
}
