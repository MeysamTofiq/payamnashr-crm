import { existsSync } from 'node:fs';
import { loadConfig } from '../src/runtime/config';
import { MongoConnection } from '../src/runtime/database';
import { MongoJobQueue } from '../src/runtime/queue';
import { runWorker, type JobHandler } from '../src/runtime/worker';
import { logger } from '../src/runtime/logging';
import { IdentityService } from '../src/identity/service';
import { loadIdentityConfig } from '../src/identity/config';
import { ImportService } from '../src/imports/service';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const config = loadConfig();
const controller = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => controller.abort());
const connection = new MongoConnection(config);
const handlers = new Map<string, JobHandler>([['runtime.check', async (_job, signal) => {
  signal.throwIfAborted();
  await (await connection.db()).command({ ping: 1 });
}], ['imports.execute', async (job, signal) => {
  if (typeof job.payload.runId !== 'string') throw new Error('Invalid import job');
  const identity = new IdentityService(await connection.client(), config.MONGODB_DATABASE, loadIdentityConfig());
  await new ImportService(identity).execute(job.tenantId, job.payload.runId, signal);
}]]);
try {
  const queue = new MongoJobQueue(await connection.db(), new Set(handlers.keys()));
  await queue.ensureIndexes();
  logger().info({ registeredTypes: [...handlers.keys()] }, 'Worker started');
  await runWorker(queue, handlers, { leaseMs: config.JOB_LEASE_MS, pollMs: config.WORKER_POLL_MS, signal: controller.signal });
} finally { await connection.close(); }
