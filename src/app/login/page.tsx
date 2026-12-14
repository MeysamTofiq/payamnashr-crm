import Link from 'next/link';
import { redirect } from 'next/navigation';
import { installationBrand } from '@/server/brand';
import { currentIdentity } from '@/server/identity';
import { CredentialsForm } from '../components/identity-forms';

export const metadata = { title: 'ورود به حساب' };
export default async function LoginPage() {
  const context = await currentIdentity();
  if (context) redirect(context.user.mustChangePassword ? '/account/password' : '/workspace');
  return <main id="main" className="identity-page auth-page"><section className="card auth-card">
    <span className="eyebrow">حساب کاربری</span><h1>ورود به {await installationBrand()}</h1>
    <p className="intro">با حسابی که مدیر نصب برایتان ساخته است وارد شوید.</p><CredentialsForm />
    <div className="auth-links"><Link href="/setup-admin">ساخت نخستین مدیر</Link><Link href="/">وضعیت زیرساخت</Link></div>
  </section></main>;
}
