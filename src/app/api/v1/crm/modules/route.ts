import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { RecordService } from '@/records/service';
export async function GET(request: Request) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), records = new RecordService(identity);
    const items = [];
    for (const source of await records.modules(context)) items.push(await records.schema(context, source.key));
    return Response.json({ items });
  });
}
