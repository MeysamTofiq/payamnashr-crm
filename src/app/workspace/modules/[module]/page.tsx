import { notFound } from 'next/navigation';
import { requireIdentityPage, identityService } from '@/server/identity';
import { csrfToken } from '@/identity/password';
import { RecordService } from '@/records/service';
import { IdentityNavigation } from '../../../components/identity-navigation';
import { CrmWorkspace } from '../../../components/crm-workspace';
import { ApplicationError } from '@/runtime/http';
import { listSchema } from '@/records/service';
import { z } from 'zod';
import { availableConversions } from '@/records/conversions';

export const metadata = { title: 'ماژول CRM' };
type Page = { params: Promise<{ module: string }>; searchParams: Promise<{ filters?: string; record?: string }> };
export default async function ModulePage({ params, searchParams }: Page) {
  const context = await requireIdentityPage(), service = new RecordService(await identityService()), { module: key } = await params;
  const search = await searchParams;
  let query: ReturnType<typeof listSchema.parse>;
  try { query = listSchema.parse({ filters: search.filters ? JSON.parse(search.filters) : [] }); } catch { notFound(); }
  const result = await (async () => {
    try { return { schema: await service.schema(context, key), records: await service.list(context, key, query), forms: await service.publishedForms(context, key), record: search.record && z.uuid().safeParse(search.record).success ? await service.get(context, key, search.record) : null }; }
    catch (error) { if (error instanceof ApplicationError && [403, 404].includes(error.status)) notFound(); throw error; }
  })();
  const { schema, records, forms, record } = result;
  return <main id="main" className="identity-page"><IdentityNavigation context={context} /><h1>{schema.definition.label}</h1>
      <p className="intro">فهرست و فرم پویا از metadata منتشرشده ساخته می‌شوند. هر پرس‌وجو و تغییر سمت سرور با tenant و مجوز جاری کنترل می‌شود.</p>
      <CrmWorkspace module={schema.definition} schemaVersion={schema.version} initialRecords={JSON.parse(JSON.stringify(records))}
        releases={JSON.parse(JSON.stringify(forms))} conversions={await availableConversions(service, context, key)} initialRecord={record ? JSON.parse(JSON.stringify(record)) : null} filters={query.filters} csrf={csrfToken(context.token)} />
    </main>;
}
