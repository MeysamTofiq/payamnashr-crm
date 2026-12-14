import { loadConfig } from './config';
import { databaseConnection } from './database';
import { LocalFileStorage } from './storage';

export async function readiness() {
  const config = loadConfig();
  const [database, storage] = await Promise.allSettled([
    (async () => {
      const db = await databaseConnection().db();
      await db.command({ ping: 1 });
      const hello = await db.admin().command({ hello: 1 });
      if (!hello.setName || !hello.isWritablePrimary) throw new Error('Writable replica set required');
    })(),
    new LocalFileStorage(config.STORAGE_ROOT, config.MAX_FILE_BYTES).ready(),
  ]);
  const dependencies = { database: database.status === 'fulfilled' ? 'up' : 'down',
    storage: storage.status === 'fulfilled' ? 'up' : 'down' };
  return { status: dependencies.database === 'up' && dependencies.storage === 'up' ? 'ready' : 'not-ready', dependencies };
}
