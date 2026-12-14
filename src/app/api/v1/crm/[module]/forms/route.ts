import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { RecordService } from '@/records/service';
import { apiKey } from '@/metadata/schema';
import { invalidInput } from '@/identity/service';
type Route = { params: Promise<{ module: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), moduleKey = (await route.params).module;
    if (new URL(request.url).search || !apiKey.safeParse(moduleKey).success) invalidInput();
    return Response.json({ items: await new RecordService(identity).publishedForms(context, moduleKey) });
  });
}
