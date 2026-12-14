import { apiResponse } from '@/runtime/http';
import { readiness } from '@/runtime/health';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  return apiResponse(request, async () => {
    const result = await readiness();
    return Response.json(result, { status: result.status === 'ready' ? 200 : 503 });
  });
}
