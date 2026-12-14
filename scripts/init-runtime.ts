import { existsSync } from 'node:fs';
import { loadConfig } from '../src/runtime/config';
import { MongoConnection } from '../src/runtime/database';
import { seedInstallation } from '../src/runtime/settings';
import { LocalFileStorage } from '../src/runtime/storage';
import { MongoJobQueue } from '../src/runtime/queue';
import { IdentityService } from '../src/identity/service';
import { loadIdentityConfig } from '../src/identity/config';
import { MetadataService } from '../src/metadata/service';
import { RecordService } from '../src/records/service';
import { CatalogService } from '../src/catalog/service';
import { ImportService } from '../src/imports/service';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const config = loadConfig();
const connection = new MongoConnection(config);
try {
  const db = await connection.db();
  const hello = await db.admin().command({ hello: 1 });
  if (!hello.setName || !hello.isWritablePrimary) throw new Error('A writable replica set is required');
  await seedInstallation(db, config.PRODUCT_BRAND_NAME);
  await new MongoJobQueue(db, new Set(['runtime.check'])).ensureIndexes();
  await new LocalFileStorage(config.STORAGE_ROOT, config.MAX_FILE_BYTES).ready();
  const identity = new IdentityService(await connection.client(), config.MONGODB_DATABASE, loadIdentityConfig());
  await identity.initialize();
  await new MetadataService(identity).initialize();
  await new RecordService(identity).initialize();
  await new CatalogService(identity).initialize();
  await new ImportService(identity).initialize();
  console.log('Runtime initialized; existing installation settings preserved.');
} finally { await connection.close(); }
