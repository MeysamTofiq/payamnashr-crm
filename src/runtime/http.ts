import { randomUUID } from 'node:crypto';
import { logger } from './logging';

export class ApplicationError extends Error {
  constructor(public readonly code: string, public readonly status: number, message: string) { super(message); }
}

export function requestId(value?: string | null): string {
  return value && /^[a-zA-Z0-9_-]{8,80}$/.test(value) ? value : randomUUID();
}

export async function apiResponse(request: Request, action: (id: string) => Promise<Response>): Promise<Response> {
  const id = requestId(request.headers.get('x-request-id'));
  try {
    const response = await action(id);
    response.headers.set('x-request-id', id);
    response.headers.set('cache-control', 'no-store');
    return response;
  } catch (error) {
    const known = error instanceof ApplicationError;
    const status = known ? error.status : 500;
    const code = known ? error.code : 'INTERNAL_ERROR';
    // Do not serialize raw driver errors: they may contain credentials or query values.
    logger().error({ requestId: id, code, status }, 'API request failed');
    return Response.json({ type: 'about:blank', title: known ? error.message : 'خطای داخلی سامانه',
      status, code, requestId: id }, { status, headers: { 'content-type': 'application/problem+json',
        'x-request-id': id, 'cache-control': 'no-store' } });
  }
}
