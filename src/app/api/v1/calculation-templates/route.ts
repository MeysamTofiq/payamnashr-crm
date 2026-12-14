import { z } from 'zod';
import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { invalidInput } from '@/identity/service';
import { uploadCalculationTemplate } from '@/forms/templates';
export async function GET(request: Request) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), rows = await identity.db.collection('calculation_templates')
      .find({ tenantId: context.user.tenantId, ownerId: context.user._id }, { projection: { file: 0, workbook: 0 } }).sort({ createdAt: -1 }).limit(100).toArray();
    return Response.json({ items: rows.map((row) => ({ id: row._id, checksum: row.checksum, createdAt: row.createdAt })) });
  });
}
export async function POST(request: Request) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true);
    const input = z.object({ base64: z.string().max(700000).regex(/^[A-Za-z0-9+/]*={0,2}$/) }).strict().safeParse(await readJson(request, 720000));
    if (!input.success) invalidInput();
    return Response.json(await uploadCalculationTemplate(identity, context, Buffer.from(input.data.base64, 'base64'), requestId), { status: 201 });
  });
}
