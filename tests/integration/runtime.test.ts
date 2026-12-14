import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { withTestMongo } from '../helpers/mongo-host.mjs';
import { MongoConnection } from '../../src/runtime/database';
import { loadConfig } from '../../src/runtime/config';
import { seedInstallation, readBrand } from '../../src/runtime/settings';
import { MongoJobQueue } from '../../src/runtime/queue';
import { workOnce } from '../../src/runtime/worker';

test('P03 runtime integration on an isolated replica set', { timeout: 90000 }, async (context) => {
  await withTestMongo(async (client) => {
    const dbName = `crm_p03_${randomUUID().replaceAll('-', '')}`;
    const db = client.db(dbName);
    try {
      await context.test('local launcher refuses to reconfigure another MongoDB instance', async () => {
        const before = await db.admin().command({ hello: 1 });
        const port = client.options.hosts[0]?.port;
        assert.ok(port);
        await assert.rejects(promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/local-mongo.ts', 'start'], {
          cwd: fileURLToPath(new URL('../../', import.meta.url)),
          env: { ...process.env, LOCAL_MONGODB_PORT: String(port) },
          windowsHide: true, timeout: 10000,
        }), /another service|another data directory/);
        assert.equal((await db.admin().command({ hello: 1 })).setName, before.setName);
      });

      await context.test('connection caches concurrent clients and can close/reopen', async () => {
        const uri = client.options.srvHost ? '' : `mongodb://${client.options.hosts[0]?.toString()}/?directConnection=true`;
        assert.ok(uri);
        const connection = new MongoConnection(loadConfig({ MONGODB_URI: uri, MONGODB_DATABASE: dbName }));
        try {
          const [one, two] = await Promise.all([connection.client(), connection.client()]);
          assert.equal(one, two);
          await connection.close();
          assert.notEqual(await connection.client(), one);
        } finally { await connection.close(); }
      });

      await context.test('installation seed is idempotent and does not reset branding', async () => {
        await seedInstallation(db, 'برند نخست');
        await seedInstallation(db, 'برند دیگر');
        assert.equal(await readBrand(db, 'fallback'), 'برند نخست');
      });

      await context.test('concurrent enqueue deduplicates; payload conflicts are rejected', async () => {
        const queue = new MongoJobQueue(db, new Set(['test.run'])); await queue.ensureIndexes();
        const input = { tenantId: 'a', idempotencyKey: 'dedup', type: 'test.run', payload: { a: 1, b: 2 } };
        const jobs = await Promise.all(Array.from({ length: 8 }, () => queue.enqueue(input)));
        assert.equal(new Set(jobs.map((job) => job._id)).size, 1);
        assert.equal((await queue.enqueue({ ...input, payload: { b: 2, a: 1 } }))._id, jobs[0]?._id);
        await assert.rejects(queue.enqueue({ ...input, payload: { a: 2 } }), /محتوای متفاوت/);
        const other = await queue.enqueue({ ...input, tenantId: 'b' });
        assert.notEqual(other._id, jobs[0]?._id);
        await queue.jobs.deleteMany({});
      });

      await context.test('multiple claimers receive one lease; stale owners cannot complete', async () => {
        let clock = new Date('2026-12-05T00:00:00Z');
        const queue = new MongoJobQueue(db, new Set(['test.run']), () => clock);
        await queue.enqueue({ tenantId: 'a', idempotencyKey: 'lease', type: 'test.run', payload: {} });
        const claims = await Promise.all(Array.from({ length: 8 }, () => queue.claim(1000)));
        const old = claims.find((claim) => claim !== null); assert.ok(old);
        assert.equal(claims.filter(Boolean).length, 1);
        assert.equal(await queue.heartbeat(old, 1000), true);
        assert.equal(await queue.heartbeat(old, 1000), true);
        clock = new Date(clock.getTime() + 1001);
        assert.equal(await queue.complete(old), false);
        assert.equal(await queue.heartbeat(old, 1000), false);
        assert.equal(await queue.fail(old), false);
        const fresh = await queue.claim(1000); assert.ok(fresh);
        assert.notEqual(fresh.leaseOwner, old.leaseOwner);
        assert.equal(await queue.complete(old), false);
        assert.equal(await queue.complete(fresh), true);
        await queue.jobs.deleteMany({});
      });

      await context.test('retry obeys backoff and exhausted jobs become dead letters', async () => {
        let clock = new Date('2026-12-05T00:00:00Z');
        const queue = new MongoJobQueue(db, new Set(['test.run']), () => clock);
        await queue.enqueue({ tenantId: 'a', idempotencyKey: 'retry', type: 'test.run', payload: {}, maxAttempts: 2 });
        const first = await queue.claim(1000); assert.ok(first);
        assert.equal(await queue.fail(first), true);
        assert.equal(await queue.claim(1000), null);
        clock = new Date(clock.getTime() + 1001);
        const second = await queue.claim(1000); assert.ok(second);
        assert.equal(second.attempts, 2);
        await queue.fail(second);
        assert.equal((await queue.jobs.findOne({ _id: first._id }))?.state, 'dead');
        assert.equal(await queue.claim(1000), null);
        await queue.jobs.deleteMany({});
      });

      await context.test('crash on final attempt moves expired lease to dead letter', async () => {
        let clock = new Date('2026-12-05T00:00:00Z');
        const queue = new MongoJobQueue(db, new Set(['test.run']), () => clock);
        const job = await queue.enqueue({ tenantId: 'a', idempotencyKey: 'crash', type: 'test.run', payload: {}, maxAttempts: 1 });
        await queue.claim(1000);
        clock = new Date(clock.getTime() + 1001);
        assert.equal(await queue.claim(1000), null);
        assert.equal((await queue.jobs.findOne({ _id: job._id }))?.state, 'dead');
        await queue.jobs.deleteMany({});
      });

      await context.test('worker acknowledges registered handler and rejects arbitrary type', async () => {
        const queue = new MongoJobQueue(db, new Set(['test.run']));
        await assert.rejects(queue.enqueue({ tenantId: 'a', idempotencyKey: 'unknown', type: 'shell.exec', payload: {} }));
        const job = await queue.enqueue({ tenantId: 'a', idempotencyKey: 'worker', type: 'test.run', payload: {} });
        let calls = 0;
        const handlers = new Map([['test.run', async () => { calls++; }]]);
        assert.equal(await workOnce(queue, handlers, 3000, new AbortController().signal), true);
        assert.equal(calls, 1);
        assert.equal((await queue.jobs.findOne({ _id: job._id }))?.state, 'completed');
      });
    } finally { await db.dropDatabase(); }
  });
});
