import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';
import { RecordService } from '@/records/service';
import { CalendarService, calendarPageQuery } from '@/records/calendar';

type Route = { params: Promise<{ module: string; id: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), { module, id } = await route.params;
    return Response.json(await new CalendarService(new RecordService(identity)).list(context, module, id, calendarPageQuery(request)));
  });
}
export async function POST(request: Request, route: Route) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), { module, id } = await route.params;
    if (new URL(request.url).search) invalidInput();
    return Response.json(await new CalendarService(new RecordService(identity)).create(context, module, id, await readJson(request), requestId), { status: 201 });
  });
}
