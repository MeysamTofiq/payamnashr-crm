import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { readJson } from '@/identity/security';
import { ArtifactService } from '@/files/artifacts';
import { LocalFileStorage } from '@/runtime/storage';
import { loadConfig } from '@/runtime/config';
export async function POST(request: Request) {
  return apiResponse(request, async (requestId) => {
    const { identity, context } = await authenticatedApi(request, true), config = loadConfig();
    return Response.json(await new ArtifactService(identity, new LocalFileStorage(config.STORAGE_ROOT, config.MAX_FILE_BYTES)).upload(context, await readJson(request, 2800000), requestId), { status: 201 });
  });
}
