import { randomUUID } from 'node:crypto';
import type { ClientSession, Filter } from 'mongodb';
import { ApplicationError } from '../runtime/http';
import { hashPassword } from './password';
import { requireTenantPermission } from './permissions';
import { IdentityService, invalidInput, conflict, duplicate, type AuditEvent } from './service';
import { createUserSchema, patchUserSchema, roleInputSchema, rolePatchSchema, teamInputSchema, queueInputSchema,
  identifier, publicUser, type User, type Role, type Team, type WorkQueue, type IdentityContext, type IdentityInstallation } from './types';

export const directoryKinds = ['users', 'roles', 'teams', 'queues', 'audit'] as const;
export type DirectoryKind = typeof directoryKinds[number];
export function directoryKind(value: string): DirectoryKind {
  if (!(directoryKinds as readonly string[]).includes(value)) throw new ApplicationError('NOT_FOUND', 404, 'مسیر پیدا نشد');
  return value as DirectoryKind;
}
function missing(): never { throw new ApplicationError('NOT_FOUND', 404, 'مورد پیدا نشد'); }

export class IdentityDirectory {
  constructor(private readonly identity: IdentityService) {}
  private get db() { return this.identity.db; }
  private async guard(context: IdentityContext, session: ClientSession) {
    // Serialize identity administration, including the last-administrator check and concurrent revocations.
    const installation = await this.db.collection<IdentityInstallation>('identity_installation').findOneAndUpdate({ _id: 'installation',
      tenantId: context.principal.tenantId, completedAt: { $exists: true } }, { $inc: { version: 1 } }, { session, returnDocument: 'after' });
    if (!installation) throw new ApplicationError('FORBIDDEN', 403, 'دسترسی مجاز نیست');
    const actor = await this.db.collection<User>('identity_users').findOne({ _id: context.user._id,
      tenantId: context.principal.tenantId, active: true, securityVersion: context.user.securityVersion }, { session });
    if (!actor || actor.mustChangePassword) throw new ApplicationError('UNAUTHORIZED', 401, 'دوباره وارد حساب شوید');
    const roles = await this.db.collection<Role>('identity_roles').find({ _id: { $in: actor.roleIds },
      tenantId: actor.tenantId, active: true }, { session }).toArray();
    requireTenantPermission({ ...context.principal, rules: [...roles.flatMap((role) => role.rules), ...actor.overrides] }, 'identity.manage', 'configure');
    return installation;
  }
  private async references(tenantId: string, collection: 'identity_users' | 'identity_roles' | 'identity_teams', ids: string[], session: ClientSession) {
    if (!ids.length) return;
    const count = await this.db.collection<{ _id: string; tenantId: string; active: boolean }>(collection)
      .countDocuments({ _id: { $in: ids }, tenantId, active: true }, { session });
    if (count !== ids.length) throw new ApplicationError('INVALID_REFERENCE', 400, 'نقش، تیم یا کاربر انتخاب‌شده معتبر نیست');
  }
  async list(context: IdentityContext, kind: DirectoryKind, after?: string) {
    requireTenantPermission(context.principal, `identity.${kind}`, 'read');
    if (after && !identifier.safeParse(after).success) invalidInput();
    const filter = { tenantId: context.principal.tenantId, ...(after ? { _id: { $gt: after } } : {}) };
    if (kind === 'audit') {
      const items = await this.db.collection<AuditEvent>('identity_audit').find({ tenantId: context.principal.tenantId })
        .sort({ at: -1, _id: -1 }).limit(100).toArray();
      return { items, nextCursor: null };
    }
    if (kind === 'users') {
      const users = await this.db.collection<User>('identity_users').find(filter).sort({ _id: 1 }).limit(101).toArray();
      return { items: users.slice(0, 100).map(publicUser), nextCursor: users.length > 100 ? users[99]!._id : null };
    }
    const collection = kind === 'roles' ? 'identity_roles' : kind === 'teams' ? 'identity_teams' : 'identity_queues';
    const items = await this.db.collection<Role | Team | WorkQueue>(collection).find(filter).sort({ _id: 1 }).limit(101).toArray();
    return { items: items.slice(0, 100), nextCursor: items.length > 100 ? items[99]!._id : null };
  }
  async create(context: IdentityContext, kind: DirectoryKind, input: unknown, requestId: string) {
    requireTenantPermission(context.principal, 'identity.manage', 'configure');
    if (kind === 'audit') throw new ApplicationError('METHOD_NOT_ALLOWED', 405, 'این عمل مجاز نیست');
    const tenantId = context.principal.tenantId;
    const now = this.identity.now(), id = randomUUID();
    if (kind === 'users') {
      const parsed = createUserSchema.safeParse(input); if (!parsed.success) invalidInput();
      const { password, ...data } = parsed.data;
      await this.identity.budget('admin.password', context.user._id, 20, 60000);
      const passwordHash = await hashPassword(password);
      const user: User = { _id: id, tenantId, ...data, passwordHash, active: true, mustChangePassword: true,
        version: 1, securityVersion: 1, createdAt: now, updatedAt: now };
      try {
        return await this.identity.transaction(async (session) => {
          await this.guard(context, session);
          await this.references(tenantId, 'identity_roles', data.roleIds, session);
          await this.references(tenantId, 'identity_teams', data.teamIds, session);
          await this.db.collection<User>('identity_users').insertOne(user, { session });
          await this.identity.audit(tenantId, context.user._id, 'user.created', id, requestId,
            ['username', 'displayName', 'roleIds', 'teamIds', 'overrides'], session);
          return publicUser(user);
        });
      } catch (error) { if (duplicate(error)) throw new ApplicationError('USERNAME_EXISTS', 409, 'نام کاربری قبلاً استفاده شده است'); throw error; }
    }
    if (kind === 'roles') {
      const parsed = roleInputSchema.safeParse(input); if (!parsed.success) invalidInput();
      const { defaultPreferences, ...roleData } = parsed.data;
      const role: Role = { _id: id, tenantId, key: `role-${id}`, system: false, version: 1, createdAt: now, updatedAt: now,
        ...roleData, ...(defaultPreferences ? { defaultPreferences } : {}) };
      return this.identity.transaction(async (session) => {
        await this.guard(context, session);
        await this.db.collection<Role>('identity_roles').insertOne(role, { session });
        await this.identity.audit(tenantId, context.user._id, 'role.created', id, requestId, ['name', 'rules', 'defaultPreferences'], session);
        return role;
      });
    }
    const parsed = (kind === 'teams' ? teamInputSchema : queueInputSchema).safeParse(input); if (!parsed.success) invalidInput();
    const queueMembers = kind === 'queues' ? queueInputSchema.parse(input) : null;
    const group = { _id: id, tenantId, version: 1, createdAt: now, updatedAt: now, ...parsed.data, ...(queueMembers ?? {}) };
    return this.identity.transaction(async (session) => {
      await this.guard(context, session);
      if (queueMembers) {
        await this.references(tenantId, 'identity_users', queueMembers.memberUserIds, session);
        await this.references(tenantId, 'identity_teams', queueMembers.memberTeamIds, session);
      }
      await this.db.collection<Team | WorkQueue>(kind === 'teams' ? 'identity_teams' : 'identity_queues').insertOne(group, { session });
      await this.identity.audit(tenantId, context.user._id, `${kind === 'teams' ? 'team' : 'queue'}.created`, id, requestId, Object.keys(parsed.data), session);
      return group;
    });
  }
  async update(context: IdentityContext, kind: DirectoryKind, id: string, input: unknown, requestId: string) {
    requireTenantPermission(context.principal, 'identity.manage', 'configure');
    if (!identifier.safeParse(id).success) invalidInput();
    if (kind === 'audit') throw new ApplicationError('METHOD_NOT_ALLOWED', 405, 'این عمل مجاز نیست');
    const tenantId = context.principal.tenantId, now = this.identity.now();
    if (kind === 'users') {
      const parsed = patchUserSchema.safeParse(input); if (!parsed.success) invalidInput();
      const { version, password, ...data } = parsed.data;
      const changes: Partial<User> = { updatedAt: now };
      if (data.displayName !== undefined) changes.displayName = data.displayName;
      if (data.active !== undefined) changes.active = data.active;
      if (data.roleIds !== undefined) changes.roleIds = data.roleIds;
      if (data.teamIds !== undefined) changes.teamIds = data.teamIds;
      if (data.overrides !== undefined) changes.overrides = data.overrides;
      let passwordHash: string | undefined;
      if (password !== undefined) {
        await this.identity.budget('admin.password', context.user._id, 20, 60000);
        passwordHash = await hashPassword(password);
      }
      return this.identity.transaction(async (session) => {
        const installation = await this.guard(context, session);
        if (!await this.db.collection<User>('identity_users').findOne({ _id: id, tenantId }, { session })) missing();
        if (data.roleIds) await this.references(tenantId, 'identity_roles', data.roleIds, session);
        if (data.teamIds) await this.references(tenantId, 'identity_teams', data.teamIds, session);
        const updated = await this.db.collection<User>('identity_users').findOneAndUpdate({ _id: id, tenantId, version },
          { $set: { ...changes, ...(passwordHash ? { passwordHash, mustChangePassword: true } : {}) },
            $inc: { version: 1, securityVersion: 1 } }, { session, returnDocument: 'after' });
        if (!updated) conflict();
        if (!await this.db.collection<User>('identity_users').countDocuments({ tenantId, active: true, roleIds: installation.rootRoleId }, { session }))
          throw new ApplicationError('LAST_ADMINISTRATOR', 409, 'آخرین مدیر فعال نصب را نمی‌توان غیرفعال یا از نقش مدیر خارج کرد');
        await this.db.collection<SessionRecord>('identity_sessions').deleteMany({ tenantId, userId: id }, { session });
        await this.identity.audit(tenantId, context.user._id, 'user.updated', id, requestId, [...Object.keys(data), ...(passwordHash ? ['password'] : [])], session);
        return publicUser(updated);
      });
    }
    if (kind === 'roles') {
      const parsed = rolePatchSchema.safeParse(input); if (!parsed.success) invalidInput();
      const { version, defaultPreferences, ...data } = parsed.data;
      return this.identity.transaction(async (session) => {
        await this.guard(context, session);
        const current = await this.db.collection<Role>('identity_roles').findOne({ _id: id, tenantId }, { session });
        if (!current) missing();
        if (current.system && (!data.active || JSON.stringify(data.rules) !== JSON.stringify(current.rules)))
          throw new ApplicationError('SYSTEM_ROLE_PROTECTED', 409, 'مجوزهای نقش مدیر نصب قابل حذف یا بازنویسی نیستند');
        const updated = await this.db.collection<Role>('identity_roles').findOneAndUpdate({ _id: id, tenantId, version },
          { $set: { ...data, ...(defaultPreferences ? { defaultPreferences } : {}), updatedAt: now },
            ...(defaultPreferences ? {} : { $unset: { defaultPreferences: '' as const } }),
            $inc: { version: 1 } }, { session, returnDocument: 'after' });
        if (!updated) conflict();
        await this.identity.audit(tenantId, context.user._id, 'role.updated', id, requestId, Object.keys(data), session);
        return updated;
      });
    }
    const parsed = (kind === 'teams' ? teamInputSchema : queueInputSchema).extend({ version: patchUserSchema.shape.version }).safeParse(input);
    if (!parsed.success) invalidInput();
    const queueMembers = kind === 'queues' ? queueInputSchema.extend({ version: patchUserSchema.shape.version }).parse(input) : null;
    const { version, ...data } = parsed.data;
    return this.identity.transaction(async (session) => {
      await this.guard(context, session);
      if (queueMembers) {
        await this.references(tenantId, 'identity_users', queueMembers.memberUserIds, session);
        await this.references(tenantId, 'identity_teams', queueMembers.memberTeamIds, session);
      }
      const collection = this.db.collection<Team | WorkQueue>(kind === 'teams' ? 'identity_teams' : 'identity_queues');
      const filter: Filter<Team | WorkQueue> = { _id: id, tenantId };
      if (!await collection.findOne(filter, { session })) missing();
      const updated = await collection.findOneAndUpdate({ ...filter, version }, { $set: { ...data,
        ...(queueMembers ? { memberUserIds: queueMembers.memberUserIds, memberTeamIds: queueMembers.memberTeamIds } : {}), updatedAt: now }, $inc: { version: 1 } },
        { session, returnDocument: 'after' });
      if (!updated) conflict();
      await this.identity.audit(tenantId, context.user._id, `${kind === 'teams' ? 'team' : 'queue'}.updated`, id, requestId, Object.keys(data), session);
      return updated;
    });
  }
}

interface SessionRecord { _id: string; tenantId: string; userId: string }
