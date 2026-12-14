import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { MongoClient } from 'mongodb';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function withTestMongo(action) {
  const external = process.env.TEST_MONGODB_URI;
  if (external) {
    const client = new MongoClient(external, { serverSelectionTimeoutMS: 5000 });
    try {
      await client.connect();
      const hello = await client.db('admin').command({ hello: 1 });
      if (!hello.setName) throw new Error('TEST_MONGODB_URI must point to a test replica set');
      return await action(client);
    } finally { await client.close(); }
  }
  const binary = process.env.TEST_MONGOD_BINARY ?? 'mongod';
  await mkdir(path.join(root, '.runtime'), { recursive: true });
  const directory = await mkdtemp(path.join(root, '.runtime', 'mongo-'));
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  const child = spawn(binary, ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port),
    '--replSet', 'crmTest', '--oplogSize', '64', '--wiredTigerCacheSizeGB', '0.25',
    '--logpath', path.join(directory, 'mongod.log')], { stdio: 'ignore', windowsHide: true });
  let launchError;
  child.on('error', (error) => { launchError = error; });
  let client;
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (launchError) throw launchError;
      if (child.exitCode !== null) throw new Error(`Test mongod exited: ${child.exitCode}`);
      const candidate = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 250 });
      try { await candidate.connect(); client = candidate; break; }
      catch { await candidate.close(); await delay(100); }
    }
    if (!client) throw new Error('Test MongoDB startup deadline exceeded');
    await client.db('admin').command({ replSetInitiate: { _id: 'crmTest', members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
    let primary = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      const hello = await client.db('admin').command({ hello: 1 });
      if (hello.isWritablePrimary) { primary = true; break; }
      await delay(100);
    }
    if (!primary) throw new Error('Test replica set did not elect a primary');
    return await action(client);
  } finally {
    if (client) {
      try { await client.db('admin').command({ shutdown: 1, force: true }); } catch { /* shutdown closes its connection */ }
      await client.close();
    }
    if (child.exitCode === null && !launchError) {
      const exited = once(child, 'exit');
      const deadline = delay(5000).then(() => { if (child.exitCode === null) child.kill(); });
      await Promise.race([exited, deadline]);
      if (child.exitCode === null) await exited;
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}
