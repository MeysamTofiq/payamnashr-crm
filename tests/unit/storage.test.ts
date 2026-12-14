import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LocalFileStorage } from '../../src/runtime/storage';

test('private storage round-trips bytes, limits size and rejects traversal', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'crm-storage-'));
  try {
    const store = new LocalFileStorage(root, 16);
    const stored = await store.put(Buffer.from('hello'));
    assert.equal((await store.get(stored.key)).toString(), 'hello');
    await assert.rejects(store.put(Buffer.alloc(17)), /حجم/);
    for (const key of ['../secret', '..\\secret', 'C:\\secret', 'file:///secret', 'not-a-key'])
      await assert.rejects(store.get(key));
    await store.remove(stored.key);
    await assert.rejects(store.get(stored.key));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('storage rejects a symlinked root when OS permits creating one', async (context) => {
  const parent = await mkdtemp(path.join(tmpdir(), 'crm-storage-link-'));
  try {
    const target = path.join(parent, 'target');
    const link = path.join(parent, 'linked');
    const store = new LocalFileStorage(target, 16);
    await store.ready();
    await writeFile(path.join(target, 'unchanged'), 'safe');
    try { await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') { context.skip('OS does not allow symlink creation'); return; }
      throw error;
    }
    await assert.rejects(new LocalFileStorage(link, 16).ready(), /symlink/);
  } finally { await rm(parent, { recursive: true, force: true }); }
});
