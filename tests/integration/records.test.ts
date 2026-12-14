import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { withTestMongo } from '../helpers/mongo-host.mjs';
import { fixtureWorkbook } from '../helpers/excel-poc.mjs';
import { IdentityService } from '../../src/identity/service';
import { loadIdentityConfig } from '../../src/identity/config';
import { MetadataService } from '../../src/metadata/service';
import { moduleSchema } from '../../src/metadata/schema';
import { RecordService } from '../../src/records/service';
import { uploadCalculationTemplate } from '../../src/forms/templates';
import { readSpreadsheet } from '../../src/files/xlsx';
import type { IdentityContext } from '../../src/identity/types';
import { ArtifactService } from '../../src/files/artifacts';
import { previewForm } from '../../src/forms/preview';

test('P06/P07 published forms, exact server calculation and record permissions', { timeout: 180000 }, async (suite) => {
  await withTestMongo(async (client) => {
    const identity = new IdentityService(client, `records_${randomUUID().replaceAll('-', '')}`, loadIdentityConfig({}));
    try {
      await identity.initialize();
      const bootstrap = await identity.issueBootstrap(), password = randomUUID();
      await identity.completeBootstrap({ token: bootstrap.token, username: 'record-admin', displayName: 'آزمایش', password }, 'bootstrap');
      const metadata = new MetadataService(identity), records = new RecordService(identity);
      await metadata.initialize(); await records.initialize();
      const login = await identity.login('record-admin', password, 'login');
      let actor = (await identity.authenticate(login.token))!;
      const payload = moduleSchema.parse({ kind: 'module', key: 'quotes', label: 'نمونه محاسبه', titleField: 'quoteTitle', fields: [
        { id: randomUUID(), apiKey: 'quoteTitle', label: 'عنوان', type: 'text', required: true, searchable: true },
        ...['quantity', 'unitPrice', 'adjustment', 'discount'].map((apiKey) => ({ id: randomUUID(), apiKey, label: apiKey, type: 'decimal', precision: 2, required: true })),
        { id: randomUUID(), apiKey: 'total', label: 'نتیجه', type: 'computed', precision: 0, readOnly: true },
        { id: randomUUID(), apiKey: 'documentRef', label: 'سند', type: 'file' },
        { id: randomUUID(), apiKey: 'hiddenText', label: 'متن مشروط', type: 'text' },
      ] });
      let head = await metadata.save(actor, { version: 0, payload }, 'module');
      head = await metadata.publish(actor, head._id, head.version, 'module-publish');
      actor = (await identity.authenticate(login.token))!;
      const file = await fixtureWorkbook(), uploaded = await uploadCalculationTemplate(identity, actor, file, 'upload');
      let form = await metadata.save(actor, { version: 0, scope: 'private', payload: { kind: 'form', key: 'quoteForm', label: 'محاسبه آزمایشی', moduleKey: 'quotes', moduleVersion: head.version,
        sections: [{ key: 'main', label: 'ورودی‌ها' }], fields: payload.fields.map((field) => ({ fieldKey: field.apiKey, section: 'main', ...(field.apiKey === 'hiddenText' ? { visibleWhen: { field: 'discount', operator: 'eq', value: '0.00' } } : {}) })), listFields: ['quoteTitle', 'total'],
        buttons: [{ key: 'save', label: 'ذخیره', action: 'save', color: '#ff9900' }], calculation: { templateId: uploaded.id, outputField: 'total', outputLocation: 'A12', precision: 0, rounding: 'half-up',
          inputs: ['quantity', 'unitPrice', 'adjustment', 'discount'].map((fieldKey, index) => ({ fieldKey, location: `A${index + 1}` })) } } }, 'form');
      form = await metadata.publish(actor, form._id, form.version, 'form-publish');
      const write = { schemaVersion: head.version, formKey: 'quoteForm', formVersion: form.version, values: { quoteTitle: 'آزمون', quantity: '12', unitPrice: '25000000', adjustment: '0', discount: '0.05' } };
      const created = await records.create(actor, 'quotes', write, 'create');
      await suite.test('draft calculator preview does not write records and hidden form writes are rejected', async () => {
        const count = await records.collection.countDocuments({ tenantId: actor.user.tenantId });
        assert.equal((await previewForm(metadata, actor, form._id, { version: form.version, values: write.values })).result?.value, '285000000');
        assert.equal(await records.collection.countDocuments({ tenantId: actor.user.tenantId }), count);
        await assert.rejects(records.create(actor, 'quotes', { ...write, values: { ...write.values, hiddenText: 'not allowed' } }, 'hidden'), { code: 'HIDDEN_FIELD_WRITE' });
      });
      await suite.test('A12 is recalculated, persisted and protected against client overwrite', async () => {
        assert.equal(created.values.total, '285000000');
        assert.equal((await records.get(actor, 'quotes', created.id)).values.total, '285000000');
        await assert.rejects(records.update(actor, 'quotes', created.id, { ...write, version: 1, values: { total: '1' } }, 'forge'), { code: 'FIELD_WRITE_FORBIDDEN' });
        const updated = await records.update(actor, 'quotes', created.id, { ...write, version: 1, values: { quantity: '2' } }, 'recalculate');
        assert.equal(updated.values.total, '47500000');
        await assert.rejects(records.update(actor, 'quotes', created.id, { ...write, version: 1 }, 'stale'), { code: 'VERSION_CONFLICT' });
        await assert.rejects(records.update(actor, 'quotes', created.id, { schemaVersion: head.version, version: 2, values: { quantity: '3' } }, 'no-form'), { code: 'FORM_UPGRADE_REQUIRED' });
      });
      await suite.test('read, query, write and tenant filters apply server permissions', async () => {
        const deny = (field: string): IdentityContext => ({ ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: 'crm.quotes', scope: 'tenant', effect: 'deny', actions: ['read', 'update'], fields: [field], maskedFields: [] }] } });
        assert.equal((await records.get(deny('unitPrice'), 'quotes', created.id)).values.unitPrice, undefined);
        assert.equal((await records.list(deny('unitPrice'), 'quotes', { filters: [{ field: 'unitPrice', operator: 'gte', value: '0' }] })).items.length, 0);
        await assert.rejects(records.update(deny('quantity'), 'quotes', created.id, { ...write, version: 2 }, 'deny'));
        const foreign = { ...actor, principal: { ...actor.principal, tenantId: randomUUID() } };
        await assert.rejects(records.get(foreign, 'quotes', created.id));
        await assert.rejects(records.create(actor, 'quotes', { ...write, values: { ...write.values, tenantId: randomUUID() } }, 'envelope'));
        assert.equal((await records.list(actor, 'quotes', { filters: [{ field: 'total', operator: 'gte', value: '47500000' }] })).items.length, 1);
      });
      await suite.test('draft scope never widens published form visibility; personal grants work independently', async () => {
        const otherId = randomUUID(), other = { ...actor, user: { ...actor.user, _id: otherId }, principal: { ...actor.principal, userId: otherId } };
        assert.equal((await records.publishedForms(other, 'quotes')).length, 0);
        form = await metadata.save(actor, { version: form.version, payload: form.payload, scope: 'organization' }, 'draft-scope', form._id);
        assert.equal((await records.publishedForms(other, 'quotes')).length, 0);
        const personal = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.filter((rule) => rule.resource === 'configuration.form.personal') } };
        const privateDraft = await metadata.save(personal, { version: 0, scope: 'private', payload: { ...form.payload, key: 'anotherForm' } }, 'personal');
        assert.ok((await metadata.list(personal, 'form')).some((item) => item._id === privateDraft._id));
        await assert.rejects(metadata.save(personal, { version: privateDraft.version, scope: 'organization', payload: privateDraft.payload }, 'escalate', privateDraft._id));
      });
      await suite.test('unsafe or unsupported calculation templates cannot be published', async () => {
        const bad = await uploadCalculationTemplate(identity, actor, await fixtureWorkbook('WEBSERVICE("https://example.com")'), 'unsafe');
        const draft = await metadata.save(actor, { version: 0, scope: 'private', payload: { ...form.payload, key: 'badForm', calculation: { ...('calculation' in form.payload ? form.payload.calculation : {}), templateId: bad.id } } }, 'bad-form');
        await assert.rejects(metadata.publish(actor, draft._id, draft.version, 'bad-publish'));
        await assert.rejects(readSpreadsheet(Buffer.from('not an xlsx')));
        await assert.rejects(uploadCalculationTemplate(identity, actor, Buffer.alloc(512 * 1024 + 1), 'oversize'));
      });
      await suite.test('calculation failure rolls back input, output and version together', async () => {
        if (form.payload.kind !== 'form') throw new Error('fixture invariant');
        const template = await uploadCalculationTemplate(identity, actor, await fixtureWorkbook('A1/A2'), 'division');
        let division = await metadata.save(actor, { version: 0, scope: 'private', payload: { ...form.payload, key: 'divisionForm', calculation: { ...form.payload.calculation, templateId: template.id } } }, 'division');
        division = await metadata.publish(actor, division._id, division.version, 'division');
        const data = { ...write, formKey: 'divisionForm', formVersion: division.version, values: { ...write.values, unitPrice: '2' } };
        const record = await records.create(actor, 'quotes', data, 'division-create');
        assert.equal(record.values.total, '6');
        await assert.rejects(records.update(actor, 'quotes', record.id, { ...data, version: 1, values: { unitPrice: '0' } }, 'division-fail'), { code: 'CALCULATION_FAILED' });
        const unchanged = await records.get(actor, 'quotes', record.id);
        assert.equal(unchanged.version, 1); assert.equal(unchanged.values.unitPrice, '2.00'); assert.equal(unchanged.values.total, '6');
      });
      await suite.test('artifact upload/download enforces tenant, field and owner permissions', async () => {
        const files = new Map<string, Buffer>();
        const artifacts = new ArtifactService(identity, { ready: async () => {}, put: async (value) => { const key = randomUUID(); files.set(key, Buffer.from(value)); return { key, bytes: value.byteLength }; }, get: async (key) => files.get(key)!, remove: async (key) => { files.delete(key); } });
        const uploaded = await artifacts.upload(actor, { moduleKey: 'quotes', fieldKey: 'documentRef', name: 'sample.txt', base64: Buffer.from('test').toString('base64') }, 'artifact');
        assert.equal((await artifacts.download(actor, uploaded.id)).buffer.toString(), 'test');
        const foreign = { ...actor, principal: { ...actor.principal, tenantId: randomUUID() } };
        await assert.rejects(artifacts.download(foreign, uploaded.id));
        const noRights = { ...actor, principal: { ...actor.principal, rules: [] } };
        await assert.rejects(artifacts.upload(noRights, { moduleKey: 'quotes', fieldKey: 'documentRef', name: 'denied.txt', base64: 'dGVzdA==' }, 'denied'));
        await assert.rejects(artifacts.download(noRights, uploaded.id));
        const attached = await records.create(actor, 'quotes', { ...write, values: { ...write.values, documentRef: uploaded.id } }, 'attach');
        assert.equal(attached.values.documentRef, uploaded.id);
      });
      await suite.test('batch file integrity checks content and hides inaccessible files before reading storage', async () => {
        const files = new Map<string, Buffer>(), reads: string[] = [];
        const artifacts = new ArtifactService(identity, {
          ready: async () => {},
          put: async (value) => { const key = randomUUID(); files.set(key, Buffer.from(value)); return { key, bytes: value.byteLength }; },
          get: async (key) => { reads.push(key); const buffer = files.get(key); if (!buffer) throw Object.assign(new Error('missing fixture'), { code: 'ENOENT' }); return buffer; },
          remove: async (key) => { files.delete(key); },
        });
        const upload = (name: string) => artifacts.upload(actor, { moduleKey: 'quotes', fieldKey: 'documentRef', name, base64: Buffer.from('test').toString('base64') }, 'integrity-upload');
        const valid = await upload('valid.txt'), absent = await upload('missing.txt'), corrupt = await upload('corrupt.txt');
        const stored = identity.db.collection<{ _id: string; key: string }>('file_artifacts');
        const absentArtifact = (await stored.findOne({ _id: absent.id }))!, corruptArtifact = (await stored.findOne({ _id: corrupt.id }))!;
        files.delete(absentArtifact.key); files.set(corruptArtifact.key, Buffer.from('edit'));
        const invisibleId = randomUUID(), invisible = { ...actor, user: { ...actor.user, _id: invisibleId }, principal: { ...actor.principal, userId: invisibleId } };
        const hidden = await artifacts.upload(invisible, { moduleKey: 'quotes', fieldKey: 'documentRef', name: 'private.txt', base64: 'dGVzdA==' }, 'hidden-artifact');
        const missingId = randomUUID();
        const mixed = await artifacts.integrity(actor, { ids: [valid.id, hidden.id, missingId, absent.id, corrupt.id] }, 'mixed-integrity');
        assert.deepEqual(mixed.items, [{ id: valid.id, status: 'valid' }, { id: hidden.id, status: 'unavailable' }, { id: missingId, status: 'unavailable' }, { id: absent.id, status: 'missing' }, { id: corrupt.id, status: 'corrupt' }]);
        assert.equal(reads.length, 3);
        assert.ok(!JSON.stringify(mixed).includes('private.txt')); assert.ok(!JSON.stringify(mixed).includes('checksum'));
        await assert.rejects(artifacts.download(actor, absent.id), { code: 'FILE_MISSING' });
        await assert.rejects(artifacts.download(actor, corrupt.id), { code: 'FILE_CORRUPT' });
        const masked = { ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: 'crm.quotes', actions: ['read' as const], effect: 'allow' as const, scope: 'tenant' as const, fields: ['*'], maskedFields: ['documentRef'] }] } };
        const beforeDenied = reads.length;
        assert.equal((await artifacts.integrity(masked, { ids: [valid.id] }, 'masked-integrity')).items[0]!.status, 'unavailable');
        await assert.rejects(artifacts.download(masked, valid.id), { code: 'NOT_FOUND' });
        const foreign = { ...actor, principal: { ...actor.principal, tenantId: randomUUID() } };
        assert.equal((await artifacts.integrity(foreign, { ids: [valid.id] }, 'foreign-integrity')).items[0]!.status, 'unavailable');
        const noRights = { ...actor, principal: { ...actor.principal, rules: [] } };
        assert.equal((await artifacts.integrity(noRights, { ids: [valid.id] }, 'denied-integrity')).items[0]!.status, 'unavailable');
        assert.equal(reads.length, beforeDenied);
        const attached = await records.create(actor, 'quotes', { ...write, values: { ...write.values, documentRef: valid.id } }, 'integrity-attach');
        assert.equal((await artifacts.integrity(invisible, { ids: [valid.id] }, 'attached-integrity')).items[0]!.status, 'valid');
        const ownOnly = { ...invisible, principal: { ...invisible.principal, rules: invisible.principal.rules.map((rule) => rule.resource === 'crm.quotes' ? { ...rule, scope: 'own' as const } : rule) } };
        assert.equal((await artifacts.integrity(ownOnly, { ids: [valid.id] }, 'scope-integrity')).items[0]!.status, 'unavailable');
        await records.remove(actor, 'quotes', attached.id, attached.version, 'integrity-close-record');
        assert.equal((await artifacts.integrity(invisible, { ids: [valid.id] }, 'closed-integrity')).items[0]!.status, 'unavailable');
        for (const input of [{ ids: [] }, { ids: [valid.id, valid.id] }, { ids: Array.from({ length: 51 }, () => randomUUID()) }, { ids: ['../private'] }, { ids: [valid.id], key: 'forged.bin' }])
          await assert.rejects(artifacts.integrity(actor, input, 'invalid-integrity'), { code: 'INVALID_INPUT' });
        const broken = new ArtifactService(identity, { ...artifacts.storage, get: async () => { throw Object.assign(new Error('fixture storage denied'), { code: 'EACCES' }); } });
        await assert.rejects(broken.integrity(actor, { ids: [valid.id] }, 'storage-error'), /fixture storage denied/);
        const audit = (await identity.db.collection('identity_audit').findOne({ requestId: 'mixed-integrity' }))!;
        assert.equal(audit.event, 'file.integrityChecked'); assert.equal(audit.actorId, actor.user._id);
        assert.ok(!JSON.stringify(audit).includes('private.txt'));
        assert.equal(await identity.db.collection('identity_audit').countDocuments({ requestId: 'storage-error' }), 0);
      });
    } finally { await identity.db.dropDatabase(); }
  });
});
