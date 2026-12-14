import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { databaseConnection } from '@/runtime/database';
import { loadConfig } from '@/runtime/config';
import { ApplicationError } from '@/runtime/http';
import { loadIdentityConfig } from '@/identity/config';
import { IdentityService } from '@/identity/service';
import { readSessionCookie, assertMutation } from '@/identity/security';

export async function identityService() {
  return new IdentityService(await databaseConnection().client(), loadConfig().MONGODB_DATABASE, loadIdentityConfig());
}
export const currentIdentity = cache(async () => {
  const config = loadIdentityConfig();
  const values = (await cookies()).getAll(config.cookieName);
  if (values.length !== 1) return null;
  return (await identityService()).authenticate(values[0]?.value ?? null);
});
export async function requireIdentityPage(allowPasswordChange = false) {
  const context = await currentIdentity();
  if (!context) redirect('/login');
  if (context.user.mustChangePassword && !allowPasswordChange) redirect('/account/password');
  return context;
}
export async function authenticatedApi(request: Request, mutation = false, allowPasswordChange = false) {
  const config = loadIdentityConfig();
  const token = readSessionCookie(request.headers.get('cookie'), config.cookieName);
  if (mutation) assertMutation(request, config, token);
  const identity = await identityService();
  const context = await identity.authenticate(token);
  if (!context) throw new ApplicationError('UNAUTHORIZED', 401, 'برای ادامه وارد حساب شوید');
  if (context.user.mustChangePassword && !allowPasswordChange)
    throw new ApplicationError('PASSWORD_CHANGE_REQUIRED', 403, 'ابتدا رمز اولیه‌ی حساب را تغییر دهید');
  return { identity, context };
}
