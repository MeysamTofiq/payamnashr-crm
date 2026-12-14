import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { ApplicationError } from '../runtime/http';

const parameters = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummyHash = `scrypt$32768$8$3$${'00'.repeat(16)}$${'00'.repeat(64)}`;
function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 64, parameters, (error, key) => error ? reject(error) : resolve(key)));
}
export function validatePassword(password: string) {
  if (Array.from(password).length < 12 || Array.from(password).length > 128 || Buffer.byteLength(password) > 512)
    throw new ApplicationError('INVALID_PASSWORD', 400, 'رمز باید بین ۱۲ تا ۱۲۸ نویسه باشد');
}
export async function hashPassword(password: string): Promise<string> {
  validatePassword(password);
  const salt = randomBytes(16);
  return `scrypt$32768$8$3$${salt.toString('hex')}$${(await derive(password, salt)).toString('hex')}`;
}
export async function verifyPassword(password: string, encoded?: string): Promise<boolean> {
  if (Buffer.byteLength(password) > 512) return false;
  const candidate = encoded ?? dummyHash;
  const match = /^scrypt\$32768\$8\$3\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(candidate);
  if (!match) { await derive(password, Buffer.alloc(16)); return false; }
  const actual = await derive(password, Buffer.from(match[1]!, 'hex'));
  return timingSafeEqual(actual, Buffer.from(match[2]!, 'hex')) && encoded !== undefined;
}
export function newToken() { return randomBytes(32).toString('base64url'); }
export function tokenHash(value: string) { return createHash('sha256').update(value).digest('hex'); }
export function csrfToken(sessionToken: string) { return createHash('sha256').update(`csrf-v1\0${sessionToken}`).digest('base64url'); }
export function equalToken(one: string, two: string) {
  return /^[a-zA-Z0-9_-]{43}$/.test(one) && /^[a-zA-Z0-9_-]{43}$/.test(two) && timingSafeEqual(Buffer.from(one), Buffer.from(two));
}
