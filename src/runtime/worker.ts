import { setTimeout as delay } from 'node:timers/promises';
import { MongoJobQueue, type Lease } from './queue';
import { logger } from './logging';

export type JobHandler = (job: Lease, signal: AbortSignal) => Promise<void>;

export async function workOnce(queue: Pick<MongoJobQueue, 'claim' | 'heartbeat' | 'complete' | 'fail'>, handlers: ReadonlyMap<string, JobHandler>,
  leaseMs: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  const lease = await queue.claim(leaseMs);
  if (!lease) return false;
  const controller = new AbortController();
  const interrupted = () => controller.abort(signal.reason);
  signal.addEventListener('abort', interrupted, { once: true });
  if (signal.aborted) interrupted();
  let heartbeatInFlight: Promise<void> | undefined;
  const heartbeat = setInterval(() => {
    if (heartbeatInFlight) return;
    heartbeatInFlight = (async () => {
      try { if (!await queue.heartbeat(lease, leaseMs)) controller.abort(new Error('Lease lost')); }
      catch { controller.abort(new Error('Heartbeat failed')); }
      finally { heartbeatInFlight = undefined; }
    })();
  }, Math.max(250, Math.floor(leaseMs / 3)));
  async function stopHeartbeat() {
    clearInterval(heartbeat);
    await heartbeatInFlight;
  }
  try {
    controller.signal.throwIfAborted();
    const handler = handlers.get(lease.type);
    if (!handler) throw new Error('Missing registered handler');
    await handler(lease, controller.signal);
    await stopHeartbeat();
    controller.signal.throwIfAborted();
    if (!await queue.complete(lease)) throw new Error('Lease lost before acknowledgement');
    logger().info({ jobId: lease._id, type: lease.type, attempt: lease.attempts }, 'Job completed');
  } catch {
    await stopHeartbeat();
    await queue.fail(lease);
    logger().warn({ jobId: lease._id, type: lease.type, attempt: lease.attempts }, 'Job failed or lease lost');
  } finally {
    await stopHeartbeat();
    signal.removeEventListener('abort', interrupted);
  }
  return true;
}

export async function runWorker(queue: MongoJobQueue, handlers: ReadonlyMap<string, JobHandler>,
  options: { leaseMs: number; pollMs: number; signal: AbortSignal }): Promise<void> {
  while (!options.signal.aborted) {
    try {
      if (await workOnce(queue, handlers, options.leaseMs, options.signal)) continue;
    } catch { logger().error({ code: 'WORKER_STORAGE_UNAVAILABLE' }, 'Worker could not reach the queue'); }
    try { await delay(options.pollMs, undefined, { signal: options.signal }); }
    catch { if (!options.signal.aborted) throw new Error('Worker polling failed'); }
  }
}
