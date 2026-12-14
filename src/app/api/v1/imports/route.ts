import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { ImportService } from '@/imports/service';
export async function POST(request: Request) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true);
    return Response.json(await new ImportService(identity).upload(context, await readJson(request, 2800000), requestId), { status: 202 });
  });
}
