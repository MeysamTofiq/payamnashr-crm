import { randomUUID } from 'node:crypto';
import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import type { IdentityContext } from '../identity/types';
import { canField, isFieldMasked, type PermissionAction } from '../identity/permissions';
import { conflict, invalidInput } from '../identity/service';
import { missing } from '../metadata/service';
import { ApplicationError } from '../runtime/http';
import type { CrmRecord, RecordService } from './service';

const body = z.string().trim().min(1).max(10000), reason = z.string().trim().min(1).max(500);
const createSchema = z.object({ body, parentId: z.uuid().optional() }).strict();
const changeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('edit'), version: z.number().int().positive(), body, reason }).strict(),
  z.object({ action: z.literal('deactivate'), version: z.number().int().positive(), reason }).strict(),
]);
const pageSchema = z.object({ after: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(50).default(20) }).strict();
export function notePageQuery(request: Request) {
  const params = new URL(request.url).searchParams;
  if (Array.from(params.keys()).some((key) => !['after', 'limit'].includes(key) || params.getAll(key).length !== 1)) invalidInput();
  return Object.fromEntries(Array.from(params, ([key, value]) => [key, /^\d+$/.test(value) ? Number(value) : NaN]));
}
export interface RecordNote {
  _id: string; tenantId: string; moduleKey: string; recordId: string; parentId?: string; position: number;
  authorId: string; authorName: string; body: string; version: number; active: boolean; createdAt: Date; updatedAt: Date;
}
interface NoteRevision {
  _id: string; tenantId: string; noteId: string; version: number; body: string; active: boolean;
  actorId: string; actorName: string; at: Date; reason: string | null;
}

export class NoteService {
  constructor(readonly records: RecordService) {}
  get identity() { return this.records.identity; }
  get collection() { return this.identity.db.collection<RecordNote>('crm_notes'); }
  get revisions() { return this.identity.db.collection<NoteRevision>('crm_note_revisions'); }
  resource(moduleKey: string) { return `crm.notes.${moduleKey}`; }
  allowed(context: IdentityContext, record: CrmRecord, action: PermissionAction) {
    const resource = this.resource(record.moduleKey);
    return canField(context.principal, resource, action, record, 'body') && !isFieldMasked(context.principal, resource, action, record, 'body');
  }
  private require(context: IdentityContext, record: CrmRecord, action: PermissionAction) {
    if (!this.allowed(context, record, action)) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی به یادداشت این پرونده مجاز نیست');
  }
  private filter(record: CrmRecord) { return { tenantId: record.tenantId, moduleKey: record.moduleKey, recordId: record._id }; }
  private async note(record: CrmRecord, id: string, session?: ClientSession) {
    if (!z.uuid().safeParse(id).success) invalidInput();
    const note = await this.collection.findOne({ ...this.filter(record), _id: id }, session ? { session } : {});
    if (!note) missing(); return note;
  }
  private publicNote(context: IdentityContext, record: CrmRecord, note: RecordNote) {
    return { id: note._id, parentId: note.parentId, position: note.position, authorId: note.authorId, authorName: note.authorName,
      body: note.active ? note.body : null, version: note.version, active: note.active, createdAt: note.createdAt, updatedAt: note.updatedAt,
      canEdit: note.active && note.authorId === context.user._id && this.allowed(context, record, 'update'),
      canDeactivate: note.active && note.authorId === context.user._id && this.allowed(context, record, 'delete') };
  }
  private async touch(record: CrmRecord, session: ClientSession) {
    // Writing the parent serializes note mutations with record deletion/conversion, even without a hierarchy.
    const current = await this.records.collection.findOneAndUpdate({ _id: record._id, tenantId: record.tenantId,
      deletedAt: { $exists: false }, convertedTo: { $exists: false } }, { $inc: { notesRevision: 1 } }, { session, returnDocument: 'after' });
    if (!current) missing(); return current.notesRevision!;
  }
  private async revision(context: IdentityContext, note: RecordNote, reason: string | null, session: ClientSession) {
    await this.revisions.insertOne({ _id: randomUUID(), tenantId: note.tenantId, noteId: note._id, version: note.version,
      body: note.body, active: note.active, actorId: context.user._id, actorName: context.user.displayName, at: note.updatedAt, reason }, { session });
  }
  async list(context: IdentityContext, moduleKey: string, recordId: string, input: unknown = {}) {
    const parsed = pageSchema.safeParse(input); if (!parsed.success) invalidInput();
    const record = await this.records.raw(context, moduleKey, recordId); this.require(context, record, 'read');
    const { after, limit } = parsed.data;
    const notes = await this.collection.find({ ...this.filter(record), position: { $gt: after } }).sort({ position: 1 }).limit(limit + 1).maxTimeMS(5000).toArray();
    return { items: notes.slice(0, limit).map((note) => this.publicNote(context, record, note)),
      nextCursor: notes.length > limit ? notes[limit - 1]!.position : null, canCreate: this.allowed(context, record, 'create') };
  }
  async create(context: IdentityContext, moduleKey: string, recordId: string, input: unknown, requestId: string) {
    const parsed = createSchema.safeParse(input); if (!parsed.success) invalidInput();
    return this.identity.transaction(async (session) => {
      const record = await this.records.raw(context, moduleKey, recordId, 'read', session);
      this.require(context, record, 'read'); this.require(context, record, 'create');
      if (parsed.data.parentId && !(await this.note(record, parsed.data.parentId, session)).active)
        throw new ApplicationError('NOTE_PARENT_INACTIVE', 409, 'پاسخ به یادداشت غیرفعال مجاز نیست');
      const position = await this.touch(record, session), now = this.identity.now();
      const note: RecordNote = { _id: randomUUID(), ...this.filter(record), body: parsed.data.body,
        ...(parsed.data.parentId ? { parentId: parsed.data.parentId } : {}), position, authorId: context.user._id,
        authorName: context.user.displayName, version: 1, active: true, createdAt: now, updatedAt: now };
      await this.collection.insertOne(note, { session }); await this.revision(context, note, null, session);
      await this.identity.audit(record.tenantId, context.user._id, 'note.created', recordId, requestId, ['body'], session);
      return this.publicNote(context, record, note);
    });
  }
  async change(context: IdentityContext, moduleKey: string, recordId: string, id: string, input: unknown, requestId: string) {
    const parsed = changeSchema.safeParse(input); if (!parsed.success) invalidInput();
    return this.identity.transaction(async (session) => {
      const record = await this.records.raw(context, moduleKey, recordId, 'read', session); this.require(context, record, 'read');
      const note = await this.note(record, id, session), change = parsed.data;
      this.require(context, record, change.action === 'edit' ? 'update' : 'delete');
      if (note.authorId !== context.user._id) throw new ApplicationError('FORBIDDEN', 403, 'تغییر یادداشت فقط برای نویسنده مجاز است');
      if (note.version !== change.version) conflict();
      if (!note.active) throw new ApplicationError('NOTE_INACTIVE', 409, 'یادداشت غیرفعال قابل تغییر نیست');
      await this.touch(record, session);
      const updated = { ...note, body: change.action === 'edit' ? change.body : note.body,
        active: change.action === 'edit', version: note.version + 1, updatedAt: this.identity.now() };
      const result = await this.collection.replaceOne({ ...this.filter(record), _id: id, version: change.version, active: true }, updated, { session });
      if (!result.matchedCount) conflict();
      await this.revision(context, updated, change.reason, session);
      await this.identity.audit(record.tenantId, context.user._id, change.action === 'edit' ? 'note.updated' : 'note.deactivated', recordId, requestId, ['body'], session);
      return this.publicNote(context, record, updated);
    });
  }
  async history(context: IdentityContext, moduleKey: string, recordId: string, id: string, input: unknown = {}) {
    const parsed = pageSchema.safeParse(input); if (!parsed.success) invalidInput();
    const record = await this.records.raw(context, moduleKey, recordId); this.require(context, record, 'read');
    const note = await this.note(record, id), { after, limit } = parsed.data;
    const revisions = await this.revisions.find({ tenantId: record.tenantId, noteId: note._id, version: { $gt: after } }).sort({ version: 1 }).limit(limit + 1).maxTimeMS(5000).toArray();
    return { items: revisions.slice(0, limit).map(({ version, body, active, actorId, actorName, at, reason }) => ({ version, body, active, actorId, actorName, at, reason })),
      nextCursor: revisions.length > limit ? revisions[limit - 1]!.version : null };
  }
}
