import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { ClientSession } from 'mongodb';
import type { IdentityService } from '../identity/service';
import { invalidInput, conflict, duplicate } from '../identity/service';
import { canField, canRecord, permissionFilter } from '../identity/permissions';
import type { IdentityContext } from '../identity/types';
import { ApplicationError } from '../runtime/http';
import { MongoJobQueue } from '../runtime/queue';
import { RecordService } from '../records/service';
import { CatalogService } from '../catalog/service';
import { parseField } from '../records/values';
import type { ImportProfile } from './schema';
import { parseImport } from './parse';
import { missing } from '../metadata/service';

interface ImportRun { _id: string; tenantId: string; ownerId: string; securityVersion: number; profile: ImportProfile; profileVersion: number; checksum: string; headers: string[]; count: number; previewIndex: number; commitIndex: number; state: 'preview' | 'ready' | 'running' | 'completed'; generation: number; version: number; createdAt: Date }
interface ImportRow { _id: string; tenantId: string; runId: string; index: number; cells: string[]; state: 'pending' | 'ready' | 'invalid' | 'created' | 'updated' | 'skipped' | 'failed'; code?: string; recordId?: string }
const uploadSchema = z.object({ profileKey: z.string().min(2).max(64), format: z.enum(['csv', 'xlsx']), sheet: z.string().max(200).optional(), base64: z.string().max(2800000) }).strict();
export class ImportService {
  readonly records; readonly catalog; readonly queue;
  constructor(readonly identity: IdentityService) {
    this.records = new RecordService(identity); this.catalog = new CatalogService(identity);
    this.queue = new MongoJobQueue(identity.db, new Set(['runtime.check', 'imports.execute']));
  }
  get runs() { return this.identity.db.collection<ImportRun>('import_runs'); }
  get rows() { return this.identity.db.collection<ImportRow>('import_rows'); }
  async initialize() {
    await this.runs.createIndex({ tenantId: 1, ownerId: 1, createdAt: -1 });
    await this.rows.createIndex({ tenantId: 1, runId: 1, index: 1 }, { unique: true });
    await this.queue.ensureIndexes();
  }
  private authorize(context: IdentityContext, profile: ImportProfile) {
    if (!canRecord(context.principal, this.records.resource(profile.moduleKey), 'import', { _id: 'import', tenantId: context.principal.tenantId, ownerId: context.user._id })) throw new ApplicationError('FORBIDDEN', 403, 'واردسازی این ماژول مجاز نیست');
  }
  async upload(context: IdentityContext, input: unknown, requestId: string) {
    const parsed = uploadSchema.safeParse(input); if (!parsed.success) invalidInput();
    await this.identity.budget('imports.upload', context.user._id, 5, 60000);
    const release = await this.records.metadata.published(context.principal.tenantId, 'importProfile', parsed.data.profileKey);
    if (release.payload.kind !== 'importProfile' || !this.records.metadata.inScope(context, release)) missing();
    const profile = release.payload; this.authorize(context, profile);
    const buffer = Buffer.from(parsed.data.base64, 'base64');
    if (buffer.toString('base64') !== parsed.data.base64) invalidInput();
    const table = await parseImport(buffer, parsed.data.format, parsed.data.sheet);
    if (profile.mappings.some((mapping) => !table.headers.includes(mapping.column)) || profile.categoryColumn && !table.headers.includes(profile.categoryColumn)) invalidInput();
    const run: ImportRun = { _id: randomUUID(), tenantId: context.principal.tenantId, ownerId: context.user._id, securityVersion: context.user.securityVersion, profile, profileVersion: release.version,
      checksum: createHash('sha256').update(buffer).digest('hex'), headers: table.headers, count: table.rows.length, previewIndex: 0, commitIndex: 0, state: 'preview', generation: 1, version: 1, createdAt: this.identity.now() };
    await this.identity.transaction(async (session) => {
      await this.runs.insertOne(run, { session });
      await this.rows.insertMany(table.rows.map((cells, index) => ({ _id: randomUUID(), tenantId: run.tenantId, runId: run._id, index, cells, state: 'pending' })), { session });
      await this.identity.audit(run.tenantId, context.user._id, 'import.uploaded', run._id, requestId, [], session);
    });
    await this.enqueue(run);
    return { id: run._id, state: run.state, count: run.count, headers: run.headers };
  }
  private async owned(context: IdentityContext, id: string) {
    const run = await this.runs.findOne({ _id: id, tenantId: context.principal.tenantId, ownerId: context.user._id });
    if (!run) missing(); this.authorize(context, run.profile); return run;
  }
  async status(context: IdentityContext, id: string) {
    const run = await this.owned(context, id);
    const rows = await this.rows.find({ tenantId: run.tenantId, runId: id }, { projection: { cells: 0 } }).sort({ index: 1 }).limit(5000).toArray();
    return { id, state: run.state, version: run.version, count: run.count, previewIndex: run.previewIndex, commitIndex: run.commitIndex, checksum: run.checksum, rows };
  }
  private enqueue(run: ImportRun) { return this.queue.enqueue({ tenantId: run.tenantId, idempotencyKey: `import:${run._id}:${run.state}:${run.generation}`, type: 'imports.execute', payload: { runId: run._id }, maxAttempts: 3 }); }
  async start(context: IdentityContext, id: string, version: number, acceptInvalidRows: boolean, requestId: string) {
    const run = await this.owned(context, id);
    if (run.version !== version || run.state !== 'ready') conflict();
    if (!acceptInvalidRows && await this.rows.countDocuments({ tenantId: run.tenantId, runId: id, state: 'invalid' })) throw new ApplicationError('IMPORT_HAS_ERRORS', 409, 'ردیف نامعتبر وجود دارد؛ گزارش را بازبینی و رد شدن این ردیف‌ها را تأیید کنید');
    const updated = await this.runs.findOneAndUpdate({ _id: id, tenantId: run.tenantId, version, state: 'ready' }, { $set: { state: 'running', securityVersion: context.user.securityVersion }, $inc: { version: 1, generation: 1 } }, { returnDocument: 'after' });
    if (!updated) conflict();
    await this.identity.audit(run.tenantId, context.user._id, 'import.started', id, requestId, [], undefined);
    await this.enqueue(updated); return this.status(context, id);
  }
  async resume(context: IdentityContext, id: string) {
    const run = await this.owned(context, id);
    if (!['preview', 'running'].includes(run.state)) conflict();
    // A new queue attempt resumes the durable row checkpoint; completed rows are never replayed.
    const updated = await this.runs.findOneAndUpdate({ _id: id, version: run.version }, { $set: { securityVersion: context.user.securityVersion }, $inc: { generation: 1, version: 1 } }, { returnDocument: 'after' });
    if (!updated) conflict(); await this.enqueue(updated); return this.status(context, id);
  }
  private async values(context: IdentityContext, run: ImportRun, row: ImportRow) {
    const schema = await this.records.metadata.module(run.tenantId, run.profile.moduleKey);
    if (schema.version !== run.profile.moduleVersion) throw new ApplicationError('SCHEMA_CONFLICT', 409, 'نسخه ماژول واردسازی تغییر کرده است');
    const values = Object.create(null) as Record<string, unknown>;
    for (const mapping of run.profile.mappings) {
      const field = schema.definition.fields.find((field) => field.apiKey === mapping.field);
      if (!field) invalidInput();
      let value: unknown = row.cells[run.headers.indexOf(mapping.column)]!;
      if (mapping.transform === 'trim') value = (value as string).trim();
      if (mapping.transform === 'digits') value = (value as string).replace(/[۰-۹٠-٩]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.includes(digit) ? '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit) : '٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
      if (field.type === 'integer' && value !== '' && /^-?\d+$/.test(value as string)) value = Number(value);
      if (field.type === 'boolean' && ['true', 'false'].includes(value as string)) value = value === 'true';
      values[field.apiKey] = parseField(field, value, await this.records.options(context, field));
    }
    return values;
  }
  async execute(tenantId: string, id: string, signal: AbortSignal) {
    let run = await this.runs.findOne({ _id: id, tenantId }); if (!run) missing();
    while (['preview', 'running'].includes(run.state)) {
      signal.throwIfAborted();
      const actor = await this.identity.backgroundContext(tenantId, run.ownerId, run.securityVersion); this.authorize(actor, run.profile);
      const preview = run.state === 'preview', index = preview ? run.previewIndex : run.commitIndex;
      if (index >= run.count) {
        await this.runs.updateOne({ _id: id, tenantId, version: run.version }, { $set: { state: preview ? 'ready' : 'completed' }, $inc: { version: 1 } });
      } else {
        try { await this.identity.transaction(async (session) => {
          const current = await this.runs.findOne({ _id: id, tenantId, version: run!.version }, { session }); if (!current) return;
          const row = await this.rows.findOne({ runId: id, tenantId, index }, { session }); if (!row) throw new Error('Import row invariant failed');
          let state: ImportRow['state'] = preview ? 'ready' : row.state === 'invalid' ? 'skipped' : 'created', recordId: string | undefined;
          if (state !== 'skipped') {
            const result = await this.apply(actor, current, row, preview, session); state = result.state; recordId = result.recordId;
          }
          await this.rows.updateOne({ _id: row._id, tenantId }, { $set: { state, ...(recordId ? { recordId } : {}) } }, { session });
          const result = await this.runs.updateOne({ _id: id, tenantId, version: current.version }, { $inc: { [preview ? 'previewIndex' : 'commitIndex']: 1, version: 1 } }, { session });
          if (!result.matchedCount) conflict();
        }); } catch (error) {
          if (!(error instanceof ApplicationError) && !duplicate(error)) throw error;
          if (error instanceof ApplicationError && (error.status === 403 || error.code === 'SCHEMA_CONFLICT')) throw error;
          await this.identity.transaction(async (session) => {
            const result = await this.runs.updateOne({ _id: id, tenantId, version: run!.version }, { $inc: { [preview ? 'previewIndex' : 'commitIndex']: 1, version: 1 } }, { session });
            if (!result.matchedCount) return;
            await this.rows.updateOne({ runId: id, tenantId, index }, { $set: { state: preview ? 'invalid' : 'failed', code: error instanceof ApplicationError ? error.code : 'DUPLICATE_PRODUCT' } }, { session });
          });
        }
      }
      run = await this.runs.findOne({ _id: id, tenantId }); if (!run) missing();
    }
  }
  private async apply(context: IdentityContext, run: ImportRun, row: ImportRow, preview: boolean, session: ClientSession): Promise<{ state: ImportRow['state']; recordId?: string }> {
    const values = await this.values(context, run, row), profile = run.profile;
    let previous = null;
    if (profile.duplicateField && profile.duplicatePolicy !== 'create') {
      const envelope = { _id: 'import', tenantId: run.tenantId, ownerId: run.ownerId };
      if (!canField(context.principal, this.records.resource(profile.moduleKey), 'read', envelope, profile.duplicateField)) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی کلید تشخیص تکرار کافی نیست');
      const query = await this.records.filter(context, profile.moduleKey, { filters: [{ field: profile.duplicateField, operator: 'eq', value: values[profile.duplicateField] }] });
      const matches = await this.records.collection.find(query, { session }).limit(2).toArray();
      if (matches.length > 1) throw new ApplicationError('AMBIGUOUS_DUPLICATE', 400, 'بیش از یک رکورد مطابق وجود دارد');
      previous = matches[0] ?? null;
      if (previous && profile.duplicatePolicy === 'skip') return { state: 'skipped' };
      if (previous && !canRecord(context.principal, this.records.resource(profile.moduleKey), 'update', previous)) throw new ApplicationError('FORBIDDEN', 403, 'به‌روزرسانی رکورد تکراری مجاز نیست');
    }
    const input = { schemaVersion: profile.moduleVersion, values, ...(profile.formKey ? { formKey: profile.formKey, formVersion: profile.formVersion } : {}), ...(previous ? { version: previous.version } : {}) };
    if (preview) {
      if (profile.catalogKey) await this.catalog.createInSession(context, profile.catalogKey, { categoryKey: row.cells[run.headers.indexOf(profile.categoryColumn!)], record: input }, run._id, session, true);
      else await this.records.build(context, profile.moduleKey, input, previous, session);
      return { state: 'ready' };
    }
    if (previous) {
      // Update in the row transaction so checkpoint and business write commit together.
      const record = await this.records.build(context, profile.moduleKey, input, previous, session);
      const result = await this.records.collection.replaceOne({ ...permissionFilter(context.principal, this.records.resource(profile.moduleKey), 'update'), _id: previous._id, version: previous.version }, record, { session });
      if (!result.matchedCount) conflict();
      await this.identity.audit(run.tenantId, context.user._id, 'record.updated', record._id, run._id, Object.keys(values), session);
      return { state: 'updated', recordId: record._id };
    }
    if (profile.catalogKey) {
      const result = await this.catalog.createInSession(context, profile.catalogKey, { categoryKey: row.cells[run.headers.indexOf(profile.categoryColumn!)], record: input }, run._id, session);
      return { state: 'created', recordId: result.id };
    }
    const result = await this.records.createInSession(context, profile.moduleKey, input, run._id, session);
    return { state: 'created', recordId: result._id };
  }
}
