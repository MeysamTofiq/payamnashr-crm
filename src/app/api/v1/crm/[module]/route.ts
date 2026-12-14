import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';
import { RecordService, listSchema } from '@/records/service';
import { apiKey } from '@/metadata/schema';

type Route = { params: Promise<{ module: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), moduleKey = (await route.params).module;
    if (!apiKey.safeParse(moduleKey).success) invalidInput();
    const params = new URL(request.url).searchParams;
    if (Array.from(params.keys()).some((key) => !['after', 'limit', 'q', 'filters'].includes(key))) invalidInput();
    let filters: unknown = [];
    try { if (params.has('filters')) filters = JSON.parse(params.get('filters')!); } catch { invalidInput(); }
    const query = listSchema.safeParse({ ...(params.get('after') ? { after: params.get('after') } : {}),
      ...(params.get('limit') ? { limit: Number(params.get('limit')) } : {}), ...(params.get('q') ? { search: params.get('q') } : {}), filters });
    if (!query.success) invalidInput();
    return Response.json(await new RecordService(identity).list(context, moduleKey, query.data));
  });
}
export async function POST(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), moduleKey = (await route.params).module;
    if (!apiKey.safeParse(moduleKey).success) invalidInput();
    return Response.json(await new RecordService(identity).create(context, moduleKey, await readJson(request), requestId), { status: 201 });
  });
}
