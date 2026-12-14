import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { CatalogService } from '@/catalog/service';

type Route = { params: Promise<{ key: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), service = new CatalogService(identity), key = (await route.params).key;
    const query = new URL(request.url).searchParams;
    const input = Object.fromEntries(query);
    return Response.json({ ...await service.definition(context, key), ...await service.list(context, key, input) });
  });
}
export async function POST(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true);
    return Response.json(await new CatalogService(identity).create(context, (await route.params).key, await readJson(request), requestId), { status: 201 });
  });
}
