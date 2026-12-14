import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { loadConfig } from '../src/runtime/config';
import { MongoConnection } from '../src/runtime/database';
import { loadIdentityConfig } from '../src/identity/config';
import { IdentityService } from '../src/identity/service';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const config = loadConfig(), identityConfig = loadIdentityConfig();
const connection = new MongoConnection(config);
try {
  const identity = new IdentityService(await connection.client(), config.MONGODB_DATABASE, identityConfig);
  const bootstrap = await identity.issueBootstrap();
  await mkdir('.runtime', { recursive: true, mode: 0o700 });
  await writeFile('.runtime/bootstrap-admin-url.txt', `${identityConfig.origin}/setup-admin#token=${bootstrap.token}\n`, { mode: 0o600 });
  console.log(`One-time administrator setup link saved to .runtime/bootstrap-admin-url.txt; expires ${bootstrap.expiresAt.toISOString()}.`);
  console.log('The token is not a password. Choose your own username and password in that page.');
} finally { await connection.close(); }
