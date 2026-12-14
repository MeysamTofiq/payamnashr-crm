import { apiResponse } from '@/runtime/http';
import { authenticatedApi } from '@/server/identity';
import { ArtifactService } from '@/files/artifacts';
import { LocalFileStorage } from '@/runtime/storage';
import { loadConfig } from '@/runtime/config';
export async function GET(request: Request, route: { params: Promise<{ id: string }> }) {
  return apiResponse(request, async () => {
    const { identity, context } = await authenticatedApi(request), config = loadConfig();
    const { artifact, buffer } = await new ArtifactService(identity, new LocalFileStorage(config.STORAGE_ROOT, config.MAX_FILE_BYTES)).download(context, (await route.params).id);
    return new Response(new Uint8Array(buffer), { headers: { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(artifact.name)}`, 'x-content-type-options': 'nosniff' } });
  });
}
