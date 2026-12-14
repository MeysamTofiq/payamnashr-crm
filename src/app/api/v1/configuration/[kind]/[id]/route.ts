import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { MetadataService, missing } from '@/metadata/service';

type Route = { params: Promise<{ kind: string; id: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), { kind, id } = await route.params;
    const service = new MetadataService(identity), result = await service.get(context, id);
    if (result.kind !== kind) missing();
    return Response.json({ definition: result, history: await service.history(context, id) });
  });
}
export async function PATCH(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), { kind, id } = await route.params;
    const service = new MetadataService(identity), previous = await service.get(context, id);
    if (previous.kind !== kind) missing();
    return Response.json(await service.save(context, await readJson(request), requestId, id));
  });
}
