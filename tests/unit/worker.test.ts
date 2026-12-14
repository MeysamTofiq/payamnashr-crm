import test from 'node:test';
import assert from 'node:assert/strict';
import { workOnce, type JobHandler } from '../../src/runtime/worker';
import type { Lease, MongoJobQueue } from '../../src/runtime/queue';

const lease: Lease = {
  _id: 'test-job', tenantId: 'test', idempotencyKey: 'test', fingerprint: 'fixture', type: 'test.run',
  payload: {}, state: 'running', attempts: 1, maxAttempts: 3,
  availableAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
  leaseOwner: 'test-worker', leaseUntil: new Date(Date.now() + 10000),
};

function queue(overrides: Partial<Pick<MongoJobQueue, 'claim' | 'heartbeat' | 'complete' | 'fail'>> = {}) {
  return { claim: async () => lease, heartbeat: async () => true,
    complete: async () => true, fail: async () => true, ...overrides };
}

test('worker does not invoke a handler when shutdown races with claim', async () => {
  const controller = new AbortController();
  let called = false;
  let failed = false;
  await workOnce(queue({ claim: async () => { controller.abort(); return lease; },
    fail: async () => { failed = true; return true; } }),
  new Map([['test.run', async () => { called = true; }]]), 1000, controller.signal);
  assert.equal(called, false);
  assert.equal(failed, true);
});

test('worker drains an in-flight heartbeat before acknowledging a job', { timeout: 5000 }, async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<boolean>();
  const handled = Promise.withResolvers<void>();
  let completed = false;
  const handlers = new Map<string, JobHandler>([['test.run', async () => { await handled.promise; }]]);
  const work = workOnce(queue({ heartbeat: async () => { entered.resolve(); return release.promise; },
    complete: async () => { completed = true; return true; } }), handlers, 1000, new AbortController().signal);
  await entered.promise;
  handled.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(completed, false);
  release.resolve(true);
  await work;
  assert.equal(completed, true);
});

test('worker refuses acknowledgement after heartbeat loses ownership', { timeout: 5000 }, async () => {
  const entered = Promise.withResolvers<void>();
  let completed = false;
  let aborted = false;
  const work = workOnce(queue({ heartbeat: async () => { entered.resolve(); return false; },
    complete: async () => { completed = true; return true; } }),
  new Map<string, JobHandler>([['test.run', async (_job, signal) => {
    await entered.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    aborted = signal.aborted;
  }]]), 1000, new AbortController().signal);
  await work;
  assert.equal(aborted, true);
  assert.equal(completed, false);
});
