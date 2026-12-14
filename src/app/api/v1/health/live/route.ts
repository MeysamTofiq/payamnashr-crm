import { apiResponse } from '@/runtime/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  return apiResponse(request, async () => Response.json({ status: 'alive' }));
}
