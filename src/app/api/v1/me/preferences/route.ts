import { z } from 'zod';
import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { preferenceSchema } from '@/identity/preferences';
import { invalidInput } from '@/identity/service';

export async function GET(request: Request) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request);
    return Response.json(await identity.preferences(context));
  });
}
export async function PUT(request: Request) {
  return apiResponse(request, async (id) => {
    const { identity, context } = await authenticatedApi(request, true);
    const parsed = z.object({ version: z.number().int().nonnegative(), value: preferenceSchema }).strict().safeParse(await readJson(request));
    if (!parsed.success) invalidInput();
    return Response.json(await identity.savePreferences(context, parsed.data.value, parsed.data.version, id));
  });
}
