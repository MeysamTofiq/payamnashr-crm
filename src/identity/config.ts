import { loadConfig } from '../runtime/config';

export interface IdentityConfig { origin: string; secureCookies: boolean; cookieName: string; sessionMinutes: number; idleMinutes: number }
export function loadIdentityConfig(environment: Readonly<Record<string, string | undefined>> = process.env): IdentityConfig {
  const runtime = loadConfig(environment);
  const origin = new URL(environment.AUTH_ORIGIN ?? `http://127.0.0.1:${runtime.PORT}`);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/')
    throw new Error('AUTH_ORIGIN must be an origin without a path or credentials');
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname);
  if (origin.protocol !== 'https:' && !loopback) throw new Error('Authentication requires HTTPS outside loopback');
  const duration = (name: string, fallback: number, maximum: number) => {
    const value = environment[name] ?? String(fallback);
    if (!/^\d+$/.test(value) || Number(value) < 5 || Number(value) > maximum) throw new Error(`Invalid ${name}`);
    return Number(value);
  };
  const secureCookies = origin.protocol === 'https:';
  return { origin: origin.origin, secureCookies, cookieName: secureCookies ? '__Host-pn_session' : 'pn_session',
    sessionMinutes: duration('AUTH_SESSION_MINUTES', 480, 1440), idleMinutes: duration('AUTH_IDLE_MINUTES', 30, 1440) };
}
