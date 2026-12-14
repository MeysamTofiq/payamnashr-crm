import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { RecordService } from '@/records/service';
import { NoteService, notePageQuery } from '@/records/notes';

type Route = { params: Promise<{ module: string; id: string; noteId: string }> };
export async function GET(request: Request, route: Route) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), { module, id, noteId } = await route.params;
    return Response.json(await new NoteService(new RecordService(identity)).history(context, module, id, noteId, notePageQuery(request)));
  });
}
