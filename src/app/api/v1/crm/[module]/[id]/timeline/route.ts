import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { RecordService } from '@/records/service';
import { recordTimeline } from '@/records/conversions';

export async function GET(request: Request, route: { params: Promise<{ module: string; id: string }> }) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), params = await route.params;
    return Response.json({ items: await recordTimeline(new RecordService(identity), context, params.module, params.id) });
  });
}
