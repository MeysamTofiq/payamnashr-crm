import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';
import { RecordService } from '@/records/service';
import { apiKey } from '@/metadata/schema';
import { z } from 'zod';

type Route = { params: Promise<{ module: string; id: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), { module, id } = await route.params;
    if (!apiKey.safeParse(module).success || new URL(request.url).search) invalidInput();
    return Response.json(await new RecordService(identity).get(context, module, id));
  });
}
export async function PATCH(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), { module, id } = await route.params;
    if (!apiKey.safeParse(module).success) invalidInput();
    return Response.json(await new RecordService(identity).update(context, module, id, await readJson(request), requestId));
  });
}
export async function DELETE(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), { module, id } = await route.params;
    if (!apiKey.safeParse(module).success) invalidInput();
    const params = new URL(request.url).searchParams;
    if (Array.from(params.keys()).some((key) => key !== 'version')) invalidInput();
    const version = z.coerce.number().int().positive().safeParse(params.get('version'));
    if (!version.success) invalidInput();
    await new RecordService(identity).remove(context, module, id, version.data, requestId);
    return new Response(null, { status: 204 });
  });
}
