import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { MetadataService } from '@/metadata/service';
import { definitionSchema, type DefinitionKind } from '@/metadata/schema';
import { invalidInput } from '@/identity/service';

type Route = { params: Promise<{ kind: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const kind = (await route.params).kind;
    const { identity, context } = await authenticatedApi(request);
    if (!definitionSchema.options.some((schema) => schema.shape.kind.value === kind)) invalidInput();
    return Response.json({ items: await new MetadataService(identity).list(context, kind as DefinitionKind) });
  });
}
export async function POST(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true);
    const input = await readJson(request);
    if (!input || typeof input !== 'object' || !('payload' in input) || !input.payload || typeof input.payload !== 'object' ||
      !('kind' in input.payload) || input.payload.kind !== (await route.params).kind) invalidInput();
    const result = await new MetadataService(identity).save(context, input, requestId);
    return Response.json(result, { status: 201 });
  });
}
