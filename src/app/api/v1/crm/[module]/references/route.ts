import { apiResponse, ApplicationError } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { RecordService } from '@/records/service';
import { permissionFilter } from '@/identity/permissions';
import { invalidInput } from '@/identity/service';
import type { RecordEnvelope } from '@/identity/permissions';

export async function GET(request: Request, route: { params: Promise<{ module: string }> }) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), records = new RecordService(identity), moduleKey = (await route.params).module;
    const params = new URL(request.url).searchParams, field = (await records.schema(context, moduleKey)).definition.fields.find((field) => field.apiKey === params.get('field'));
    if (!field) invalidInput();
    if (field.type === 'relation') {
      const source = await records.schema(context, field.targetModule!);
      const result = await records.list(context, field.targetModule!, { search: params.get('q') ?? '', limit: 30 });
      return Response.json({ items: result.items.map((item) => ({ id: item.id, label: String(item.values[source.definition.titleField] ?? item.id) })) });
    }
    const collection = ({ person: 'identity_users', team: 'identity_teams', queue: 'identity_queues' } as Record<string, string>)[field.type];
    if (!collection) invalidInput();
    const resource = `identity.${field.type === 'person' ? 'users' : field.type === 'team' ? 'teams' : 'queues'}`;
    const filter = permissionFilter(context.principal, resource, 'read');
    const result = await identity.db.collection<RecordEnvelope & { name?: string; displayName?: string; active: boolean }>(collection).find({ ...filter, active: true }, { projection: { _id: 1, name: 1, displayName: 1 } }).limit(30).toArray();
    if (!result.length) throw new ApplicationError('FORBIDDEN', 403, 'مرجعی در محدوده مجاز پیدا نشد');
    return Response.json({ items: result.map((item) => ({ id: item._id, label: item.displayName ?? item.name ?? item._id })) });
  });
}
