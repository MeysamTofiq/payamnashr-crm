import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';
import { RecordService } from '@/records/service';
import { CalendarService } from '@/records/calendar';

type Route = { params: Promise<{ module: string; id: string; activityId: string }> };
export async function PATCH(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), { module, id, activityId } = await route.params;
    if (new URL(request.url).search) invalidInput();
    return Response.json(await new CalendarService(new RecordService(identity)).change(context, module, id, activityId, await readJson(request), requestId));
  });
}
