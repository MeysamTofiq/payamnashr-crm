import { randomUUID } from 'node:crypto';
import { type MongoClient, type ClientSession, MongoServerError } from 'mongodb';
import { ApplicationError } from '../runtime/http';
import { type IdentityConfig } from './config';
import { newToken, tokenHash, hashPassword, verifyPassword } from './password';
import { defaultPreferences, preferenceSchema } from './preferences';
import { type PermissionRule } from './permissions';
import { bootstrapSchema, usernameSchema, publicUser, type User, type Role, type Team, type WorkQueue,
  type Session, type StoredPreferences, type IdentityInstallation, type IdentityContext } from './types';

interface Tenant { _id: string; active: boolean; createdAt: Date }
interface RateBucket { _id: string; count: number; expiresAt: Date }
export interface AuditEvent {
  _id: string; tenantId: string; actorId: string | null; event: string; entityId: string | null;
  requestId: string; at: Date; changedFields: string[];
}
function invalidCredentials(): never { throw new ApplicationError('INVALID_CREDENTIALS', 401, 'نام کاربری یا رمز عبور معتبر نیست'); }
export function invalidInput(): never { throw new ApplicationError('INVALID_INPUT', 400, 'اطلاعات واردشده معتبر نیست'); }
export function conflict(): never { throw new ApplicationError('VERSION_CONFLICT', 409, 'اطلاعات تغییر کرده است؛ صفحه را تازه کنید'); }
export function duplicate(error: unknown) { return error instanceof MongoServerError && error.code === 11000; }

export class IdentityService {
  readonly db;
  constructor(readonly client: MongoClient, databaseName: string, readonly config: IdentityConfig,
    readonly now: () => Date = () => new Date()) { this.db = client.db(databaseName); }

  transaction<T>(action: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.client.withSession((session) => session.withTransaction(() => action(session), {
      readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
    }));
  }
  async audit(tenantId: string, actorId: string | null, event: string, entityId: string | null,
    requestId: string, changedFields: string[] = [], session?: ClientSession) {
    await this.db.collection<AuditEvent>('identity_audit').insertOne({ _id: randomUUID(), tenantId, actorId,
      event, entityId, requestId, at: this.now(), changedFields }, session ? { session } : {});
  }
  async initialize() {
    await this.db.collection<User>('identity_users').createIndex({ tenantId: 1, username: 1 }, { unique: true });
    await this.db.collection<Role>('identity_roles').createIndex({ tenantId: 1, key: 1 }, { unique: true });
    await this.db.collection<StoredPreferences>('identity_preferences').createIndex({ tenantId: 1, userId: 1 }, { unique: true });
    await this.db.collection<Session>('identity_sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.db.collection<Session>('identity_sessions').createIndex({ tenantId: 1, userId: 1 });
    await this.db.collection<RateBucket>('identity_rate_limits').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.db.collection<AuditEvent>('identity_audit').createIndex({ tenantId: 1, at: -1, _id: -1 });
    for (const name of ['identity_teams', 'identity_queues'])
      await this.db.collection(name).createIndex({ tenantId: 1, active: 1 });
    try {
      await this.transaction(async (session) => {
        if (await this.db.collection<IdentityInstallation>('identity_installation').findOne({ _id: 'installation' }, { session })) return true;
        const tenantId = randomUUID(), rootRoleId = randomUUID(), now = this.now();
        const rules: PermissionRule[] = ['users', 'roles', 'teams', 'queues', 'audit'].map((resource) => ({
          resource: `identity.${resource}`, actions: ['read'], effect: 'allow', scope: 'tenant', fields: ['*'], maskedFields: [],
        }));
        rules.push({ resource: 'identity.manage', actions: ['configure'], effect: 'allow', scope: 'tenant', fields: ['*'], maskedFields: [] });
        await this.db.collection<Tenant>('identity_tenants').insertOne({ _id: tenantId, active: true, createdAt: now }, { session });
        await this.db.collection<Role>('identity_roles').insertOne({ _id: rootRoleId, tenantId, key: 'installation-admin', name: 'مدیر نصب',
          system: true, active: true, version: 1, priority: 1000, rules, defaultPreferences, createdAt: now, updatedAt: now }, { session });
        await this.db.collection<IdentityInstallation>('identity_installation').insertOne({ _id: 'installation', tenantId, rootRoleId,
          version: 1, createdAt: now }, { session });
        return true;
      });
    } catch (error) {
      if (!duplicate(error) || !await this.installation()) throw error;
    }
  }
  installation() { return this.db.collection<IdentityInstallation>('identity_installation').findOne({ _id: 'installation' }); }

  async issueBootstrap() {
    await this.initialize();
    const token = newToken();
    const installation = await this.db.collection<IdentityInstallation>('identity_installation').findOneAndUpdate({ _id: 'installation',
      completedAt: { $exists: false } }, { $set: { bootstrapHash: tokenHash(token), bootstrapExpiresAt: new Date(this.now().getTime() + 30 * 60000) },
      $inc: { version: 1 } }, { returnDocument: 'after' });
    if (!installation) throw new ApplicationError('BOOTSTRAP_CLOSED', 409, 'مدیر نخست قبلاً ساخته شده است');
    return { token, expiresAt: installation.bootstrapExpiresAt! };
  }
  async completeBootstrap(input: unknown, requestId: string) {
    const parsed = bootstrapSchema.safeParse(input);
    if (!parsed.success) invalidInput();
    const data = parsed.data, installation = await this.installation();
    if (!installation || installation.completedAt || installation.bootstrapHash !== tokenHash(data.token) ||
      !installation.bootstrapExpiresAt || installation.bootstrapExpiresAt <= this.now())
      throw new ApplicationError('BOOTSTRAP_INVALID', 403, 'کلید راه‌اندازی معتبر نیست یا منقضی شده است');
    const passwordHash = await hashPassword(data.password);
    return this.transaction(async (session) => {
      const now = this.now();
      const consumed = await this.db.collection<IdentityInstallation>('identity_installation').findOneAndUpdate({ _id: 'installation',
        bootstrapHash: tokenHash(data.token), completedAt: { $exists: false }, bootstrapExpiresAt: { $gt: now } },
      { $set: { completedAt: now }, $unset: { bootstrapHash: '', bootstrapExpiresAt: '' }, $inc: { version: 1 } }, { session, returnDocument: 'after' });
      if (!consumed) throw new ApplicationError('BOOTSTRAP_CLOSED', 409, 'راه‌اندازی قبلاً تکمیل شده است');
      const user: User = { _id: randomUUID(), tenantId: consumed.tenantId, username: data.username, displayName: data.displayName,
        passwordHash, active: true, mustChangePassword: false, securityVersion: 1, version: 1,
        roleIds: [consumed.rootRoleId], teamIds: [], overrides: [], createdAt: now, updatedAt: now };
      await this.db.collection<User>('identity_users').insertOne(user, { session });
      await this.audit(user.tenantId, user._id, 'bootstrap.completed', user._id, requestId, ['initialAdministrator'], session);
      return publicUser(user);
    });
  }

  async budget(kind: string, key: string, maximum: number, windowMs: number) {
    const start = Math.floor(this.now().getTime() / windowMs) * windowMs;
    const id = tokenHash(`${kind}\0${key}\0${start}`);
    const buckets = this.db.collection<RateBucket>('identity_rate_limits');
    let bucket;
    try {
      bucket = await buckets.findOneAndUpdate({ _id: id }, { $inc: { count: 1 },
        $setOnInsert: { expiresAt: new Date(start + windowMs) } }, { upsert: true, returnDocument: 'after' });
    } catch (error) {
      if (!duplicate(error)) throw error;
      bucket = await buckets.findOneAndUpdate({ _id: id }, { $inc: { count: 1 } }, { returnDocument: 'after' });
    }
    if (!bucket || bucket.count > maximum) throw new ApplicationError('RATE_LIMITED', 429, 'تعداد تلاش‌ها بیش از حد مجاز است؛ کمی بعد دوباره امتحان کنید');
  }

  async login(username: string, password: string, requestId: string) {
    const installation = await this.installation();
    if (!installation?.completedAt) throw new ApplicationError('SETUP_REQUIRED', 503, 'ابتدا مدیر نصب را ایجاد کنید');
    const normalized = usernameSchema.safeParse(username);
    const lookup = normalized.success ? normalized.data : '__invalid__';
    await this.budget('login.global', installation.tenantId, 60, 60000);
    await this.budget('login.account', `${installation.tenantId}:${lookup}`, 5, 15 * 60000);
    const user = await this.db.collection<User>('identity_users').findOne({ tenantId: installation.tenantId, username: lookup });
    const valid = await verifyPassword(password, user?.passwordHash);
    if (!user || !valid || !user.active) {
      await this.audit(installation.tenantId, null, 'login.failed', user?._id ?? null, requestId);
      invalidCredentials();
    }
    const token = newToken();
    const now = this.now();
    await this.transaction(async (session) => {
      if (!await this.db.collection<User>('identity_users').findOne({ _id: user._id, tenantId: user.tenantId, active: true,
        securityVersion: user.securityVersion }, { session })) invalidCredentials();
      if (!await this.db.collection<Tenant>('identity_tenants').findOne({ _id: user.tenantId, active: true }, { session })) invalidCredentials();
      await this.db.collection<Session>('identity_sessions').insertOne({ _id: tokenHash(token), tenantId: user.tenantId, userId: user._id,
        securityVersion: user.securityVersion, createdAt: now, lastSeenAt: now,
        expiresAt: new Date(now.getTime() + this.config.sessionMinutes * 60000),
        idleExpiresAt: new Date(now.getTime() + this.config.idleMinutes * 60000) }, { session });
      await this.audit(user.tenantId, user._id, 'login.succeeded', user._id, requestId, [], session);
      return true;
    });
    return { token, user: publicUser(user) };
  }

  async authenticate(token: string | null): Promise<IdentityContext | null> {
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
    const now = this.now();
    const session = await this.db.collection<Session>('identity_sessions').findOneAndUpdate({ _id: tokenHash(token),
      expiresAt: { $gt: now }, idleExpiresAt: { $gt: now } }, { $set: { lastSeenAt: now,
      idleExpiresAt: new Date(now.getTime() + this.config.idleMinutes * 60000) } }, { returnDocument: 'after' });
    if (!session) return null;
    const user = await this.db.collection<User>('identity_users').findOne({ _id: session.userId, tenantId: session.tenantId,
      active: true, securityVersion: session.securityVersion });
    if (!user || !await this.db.collection<Tenant>('identity_tenants').findOne({ _id: session.tenantId, active: true })) return null;
    return this.userContext(user, token, session._id);
  }
  async backgroundContext(tenantId: string, userId: string, securityVersion: number): Promise<IdentityContext> {
    const user = await this.db.collection<User>('identity_users').findOne({ _id: userId, tenantId, active: true, securityVersion, mustChangePassword: false });
    if (!user || !await this.db.collection<Tenant>('identity_tenants').findOne({ _id: tenantId, active: true })) throw new ApplicationError('FORBIDDEN', 403, 'حساب اجراکننده دیگر مجاز نیست');
    return this.userContext(user, '', 'background');
  }
  private async userContext(user: User, token: string, sessionId: string): Promise<IdentityContext> {
    const [roles, teams] = await Promise.all([
      this.db.collection<Role>('identity_roles').find({ _id: { $in: user.roleIds }, tenantId: user.tenantId, active: true }).sort({ priority: -1, _id: 1 }).toArray(),
      this.db.collection<Team>('identity_teams').find({ _id: { $in: user.teamIds }, tenantId: user.tenantId, active: true }).toArray(),
    ]);
    const teamIds = teams.map((team) => team._id);
    const queues = await this.db.collection<WorkQueue>('identity_queues').find({ tenantId: user.tenantId, active: true,
      $or: [{ memberUserIds: user._id }, { memberTeamIds: { $in: teamIds } }] }).project<{ _id: string }>({ _id: 1 }).toArray();
    return { user, roles, token, sessionId,
      principal: { userId: user._id, tenantId: user.tenantId, teamIds, queueIds: queues.map((queue) => queue._id),
        rules: [...roles.flatMap((role) => role.rules), ...user.overrides] } };
  }
  async logout(token: string, requestId: string) {
    const session = await this.db.collection<Session>('identity_sessions').findOneAndDelete({ _id: tokenHash(token) });
    if (session) await this.audit(session.tenantId, session.userId, 'logout', session.userId, requestId);
  }
  async changePassword(context: IdentityContext, currentPassword: string, password: string, requestId: string) {
    await this.budget('password.change', context.user._id, 5, 15 * 60000);
    if (!await verifyPassword(currentPassword, context.user.passwordHash)) invalidCredentials();
    const passwordHash = await hashPassword(password);
    await this.transaction(async (session) => {
      const result = await this.db.collection<User>('identity_users').updateOne({ _id: context.user._id,
        tenantId: context.user.tenantId, version: context.user.version, securityVersion: context.user.securityVersion },
      { $set: { passwordHash, mustChangePassword: false, updatedAt: this.now() }, $inc: { version: 1, securityVersion: 1 } }, { session });
      if (!result.matchedCount) conflict();
      await this.db.collection<Session>('identity_sessions').deleteMany({ userId: context.user._id, tenantId: context.user.tenantId }, { session });
      await this.audit(context.user.tenantId, context.user._id, 'password.changed', context.user._id, requestId, ['password'], session);
      return true;
    });
  }
  async preferences(context: IdentityContext) {
    const saved = await this.db.collection<StoredPreferences>('identity_preferences').findOne({ tenantId: context.user.tenantId, userId: context.user._id });
    return saved ? { value: saved.value, version: saved.version, source: 'user' as const } : {
      value: context.roles.find((role) => role.defaultPreferences)?.defaultPreferences ?? defaultPreferences, version: 0, source: 'role' as const };
  }
  async savePreferences(context: IdentityContext, input: unknown, version: number, requestId: string) {
    const parsed = preferenceSchema.safeParse(input);
    if (!parsed.success || !Number.isSafeInteger(version) || version < 0) invalidInput();
    try {
      return await this.transaction(async (session) => {
        const collection = this.db.collection<StoredPreferences>('identity_preferences');
        if (version === 0) {
          await collection.insertOne({ _id: randomUUID(), tenantId: context.user.tenantId, userId: context.user._id,
            value: parsed.data, version: 1, updatedAt: this.now() }, { session });
        } else {
          const result = await collection.updateOne({ tenantId: context.user.tenantId, userId: context.user._id, version },
            { $set: { value: parsed.data, updatedAt: this.now() }, $inc: { version: 1 } }, { session });
          if (!result.matchedCount) conflict();
        }
        await this.audit(context.user.tenantId, context.user._id, 'preferences.updated', context.user._id, requestId,
          ['profile', 'appearance', 'preset', 'colors'], session);
        return { value: parsed.data, version: version + 1, source: 'user' as const };
      });
    } catch (error) { if (duplicate(error)) conflict(); throw error; }
  }
}
