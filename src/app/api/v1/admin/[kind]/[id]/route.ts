import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { IdentityDirectory, directoryKind } from '@/identity/directory';
import { readJson } from '@/identity/security';

export async function PATCH(request: Request, route: { params: Promise<{ kind: string; id: string }> }) {
  return apiResponse(request, async (requestId) => {
    const { kind, id } = await route.params;
    const { identity, context } = await authenticatedApi(request, true);
    return Response.json(await new IdentityDirectory(identity).update(context, directoryKind(kind), id, await readJson(request), requestId));
  });
}
