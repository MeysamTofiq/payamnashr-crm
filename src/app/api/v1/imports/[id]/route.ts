import { z } from 'zod';
import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';
import { ImportService } from '@/imports/service';
type Route = { params: Promise<{ id: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request);
    return Response.json(await new ImportService(identity).status(context, (await route.params).id));
  });
}
export async function POST(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), service = new ImportService(identity), id = (await route.params).id;
    const input = z.object({ action: z.enum(['start', 'resume']), version: z.number().int().positive().optional(), acceptInvalidRows: z.boolean().default(false) }).strict().safeParse(await readJson(request));
    if (!input.success || input.data.action === 'start' && !input.data.version) invalidInput();
    return Response.json(input.data.action === 'resume' ? await service.resume(context, id) : await service.start(context, id, input.data.version!, input.data.acceptInvalidRows, requestId));
  });
}
