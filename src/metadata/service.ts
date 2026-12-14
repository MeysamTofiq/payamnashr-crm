import { randomUUID } from 'node:crypto';
import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import { canRecord, hasTenantPermission, permissionFilter, type RecordEnvelope, type PermissionAction } from '../identity/permissions';
import { type IdentityService, invalidInput, conflict, duplicate } from '../identity/service';
import type { IdentityContext, Role } from '../identity/types';
import { ApplicationError } from '../runtime/http';
import { definitionSchema, type Definition, type DefinitionKind, type ModuleDefinition } from './schema';
import { parseField } from '../records/values';

export interface DefinitionHead extends RecordEnvelope {
  scope: 'private' | 'team' | 'organization';
  kind: DefinitionKind; key: string; label: string; version: number; status: 'draft' | 'published';
  publishedVersion: number | null; payload: Definition; createdBy: string; updatedBy: string;
  createdAt: Date; updatedAt: Date; publishedAt?: Date;
}
export interface DefinitionRelease {
  _id: string; tenantId: string; definitionId: string; version: number; payload: Definition;
  publishedBy: string; publishedAt: Date; scope: DefinitionHead['scope']; ownerId: string; teamIds: string[];
}
interface FieldClaim { _id: string; tenantId: string; apiKey: string; fieldId: string; definitionId: string; type: string }
const saveSchema = z.object({ version: z.number().int().min(0), payload: definitionSchema,
  scope: z.enum(['private', 'team', 'organization']).default('organization'), teamIds: z.array(z.uuid()).max(50).default([]) }).strict();
export function missing(): never { throw new ApplicationError('NOT_FOUND', 404, 'مورد پیدا نشد'); }
export function invalidDefinition(message: string): never { throw new ApplicationError('INVALID_DEFINITION', 400, message); }

export class MetadataService {
  constructor(readonly identity: IdentityService) {}
  get db() { return this.identity.db; }
  private heads() { return this.db.collection<DefinitionHead>('metadata_definitions'); }
  private releases() { return this.db.collection<DefinitionRelease>('metadata_releases'); }
  resource(kind: DefinitionKind) { return kind === 'module' || kind === 'registry' ? 'metadata' : `configuration.${kind}`; }

  async initialize() {
    await this.heads().createIndex({ tenantId: 1, kind: 1, key: 1 }, { unique: true });
    await this.heads().createIndex({ tenantId: 1, kind: 1, updatedAt: -1 });
    await this.releases().createIndex({ tenantId: 1, definitionId: 1, version: 1 }, { unique: true });
    await this.db.collection<FieldClaim>('metadata_field_keys').createIndex({ tenantId: 1, apiKey: 1 }, { unique: true });
    await this.db.collection<FieldClaim>('metadata_field_keys').createIndex({ tenantId: 1, fieldId: 1 }, { unique: true });
    // Installation role is protected; this explicit migration adds capabilities without replacing user configuration.
    await this.identity.transaction(async (session) => {
      const installation = await this.identity.installation();
      if (!installation) throw new Error('Identity must be initialized before metadata');
      const root = await this.db.collection<Role>('identity_roles').findOne({ _id: installation.rootRoleId }, { session });
      if (!root) throw new Error('Installation role missing');
       const additions = ['metadata', 'configuration.form', 'configuration.form.personal', 'configuration.conversion', 'configuration.catalog', 'configuration.importProfile', 'configuration.report', 'configuration.dashboard'].filter((resource) => !root.rules.some((rule) => rule.resource === resource)).map((resource) => ({
        resource, actions: ['read', 'configure', 'publish'] as PermissionAction[], scope: 'tenant' as const, effect: 'allow' as const, fields: ['*'], maskedFields: [],
      }));
      if (!additions.length) return;
      await this.db.collection<Role>('identity_roles').updateOne({ _id: root._id, version: root.version }, { $push: { rules: { $each: additions } }, $inc: { version: 1 } }, { session });
      await this.identity.audit(root.tenantId, null, 'migration.metadata.v1', root._id, 'runtime-init', [], session);
    });
  }
  private authorize(context: IdentityContext, kind: DefinitionKind, action: 'read' | 'configure' | 'publish', head?: DefinitionHead) {
    const resource = head?.scope === 'private' && kind === 'form' ? 'configuration.form.personal' : this.resource(kind);
    const envelope = head ?? { _id: 'new', tenantId: context.principal.tenantId, ownerId: context.user._id };
    if (!canRecord(context.principal, resource, action, envelope))
      throw new ApplicationError('FORBIDDEN', 403, 'دسترسی به این تنظیمات مجاز نیست');
    if (head && !this.inScope(context, head)) throw new ApplicationError('FORBIDDEN', 403, 'تعریف در محدوده‌ی مجاز شما نیست');
  }
  inScope(context: IdentityContext, head: Pick<DefinitionHead, 'scope' | 'ownerId' | 'teamIds'>) {
    return head.scope === 'organization' || head.scope === 'private' && head.ownerId === context.user._id ||
      head.scope === 'team' && Boolean(head.teamIds?.some((team) => context.principal.teamIds.includes(team)));
  }
  async list(context: IdentityContext, kind: DefinitionKind) {
    const filter = kind === 'form' ? { $or: [
      { $and: [{ scope: { $ne: 'private' } }, permissionFilter(context.principal, this.resource(kind), 'read')] },
      { $and: [{ scope: 'private' }, permissionFilter(context.principal, 'configuration.form.personal', 'read')] },
    ] } : permissionFilter(context.principal, this.resource(kind), 'read');
    return (await this.heads().find({ ...filter, kind }).sort({ key: 1 }).limit(200).toArray()).filter((head) => this.inScope(context, head));
  }
  async get(context: IdentityContext, id: string) {
    const head = await this.heads().findOne({ _id: id, tenantId: context.principal.tenantId });
    if (!head) missing();
    this.authorize(context, head.kind, 'read', head);
    return head;
  }
  async published(tenantId: string, kind: DefinitionKind, key: string, session?: ClientSession): Promise<DefinitionRelease> {
    const options = session ? { session } : {};
    const head = await this.heads().findOne({ tenantId, kind, key }, options);
    if (!head || head.publishedVersion === null) missing();
    const release = await this.releases().findOne({ tenantId, definitionId: head._id, version: head.publishedVersion }, options);
    if (!release) throw new Error('Published definition invariant failed');
    return release;
  }
  async module(tenantId: string, key: string, session?: ClientSession): Promise<{ definition: ModuleDefinition; version: number }> {
    const release = await this.published(tenantId, 'module', key, session);
    if (release.payload.kind !== 'module') throw new Error('Module kind invariant failed');
    return { definition: release.payload, version: release.version };
  }
  private async preserveKeys(head: DefinitionHead, previous: DefinitionHead | null, session: ClientSession) {
    if (head.payload.kind === 'module') {
      const fields = head.payload.fields, claims = this.db.collection<FieldClaim>('metadata_field_keys');
      const old = previous?.payload.kind === 'module' ? previous.payload.fields : [];
      for (const field of old) {
        const next = fields.find((candidate) => candidate.id === field.id);
        if (!next || next.apiKey !== field.apiKey || next.type !== field.type)
          invalidDefinition('حذف یا تغییر کلید/نوع فیلد مجاز نیست؛ غیرفعال کنید یا مهاجرت صریح بسازید');
      }
      for (const field of fields) {
        const claim = await claims.findOne({ tenantId: head.tenantId, apiKey: field.apiKey }, { session });
        if (claim && (claim.definitionId !== head._id || claim.fieldId !== field.id || claim.type !== field.type))
          invalidDefinition('کلید فیلد قبلاً رزرو شده است؛ کلید تازه انتخاب کنید');
        if (!claim) await claims.insertOne({ _id: randomUUID(), tenantId: head.tenantId, apiKey: field.apiKey,
          fieldId: field.id, definitionId: head._id, type: field.type }, { session });
      }
    }
    if (head.payload.kind === 'registry' && previous?.payload.kind === 'registry') {
      for (const entry of previous.payload.entries)
        if (!head.payload.entries.some((next) => next.key === entry.key)) invalidDefinition('مقدار رجیستری حذف نمی‌شود؛ آن را غیرفعال کنید');
    }
    if (head.payload.kind === 'catalog' && previous?.payload.kind === 'catalog') {
      for (const category of previous.payload.categories) if (!head.payload.categories.some((next) => next.key === category.key)) invalidDefinition('دسته حذف نمی‌شود؛ آن را غیرفعال کنید یا انتقال صریح انجام دهید');
      if (head.payload.moduleKey !== previous.payload.moduleKey || head.payload.skuField !== previous.payload.skuField) invalidDefinition('ماژول و کلید SKU کاتالوگ ثابت هستند');
    }
  }
  async save(context: IdentityContext, input: unknown, requestId: string, id?: string) {
    const parsed = saveSchema.safeParse(input);
    if (!parsed.success) invalidDefinition(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).slice(0, 5).join('؛ '));
    const { payload, version, scope, teamIds } = parsed.data, now = this.identity.now();
    if (!id && version !== 0) conflict();
    if ((payload.kind === 'module' || payload.kind === 'registry') && scope !== 'organization') invalidDefinition('تعریف ماژول و رجیستری در سطح سازمان است');
    if (['conversion', 'catalog'].includes(payload.kind) && scope !== 'organization') invalidDefinition('این تعریف در سطح سازمان است');
    try {
      return await this.identity.transaction(async (session) => {
        const previous = id ? await this.heads().findOne({ _id: id, tenantId: context.principal.tenantId }, { session }) : null;
        if (id && !previous) missing();
        if (previous && (previous.version !== version || previous.key !== payload.key || previous.kind !== payload.kind)) conflict();
        if (previous) this.authorize(context, payload.kind, 'configure', previous);
        const destination = { ...(previous ?? { _id: 'new', tenantId: context.principal.tenantId, ownerId: context.user._id }), scope, teamIds } as DefinitionHead;
        this.authorize(context, payload.kind, 'configure', destination);
        if (scope === 'organization' && !hasTenantPermission(context.principal, this.resource(payload.kind), 'configure'))
          throw new ApplicationError('FORBIDDEN', 403, 'انتشار سازمانی نیازمند مجوز سازمانی است');
        if (scope === 'team') {
          if (!teamIds.length || teamIds.some((team) => !context.principal.teamIds.includes(team)) &&
            !hasTenantPermission(context.principal, this.resource(payload.kind), 'configure')) invalidDefinition('تیم انتخاب‌شده مجاز نیست');
          const count = await this.db.collection('identity_teams').countDocuments({ tenantId: context.principal.tenantId, _id: { $in: teamIds as never }, active: true }, { session });
          if (count !== new Set(teamIds).size) invalidDefinition('تیم انتخاب‌شده معتبر نیست');
        }
        const head: DefinitionHead = { _id: previous?._id ?? randomUUID(), tenantId: context.principal.tenantId,
          ownerId: previous?.ownerId ?? context.user._id, teamIds: scope === 'team' ? teamIds : [],
          kind: payload.kind, key: payload.key, label: payload.label, scope, version: version + 1, status: 'draft',
          publishedVersion: previous?.publishedVersion ?? null, payload, createdBy: previous?.createdBy ?? context.user._id,
          updatedBy: context.user._id, createdAt: previous?.createdAt ?? now, updatedAt: now };
        if (scope === 'organization') head.sharedUserIds = [];
        await this.preserveKeys(head, previous, session);
        if (previous) {
          const result = await this.heads().replaceOne({ _id: previous._id, tenantId: head.tenantId, version }, head, { session });
          if (!result.matchedCount) conflict();
        } else await this.heads().insertOne(head, { session });
        await this.identity.audit(head.tenantId, context.user._id, 'definition.saved', head._id, requestId, ['payload', 'scope'], session);
        return head;
      });
    } catch (error) { if (duplicate(error)) invalidDefinition('کلید تعریف یا فیلد قبلاً رزرو شده است'); throw error; }
  }
  async validate(context: IdentityContext, id: string) {
    const head = await this.get(context, id);
    return this.validatePayload(head);
  }
  private async validatePayload(head: DefinitionHead) {
    definitionSchema.parse(head.payload);
    if (head.payload.kind === 'module') for (const field of head.payload.fields) {
      if (field.registryKey) await this.published(head.tenantId, 'registry', field.registryKey);
      if (field.targetModule && field.targetModule !== head.key) await this.module(head.tenantId, field.targetModule);
    }
    if (head.payload.kind === 'form') {
      const form = head.payload;
      const release = await this.published(head.tenantId, 'module', form.moduleKey);
      if (release.version !== form.moduleVersion || release.payload.kind !== 'module') invalidDefinition('نسخه‌ی ماژول فرم باید با نسخه‌ی منتشرشده منطبق باشد');
      const fields = release.payload.fields;
      for (const entry of form.fields) if (!fields.some((field) => field.apiKey === entry.fieldKey && field.lifecycle === 'active')) invalidDefinition('فیلد فرم در metadata فعال نیست');
      for (const field of fields) if (field.required && field.lifecycle === 'active' && !field.readOnly && !form.fields.some((entry) => entry.fieldKey === field.apiKey)) invalidDefinition('فیلد اجباری از فرم حذف شده است');
      if (form.calculation) {
        const calculation = form.calculation;
        if (!fields.some((field) => field.apiKey === calculation.outputField && field.type === 'computed' && field.precision === calculation.precision) ||
          !form.fields.some((field) => field.fieldKey === calculation.outputField)) invalidDefinition('فیلد خروجی محاسبه معتبر نیست');
        if (calculation.inputs.some((input) => !fields.some((field) => field.apiKey === input.fieldKey && ['integer', 'decimal', 'currency', 'percentage'].includes(field.type)) ||
          !form.fields.some((field) => field.fieldKey === input.fieldKey))) invalidDefinition('ورودی محاسبه باید فیلد عددی حاضر در فرم باشد');
        const { validateCalculation } = await import('../forms/templates');
        await validateCalculation(this.identity, head, form);
      }
    }
    if (head.payload.kind === 'conversion') {
      const conversion = head.payload, source = await this.module(head.tenantId, conversion.sourceModule);
      if (source.version !== conversion.sourceVersion) invalidDefinition('نسخه‌ی مبدا تبدیل تغییر کرده است');
      for (const condition of conversion.allowedWhen) {
        const field = source.definition.fields.find((field) => field.apiKey === condition.field && field.lifecycle === 'active');
        if (!field || !['text', 'longText', 'picklist', 'radio', 'integer', 'decimal', 'currency', 'percentage', 'boolean', 'date', 'time', 'datetime', 'email', 'phone', 'url'].includes(field.type)) invalidDefinition('فیلد شرط تبدیل باید مقدار ساده و فعال باشد');
        let options = field.options.filter((option) => option.active).map((option) => option.key);
        if (field.registryKey) {
          const registry = await this.published(head.tenantId, 'registry', field.registryKey);
          if (registry.payload.kind !== 'registry') invalidDefinition('رجیستری شرط معتبر نیست');
          options = registry.payload.entries.filter((entry) => entry.active).map((entry) => entry.key);
        }
        for (const value of condition.values) {
          try { if (parseField(field, value, options) === null) invalidDefinition('مقدار شرط تبدیل نباید خالی باشد'); }
          catch { invalidDefinition('مقدار شرط تبدیل با نوع فیلد هماهنگ نیست'); }
        }
      }
      for (const target of conversion.targets) {
        const destination = await this.module(head.tenantId, target.moduleKey);
        if (destination.version !== target.moduleVersion) invalidDefinition('نسخه‌ی مقصد تبدیل تغییر کرده است');
        for (const mapping of target.mappings) {
          const from = source.definition.fields.find((field) => field.apiKey === mapping.source && field.lifecycle === 'active');
          const to = destination.definition.fields.find((field) => field.apiKey === mapping.target && field.lifecycle === 'active');
          if (!from || !to || from.type !== to.type || to.readOnly || to.type === 'computed') invalidDefinition('نگاشت تبدیل باید بین فیلدهای هم‌نوع و قابل نوشتن باشد');
          if (from.currency !== to.currency || from.targetModule !== to.targetModule) invalidDefinition('واحد پول یا ماژول رابطه در نگاشت تبدیل متفاوت است');
        }
        if (destination.definition.fields.some((field) => field.required && field.lifecycle === 'active' && !field.readOnly && field.defaultValue === undefined && !target.mappings.some((mapping) => mapping.target === field.apiKey))) invalidDefinition('فیلد اجباری مقصد نگاشت نشده است');
      }
    }
    if (head.payload.kind === 'catalog') {
      const catalog = head.payload, source = await this.module(head.tenantId, catalog.moduleKey);
      if (source.version !== catalog.moduleVersion || !source.definition.fields.some((field) => field.apiKey === catalog.skuField && field.type === 'text' && field.required && field.lifecycle === 'active')) invalidDefinition('کاتالوگ به نسخه جاری ماژول و فیلد متن اجباری SKU نیاز دارد');
      const keys = [...catalog.groups.flatMap((group) => group.fields), ...catalog.variantFields];
      if (keys.some((key) => !source.definition.fields.some((field) => field.apiKey === key && field.lifecycle === 'active'))) invalidDefinition('ویژگی کاتالوگ در metadata فعال نیست');
    }
    if (head.payload.kind === 'importProfile') {
      const profile = head.payload, source = await this.module(head.tenantId, profile.moduleKey);
      if (source.version !== profile.moduleVersion || profile.mappings.some((mapping) => !source.definition.fields.some((field) => field.apiKey === mapping.field && field.lifecycle === 'active' && !field.readOnly && field.type !== 'computed'))) invalidDefinition('نسخه ماژول یا فیلد واردسازی معتبر نیست');
      if (profile.duplicateField && !source.definition.fields.some((field) => field.apiKey === profile.duplicateField && field.lifecycle === 'active' && ['text', 'email', 'phone'].includes(field.type))) invalidDefinition('کلید تشخیص تکرار باید متن، ایمیل یا تلفن فعال باشد');
      if (profile.catalogKey) {
        const catalog = await this.published(head.tenantId, 'catalog', profile.catalogKey);
        if (catalog.payload.kind !== 'catalog' || catalog.payload.moduleKey !== profile.moduleKey || catalog.payload.moduleVersion !== profile.moduleVersion) invalidDefinition('کاتالوگ با ماژول واردسازی هماهنگ نیست');
      }
      if (profile.formKey) {
        const form = await this.published(head.tenantId, 'form', profile.formKey);
        if (form.version !== profile.formVersion || form.payload.kind !== 'form' || form.payload.moduleKey !== profile.moduleKey || form.payload.moduleVersion !== profile.moduleVersion) invalidDefinition('فرم واردسازی معتبر نیست');
      }
    }
    if (head.payload.kind === 'report') {
      const report = head.payload, source = await this.module(head.tenantId, report.moduleKey);
      if (source.version !== report.moduleVersion) invalidDefinition('نسخه ماژول گزارش تغییر کرده است');
      const fields = [...report.columns, ...report.groupBy, ...report.filters.map((filter) => filter.field), ...report.measures.flatMap((measure) => measure.field ? [measure.field] : [])];
      if (fields.some((key) => !source.definition.fields.some((field) => field.apiKey === key && field.lifecycle === 'active'))) invalidDefinition('فیلد گزارش در metadata فعال نیست');
      if (report.groupBy.some((key) => !source.definition.fields.some((field) => field.apiKey === key && ['text', 'picklist', 'radio', 'boolean', 'date', 'relation', 'person', 'team', 'queue'].includes(field.type)))) invalidDefinition('نوع فیلد گروه‌بندی مجاز نیست');
      if (report.measures.some((measure) => measure.operation !== 'count' && !source.definition.fields.some((field) => field.apiKey === measure.field && ['integer', 'decimal', 'currency', 'percentage', 'computed'].includes(field.type)))) invalidDefinition('شاخص عددی نیازمند فیلد عددی است');
      // Validate filter types without executing a user supplied query.
      for (const filter of report.filters) {
        const field = source.definition.fields.find((field) => field.apiKey === filter.field)!;
        const values = filter.operator === 'in' ? filter.value : [filter.value];
        if (!Array.isArray(values) || !values.length || values.length > 100) invalidDefinition('مقدار فیلتر گزارش معتبر نیست');
        for (const value of values) parseField(field, value, field.options.map((option) => option.key));
      }
    }
    if (head.payload.kind === 'dashboard') for (const widget of head.payload.widgets) {
      const report = await this.published(head.tenantId, 'report', widget.reportKey);
      if (report.payload.kind !== 'report') invalidDefinition('گزارش ابزارک معتبر نیست');
      if (widget.view !== 'table' && (!report.payload.measures.length || widget.view !== 'kpi' && report.payload.groupBy.length !== 1)) invalidDefinition('نمای نمودار به شاخص و گروه‌بندی سازگار نیاز دارد');
      if (widget.view === 'line') {
        const source = await this.module(head.tenantId, report.payload.moduleKey);
        const groupField = report.payload.groupBy[0];
        if (!source.definition.fields.some((field) => field.apiKey === groupField && field.type === 'date')) invalidDefinition('نمودار خطی به گروه‌بندی تاریخ نیاز دارد');
      }
    }
    return { valid: true, version: head.version, preview: head.payload };
  }
  async publish(context: IdentityContext, id: string, version: number, requestId: string, rollbackVersion?: number) {
    if (!Number.isSafeInteger(version) || version < 1 || (rollbackVersion !== undefined && (!Number.isSafeInteger(rollbackVersion) || rollbackVersion < 1))) invalidInput();
    return this.identity.transaction(async (session) => {
      const head = await this.heads().findOne({ _id: id, tenantId: context.principal.tenantId, version }, { session });
      if (!head) conflict();
      this.authorize(context, head.kind, 'publish', head);
      const target = rollbackVersion === undefined ? null : await this.releases().findOne({ tenantId: head.tenantId, definitionId: id, version: rollbackVersion }, { session });
      if (rollbackVersion !== undefined && !target) missing();
      let payload = target?.payload ?? head.payload;
      // Retain newer keys as deprecated so rollback never permits key reuse or deletes schema history.
      if (target && payload.kind === 'module' && head.payload.kind === 'module') {
        const older = payload.fields;
        payload = { ...payload, fields: [...older, ...head.payload.fields.filter((field) => !older.some((old) => old.id === field.id)).map((field) => ({ ...field, lifecycle: 'deprecated' as const }))] };
      }
      if (target && payload.kind === 'registry' && head.payload.kind === 'registry') {
        const entries = payload.entries;
        payload = { ...payload, entries: [...entries, ...head.payload.entries.filter((entry) => !entries.some((old) => old.key === entry.key)).map((entry) => ({ ...entry, active: false }))] };
      }
      if (target && payload.kind === 'catalog' && head.payload.kind === 'catalog') {
        const categories = payload.categories;
        payload = { ...payload, categories: [...categories, ...head.payload.categories.filter((entry) => !categories.some((old) => old.key === entry.key)).map((entry) => ({ ...entry, active: false }))] };
      }
      await this.validatePayload({ ...head, payload });
      if (payload.kind === 'module') {
        // Serialize definition changes with hierarchy writes, including the first activation.
        await this.db.collection<{ _id: string; revision: number }>('crm_hierarchy_locks').updateOne({ _id: `${head.tenantId}:${head.key}` }, { $inc: { revision: 1 } }, { upsert: true, session });
        const previous = head.publishedVersion === null ? null : await this.releases().findOne({ tenantId: head.tenantId, definitionId: id, version: head.publishedVersion }, { session });
        const previousHierarchy = previous?.payload.kind === 'module' ? previous.payload.hierarchy : undefined;
        if (previous && !previousHierarchy && payload.hierarchy) invalidDefinition('فعال‌سازی سلسله‌مراتب پس از انتشار اولیه نیازمند مهاجرت صریح است');
        if (JSON.stringify(previousHierarchy) !== JSON.stringify(payload.hierarchy) && await this.db.collection('crm_records').findOne({ tenantId: head.tenantId, moduleKey: head.key }, { session, projection: { _id: 1 } }))
          invalidDefinition('تغییر سلسله‌مراتب ماژول دارای رکورد نیازمند مهاجرت صریح است');
      }
      await this.preserveKeys({ ...head, payload }, head, session);
      const nextVersion = head.version + 1, now = this.identity.now();
      await this.releases().insertOne({ _id: randomUUID(), tenantId: head.tenantId, definitionId: id, version: nextVersion,
        payload, scope: head.scope, ownerId: head.ownerId, teamIds: head.teamIds ?? [], publishedBy: context.user._id, publishedAt: now }, { session });
      const updated = await this.heads().findOneAndUpdate({ _id: id, tenantId: head.tenantId, version }, { $set: {
        status: 'published', publishedVersion: nextVersion, publishedAt: now, updatedAt: now, updatedBy: context.user._id,
        payload, label: payload.label,
      }, $inc: { version: 1 } }, { session, returnDocument: 'after' });
      if (!updated) conflict();
      if (updated.payload.kind === 'module' || updated.payload.kind === 'conversion') {
        const installation = await this.identity.installation();
        const root = installation && await this.db.collection<Role>('identity_roles').findOne({ _id: installation.rootRoleId, tenantId: head.tenantId }, { session });
        const resources = updated.payload.kind === 'module' ? [`crm.${updated.key}`, `crm.notes.${updated.key}`, `crm.calendar.${updated.key}`] : [`crm.convert.${updated.key}`];
        for (const resource of resources) if (root && !root.rules.some((rule) => rule.resource === resource)) await this.db.collection<Role>('identity_roles').updateOne({ _id: root._id }, { $push: { rules: {
          resource, actions: ['read', 'create', 'update', 'delete', 'export', 'import', 'assign'], effect: 'allow', scope: 'tenant', fields: ['*'], maskedFields: [],
        } }, $inc: { version: 1 } }, { session });
      }
      await this.identity.audit(head.tenantId, context.user._id, target ? 'definition.rolledBack' : 'definition.published', id, requestId, ['publishedVersion'], session);
      return updated;
    });
  }
  async history(context: IdentityContext, id: string) {
    const head = await this.get(context, id);
    return this.releases().find({ tenantId: head.tenantId, definitionId: id }).sort({ version: -1 }).limit(100).toArray();
  }
}
