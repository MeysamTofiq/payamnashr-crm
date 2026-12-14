import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, openSync, closeSync } from 'node:fs';
import { mkdir, realpath } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { MongoClient, MongoNetworkError, MongoServerError } from 'mongodb';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, '.data', 'mongo-local');
const runtime = path.join(root, '.runtime');
const replicaSet = 'crmRewriteLocal';
const portText = process.env.LOCAL_MONGODB_PORT ?? '27118';
if (!/^\d+$/.test(portText) || Number(portText) < 1024 || Number(portText) > 65535)
  throw new Error('LOCAL_MONGODB_PORT must be 1024..65535');
const port = Number(portText);
const command = process.argv[2] ?? 'start';
if (!['start', 'stop'].includes(command)) throw new Error('Use start or stop');
const uri = `mongodb://127.0.0.1:${port}/?directConnection=true`;

async function portIsFree(): Promise<boolean> {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
    server.listen(port, '127.0.0.1', () => server.close((error) => error ? reject(error) : resolve(true)));
  });
}

async function connect(): Promise<MongoClient> {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 300, connectTimeoutMS: 300 });
  try { return await client.connect(); }
  catch (error) { await client.close(); throw error; }
}

async function assertOwned(client: MongoClient): Promise<void> {
  const options = await client.db('admin').command({ getCmdLineOpts: 1 });
  const actualDirectory = options.parsed?.storage?.dbPath;
  const actualReplica = options.parsed?.replication?.replSetName ?? options.parsed?.replication?.replSet;
  if (typeof actualDirectory !== 'string' || actualReplica !== replicaSet)
    throw new Error('This port belongs to another service; it will not be changed');
  const actual = await realpath(actualDirectory);
  const expected = await realpath(directory);
  const equal = process.platform === 'win32' ? actual.toLowerCase() === expected.toLowerCase() : actual === expected;
  if (!equal) throw new Error('This database uses another data directory; it will not be changed');
}

async function shutdown(client: MongoClient): Promise<void> {
  await assertOwned(client);
  try { await client.db('admin').command({ shutdown: 1, force: false }); }
  catch (error) {
    if (!(error instanceof MongoNetworkError) &&
      !(error instanceof MongoServerError && (error.code === 91 || error.code === 11600))) throw error;
  }
}

const free = await portIsFree();
if (command === 'stop') {
  if (free) console.log('Local MongoDB is already stopped. Stored data was preserved.');
  else {
    const client = await connect();
    try { await shutdown(client); }
    finally { await client.close(); }
    let stopped = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await portIsFree()) { stopped = true; break; }
      await delay(100);
    }
    if (!stopped) throw new Error('Local MongoDB shutdown did not finish; stored data was preserved');
    console.log('Local MongoDB stopped. Stored data was preserved.');
  }
} else {
  await mkdir(directory, { recursive: true });
  await mkdir(runtime, { recursive: true });
  let child: ReturnType<typeof spawn> | undefined;
  let client: MongoClient | undefined;
  try {
    if (free) {
      const binary = process.env.LOCAL_MONGOD_BINARY ?? 'mongod';
      const log = openSync(path.join(runtime, 'mongo-console.log'), 'a');
      try {
        child = spawn(binary, ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port),
          '--replSet', replicaSet, '--oplogSize', '64', '--wiredTigerCacheSizeGB', '0.25',
          '--logpath', path.join(directory, 'mongod.log'), '--logappend'],
        { detached: true, windowsHide: true, stdio: ['ignore', log, log] });
        await once(child, 'spawn');
        child.unref();
      } finally { closeSync(log); }
    }
    if (!free) client = await connect();
    for (let attempt = 0; !client && attempt < 80; attempt++) {
      if (child && child.exitCode !== null) throw new Error(`Local mongod exited (${child.exitCode}); inspect .data/mongo-local/mongod.log`);
      try { client = await connect(); break; }
      catch { await delay(100); }
    }
    if (!client) throw new Error('Local MongoDB did not start; inspect .data/mongo-local/mongod.log');
    await assertOwned(client);
    try { await client.db('admin').command({ replSetGetStatus: 1 }); }
    catch (error) {
      if (!(error instanceof MongoServerError && error.code === 94)) throw error;
      await client.db('admin').command({ replSetInitiate: { _id: replicaSet, members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
    }
    let primary = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      const hello = await client.db('admin').command({ hello: 1 });
      if (hello.setName === replicaSet && hello.isWritablePrimary) { primary = true; break; }
      await delay(100);
    }
    if (!primary) throw new Error('Local MongoDB did not elect a writable primary');
    console.log(JSON.stringify({ status: 'ready', host: '127.0.0.1', port, replicaSet, directory, newlyStarted: Boolean(child) }, null, 2));
  } catch (error) {
    if (child && child.exitCode === null) child.kill();
    throw error;
  } finally { await client?.close(); }
}
