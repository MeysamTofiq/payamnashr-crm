import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { IdentityDirectory, directoryKind } from '@/identity/directory';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';

type RouteContext = { params: Promise<{ kind: string }> };
export async function GET(request: Request, route: RouteContext) {
  return apiResponse(request, async () => {
    const kind = directoryKind((await route.params).kind);
    const { identity, context } = await authenticatedApi(request);
    const query = new URL(request.url).searchParams;
    if (Array.from(query.keys()).some((key) => key !== 'after')) invalidInput();
    return Response.json(await new IdentityDirectory(identity).list(context, kind, query.get('after') ?? undefined));
  });
}
export async function POST(request: Request, route: RouteContext) {
  return apiResponse(request, async (id) => {
    const kind = directoryKind((await route.params).kind);
    const { identity, context } = await authenticatedApi(request, true);
    return Response.json(await new IdentityDirectory(identity).create(context, kind, await readJson(request), id), { status: 201 });
  });
}
