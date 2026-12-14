import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { CatalogService } from '@/catalog/service';

export async function GET(request: Request, route: { params: Promise<{ key: string }> }) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request);
    return Response.json(await new CatalogService(identity).movePreview(context, (await route.params).key, new URL(request.url).searchParams.get('categoryKey') ?? ''));
  });
}
