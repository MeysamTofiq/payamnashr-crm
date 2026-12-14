import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { withTestMongo } from '../helpers/mongo-host.mjs';
import { IdentityService } from '../../src/identity/service';
import { loadIdentityConfig } from '../../src/identity/config';
import { MetadataService } from '../../src/metadata/service';
import { moduleSchema } from '../../src/metadata/schema';
import { RecordService } from '../../src/records/service';
import { availableConversions, convertRecord, recordTimeline } from '../../src/records/conversions';
import { recordHierarchy } from '../../src/records/hierarchy';
import { NoteService } from '../../src/records/notes';
import { CalendarService } from '../../src/records/calendar';
import { CatalogService } from '../../src/catalog/service';
import { ImportService } from '../../src/imports/service';
import { ReportService } from '../../src/reports/service';
import type { Role } from '../../src/identity/types';

test('P07–P10 conversion, catalog, durable import and report permissions', { timeout: 180000 }, async (suite) => {
  await withTestMongo(async (client) => {
    const identity = new IdentityService(client, `business_${randomUUID().replaceAll('-', '')}`, loadIdentityConfig({}));
    try {
      await identity.initialize();
      const bootstrap = await identity.issueBootstrap(), password = randomUUID();
      await identity.completeBootstrap({ token: bootstrap.token, username: 'business-admin', displayName: 'آزمایش', password }, 'bootstrap');
      const metadata = new MetadataService(identity), records = new RecordService(identity), catalog = new CatalogService(identity), imports = new ImportService(identity), reports = new ReportService(identity);
      await metadata.initialize(); await records.initialize(); await catalog.initialize(); await imports.initialize();
      const token = (await identity.login('business-admin', password, 'login')).token;
      let actor = (await identity.authenticate(token))!;
      const publish = async (payload: unknown) => { const head = await metadata.save(actor, { version: 0, payload }, 'fixture'); return metadata.publish(actor, head._id, head.version, 'fixture'); };
      const lead = await publish(moduleSchema.parse({ kind: 'module', key: 'leads', label: 'لید آزمایشی', titleField: 'leadName', fields: [
        { id: randomUUID(), apiKey: 'leadName', label: 'نام', type: 'text', required: true },
        { id: randomUUID(), apiKey: 'leadEmail', label: 'ایمیل لید', type: 'email' },
        { id: randomUUID(), apiKey: 'leadStage', label: 'وضعیت', type: 'picklist', defaultValue: 'new', options: [{ key: 'new', label: 'تازه' }, { key: 'ready', label: 'آماده' }] },
      ] }));
      const account = await publish(moduleSchema.parse({ kind: 'module', key: 'accounts', label: 'مشتری آزمایشی', titleField: 'accountName', fields: [
        { id: randomUUID(), apiKey: 'accountName', label: 'نام', type: 'text', required: true },
        { id: randomUUID(), apiKey: 'accountEmail', label: 'ایمیل مشتری', type: 'email' },
      ] }));
      const products = await publish(moduleSchema.parse({ kind: 'module', key: 'products', label: 'محصول آزمایشی', titleField: 'productName', fields: [
        { id: randomUUID(), apiKey: 'productName', label: 'نام', type: 'text', required: true, searchable: true },
        { id: randomUUID(), apiKey: 'productSku', label: 'SKU', type: 'text', required: true },
        { id: randomUUID(), apiKey: 'productColor', label: 'رنگ', type: 'text' },
        { id: randomUUID(), apiKey: 'productAmount', label: 'مبلغ', type: 'currency', currency: 'IRR', precision: 0, required: true },
      ] }));
      const conversion = await publish({ kind: 'conversion', key: 'leadToAccount', label: 'تبدیل آزمایشی', sourceModule: 'leads', sourceVersion: lead.version, targets: [{ moduleKey: 'accounts', moduleVersion: account.version, mappings: [{ source: 'leadName', target: 'accountName' }] }] });
      await publish({ kind: 'catalog', key: 'testCatalog', label: 'کاتالوگ آزمایشی', moduleKey: 'products', moduleVersion: products.version, skuField: 'productSku', categories: [{ key: 'root', label: 'ریشه' }, { key: 'child', label: 'فرزند', parent: 'root' }], groups: [{ key: 'technical', label: 'مشخصات', categoryKey: 'root', fields: ['productColor', 'productAmount'] }], variantFields: ['productColor'] });
      actor = (await identity.authenticate(token))!;
      await suite.test('notes require active scoped records, independent body permissions and non-forgeable authors/relations', async () => {
        const notes = new NoteService(records);
        const record = await records.create(actor, 'accounts', { schemaVersion: account.version, values: { accountName: 'پرونده یادداشت' } }, 'note-record');
        const other = await records.create(actor, 'accounts', { schemaVersion: account.version, values: { accountName: 'پرونده دیگر' } }, 'note-other');
        const note = await notes.create(actor, 'accounts', record.id, { body: '  متن اولیه  ' }, 'note-create');
        assert.equal(note.body, 'متن اولیه'); assert.equal(note.authorId, actor.user._id);
        assert.equal((await records.get(actor, 'accounts', record.id)).version, 1);
        assert.ok(!Object.hasOwn(await records.get(actor, 'accounts', record.id), 'notesRevision'));
        for (const forged of [{ authorId: randomUUID() }, { tenantId: randomUUID() }, { recordId: other.id }, { active: false }])
          await assert.rejects(notes.create(actor, 'accounts', record.id, { body: 'جعل', ...forged }, 'note-forge'), { code: 'INVALID_INPUT' });
        for (const body of ['   ', 'x'.repeat(10001)]) await assert.rejects(notes.create(actor, 'accounts', record.id, { body }, 'invalid-note-body'), { code: 'INVALID_INPUT' });
        await assert.rejects(notes.create(actor, 'accounts', other.id, { body: 'پاسخ نادرست', parentId: note.id }, 'cross-record'), { code: 'NOT_FOUND' });
        await assert.rejects(notes.create(actor, 'accounts', record.id, { body: 'پاسخ ناموجود', parentId: randomUUID() }, 'missing-parent'), { code: 'NOT_FOUND' });
        const denied = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.filter((rule) => rule.resource !== 'crm.notes.accounts') } };
        await assert.rejects(notes.list(denied, 'accounts', record.id), { code: 'FORBIDDEN' });
        await assert.rejects(notes.create(denied, 'accounts', record.id, { body: 'غیرمجاز' }, 'deny-notes'), { code: 'FORBIDDEN' });
        const masked = { ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: 'crm.notes.accounts', actions: ['read' as const], effect: 'allow' as const, scope: 'tenant' as const, fields: ['*'], maskedFields: ['body'] }] } };
        await assert.rejects(notes.list(masked, 'accounts', record.id), { code: 'FORBIDDEN' });
        await assert.rejects(notes.history(masked, 'accounts', record.id, note.id), { code: 'FORBIDDEN' });
        const noBody = { ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: 'crm.notes.accounts', actions: ['create' as const], effect: 'deny' as const, scope: 'tenant' as const, fields: ['body'], maskedFields: [] }] } };
        assert.equal((await notes.list(noBody, 'accounts', record.id)).canCreate, false);
        await assert.rejects(notes.create(noBody, 'accounts', record.id, { body: 'غیرمجاز' }, 'deny-body'), { code: 'FORBIDDEN' });
        const noRecord = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.filter((rule) => rule.resource !== 'crm.accounts') } };
        await assert.rejects(notes.list(noRecord, 'accounts', record.id), { code: 'NOT_FOUND' });
        const foreign = { ...actor, principal: { ...actor.principal, tenantId: randomUUID() } };
        await assert.rejects(notes.list(foreign, 'accounts', record.id), { code: 'NOT_FOUND' });
        await assert.rejects(notes.history(foreign, 'accounts', record.id, note.id), { code: 'NOT_FOUND' });
        const own = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.map((rule) => rule.resource === 'crm.notes.accounts' ? { ...rule, scope: 'own' as const } : rule) } };
        await records.collection.updateOne({ _id: other.id }, { $set: { ownerId: randomUUID() } });
        await assert.rejects(notes.create(own, 'accounts', other.id, { body: 'خارج از scope یادداشت' }, 'note-own'), { code: 'FORBIDDEN' });
        const reply = await notes.create(actor, 'accounts', record.id, { body: 'پاسخ', parentId: note.id }, 'note-reply');
        assert.equal(reply.parentId, note.id);
        const first = await notes.list(actor, 'accounts', record.id, { limit: 1 });
        const next = await notes.list(actor, 'accounts', record.id, { after: first.nextCursor!, limit: 1 });
        assert.deepEqual([...first.items, ...next.items].map((item) => item.id), [note.id, reply.id]);
        await notes.change(actor, 'accounts', record.id, note.id, { action: 'deactivate', version: 1, reason: 'اصلاح رشته' }, 'deactivate-note');
        await assert.rejects(notes.create(actor, 'accounts', record.id, { body: 'پاسخ دیرهنگام', parentId: note.id }, 'inactive-parent'), { code: 'NOTE_PARENT_INACTIVE' });
        const listed = await notes.list(actor, 'accounts', record.id);
        assert.equal(listed.items[0]!.body, null); assert.equal(listed.items[1]!.body, 'پاسخ');
        await records.remove(actor, 'accounts', record.id, 1, 'close-notes');
        await assert.rejects(notes.list(actor, 'accounts', record.id), { code: 'NOT_FOUND' });
        await assert.rejects(notes.create(actor, 'accounts', record.id, { body: 'پرونده بسته' }, 'closed-note'), { code: 'NOT_FOUND' });
        const source = await records.create(actor, 'leads', { schemaVersion: lead.version, values: { leadName: 'یادداشت تبدیل' } }, 'note-source');
        const sourceNote = await notes.create(actor, 'leads', source.id, { body: 'متن مبدا' }, 'source-note');
        await convertRecord(records, actor, conversion.key, source.id, 1, 'note-convert');
        await assert.rejects(notes.history(actor, 'leads', source.id, sourceNote.id), { code: 'NOT_FOUND' });
        await assert.rejects(notes.create(actor, 'leads', source.id, { body: 'مبدا بسته' }, 'converted-note'), { code: 'NOT_FOUND' });
      });
      await suite.test('note edits keep immutable revisions/reasons, reject stale or foreign edits and roll back with audit failures', async () => {
        const notes = new NoteService(records);
        const record = await records.create(actor, 'accounts', { schemaVersion: account.version, values: { accountName: 'ویرایش یادداشت' } }, 'note-edits');
        const note = await notes.create(actor, 'accounts', record.id, { body: 'نسخه یک' }, 'note-v1');
        const userId = randomUUID(), colleague = { ...actor, user: { ...actor.user, _id: userId, displayName: 'همکار آزمایشی' }, principal: { ...actor.principal, userId } };
        assert.equal((await notes.list(colleague, 'accounts', record.id)).items[0]!.canEdit, false);
        await assert.rejects(notes.change(colleague, 'accounts', record.id, note.id, { action: 'edit', version: 1, body: 'ویرایش دیگری', reason: 'تلاش' }, 'other-author'), { code: 'FORBIDDEN' });
        for (const action of ['update', 'delete'] as const) {
          const denied = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.map((rule) => rule.resource === 'crm.notes.accounts' ? { ...rule, actions: rule.actions.filter((entry) => entry !== action) } : rule) } };
          await assert.rejects(notes.change(denied, 'accounts', record.id, note.id, { action: action === 'update' ? 'edit' : 'deactivate', version: 1, reason: 'بدون مجوز', ...(action === 'update' ? { body: 'متن غیرمجاز' } : {}) }, 'denied-note-change'), { code: 'FORBIDDEN' });
        }
        for (const extra of [{}, { reason: '' }, { reason: 'دلیل', authorId: userId }, { reason: 'دلیل', parentId: randomUUID() }, { reason: 'دلیل', recordId: randomUUID() }])
          await assert.rejects(notes.change(actor, 'accounts', record.id, note.id, { action: 'edit', version: 1, body: 'متن', ...extra }, 'invalid-edit'), { code: 'INVALID_INPUT' });
        const changes = await Promise.allSettled(['دو', 'سه'].map((value) => notes.change(actor, 'accounts', record.id, note.id, { action: 'edit', version: 1, body: `نسخه ${value}`, reason: `دلیل ${value}` }, 'parallel-note')));
        assert.equal(changes.filter((change) => change.status === 'fulfilled').length, 1);
        assert.equal(changes.filter((change) => change.status === 'rejected' && (change.reason as { code: string }).code === 'VERSION_CONFLICT').length, 1);
        const history = await notes.history(actor, 'accounts', record.id, note.id, { limit: 1 });
        assert.equal(history.items[0]!.body, 'نسخه یک'); assert.equal(history.items[0]!.reason, null);
        const second = await notes.history(actor, 'accounts', record.id, note.id, { after: history.nextCursor!, limit: 1 });
        assert.equal(second.items[0]!.version, 2); assert.ok(second.items[0]!.reason?.startsWith('دلیل'));
        assert.equal(second.items[0]!.actorId, actor.user._id);
        const count = await notes.collection.countDocuments({}), revisions = await notes.revisions.countDocuments({}), audits = await identity.db.collection('identity_audit').countDocuments({});
        const before = await records.collection.findOne({ _id: record.id }), originalAudit = identity.audit.bind(identity);
        identity.audit = async (...args) => { if (args[2].startsWith('note.')) throw new Error('Injected note audit failure'); return originalAudit(...args); };
        try {
          await assert.rejects(notes.create(actor, 'accounts', record.id, { body: 'نباید ثبت شود' }, 'note-rollback-create'), /Injected note audit failure/);
          await assert.rejects(notes.change(actor, 'accounts', record.id, note.id, { action: 'edit', version: 2, body: 'نباید ویرایش شود', reason: 'تست rollback' }, 'note-rollback-edit'), /Injected note audit failure/);
        } finally { identity.audit = originalAudit; }
        assert.equal(await notes.collection.countDocuments({}), count); assert.equal(await notes.revisions.countDocuments({}), revisions);
        assert.equal(await identity.db.collection('identity_audit').countDocuments({}), audits);
        assert.equal((await records.collection.findOne({ _id: record.id }))!.notesRevision, before!.notesRevision);
        assert.equal((await notes.history(actor, 'accounts', record.id, note.id)).items.length, 2);
        const events = await identity.db.collection('identity_audit').find({ entityId: record.id, event: /^note\./ }).toArray();
        assert.deepEqual(events.map((event) => event.event).sort(), ['note.created', 'note.updated']);
        assert.ok(!JSON.stringify(events).includes('نسخه یک'));
      });
      await suite.test('conversion is atomic, permission checked, versioned and cannot duplicate targets', async () => {
        const before = await records.collection.countDocuments({ moduleKey: 'accounts' });
        const source = await records.create(actor, 'leads', { schemaVersion: lead.version, values: { leadName: 'تبدیل' } }, 'create');
        const denied = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.filter((rule) => rule.resource !== `crm.convert.${conversion.key}`) } };
        await assert.rejects(convertRecord(records, denied, conversion.key, source.id, 1, 'deny'));
        assert.equal(await records.collection.countDocuments({ moduleKey: 'accounts' }), before);
        const result = await convertRecord(records, actor, conversion.key, source.id, 1, 'convert');
        assert.equal((await records.get(actor, 'accounts', result.targets[0]!.id)).values.accountName, 'تبدیل');
        await assert.rejects(convertRecord(records, actor, conversion.key, source.id, 1, 'retry'));
        assert.equal(await records.collection.countDocuments({ moduleKey: 'accounts' }), before + 1);
        assert.ok((await recordTimeline(records, actor, 'leads', source.id)).some((event) => event.event === 'record.converted'));
        await assert.rejects(records.get(actor, 'leads', source.id), { code: 'NOT_FOUND' });
        assert.ok(!(await records.list(actor, 'leads', {})).items.some((item) => item.id === source.id));
      });
      await suite.test('a stale note transaction cannot append after record closure or reply-parent deactivation', async () => {
        const notes = new NoteService(records);
        for (const closeRecord of [true, false]) {
          const record = await records.create(actor, 'accounts', { schemaVersion: account.version, values: { accountName: 'رقابت بستن و یادداشت' } }, 'note-race-record');
          const parent = closeRecord ? null : await notes.create(actor, 'accounts', record.id, { body: 'والد پاسخ هم‌زمان' }, 'note-race-parent');
          const before = await notes.collection.countDocuments({ recordId: record.id });
          const originalRaw = records.raw.bind(records);
          let observed!: () => void, resume!: () => void, pause = true;
          const read = new Promise<void>((resolve) => { observed = resolve; }), proceed = new Promise<void>((resolve) => { resume = resolve; });
          records.raw = async (...args) => {
            const record = await originalRaw(...args);
            if (pause && args[2] === record._id && args[3] === 'read' && args[4]) { pause = false; observed(); await proceed; }
            return record;
          };
          try {
            const creating = notes.create(actor, 'accounts', record.id, { body: 'نباید پس از بسته‌شدن ثبت شود', ...(parent ? { parentId: parent.id } : {}) }, 'stale-note');
            const rejected = assert.rejects(creating, { code: closeRecord ? 'NOT_FOUND' : 'NOTE_PARENT_INACTIVE' });
            await read;
            try {
              if (closeRecord) await records.remove(actor, 'accounts', record.id, 1, 'close-during-note');
              else await notes.change(actor, 'accounts', record.id, parent!.id, { action: 'deactivate', version: 1, reason: 'بستن والد هم‌زمان' }, 'deactivate-during-reply');
            } finally { resume(); }
            await rejected;
            assert.equal(await notes.collection.countDocuments({ recordId: record.id }), before);
            assert.equal(await identity.db.collection('identity_audit').countDocuments({ requestId: 'stale-note' }), 0);
          } finally { resume(); records.raw = originalRaw; }
        }
      });
      await suite.test('calendar recurrence validates timezone and separates occurrence, series and completion edits', async () => {
        const calendar = new CalendarService(records), record = await records.create(actor, 'accounts', { schemaVersion: account.version,
          values: { accountName: 'پرونده تقویم' } }, 'calendar-record');
        const created = await calendar.create(actor, 'accounts', record.id, { kind: 'task', schedule: { title: 'پیگیری روزانه', localStart: '2026-12-14T09:00', timezone: 'UTC', frequency: 'daily', count: 3 } }, 'calendar-create');
        assert.equal(created.occurrences.length, 3); assert.equal(created.version, 1); assert.equal(created.schedule.timezone, 'UTC');
        assert.equal(new Date(created.occurrences[1]!.startsAt).getTime() - new Date(created.occurrences[0]!.startsAt).getTime(), 86400000);
        assert.equal((await records.get(actor, 'accounts', record.id)).version, 1);
        const listed = await calendar.list(actor, 'accounts', record.id, { limit: 1 });
        assert.equal(listed.items.length, 1); assert.equal(listed.nextCursor, null); assert.equal(listed.canCreate, true); assert.equal(listed.canUpdate, true);
        const second = created.occurrences[1]!, first = created.occurrences[0]!;
        const completed = await calendar.change(actor, 'accounts', record.id, created.id, { scope: 'completion', version: 1, occurrenceId: second.id, completed: true }, 'calendar-complete');
        assert.equal(completed.version, 2); assert.ok(completed.occurrences[1]!.completedAt);
        const oneChanged = await calendar.change(actor, 'accounts', record.id, created.id, { scope: 'occurrence', version: 2, occurrenceId: first.id,
          title: 'پیگیری جابه‌جا‌شده', localStart: '2026-12-20T10:15', timezone: 'UTC' }, 'calendar-occurrence-edit');
        assert.equal(oneChanged.version, 3); assert.equal(oneChanged.occurrences[0]!.title, 'پیگیری جابه‌جا‌شده'); assert.equal(oneChanged.occurrences[0]!.exception, true);
        assert.equal(oneChanged.occurrences[1]!.title, 'پیگیری روزانه'); assert.ok(oneChanged.occurrences[1]!.completedAt);
        const seriesChanged = await calendar.change(actor, 'accounts', record.id, created.id, { scope: 'series', version: 3,
          schedule: { title: 'پیگیری هفتگی', localStart: '2026-12-15T09:00', timezone: 'UTC', frequency: 'weekly', count: 4 } }, 'calendar-series-edit');
        assert.equal(seriesChanged.version, 4); assert.equal(seriesChanged.occurrences.length, 4); assert.equal(seriesChanged.schedule.frequency, 'weekly');
        assert.equal(seriesChanged.occurrences[0]!.title, 'پیگیری جابه‌جا‌شده'); assert.equal(seriesChanged.occurrences[1]!.title, 'پیگیری روزانه');
        assert.ok(seriesChanged.occurrences[1]!.completedAt); assert.equal(seriesChanged.occurrences[2]!.title, 'پیگیری هفتگی');
        assert.equal(seriesChanged.occurrences[3]!.localStart, '2027-01-05T09:00');
        await assert.rejects(calendar.change(actor, 'accounts', record.id, created.id, { scope: 'series', version: 4,
          schedule: { title: 'کاهش خطرناک', localStart: '2026-12-15T09:00', timezone: 'UTC', frequency: 'once', count: 1 } }, 'calendar-protected'), { code: 'PROTECTED_OCCURRENCE' });
        await assert.rejects(calendar.change(actor, 'accounts', record.id, created.id, { scope: 'completion', version: 3, occurrenceId: second.id, completed: false }, 'calendar-stale'), { code: 'VERSION_CONFLICT' });
        await assert.rejects(calendar.change(actor, 'accounts', record.id, created.id, { scope: 'occurrence', version: 4, occurrenceId: second.id,
          title: 'تغییر وظیفه انجام‌شده', localStart: '2026-12-21T09:00', timezone: 'UTC' }, 'calendar-completed-edit'), { code: 'TASK_COMPLETED' });
        const reopened = await calendar.change(actor, 'accounts', record.id, created.id, { scope: 'completion', version: 4, occurrenceId: second.id, completed: false }, 'calendar-reopen');
        assert.equal(reopened.version, 5); assert.equal(reopened.occurrences[1]!.completedAt, null);
        const event = await calendar.create(actor, 'accounts', record.id, { kind: 'event', schedule: { title: 'جلسه', localStart: '2026-12-16T11:00', timezone: 'UTC', frequency: 'once', count: 1 } }, 'calendar-event');
        const firstPage = await calendar.list(actor, 'accounts', record.id, { limit: 1 });
        assert.equal(firstPage.items[0]!.id, created.id);
        assert.equal(firstPage.nextCursor, 1);
        const lastPage = await calendar.list(actor, 'accounts', record.id, { limit: 1, after: firstPage.nextCursor });
        assert.deepEqual(lastPage.items.map((item) => item.id), [event.id]);
        assert.equal(lastPage.nextCursor, null);
        await assert.rejects(calendar.change(actor, 'accounts', record.id, event.id, { scope: 'completion', version: 1, occurrenceId: event.occurrences[0]!.id, completed: true }, 'event-completion'), { code: 'INVALID_INPUT' });
        for (const localStart of ['2026-11-01T01:30', '2026-03-08T02:30'])
          await assert.rejects(calendar.create(actor, 'accounts', record.id, { kind: 'event', schedule: { title: 'زمان نامعتبر', localStart, timezone: 'America/New_York', frequency: 'once', count: 1 } }, 'calendar-invalid-time'), { code: 'INVALID_LOCAL_TIME' });
        await assert.rejects(calendar.create(actor, 'accounts', record.id, { kind: 'task', schedule: { title: 'ورودی اضافه', localStart: '2026-12-16T11:00', timezone: 'UTC', frequency: 'once', count: 1 }, forged: true }, 'calendar-forged'), { code: 'INVALID_INPUT' });
        const denied = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.filter((rule) => rule.resource !== 'crm.calendar.accounts') } };
        await assert.rejects(calendar.list(denied, 'accounts', record.id), { code: 'FORBIDDEN' });
        const masked = { ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: 'crm.calendar.accounts', actions: ['read' as const], effect: 'allow' as const, scope: 'tenant' as const, fields: ['*'], maskedFields: ['title'] }] } };
        await assert.rejects(calendar.list(masked, 'accounts', record.id), { code: 'FORBIDDEN' });
        const foreign = { ...actor, principal: { ...actor.principal, tenantId: randomUUID() } };
        await assert.rejects(calendar.list(foreign, 'accounts', record.id), { code: 'NOT_FOUND' });
        await records.remove(actor, 'accounts', record.id, 1, 'calendar-close');
        await assert.rejects(calendar.list(actor, 'accounts', record.id), { code: 'NOT_FOUND' });
        assert.equal(await identity.db.collection('crm_calendar_revisions').countDocuments({ seriesId: created.id }), 5);
        const audits = await identity.db.collection('identity_audit').find({ entityId: record.id, event: /^calendar\./ }).toArray();
        assert.deepEqual(audits.map((audit) => audit.event), ['calendar.created', 'calendar.completion', 'calendar.occurrence', 'calendar.series', 'calendar.completion', 'calendar.created']);
      });
      await suite.test('conversion conditions validate against metadata and enforce source status, edit and masked-field permissions', async () => {
        const payload = { kind: 'conversion', key: 'qualifiedAccount', label: 'تبدیل مشروط', sourceModule: 'leads', sourceVersion: lead.version,
          allowedWhen: [{ field: 'leadStage', values: ['ready'] }], targets: [{ moduleKey: 'accounts', moduleVersion: account.version, mappings: [{ source: 'leadName', target: 'accountName' }] }] };
        for (const [index, condition] of [{ field: 'unknownField', values: ['ready'] }, { field: 'leadStage', values: ['unknown'] }].entries()) {
          const invalid = await metadata.save(actor, { version: 0, payload: { ...payload, key: `invalidCondition${index}`, allowedWhen: [condition] } }, 'invalid-condition');
          await assert.rejects(metadata.publish(actor, invalid._id, invalid.version, 'invalid-condition'), { code: 'INVALID_DEFINITION' });
        }
        const qualified = await publish(payload);
        actor = (await identity.authenticate(token))!;
        const source = await records.create(actor, 'leads', { schemaVersion: lead.version, values: { leadName: 'مشروط' } }, 'condition-source');
        const count = await records.collection.countDocuments({ moduleKey: 'accounts' });
        await assert.rejects(convertRecord(records, actor, qualified.key, source.id, 1, 'invalid-state'), { code: 'CONVERSION_STATE_FORBIDDEN' });
        const ready = await records.update(actor, 'leads', source.id, { schemaVersion: lead.version, version: 1, values: { leadStage: 'ready' } }, 'ready');
        const masked = { ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: 'crm.leads', scope: 'tenant' as const, effect: 'allow' as const, fields: ['*'], maskedFields: ['leadStage'], actions: ['read' as const] }] } };
        await assert.rejects(convertRecord(records, masked, qualified.key, source.id, ready.version, 'masked-condition'), { code: 'FORBIDDEN' });
        const noEdit = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.map((rule) => rule.resource === 'crm.leads' ? { ...rule, actions: rule.actions.filter((action) => action !== 'update') } : rule) } };
        await assert.rejects(convertRecord(records, noEdit, qualified.key, source.id, ready.version, 'no-edit'), { code: 'NOT_FOUND' });
        assert.equal(await records.collection.countDocuments({ moduleKey: 'accounts' }), count);
        assert.equal((await records.get(actor, 'leads', source.id)).version, ready.version);
        assert.ok((await availableConversions(records, actor, 'leads')).some((entry) => entry.key === qualified.key));
        const noAction = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.filter((rule) => !rule.resource.startsWith('crm.convert.')) } };
        assert.deepEqual(await availableConversions(records, noAction, 'leads'), []);
        await convertRecord(records, actor, qualified.key, source.id, ready.version, 'qualified');
      });
      await suite.test('existing conversion targets preserve values, fill only empty fields and reject inaccessible destinations atomically', async () => {
        const fill = await publish({ kind: 'conversion', key: 'fillAccount', label: 'تکمیل مشتری', sourceModule: 'leads', sourceVersion: lead.version,
          targets: [{ moduleKey: 'accounts', moduleVersion: account.version, existingPolicy: 'fillEmpty', mappings: [{ source: 'leadName', target: 'accountName' }, { source: 'leadEmail', target: 'accountEmail' }] }] });
        actor = (await identity.authenticate(token))!;
        const existing = await records.create(actor, 'accounts', { schemaVersion: account.version, values: { accountName: 'نام حفظ‌شدنی' } }, 'existing');
        const source = await records.create(actor, 'leads', { schemaVersion: lead.version, values: { leadName: 'نام جدید', leadEmail: 'fixture@example.test' } }, 'fill-source');
        for (const action of ['read', 'update'] as const) {
          const denied = { ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: 'crm.accounts', scope: 'tenant' as const, effect: 'deny' as const, fields: ['accountEmail'], maskedFields: [], actions: [action] }] } };
          await assert.rejects(convertRecord(records, denied, fill.key, source.id, 1, 'target-denied', { accounts: existing.id }));
          assert.equal((await records.get(actor, 'accounts', existing.id)).version, 1);
          assert.equal((await records.get(actor, 'leads', source.id)).version, 1);
        }
        await assert.rejects(convertRecord(records, actor, fill.key, source.id, 1, 'unknown-target', { accounts: randomUUID() }), { code: 'NOT_FOUND' });
        const count = await records.collection.countDocuments({ moduleKey: 'accounts' });
        const linked = await convertRecord(records, actor, fill.key, source.id, 1, 'fill-existing', { accounts: existing.id });
        assert.equal(linked.targets[0]!.id, existing.id);
        const updated = await records.get(actor, 'accounts', existing.id);
        assert.equal(updated.values.accountName, 'نام حفظ‌شدنی'); assert.equal(updated.values.accountEmail, 'fixture@example.test');
        assert.equal(await records.collection.countDocuments({ moduleKey: 'accounts' }), count);
        const second = await records.create(actor, 'leads', { schemaVersion: lead.version, values: { leadName: 'فقط اتصال' } }, 'link-source');
        await convertRecord(records, actor, conversion.key, second.id, 1, 'link-existing', { accounts: existing.id });
        assert.equal((await records.get(actor, 'accounts', existing.id)).version, updated.version);
      });
      await suite.test('failure after the first conversion target rolls back every destination, source and audit entry', async () => {
        const contacts = await publish(moduleSchema.parse({ kind: 'module', key: 'contacts', label: 'مخاطب آزمایشی', titleField: 'contactName', fields: [{ id: randomUUID(), apiKey: 'contactName', label: 'نام مخاطب', type: 'text', required: true }] }));
        const multi = await publish({ kind: 'conversion', key: 'multiTarget', label: 'چند مقصد', sourceModule: 'leads', sourceVersion: lead.version,
          targets: [{ moduleKey: 'accounts', moduleVersion: account.version, mappings: [{ source: 'leadName', target: 'accountName' }] }, { moduleKey: 'contacts', moduleVersion: contacts.version, mappings: [{ source: 'leadName', target: 'contactName' }] }] });
        actor = (await identity.authenticate(token))!;
        const source = await records.create(actor, 'leads', { schemaVersion: lead.version, values: { leadName: 'اتمیک' } }, 'multi-source');
        const recordsBefore = await records.collection.countDocuments({}), auditBefore = await identity.db.collection('identity_audit').countDocuments({});
        const originalAudit = identity.audit.bind(identity);
        let writes = 0;
        identity.audit = async (...args: Parameters<IdentityService['audit']>) => { await originalAudit(...args); if (args[2] === 'record.created' && ++writes === 2) throw new Error('injected conversion failure'); };
        try { await assert.rejects(convertRecord(records, actor, multi.key, source.id, 1, 'atomic-failure'), /injected conversion failure/); }
        finally { identity.audit = originalAudit; }
        assert.equal(writes, 2);
        assert.equal(await records.collection.countDocuments({}), recordsBefore);
        assert.equal(await identity.db.collection('identity_audit').countDocuments({}), auditBefore);
        assert.equal((await records.get(actor, 'leads', source.id)).version, 1);
      });
      await suite.test('metadata hierarchy enforces paths, scopes, subtree depth, concurrent cycle prevention and safe closing', async () => {
        const tree = await publish(moduleSchema.parse({ kind: 'module', key: 'accountTree', label: 'ساختار حساب آزمایشی', titleField: 'treeName', hierarchy: { parentField: 'treeParent', maximumDepth: 4 }, fields: [
          { id: randomUUID(), apiKey: 'treeName', label: 'نام سفارشی حساب', type: 'text', required: true, searchable: true },
          { id: randomUUID(), apiKey: 'treeParent', label: 'حساب بالادست', type: 'relation', targetModule: 'accountTree' },
        ] }));
        const closing = await publish({ kind: 'conversion', key: 'treeClosing', label: 'تبدیل حساب ساختاری', sourceModule: tree.key, sourceVersion: tree.version, targets: [{ moduleKey: 'accounts', moduleVersion: account.version, mappings: [{ source: 'treeName', target: 'accountName' }] }] });
        actor = (await identity.authenticate(token))!;
        const create = (name: string, parent?: string) => records.create(actor, tree.key, { schemaVersion: tree.version, values: { treeName: name, ...(parent ? { treeParent: parent } : {}) } }, 'tree');
        const root = await create('گروه مادر'), other = await create('گروه دوم'), child = await create('شرکت فرزند', root.id), grandchild = await create('شعبه', child.id), leaf = await create('واحد', grandchild.id);
        const path = await recordHierarchy(records, actor, tree.key, grandchild.id);
        assert.deepEqual(path.ancestors.map((item) => item.label), ['گروه مادر', 'شرکت فرزند']);
        assert.deepEqual(path.children.map((item) => item.label), ['واحد']);
        const count = await records.collection.countDocuments({ moduleKey: tree.key });
        await assert.rejects(create('عمق نامعتبر', leaf.id), { code: 'HIERARCHY_DEPTH_LIMIT' });
        await assert.rejects(records.update(actor, tree.key, root.id, { schemaVersion: tree.version, version: 1, values: { treeParent: leaf.id } }, 'cycle'), { code: 'HIERARCHY_CYCLE' });
        await assert.rejects(records.update(actor, tree.key, root.id, { schemaVersion: tree.version, version: 1, values: { treeParent: other.id } }, 'subtree-depth'), { code: 'HIERARCHY_DEPTH_LIMIT' });
        assert.equal((await records.get(actor, tree.key, root.id)).version, 1);
        assert.equal(await records.collection.countDocuments({ moduleKey: tree.key }), count);
        const hiddenParent = { ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: `crm.${tree.key}`, scope: 'tenant' as const, effect: 'allow' as const, fields: ['*'], maskedFields: ['treeParent'], actions: ['read' as const] }] } };
        await assert.rejects(recordHierarchy(records, hiddenParent, tree.key, grandchild.id), { code: 'FORBIDDEN' });
        const foreign = { ...actor, principal: { ...actor.principal, tenantId: randomUUID() } };
        await assert.rejects(recordHierarchy(records, foreign, tree.key, root.id), { code: 'NOT_FOUND' });
        await records.collection.updateOne({ _id: child.id }, { $set: { ownerId: randomUUID() } });
        const own = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.filter((rule) => rule.resource !== `crm.${tree.key}`).concat([{ resource: `crm.${tree.key}`, scope: 'own', effect: 'allow', fields: ['*'], maskedFields: [], actions: ['read'] }]) } };
        assert.deepEqual((await recordHierarchy(records, own, tree.key, root.id)).children, []);
        await assert.rejects(records.remove(actor, tree.key, root.id, 1, 'delete-parent'), { code: 'HIERARCHY_HAS_CHILDREN' });
        const accountsBefore = await records.collection.countDocuments({ moduleKey: 'accounts' });
        await assert.rejects(convertRecord(records, actor, closing.key, root.id, 1, 'close-parent'), { code: 'HIERARCHY_HAS_CHILDREN' });
        assert.equal(await records.collection.countDocuments({ moduleKey: 'accounts' }), accountsBefore);
        const first = await create('هم‌زمان اول'), second = await create('هم‌زمان دوم');
        const changes = await Promise.allSettled([
          records.update(actor, tree.key, first.id, { schemaVersion: tree.version, version: 1, values: { treeParent: second.id } }, 'parallel-first'),
          records.update(actor, tree.key, second.id, { schemaVersion: tree.version, version: 1, values: { treeParent: first.id } }, 'parallel-second'),
        ]);
        assert.equal(changes.filter((change) => change.status === 'fulfilled').length, 1);
        const rejected = changes.find((change) => change.status === 'rejected');
        assert.equal(rejected?.status === 'rejected' ? (rejected.reason as { code: string }).code : '', 'HIERARCHY_CYCLE');
        await recordHierarchy(records, actor, tree.key, first.id); await recordHierarchy(records, actor, tree.key, second.id);
        await records.remove(actor, tree.key, leaf.id, 1, 'delete-leaf');
        await convertRecord(records, actor, closing.key, grandchild.id, 1, 'close-leaf');
        assert.deepEqual((await recordHierarchy(records, actor, tree.key, child.id)).children, []);
        if (tree.payload.kind !== 'module') throw new Error('fixture invariant');
        const draft = await metadata.save(actor, { version: tree.version, payload: { ...tree.payload, hierarchy: { parentField: 'treeParent', maximumDepth: 3 } } }, 'change-tree', tree._id);
        await assert.rejects(metadata.publish(actor, draft._id, draft.version, 'change-tree'), { code: 'INVALID_DEFINITION' });
        assert.equal((await metadata.module(actor.principal.tenantId, tree.key)).definition.hierarchy?.maximumDepth, 4);
      });
      let parentId = '';
      await suite.test('catalog enforces category ancestry, exact values, SKU and variant uniqueness without orphan writes', async () => {
        const item = (sku: string, color: string, parentId: string | null = null) => ({ categoryKey: 'child', parentId, record: { schemaVersion: products.version, values: { productName: sku, productSku: sku, productColor: color, productAmount: '9007199254740993' } } });
        const parent = await catalog.create(actor, 'testCatalog', item('PARENT', 'base'), 'parent'); parentId = parent.id;
        await catalog.create(actor, 'testCatalog', item('RED', 'red', parent.id), 'red');
        const count = await records.collection.countDocuments({ moduleKey: 'products' });
        await assert.rejects(catalog.create(actor, 'testCatalog', item('red', 'blue', parent.id), 'duplicate-sku'));
        await assert.rejects(catalog.create(actor, 'testCatalog', item('OTHER', 'red', parent.id), 'duplicate-variant'));
        assert.equal(await records.collection.countDocuments({ moduleKey: 'products' }), count);
        assert.equal((await catalog.list(actor, 'testCatalog', { categoryKey: 'root' })).items.length, 2);
        assert.equal((await catalog.attributes(actor, 'testCatalog', parent.id)).find((attribute) => attribute.apiKey === 'productAmount')?.value, '9007199254740993');
        assert.equal((await catalog.movePreview(actor, 'testCatalog', 'root')).visibleProducts, 2);
      });
      await suite.test('dry-run writes no business records; commit resumes from checkpoint and rechecks current permissions', async () => {
        await publish({ kind: 'importProfile', key: 'productImport', label: 'ورود آزمایشی', moduleKey: 'products', moduleVersion: products.version, mappings: [
          { column: 'نام', field: 'productName' }, { column: 'کد', field: 'productSku', transform: 'trim' }, { column: 'مبلغ', field: 'productAmount', transform: 'digits' },
        ], duplicateField: 'productSku', duplicatePolicy: 'skip' });
        actor = (await identity.authenticate(token))!;
        const uploaded = await imports.upload(actor, { profileKey: 'productImport', format: 'csv', base64: Buffer.from('نام,کد,مبلغ\nیک,ONE,۱۲۳\nدو,TWO,456\nنامعتبر,BAD,1.5\nتکراری,ONE,999').toString('base64') }, 'upload');
        const before = await records.collection.countDocuments({ moduleKey: 'products' });
        await imports.execute(actor.user.tenantId, uploaded.id, new AbortController().signal);
        let state = await imports.status(actor, uploaded.id);
        assert.equal(state.state, 'ready'); assert.equal(state.rows.filter((row) => row.state === 'invalid').length, 1);
        assert.equal(await records.collection.countDocuments({ moduleKey: 'products' }), before);
        await assert.rejects(imports.start(actor, uploaded.id, state.version, false, 'unconfirmed'));
        await imports.start(actor, uploaded.id, state.version, true, 'start');
        const roles = identity.db.collection<Role>('identity_roles'), root = await roles.findOne({ _id: actor.roles[0]!._id });
        assert.ok(root);
        await roles.updateOne({ _id: root._id }, { $set: { rules: root.rules.filter((rule) => rule.resource !== 'crm.products') } });
        await assert.rejects(imports.execute(actor.user.tenantId, uploaded.id, new AbortController().signal), { code: 'FORBIDDEN' });
        await roles.updateOne({ _id: root._id }, { $set: { rules: root.rules } });
        const controller = new AbortController(), originalAudit = identity.audit.bind(identity);
        identity.audit = async (...args: Parameters<IdentityService['audit']>) => { await originalAudit(...args); if (args[2] === 'record.created') controller.abort(); };
        await assert.rejects(imports.execute(actor.user.tenantId, uploaded.id, controller.signal));
        identity.audit = originalAudit;
        state = await imports.status(actor, uploaded.id); assert.equal(state.commitIndex, 1);
        await imports.execute(actor.user.tenantId, uploaded.id, new AbortController().signal);
        await imports.execute(actor.user.tenantId, uploaded.id, new AbortController().signal);
        state = await imports.status(actor, uploaded.id); assert.equal(state.state, 'completed');
        assert.deepEqual(state.rows.map((row) => row.state), ['created', 'created', 'skipped', 'skipped']);
        assert.equal(await records.collection.countDocuments({ moduleKey: 'products' }), before + 2);
      });
      await suite.test('reports aggregate exact currency, enforce field scope, protect export and flag stale schema', async () => {
        await publish({ kind: 'report', key: 'amountReport', label: 'جمع آزمایشی', description: 'جمع مبالغ آزمایشی به ریال؛ KPI سازمان نیست', moduleKey: 'products', moduleVersion: products.version, columns: [], filters: [], groupBy: [], measures: [{ key: 'totalAmount', label: 'جمع', operation: 'sum', field: 'productAmount' }], timezone: 'Asia/Tehran' });
        const result = await reports.run(actor, 'amountReport');
        assert.equal(result.rows[0]!.totalAmount, '18014398509482565'); assert.equal(result.units.totalAmount, 'IRR');
        const denied = { ...actor, principal: { ...actor.principal, rules: [...actor.principal.rules, { resource: 'crm.products', scope: 'tenant' as const, effect: 'deny' as const, fields: ['productAmount'], maskedFields: [], actions: ['read' as const] }] } };
        assert.deepEqual((await reports.run(denied, 'amountReport')).rows, []);
        const noExport = { ...actor, principal: { ...actor.principal, rules: actor.principal.rules.map((rule) => ({ ...rule, actions: rule.actions.filter((action) => action !== 'export') })) } };
        await assert.rejects(reports.export(noExport, 'amountReport'), { code: 'FORBIDDEN' });
        assert.match(await reports.export(actor, 'amountReport'), /18014398509482565/);
        await publish({ kind: 'report', key: 'colorReport', label: 'گروه رنگ', moduleKey: 'products', moduleVersion: products.version, groupBy: ['productColor'], measures: [{ key: 'colorAmount', label: 'جمع', operation: 'sum', field: 'productAmount' }], timezone: 'Asia/Tehran' });
        const line = await metadata.save(actor, { version: 0, payload: { kind: 'dashboard', key: 'invalidLine', label: 'خطی نامعتبر', widgets: [{ key: 'line', title: 'خطی', reportKey: 'colorReport', view: 'line' }] } }, 'invalid-line');
        await assert.rejects(metadata.publish(actor, line._id, line.version, 'invalid-line'), { code: 'INVALID_DEFINITION' });
        await assert.rejects(metadata.save(actor, { version: 0, payload: { kind: 'dashboard', key: 'invalidFunnel', label: 'قیف نامعتبر', widgets: [{ key: 'funnel', title: 'قیف', reportKey: 'colorReport', view: 'funnel' }] } }, 'invalid-funnel'));
        await publish({ kind: 'dashboard', key: 'colorFunnel', label: 'قیف آزمایشی', widgets: [{ key: 'funnel', title: 'ترتیب رنگ آزمایشی', reportKey: 'colorReport', view: 'funnel', sequence: ['base', 'red'] }] });
        assert.deepEqual((await reports.dashboard(actor, 'colorFunnel')).widgets[0]!.widget.sequence, ['base', 'red']);
        if (products.payload.kind !== 'module') throw new Error('fixture invariant');
        const updated = await metadata.save(actor, { version: products.version, payload: { ...products.payload, fields: [...products.payload.fields, { id: randomUUID(), apiKey: 'productNote', label: 'توضیح', type: 'text' }] } }, 'schema-change', products._id);
        await metadata.publish(actor, updated._id, updated.version, 'schema-change');
        await assert.rejects(reports.run(actor, 'amountReport'), { code: 'REPORT_SCHEMA_CONFLICT' });
        assert.ok(parentId);
      });
    } finally { await identity.db.dropDatabase(); }
  });
});
