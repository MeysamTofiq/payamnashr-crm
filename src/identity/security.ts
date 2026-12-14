import { ApplicationError } from '../runtime/http';
import { csrfToken, equalToken } from './password';
import type { IdentityConfig } from './config';

export function readSessionCookie(header: string | null, name: string): string | null {
  const values = (header ?? '').split(';').map((entry) => entry.trim()).filter((entry) => entry.startsWith(`${name}=`));
  if (values.length !== 1) return null;
  const value = values[0]!.slice(name.length + 1);
  return /^[a-zA-Z0-9_-]{43}$/.test(value) ? value : null;
}
export function sessionCookie(token: string, config: IdentityConfig, clear = false) {
  return `${config.cookieName}=${clear ? '' : token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${clear ? 0 : config.sessionMinutes * 60}${config.secureCookies ? '; Secure' : ''}`;
}
export function assertMutation(request: Request, config: IdentityConfig, token?: string | null) {
  if (request.headers.get('origin') !== config.origin || request.headers.get('sec-fetch-site') === 'cross-site' ||
    request.headers.get('x-csrf-protection') !== '1')
    throw new ApplicationError('ORIGIN_FORBIDDEN', 403, 'مبدأ درخواست معتبر نیست');
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
    throw new ApplicationError('JSON_REQUIRED', 415, 'درخواست باید JSON باشد');
  if (token !== undefined && (!token || !equalToken(request.headers.get('x-csrf-token') ?? '', csrfToken(token))))
    throw new ApplicationError('CSRF_INVALID', 403, 'نشانه‌ی امنیتی درخواست معتبر نیست؛ صفحه را تازه کنید');
}
export async function readJson(request: Request, maximumBytes = 32768): Promise<unknown> {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || maximumBytes > 3 * 1024 * 1024) throw new Error('Invalid body size limit');
  const reader = request.body?.getReader();
  if (!reader) throw new ApplicationError('INVALID_JSON', 400, 'بدنه‌ی درخواست معتبر نیست');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > maximumBytes) { await reader.cancel(); throw new ApplicationError('BODY_TOO_LARGE', 413, 'حجم درخواست بیش از حد مجاز است'); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApplicationError('INVALID_JSON', 400, 'بدنه‌ی درخواست معتبر نیست'); }
}
