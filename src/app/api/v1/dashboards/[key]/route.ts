import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { ReportService } from '@/reports/service';
export async function GET(request: Request, route: { params: Promise<{ key: string }> }) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request);
    return Response.json(await new ReportService(identity).dashboard(context, (await route.params).key));
  });
}
