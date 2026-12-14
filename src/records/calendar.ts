import { randomUUID } from 'node:crypto';
import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import { canField, isFieldMasked, type PermissionAction } from '../identity/permissions';
import { invalidInput, conflict } from '../identity/service';
import type { IdentityContext } from '../identity/types';
import { missing } from '../metadata/service';
import { ApplicationError } from '../runtime/http';
import { changeActivity, createActivity, expandSchedule, type Schedule } from './recurrence';
import type { CrmRecord, RecordService } from './service';

type Occurrence = ReturnType<typeof expandSchedule>[number] & { id: string; exception: boolean; completedAt: Date | null };
interface Series {
  _id: string; tenantId: string; moduleKey: string; recordId: string; kind: 'task' | 'event'; position: number;
  schedule: Schedule; occurrences: Occurrence[]; version: number; updatedAt: Date; updatedBy: string;
}
interface Revision { _id: string; tenantId: string; seriesId: string; version: number; snapshot: Series; action: string; occurrenceId?: string }
const fields = ['title', 'schedule', 'completed'];
const page = z.object({ after: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(20).default(10) }).strict();
export function calendarPageQuery(request: Request) {
  const params = new URL(request.url).searchParams;
  if (Array.from(params.keys()).some((key) => !['after', 'limit'].includes(key) || params.getAll(key).length !== 1)) invalidInput();
  return Object.fromEntries(Array.from(params, ([key, value]) => [key, /^\d+$/.test(value) ? Number(value) : NaN]));
}

function revise(series: Series, change: z.infer<typeof changeActivity>, now: Date) {
  if (series.version !== change.version) conflict();
  if (change.scope === 'series') {
    if (series.occurrences.slice(change.schedule.count).some((entry) => entry.exception || entry.completedAt))
      throw new ApplicationError('PROTECTED_OCCURRENCE', 409, 'کاهش تعداد باعث حذف رخداد ویرایش‌شده یا انجام‌شده می‌شود.');
    series.schedule = change.schedule;
    series.occurrences = expandSchedule(change.schedule).map((slot, index) => {
      const existing = series.occurrences[index];
      if (existing?.exception || existing?.completedAt) return existing;
      return { ...slot, id: existing?.id ?? randomUUID(), exception: false, completedAt: null };
    });
  } else {
    const entry = series.occurrences.find((item) => item.id === change.occurrenceId);
    if (!entry) missing();
    if (change.scope === 'completion') {
      if (series.kind !== 'task' || Boolean(entry.completedAt) === change.completed) invalidInput();
      entry.completedAt = change.completed ? now : null;
    } else {
      if (entry.completedAt) throw new ApplicationError('TASK_COMPLETED', 409, 'ابتدا وظیفه را بازگشایی کنید.');
      const [slot] = expandSchedule({ title: change.title, localStart: change.localStart, timezone: change.timezone, frequency: 'once', count: 1 });
      Object.assign(entry, slot, { exception: true });
    }
  }
  if (new Set(series.occurrences.map((entry) => entry.startsAt.getTime())).size !== series.occurrences.length)
    throw new ApplicationError('DUPLICATE_OCCURRENCE', 409, 'دو رخداد همین سری در یک زمان قرار می‌گیرند.');
}

export class CalendarService {
  constructor(readonly records: RecordService) {}
  get identity() { return this.records.identity; }
  get collection() { return this.identity.db.collection<Series>('crm_calendar'); }
  private filter(record: CrmRecord) { return { tenantId: record.tenantId, moduleKey: record.moduleKey, recordId: record._id }; }
  private allowed(context: IdentityContext, record: CrmRecord, action: PermissionAction) {
    const resource = `crm.calendar.${record.moduleKey}`;
    return fields.every((key) => canField(context.principal, resource, action, record, key) && !isFieldMasked(context.principal, resource, action, record, key));
  }
  private async parent(context: IdentityContext, moduleKey: string, recordId: string, action: PermissionAction, session?: ClientSession) {
    const record = await this.records.raw(context, moduleKey, recordId, 'read', session);
    if (!this.allowed(context, record, 'read') || (action !== 'read' && !this.allowed(context, record, action)))
      throw new ApplicationError('FORBIDDEN', 403, 'دسترسی به تقویم این پرونده مجاز نیست.');
    return record;
  }
  private async touch(record: CrmRecord, session: ClientSession) {
    const current = await this.records.collection.findOneAndUpdate({ _id: record._id, tenantId: record.tenantId,
      deletedAt: { $exists: false }, convertedTo: { $exists: false } }, { $inc: { calendarRevision: 1 } }, { session, returnDocument: 'after' });
    if (!current) missing(); return current.calendarRevision!;
  }
  private view(series: Series) {
    return { id: series._id, kind: series.kind, schedule: series.schedule, occurrences: series.occurrences, version: series.version };
  }
  private async log(series: Series, action: string, requestId: string, session: ClientSession, occurrenceId?: string) {
    await this.identity.db.collection<Revision>('crm_calendar_revisions').insertOne({ _id: randomUUID(), tenantId: series.tenantId,
      seriesId: series._id, version: series.version, snapshot: series, action, ...(occurrenceId ? { occurrenceId } : {}) }, { session });
    await this.identity.audit(series.tenantId, series.updatedBy, `calendar.${action}`, series.recordId, requestId,
      action === 'completion' ? ['completed'] : ['title', 'schedule'], session);
    return this.view(series);
  }
  async list(context: IdentityContext, moduleKey: string, recordId: string, input: unknown = {}) {
    const parsed = page.safeParse(input); if (!parsed.success) invalidInput();
    const record = await this.parent(context, moduleKey, recordId, 'read'), { after, limit } = parsed.data;
    const rows = await this.collection.find({ ...this.filter(record), position: { $gt: after } }).sort({ position: 1 }).limit(limit + 1).maxTimeMS(5000).toArray();
    return { items: rows.slice(0, limit).map((row) => this.view(row)), nextCursor: rows.length > limit ? rows[limit - 1]!.position : null,
      canCreate: this.allowed(context, record, 'create'), canUpdate: this.allowed(context, record, 'update') };
  }
  async create(context: IdentityContext, moduleKey: string, recordId: string, input: unknown, requestId: string) {
    const parsed = createActivity.safeParse(input); if (!parsed.success) invalidInput();
    return this.identity.transaction(async (session) => {
      const record = await this.parent(context, moduleKey, recordId, 'create', session);
      const occurrences = expandSchedule(parsed.data.schedule).map((slot) => ({ ...slot, id: randomUUID(), exception: false, completedAt: null }));
      const series: Series = { _id: randomUUID(), ...this.filter(record), ...parsed.data, occurrences, version: 1,
        position: await this.touch(record, session), updatedAt: this.identity.now(), updatedBy: context.user._id };
      await this.collection.insertOne(series, { session });
      return this.log(series, 'created', requestId, session);
    });
  }
  async change(context: IdentityContext, moduleKey: string, recordId: string, id: string, input: unknown, requestId: string) {
    const parsed = changeActivity.safeParse(input); if (!parsed.success || !z.uuid().safeParse(id).success) invalidInput();
    return this.identity.transaction(async (session) => {
      const record = await this.parent(context, moduleKey, recordId, 'update', session);
      const filter = { ...this.filter(record), _id: id }, series = await this.collection.findOne(filter, { session });
      if (!series) missing();
      const now = this.identity.now(), change = parsed.data;
      revise(series, change, now);
      series.updatedAt = now; series.updatedBy = context.user._id; series.version++;
      await this.touch(record, session);
      const result = await this.collection.replaceOne({ ...filter, version: change.version }, series, { session });
      if (!result.matchedCount) conflict();
      return this.log(series, change.scope, requestId, session, change.scope === 'series' ? undefined : change.occurrenceId);
    });
  }
}
