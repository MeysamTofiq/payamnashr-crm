import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { withTestMongo } from '../helpers/mongo-host.mjs';
import { IdentityService } from '../../src/identity/service';
import { loadIdentityConfig } from '../../src/identity/config';
import { MetadataService } from '../../src/metadata/service';
import { moduleSchema, type ModuleDefinition } from '../../src/metadata/schema';

test('P05 versioned metadata, permanent keys, isolation and rollback', { timeout: 120000 }, async (context) => {
  await withTestMongo(async (client) => {
    const identity = new IdentityService(client, `metadata_${randomUUID().replaceAll('-', '')}`, loadIdentityConfig({}));
    try {
      await identity.initialize();
      const bootstrap = await identity.issueBootstrap(), password = randomUUID();
      await identity.completeBootstrap({ token: bootstrap.token, username: 'metadata-admin', displayName: 'آزمایش', password }, 'bootstrap');
      const service = new MetadataService(identity); await service.initialize(); await service.initialize();
      const login = await identity.login('metadata-admin', password, 'login'), actor = (await identity.authenticate(login.token))!;
      const payload: ModuleDefinition = moduleSchema.parse({ kind: 'module', key: 'fixtures', label: 'نمونه', titleField: 'fixtureName',
        fields: [{ id: randomUUID(), apiKey: 'fixtureName', label: 'عنوان', type: 'text', required: true }] });
      let head = await service.save(actor, { version: 0, payload }, 'save');
      await context.test('draft is not a runtime definition; publish creates immutable snapshot', async () => {
        await assert.rejects(service.module(actor.user.tenantId, 'fixtures'));
        head = await service.publish(actor, head._id, head.version, 'publish');
        assert.equal((await service.module(actor.user.tenantId, 'fixtures')).definition.label, 'نمونه');
        const renamed = { ...payload, label: 'عنوان تازه' };
        head = await service.save(actor, { version: head.version, payload: renamed }, 'rename', head._id);
        assert.equal((await service.module(actor.user.tenantId, 'fixtures')).definition.label, 'نمونه');
        await assert.rejects(service.save(actor, { version: head.version - 1, payload }, 'stale', head._id));
      });
      await context.test('keys cannot be renamed, retyped, removed or reused across modules', async () => {
        for (const change of [{ apiKey: 'otherName' }, { type: 'integer' }]) {
          await assert.rejects(service.save(actor, { version: head.version, payload: { ...payload, fields: payload.fields.map((field) => ({ ...field, ...change })) } }, 'bad', head._id));
        }
        await assert.rejects(service.save(actor, { version: 0, payload: { ...payload, key: 'otherModule', fields: payload.fields.map((field) => ({ ...field, id: randomUUID() })) } }, 'reuse'));
        await assert.rejects(service.save(actor, { version: head.version, payload: { ...payload, fields: [] } }, 'remove', head._id));
      });
      await context.test('rollback republishes history, never mutates an old release', async () => {
        const original = (await service.history(actor, head._id))[0]!;
        head = await service.publish(actor, head._id, head.version, 'publish2');
        assert.equal((await service.module(actor.user.tenantId, 'fixtures')).definition.label, 'عنوان تازه');
        head = await service.publish(actor, head._id, head.version, 'rollback', original.version);
        assert.equal((await service.module(actor.user.tenantId, 'fixtures')).definition.label, 'نمونه');
        assert.equal((await service.history(actor, head._id)).find((release) => release.version === original.version)?.payload.label, original.payload.label);
      });
      await context.test('tenant and deny rules protect editor, history and writes', async () => {
        const denied = { ...actor, principal: { ...actor.principal, rules: [] } };
        assert.deepEqual(await service.list(denied, 'module'), []);
        await assert.rejects(service.get(denied, head._id));
        await assert.rejects(service.publish(denied, head._id, head.version, 'forbidden'));
        const foreign = { ...actor, principal: { ...actor.principal, tenantId: randomUUID() } };
        await assert.rejects(service.get(foreign, head._id));
        await assert.rejects(service.save(actor, { version: 0, payload: { ...payload, key: 'badScript', script: 'process.exit()' } }, 'script'));
      });
      await context.test('published registry values can be disabled but not deleted', async () => {
        let registry = await service.save(actor, { version: 0, payload: { kind: 'registry', key: 'fixtureStatus', label: 'وضعیت', entries: [{ key: 'active', label: 'فعال' }] } }, 'registry');
        registry = await service.publish(actor, registry._id, registry.version, 'registry-publish');
        await assert.rejects(service.save(actor, { version: registry.version, payload: { ...registry.payload, entries: [] } }, 'delete-entry', registry._id));
      });
      await context.test('rollback retains newer field and registry keys as inactive reservations', async () => {
        const original = (await service.history(actor, head._id)).at(-1)!;
        assert.equal(head.payload.kind, 'module');
        if (head.payload.kind !== 'module') throw new Error('fixture invariant');
        const extra = moduleSchema.parse({ ...head.payload, fields: [...head.payload.fields, { id: randomUUID(), apiKey: 'newField', label: 'تازه', type: 'text' }] });
        head = await service.save(actor, { version: head.version, payload: extra }, 'add-field', head._id);
        head = await service.publish(actor, head._id, head.version, 'add-publish');
        head = await service.publish(actor, head._id, head.version, 'rollback-extra', original.version);
        assert.equal(head.payload.kind === 'module' && head.payload.fields.find((field) => field.apiKey === 'newField')?.lifecycle, 'deprecated');
        assert.equal((await service.history(actor, head._id)).find((release) => release.version === original.version)?.payload.kind === 'module', true);
        await assert.rejects(service.save(actor, { version: 0, payload: moduleSchema.parse({ ...extra, key: 'reuseExtra', fields: extra.fields.map((field) => ({ ...field, id: randomUUID() })) }) }, 'reuse-extra'));
      });
    } finally { await identity.db.dropDatabase(); }
  });
});
