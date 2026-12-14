import { z } from 'zod';
import { apiResponse, ApplicationError } from '@/runtime/http';
import { identityService, authenticatedApi } from '@/server/identity';
import { loadIdentityConfig } from '@/identity/config';
import { assertMutation, readJson, readSessionCookie, sessionCookie } from '@/identity/security';
import { csrfToken } from '@/identity/password';
import { invalidInput } from '@/identity/service';
import { publicUser } from '@/identity/types';

export const dynamic = 'force-dynamic';
type RouteContext = { params: Promise<{ action: string }> };
const loginSchema = z.object({ username: z.string().max(128), password: z.string().max(512) }).strict();
export async function GET(request: Request, route: RouteContext) {
  return apiResponse(request, async () => {
    const { action } = await route.params;
    if (action === 'status') {
      const installation = await (await identityService()).installation();
      return Response.json({ initialized: Boolean(installation), bootstrapRequired: !installation?.completedAt });
    }
    if (action !== 'session') throw new ApplicationError('NOT_FOUND', 404, 'مسیر پیدا نشد');
    const { identity, context } = await authenticatedApi(request, false, true);
    return Response.json({ user: publicUser(context.user), csrfToken: csrfToken(context.token), preferences: await identity.preferences(context) });
  });
}
export async function POST(request: Request, route: RouteContext) {
  return apiResponse(request, async (requestId) => {
    const { action } = await route.params;
    const config = loadIdentityConfig();
    assertMutation(request, config);
    if (action === 'login' || action === 'bootstrap') {
      const identity = await identityService();
      const input = await readJson(request);
      if (action === 'bootstrap') {
        await identity.budget('bootstrap', 'installation', 10, 10 * 60000);
        await identity.completeBootstrap(input, requestId);
      }
      const parsed = loginSchema.safeParse(action === 'bootstrap' && typeof input === 'object' && input !== null ?
        { username: (input as Record<string, unknown>).username, password: (input as Record<string, unknown>).password } : input);
      if (!parsed.success) invalidInput();
      const result = await identity.login(parsed.data.username, parsed.data.password, requestId);
      return Response.json({ user: result.user }, { status: action === 'bootstrap' ? 201 : 200,
        headers: { 'set-cookie': sessionCookie(result.token, config) } });
    }
    if (action === 'logout') {
      const token = readSessionCookie(request.headers.get('cookie'), config.cookieName);
      if (token) { assertMutation(request, config, token); await (await identityService()).logout(token, requestId); }
      return new Response(null, { status: 204, headers: { 'set-cookie': sessionCookie('', config, true) } });
    }
    if (action === 'password') {
      const { identity, context } = await authenticatedApi(request, true, true);
      const parsed = z.object({ currentPassword: z.string().max(512), password: z.string().max(512) }).strict().safeParse(await readJson(request));
      if (!parsed.success) invalidInput();
      await identity.changePassword(context, parsed.data.currentPassword, parsed.data.password, requestId);
      return Response.json({ ok: true }, { headers: { 'set-cookie': sessionCookie('', config, true) } });
    }
    throw new ApplicationError('NOT_FOUND', 404, 'مسیر پیدا نشد');
  });
}
