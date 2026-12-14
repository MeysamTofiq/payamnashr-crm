'use client';

export async function identityRequest<T>(path: string, method: string, body?: unknown, csrf?: string): Promise<T> {
  const response = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store',
    headers: { 'content-type': 'application/json', 'x-csrf-protection': '1', ...(csrf ? { 'x-csrf-token': csrf } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const result: unknown = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const title = typeof result === 'object' && result !== null && 'title' in result ? String(result.title) : 'عملیات انجام نشد';
    throw new Error(title);
  }
  return result as T;
}
