import Link from 'next/link';
import { LogoutButton } from './identity-forms';
import { csrfToken } from '@/identity/password';
import { hasTenantPermission } from '@/identity/permissions';
import type { IdentityContext } from '@/identity/types';

export function IdentityNavigation({ context }: { context: IdentityContext }) {
  const directory = ['users', 'roles', 'teams', 'queues', 'audit'].some((kind) => hasTenantPermission(context.principal, `identity.${kind}`, 'read'));
  const metadata = hasTenantPermission(context.principal, 'metadata', 'read') || context.principal.rules.some((rule) => rule.resource.startsWith('configuration.') && rule.effect === 'allow');
  return <nav className="identity-nav" aria-label="ناوبری حساب">
    <Link href="/workspace">فضای کار</Link><Link href="/account/preferences">تنظیمات نمایش</Link>
    <Link href="/workspace/tools">کاتالوگ، واردسازی و تحلیل</Link>
    <Link href="/account/password">تغییر رمز</Link>{directory && <Link href="/admin/identity">کاربران و دسترسی‌ها</Link>}
    {metadata && <Link href="/admin/metadata">اطلاعات پایه و فرم‌ساز</Link>}
    <Link href="/">وضعیت زیرساخت</Link><LogoutButton csrf={csrfToken(context.token)} />
  </nav>;
}
