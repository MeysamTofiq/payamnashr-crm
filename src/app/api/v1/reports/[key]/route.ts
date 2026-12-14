import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { ReportService } from '@/reports/service';
export async function GET(request: Request, route: { params: Promise<{ key: string }> }) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), service = new ReportService(identity), key = (await route.params).key;
    if (new URL(request.url).searchParams.get('format') === 'csv') return new Response(await service.export(context, key), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="report.csv"' } });
    return Response.json(await service.run(context, key));
  });
}
