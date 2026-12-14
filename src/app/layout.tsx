import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { installationBrand } from '@/server/brand';
import { currentIdentity, identityService } from '@/server/identity';
import { themeTokens } from '@/identity/preferences';
import type { CSSProperties } from 'react';
import './globals.css';

const vazirmatn = localFont({
  src: './fonts/Vazirmatn-Variable.woff2',
  variable: '--font-vazirmatn',
  display: 'swap',
  weight: '100 900',
});

export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  const brand = await installationBrand();
  return { title: { default: `${brand} | زیرساخت CRM`, template: `%s | ${brand}` }, description: 'پلتفرم مدیریت ارتباط با مشتری' };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const context = await currentIdentity();
  const preferences = context ? (await (await identityService()).preferences(context)).value : null;
  return <html lang="fa" dir="rtl" className={vazirmatn.variable} data-profile={preferences?.profile} data-appearance={preferences?.appearance}
    style={preferences ? { ...themeTokens(preferences), colorScheme: preferences.appearance } as CSSProperties : undefined}>
    <body><a className="skip-link" href="#main">رفتن به محتوای اصلی</a>{children}</body></html>;
}
