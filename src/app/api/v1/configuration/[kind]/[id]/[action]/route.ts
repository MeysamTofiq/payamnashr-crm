import { z } from 'zod';
import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';
import { MetadataService, missing } from '@/metadata/service';
import { previewForm } from '@/forms/preview';

type Route = { params: Promise<{ kind: string; id: string; action: string }> };
export async function POST(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), { kind, id, action } = await route.params;
    const service = new MetadataService(identity), previous = await service.get(context, id);
    if (previous.kind !== kind) missing();
    if (action === 'validate') return Response.json(await service.validate(context, id));
    if (action === 'preview' && kind === 'form') return Response.json(await previewForm(service, context, id, await readJson(request)));
    const input = z.object({ version: z.number().int().positive(), rollbackVersion: z.number().int().positive().optional() }).strict().safeParse(await readJson(request));
    if (!input.success || !['publish', 'rollback'].includes(action) || (action === 'rollback' && !input.data.rollbackVersion)) invalidInput();
    if (action === 'publish' && input.data.rollbackVersion !== undefined) invalidInput();
    return Response.json(await service.publish(context, id, input.data.version, requestId, input.data.rollbackVersion));
  });
}
