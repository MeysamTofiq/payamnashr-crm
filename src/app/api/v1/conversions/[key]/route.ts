import { z } from 'zod';
import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';
import { RecordService } from '@/records/service';
import { convertRecord } from '@/records/conversions';

export async function POST(request: Request, route: { params: Promise<{ key: string }> }) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true);
    const input = z.object({ id: z.uuid(), version: z.number().int().positive(), existingTargets: z.record(z.string().max(64), z.uuid()).default({}) }).strict().safeParse(await readJson(request));
    if (!input.success) invalidInput();
    return Response.json(await convertRecord(new RecordService(identity), context, (await route.params).key, input.data.id, input.data.version, requestId, input.data.existingTargets));
  });
}
