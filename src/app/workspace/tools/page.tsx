import { requireIdentityPage, identityService } from '@/server/identity';
import { MetadataService, type DefinitionHead } from '@/metadata/service';
import { RecordService } from '@/records/service';
import { csrfToken } from '@/identity/password';
import { IdentityNavigation } from '../../components/identity-navigation';
import { BusinessWorkspace } from '../../components/business-workspace';
import { ApplicationError } from '@/runtime/http';
export const metadata = { title: 'کاتالوگ، واردسازی و تحلیل' };
export default async function ToolsPage() {
  const context = await requireIdentityPage(), identity = await identityService(), metadata = new MetadataService(identity), records = new RecordService(identity);
  const heads = await identity.db.collection<DefinitionHead>('metadata_definitions').find({ tenantId: context.principal.tenantId, kind: { $in: ['catalog', 'importProfile', 'report', 'dashboard'] }, publishedVersion: { $ne: null } }).limit(200).toArray();
  const links = [];
  for (const head of heads) {
    const release = await metadata.published(context.principal.tenantId, head.kind, head.key);
    if (!metadata.inScope(context, release)) continue;
    try {
      if ('moduleKey' in release.payload) await records.schema(context, release.payload.moduleKey);
      links.push({ kind: head.kind, key: head.key, label: release.payload.label });
    } catch (error) { if (!(error instanceof ApplicationError && error.status === 403)) throw error; }
  }
  return <main id="main" className="identity-page"><IdentityNavigation context={context} /><h1>کاتالوگ، واردسازی و تحلیل</h1><BusinessWorkspace links={links} csrf={csrfToken(context.token)} /></main>;
}
