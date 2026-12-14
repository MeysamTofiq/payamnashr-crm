import { requireIdentityPage, identityService } from '@/server/identity';
import { csrfToken } from '@/identity/password';
import { MetadataService } from '@/metadata/service';
import { IdentityNavigation } from '../../components/identity-navigation';
import { MetadataEditor } from '../../components/metadata-editor';

export const metadata = { title: 'اطلاعات پایه و فیلدها' };
export default async function MetadataPage() {
  const context = await requireIdentityPage(), service = new MetadataService(await identityService());
  const items = (await Promise.all((['module', 'registry', 'form', 'conversion', 'catalog', 'importProfile', 'report', 'dashboard'] as const).map((kind) => service.list(context, kind)))).flat();
  return <main id="main" className="identity-page"><IdentityNavigation context={context} /><h1>اطلاعات پایه و فیلدها</h1>
    <p className="intro">تعریف‌ها ابتدا پیش‌نویس‌اند. انتشار یک snapshot تازه می‌سازد؛ کلیدهای پایدار و داده‌های قبلی حفظ می‌شوند.</p>
    <MetadataEditor initial={JSON.parse(JSON.stringify(items))} csrf={csrfToken(context.token)} teamIds={context.principal.teamIds} /></main>;
}
