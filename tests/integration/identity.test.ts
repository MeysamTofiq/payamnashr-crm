import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { withTestMongo } from '../helpers/mongo-host.mjs';
import { IdentityService } from '../../src/identity/service';
import { IdentityDirectory } from '../../src/identity/directory';
import { loadIdentityConfig } from '../../src/identity/config';
import { defaultPreferences } from '../../src/identity/preferences';
import { tokenHash } from '../../src/identity/password';
import { canRecord, canField, permissionFilter, type RecordEnvelope, type PermissionRule } from '../../src/identity/permissions';
import type { Role, Team, WorkQueue, User } from '../../src/identity/types';

test('P04 identity and permissions on an isolated real replica set', { timeout: 120000 }, async (context) => {
  await withTestMongo(async (client) => {
    const database = `crm_identity_${randomUUID().replaceAll('-', '')}`;
    const identity = new IdentityService(client, database, loadIdentityConfig({}));
    const db = identity.db, directory = new IdentityDirectory(identity), password = `fixture-${randomUUID()}`;
    try {
      await identity.initialize();
      const bootstrap = await identity.issueBootstrap();
      const admin = await identity.completeBootstrap({ token: bootstrap.token, username: 'fixture-admin', displayName: 'مدیر آزمایش', password }, 'fixture-bootstrap');
      const login = await identity.login('FIXTURE-ADMIN', password, 'fixture-login');
      const actor = await identity.authenticate(login.token); assert.ok(actor);
      await context.test('bootstrap is single use and only a hash of opaque session is stored', async () => {
        await assert.rejects(identity.completeBootstrap({ token: bootstrap.token, username: 'attacker', displayName: 'fixture', password }, 'fixture-repeat'));
        await assert.rejects(identity.issueBootstrap());
        const sessions = await db.collection('identity_sessions').find({}).toArray();
        assert.equal(sessions.length, 1); assert.equal(sessions[0]?._id, tokenHash(login.token));
        assert.ok(!JSON.stringify(sessions).includes(login.token));
        assert.equal((await identity.installation())?.bootstrapHash, undefined);
      });
      const created = await directory.create(actor, 'users', { username: 'fixture-user', displayName: 'کاربر آزمایش', password,
        roleIds: [], teamIds: [] }, 'fixture-create');
      assert.ok('id' in created); const userId = created.id;
      const userLogin = await identity.login('fixture-user', password, 'fixture-user-login');
      const ordinary = await identity.authenticate(userLogin.token); assert.ok(ordinary);
      await context.test('ordinary user has no administration or implicit business permissions', async () => {
        await assert.rejects(directory.list(ordinary, 'users'), /دسترسی/);
        await assert.rejects(directory.create(ordinary, 'teams', { name: 'forged' }, 'fixture-forbidden'), /دسترسی/);
        assert.equal(canRecord(ordinary.principal, 'fixture.records', 'read', { _id: 'r', tenantId: ordinary.user.tenantId, ownerId: userId }), false);
      });
      await context.test('password change invalidates every old session and clears the initial-password flag', async () => {
        await identity.changePassword(ordinary, password, `${password}-new`, 'fixture-password');
        assert.equal(await identity.authenticate(userLogin.token), null);
        const next = await identity.login('fixture-user', `${password}-new`, 'fixture-relogin');
        const fresh = await identity.authenticate(next.token); assert.ok(fresh);
        assert.equal(fresh.user.mustChangePassword, false);
      });
      const rule: PermissionRule = { resource: 'fixture.records', actions: ['read', 'update'], effect: 'allow', scope: 'team', fields: ['name', 'phone'], maskedFields: ['phone'] };
      const role = await directory.create(actor, 'roles', { name: 'نقش آزمایشی', rules: [rule], priority: 20,
        defaultPreferences: { ...defaultPreferences, appearance: 'dark' } }, 'fixture-role') as Role;
      const team = await directory.create(actor, 'teams', { name: 'تیم آزمایشی' }, 'fixture-team') as Team;
      const queue = await directory.create(actor, 'queues', { name: 'صف آزمایشی', memberUserIds: [], memberTeamIds: [team._id] }, 'fixture-queue') as WorkQueue;
      await context.test('assignments are tenant scoped, versioned, audited and revoke prior sessions', async () => {
        const before = await identity.login('fixture-user', `${password}-new`, 'fixture-before-role');
        const current = await db.collection<User>('identity_users').findOne({ _id: userId }); assert.ok(current);
        await assert.rejects(directory.update(actor, 'users', userId, { version: current.version, teamIds: [randomUUID()] }, 'fixture-foreign'));
        await directory.update(actor, 'users', userId, { version: current.version, roleIds: [role._id], teamIds: [team._id] }, 'fixture-assign');
        assert.equal(await identity.authenticate(before.token), null);
        await assert.rejects(directory.update(actor, 'users', userId, { version: current.version, displayName: 'stale' }, 'fixture-stale'), /تغییر/);
      });
      const assignedLogin = await identity.login('fixture-user', `${password}-new`, 'fixture-assigned');
      const assigned = await identity.authenticate(assignedLogin.token); assert.ok(assigned);
      await context.test('team/queue membership and role defaults resolve from server on every session', async () => {
        assert.ok(assigned.principal.teamIds.includes(team._id)); assert.ok(assigned.principal.queueIds.includes(queue._id));
        assert.equal((await identity.preferences(assigned)).value.appearance, 'dark');
        const record = { _id: 'r', tenantId: assigned.user.tenantId, ownerId: admin.id, teamIds: [team._id] };
        assert.equal(canRecord(assigned.principal, 'fixture.records', 'read', record), true);
        assert.equal(canField(assigned.principal, 'fixture.records', 'read', record, 'secret'), false);
        await directory.update(actor, 'teams', team._id, { version: team.version, name: team.name, active: false }, 'fixture-deactivate-team');
        const fresh = await identity.authenticate(assignedLogin.token); assert.ok(fresh);
        assert.deepEqual(fresh.principal.teamIds, []); assert.deepEqual(fresh.principal.queueIds, []);
        assert.equal(canRecord(fresh.principal, 'fixture.records', 'read', record), false);
      });
      await context.test('preferences persist across sessions, reject token overrides and detect stale updates', async () => {
        const original = await identity.preferences(assigned);
        await assert.rejects(identity.savePreferences(assigned, { ...defaultPreferences, statusColors: {} }, original.version, 'fixture-tamper'));
        await identity.savePreferences(assigned, { ...defaultPreferences, profile: 'professional', appearance: 'dark', preset: 'ocean' }, original.version, 'fixture-pref');
        assert.equal((await identity.preferences((await identity.authenticate(assignedLogin.token))!)).value.preset, 'ocean');
        await assert.rejects(identity.savePreferences(assigned, defaultPreferences, original.version, 'fixture-pref-stale'));
      });
      await context.test('query filters enforce tenant and exactly the allowed scopes in real MongoDB', async () => {
        const principal = { ...actor.principal, teamIds: [team._id], queueIds: [queue._id], rules: [
          { ...rule, scope: 'own' as const, fields: ['*'] }, { ...rule, scope: 'team' as const, fields: ['*'] },
          { ...rule, scope: 'shared' as const, fields: ['*'] }, { ...rule, scope: 'queue' as const, fields: ['*'] },
        ] };
        const records: RecordEnvelope[] = [
          { _id: 'own', tenantId: actor.user.tenantId, ownerId: actor.user._id },
          { _id: 'team', tenantId: actor.user.tenantId, ownerId: 'other', teamIds: [team._id] },
          { _id: 'shared', tenantId: actor.user.tenantId, ownerId: 'other', sharedUserIds: [actor.user._id] },
          { _id: 'queue', tenantId: actor.user.tenantId, ownerId: 'other', queueId: queue._id },
          { _id: 'foreign', tenantId: randomUUID(), ownerId: actor.user._id },
          { _id: 'none', tenantId: actor.user.tenantId, ownerId: 'other' },
        ];
        const collection = db.collection<RecordEnvelope>('fixture_records'); await collection.insertMany(records);
        const visible = await collection.find(permissionFilter(principal, 'fixture.records', 'read')).toArray();
        assert.deepEqual(visible.map((item) => item._id).sort(), ['own', 'queue', 'shared', 'team']);
        assert.deepEqual(records.filter((item) => canRecord(principal, 'fixture.records', 'read', item)).map((item) => item._id).sort(), visible.map((item) => item._id).sort());
        const denied = { ...principal, rules: [...principal.rules, { ...rule, scope: 'team' as const, effect: 'deny' as const, fields: ['*'] }] };
        assert.equal((await collection.find(permissionFilter(denied, 'fixture.records', 'read')).toArray()).some((item) => item._id === 'team'), false);
      });
      await context.test('system role and last active administrator cannot be removed; rejected writes roll back', async () => {
        await assert.rejects(directory.update(actor, 'users', admin.id, { version: 1, active: false }, 'fixture-last-admin'), /آخرین/);
        assert.equal((await db.collection<User>('identity_users').findOne({ _id: admin.id }))?.active, true);
        const root = actor.roles[0]!;
        await assert.rejects(directory.update(actor, 'roles', root._id, { version: root.version, name: root.name, rules: [], priority: root.priority, active: true }, 'fixture-root-role'), /محافظت|مجوز/);
      });
      await context.test('idle and absolute expiration are checked without waiting for TTL cleanup', async () => {
        let clock = new Date('2031-01-01T00:00:00Z');
        const timed = new IdentityService(client, database, { ...identity.config, idleMinutes: 5, sessionMinutes: 10 }, () => clock);
        const idle = await timed.login('fixture-admin', password, 'fixture-idle');
        clock = new Date(clock.getTime() + 6 * 60000); assert.equal(await timed.authenticate(idle.token), null);
        const absolute = await timed.login('fixture-admin', password, 'fixture-absolute');
        for (let index = 0; index < 2; index++) { clock = new Date(clock.getTime() + 4 * 60000); assert.ok(await timed.authenticate(absolute.token)); }
        clock = new Date(clock.getTime() + 3 * 60000); assert.equal(await timed.authenticate(absolute.token), null);
      });
      await context.test('throttle is durable across service instances and audit never records credentials', async () => {
        await identity.budget('fixture', 'same-key', 1, 60000);
        const other = new IdentityService(client, database, identity.config);
        await assert.rejects(other.budget('fixture', 'same-key', 1, 60000), /تعداد/);
        const audit = await db.collection('identity_audit').find({}).toArray();
        const serialized = JSON.stringify(audit);
        for (const secret of [password, login.token, bootstrap.token]) assert.ok(!serialized.includes(secret));
        assert.ok(audit.some((item) => item.event === 'user.updated'));
        await identity.logout(assignedLogin.token, 'fixture-logout'); assert.equal(await identity.authenticate(assignedLogin.token), null);
      });
    } finally { await db.dropDatabase(); }
  });
});
