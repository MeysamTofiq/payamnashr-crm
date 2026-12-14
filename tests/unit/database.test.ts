import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../src/runtime/config';
import { MongoConnection } from '../../src/runtime/database';

test('a rejected Mongo connection does not permanently poison later attempts', async () => {
  const connection = new MongoConnection(loadConfig({ MONGODB_URI: 'mongodb://127.0.0.1:1/?directConnection=true',
    MONGODB_SELECTION_TIMEOUT_MS: '100' }));
  try {
    const first = await connection.client().catch((error: unknown) => error);
    const second = await connection.client().catch((error: unknown) => error);
    assert.ok(first instanceof Error);
    assert.ok(second instanceof Error);
    assert.notEqual(first, second);
  } finally { await connection.close(); }
});
