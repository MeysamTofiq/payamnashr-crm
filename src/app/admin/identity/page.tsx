import { notFound } from 'next/navigation';
import { requireIdentityPage, identityService } from '@/server/identity';
import { IdentityDirectory, directoryKinds } from '@/identity/directory';
import { hasTenantPermission } from '@/identity/permissions';
import { csrfToken } from '@/identity/password';
import { IdentityNavigation } from '../../components/identity-navigation';
import { IdentityAdmin, type DirectoryItem } from '../../components/identity-admin';

export const metadata = { title: 'کاربران و دسترسی‌ها' };
export default async function IdentityAdminPage() {
  const context = await requireIdentityPage();
  const kinds = directoryKinds.filter((kind) => hasTenantPermission(context.principal, `identity.${kind}`, 'read'));
  const first = kinds[0]; if (!first) notFound();
  const directory = new IdentityDirectory(await identityService());
  const initial = await directory.list(context, first);
  const references: { users: DirectoryItem[]; roles: DirectoryItem[]; teams: DirectoryItem[] } = { users: [], roles: [], teams: [] };
  for (const kind of ['users', 'roles', 'teams'] as const) {
    if (kinds.includes(kind)) references[kind] = JSON.parse(JSON.stringify((await directory.list(context, kind)).items)) as DirectoryItem[];
  }
  return <main id="main" className="identity-page"><IdentityNavigation context={context} /><h1>کاربران و دسترسی‌ها</h1>
    <p className="intro">قواعد به سازمان جاری محدودند. تغییرهای مدیریتی با کنترل نسخه و ثبت تاریخچه انجام می‌شوند.</p>
    <IdentityAdmin kinds={kinds} initial={JSON.parse(JSON.stringify(initial))} references={references} csrf={csrfToken(context.token)}
      canManage={hasTenantPermission(context.principal, 'identity.manage', 'configure')} actorId={context.user._id} />
  </main>;
}
