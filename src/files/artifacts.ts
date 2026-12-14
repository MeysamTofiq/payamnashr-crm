import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FileStorage } from '../runtime/storage';
import { ApplicationError } from '../runtime/http';
import type { IdentityService } from '../identity/service';
import { invalidInput } from '../identity/service';
import type { IdentityContext } from '../identity/types';
import { canField, fieldQueryFilter, isFieldMasked } from '../identity/permissions';
import { RecordService } from '../records/service';
import { missing } from '../metadata/service';
import { apiKey } from '../metadata/primitives';
interface Artifact { _id: string; tenantId: string; ownerId: string; moduleKey: string; fieldKey: string; key: string; name: string; bytes: number; mediaType: string; checksum: string; createdAt: Date }
export function detectMedia(buffer: Buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'image/jpeg';
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buffer.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  return 'application/octet-stream';
}
export class ArtifactService {
  readonly records;
  constructor(readonly identity: IdentityService, readonly storage: FileStorage) { this.records = new RecordService(identity); }
  async upload(context: IdentityContext, input: unknown, requestId: string) {
    const parsed = z.object({ moduleKey: apiKey, fieldKey: apiKey, recordId: z.uuid().optional(), name: z.string().min(1).max(200), base64: z.string().max(2800000) }).strict().safeParse(input);
    if (!parsed.success) invalidInput();
    const { definition } = await this.records.metadata.module(context.principal.tenantId, parsed.data.moduleKey);
    const field = definition.fields.find((field) => field.apiKey === parsed.data.fieldKey && ['file', 'image', 'signature'].includes(field.type) && field.lifecycle === 'active' && !field.readOnly);
    if (!field) invalidInput();
    const envelope = parsed.data.recordId ? await this.records.raw(context, definition.key, parsed.data.recordId, 'update') : { _id: 'new', tenantId: context.principal.tenantId, ownerId: context.user._id };
    if (!canField(context.principal, this.records.resource(definition.key), parsed.data.recordId ? 'update' : 'create', envelope, field.apiKey)) throw new ApplicationError('FORBIDDEN', 403, 'بارگذاری برای این فیلد مجاز نیست');
    await this.identity.budget('files.upload', context.user._id, 20, 60000);
    const buffer = Buffer.from(parsed.data.base64, 'base64');
    if (!buffer.length || buffer.length > 2 * 1024 * 1024 || buffer.toString('base64') !== parsed.data.base64) invalidInput();
    const mediaType = detectMedia(buffer);
    if (field.type !== 'file' && !mediaType.startsWith('image/')) throw new ApplicationError('INVALID_MEDIA', 400, 'این فیلد فقط تصویر PNG، JPEG یا WebP می‌پذیرد');
    const stored = await this.storage.put(buffer), artifact: Artifact = { _id: randomUUID(), ...stored, tenantId: context.principal.tenantId, ownerId: context.user._id, moduleKey: definition.key, fieldKey: field.apiKey,
      name: parsed.data.name.replace(/[\x00-\x1f\x7f/\\]/g, '_'), mediaType, checksum: createHash('sha256').update(buffer).digest('hex'), createdAt: this.identity.now() };
    try {
      await this.identity.transaction(async (session) => {
        await this.identity.db.collection<Artifact>('file_artifacts').insertOne(artifact, { session });
        await this.identity.audit(artifact.tenantId, context.user._id, 'file.uploaded', artifact._id, requestId, [], session);
      });
    } catch (error) { await this.storage.remove(stored.key); throw error; }
    return { id: artifact._id, name: artifact.name, bytes: artifact.bytes, mediaType: artifact.mediaType };
  }
  private async accessible(context: IdentityContext, id: string) {
    if (!z.uuid().safeParse(id).success) invalidInput();
    const artifact = await this.identity.db.collection<Artifact>('file_artifacts').findOne({ _id: id, tenantId: context.principal.tenantId });
    if (!artifact) missing();
    const resource = this.records.resource(artifact.moduleKey), envelope = { _id: 'file', tenantId: artifact.tenantId, ownerId: context.user._id };
    const own = artifact.ownerId === context.user._id && canField(context.principal, resource, 'read', envelope, artifact.fieldKey) && !isFieldMasked(context.principal, resource, 'read', envelope, artifact.fieldKey);
    if (!own) {
      const record = await this.records.collection.findOne({ $and: [await this.records.filter(context, artifact.moduleKey, {}), fieldQueryFilter(context.principal, resource, 'read', artifact.fieldKey), { [`data.${artifact.fieldKey}`]: id }] });
      if (!record) missing();
    }
    return artifact;
  }
  private async content(artifact: Artifact): Promise<{ status: 'valid'; buffer: Buffer } | { status: 'missing' | 'corrupt' }> {
    let buffer: Buffer;
    try { buffer = await this.storage.get(artifact.key); }
    catch (failure) {
      if (failure && typeof failure === 'object' && 'code' in failure && failure.code === 'ENOENT') return { status: 'missing' };
      throw failure;
    }
    if (buffer.byteLength !== artifact.bytes || createHash('sha256').update(buffer).digest('hex') !== artifact.checksum) return { status: 'corrupt' };
    return { status: 'valid', buffer };
  }
  async download(context: IdentityContext, id: string) {
    const artifact = await this.accessible(context, id), content = await this.content(artifact);
    if (content.status !== 'valid') throw new ApplicationError(content.status === 'missing' ? 'FILE_MISSING' : 'FILE_CORRUPT', 409,
      content.status === 'missing' ? 'فایل ثبت‌شده در محل نگهداری پیدا نشد' : 'محتوای فایل با نسخه ثبت‌شده مطابقت ندارد');
    return { artifact, buffer: content.buffer };
  }
  async integrity(context: IdentityContext, input: unknown, requestId: string) {
    const parsed = z.object({ ids: z.array(z.uuid()).min(1).max(50).refine((ids) => new Set(ids).size === ids.length) }).strict().safeParse(input);
    if (!parsed.success) invalidInput();
    await this.identity.budget('files.integrity', context.user._id, 20, 60000);
    const items: { id: string; status: 'valid' | 'missing' | 'corrupt' | 'unavailable' }[] = [];
    for (const id of parsed.data.ids) {
      let artifact: Artifact;
      try { artifact = await this.accessible(context, id); }
      catch (failure) {
        if (failure instanceof ApplicationError && failure.code === 'NOT_FOUND') { items.push({ id, status: 'unavailable' }); continue; }
        throw failure;
      }
      const { status } = await this.content(artifact); items.push({ id, status });
    }
    await this.identity.audit(context.principal.tenantId, context.user._id, 'file.integrityChecked', null, requestId);
    return { items };
  }
}
