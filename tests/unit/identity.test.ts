import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword, newToken, tokenHash, csrfToken } from '../../src/identity/password';
import { loadIdentityConfig } from '../../src/identity/config';
import { readSessionCookie, sessionCookie, assertMutation, readJson } from '../../src/identity/security';
import { defaultPreferences, preferenceSchema, themeTokens, semanticColors, contrast, buttonColors, palettes } from '../../src/identity/preferences';
import { canRecord, canField, assertWritable, projectFields, type PermissionRule, type Principal, type RecordEnvelope } from '../../src/identity/permissions';

test('passwords use random salt, Unicode input, bounded cost and constant-size verification', async () => {
  const password = `رمز آزمایشی ${randomUUID()}`;
  const one = await hashPassword(password), two = await hashPassword(password);
  assert.notEqual(one, two); assert.ok(!one.includes(password));
  assert.equal(await verifyPassword(password, one), true);
  assert.equal(await verifyPassword('wrong-password', one), false);
  assert.equal(await verifyPassword(password), false);
  assert.equal(await verifyPassword(password, one.replace('32768', '999999999')), false);
  await assert.rejects(hashPassword('short')); await assert.rejects(hashPassword('x'.repeat(129)));
});
test('cookie flags, duplicate rejection and authenticated CSRF binding are enforced', async () => {
  const config = loadIdentityConfig({ PORT: '3100' }), token = newToken();
  const header = sessionCookie(token, config);
  assert.match(header, /HttpOnly/); assert.match(header, /SameSite=Strict/); assert.doesNotMatch(header, /Domain=/);
  assert.equal(readSessionCookie(header, config.cookieName), token);
  assert.equal(readSessionCookie(`${config.cookieName}=${token}; ${config.cookieName}=${newToken()}`, config.cookieName), null);
  assert.match(sessionCookie(token, loadIdentityConfig({ AUTH_ORIGIN: 'https://crm.example.test' })), /Secure/);
  assert.throws(() => loadIdentityConfig({ AUTH_ORIGIN: 'http://crm.example.test' }));
  const headers = { origin: config.origin, 'content-type': 'application/json', 'x-csrf-protection': '1', 'x-csrf-token': csrfToken(token) };
  assert.doesNotThrow(() => assertMutation(new Request(config.origin, { method: 'POST', headers }), config, token));
  assert.throws(() => assertMutation(new Request(config.origin, { method: 'POST', headers: { ...headers, origin: 'https://attacker.invalid' } }), config, token));
  assert.throws(() => assertMutation(new Request(config.origin, { method: 'POST', headers: { ...headers, 'x-csrf-token': csrfToken(newToken()) } }), config, token));
  assert.throws(() => assertMutation(new Request(config.origin, { method: 'POST', headers: { ...headers, 'sec-fetch-site': 'cross-site' } }), config));
  await assert.rejects(readJson(new Request(config.origin, { method: 'POST', body: 'x'.repeat(32769) })), /حجم/);
  assert.notEqual(tokenHash(token), token); assert.notEqual(csrfToken(token), token);
});
const rule = (change: Partial<PermissionRule> = {}): PermissionRule => ({ resource: 'fixture.records', actions: ['read', 'update'], effect: 'allow', scope: 'own', fields: ['*'], maskedFields: [], ...change });
const principal: Principal = { userId: 'me', tenantId: 'one', teamIds: ['team-one'], queueIds: ['queue-one'], rules: [rule()] };
const record: RecordEnvelope = { _id: 'record', tenantId: 'one', ownerId: 'me' };
test('record access denies by default, enforces tenant and combines explicit scopes', () => {
  assert.equal(canRecord({ ...principal, rules: [] }, 'fixture.records', 'read', record), false);
  assert.equal(canRecord(principal, 'fixture.records', 'read', record), true);
  assert.equal(canRecord(principal, 'fixture.records', 'read', { ...record, tenantId: 'two' }), false);
  assert.equal(canRecord(principal, 'fixture.records', 'read', { ...record, ownerId: 'other' }), false);
  const scopes: [PermissionRule['scope'], Partial<RecordEnvelope>][] = [['team', { teamIds: ['team-one'] }], ['queue', { queueId: 'queue-one' }], ['shared', { sharedUserIds: ['me'] }]];
  for (const [scope, extra] of scopes)
    assert.equal(canRecord({ ...principal, rules: [rule({ scope })] }, 'fixture.records', 'read', { ...record, ownerId: 'other', ...extra }), true);
  assert.equal(canRecord({ ...principal, rules: [rule(), rule({ effect: 'deny' })] }, 'fixture.records', 'read', record), false);
});
test('field deny, masking, immutable computed data and reserved envelope fields survive wildcard grants', () => {
  const actor = { ...principal, rules: [rule({ maskedFields: ['phone'] }), rule({ effect: 'deny', fields: ['secret'] })] };
  assert.equal(canField(actor, 'fixture.records', 'read', record, 'name'), true);
  assert.equal(canField(actor, 'fixture.records', 'read', record, 'secret'), false);
  const visible = projectFields(actor, 'fixture.records', record, { name: 'fixture', phone: 'private', secret: 'hidden' });
  assert.equal(visible.name, 'fixture'); assert.equal(visible.phone, '••••'); assert.equal('secret' in visible, false);
  assert.throws(() => assertWritable(actor, 'fixture.records', record, ['total'], new Set(['total'])));
  for (const field of ['tenantId', 'ownerId', '__proto__', '$where']) assert.throws(() => assertWritable(actor, 'fixture.records', record, [field]));
});
test('all appearance profiles and palettes keep preferences separate from permissions and locked colors', () => {
  const statuses = JSON.stringify(semanticColors);
  for (const profile of ['simple', 'advanced', 'professional'] as const) for (const appearance of ['light', 'dark'] as const) for (const palette of palettes) {
    const value = { ...defaultPreferences, profile, appearance, preset: palette.id };
    const tokens = themeTokens(value), button = buttonColors(value);
    assert.ok(contrast(button.background, button.color) >= 4.5);
    assert.ok(contrast(tokens['--link'], tokens['--surface']) >= 4.5);
    assert.ok(contrast(tokens['--text'], tokens['--background']) >= 4.5);
    assert.equal(buttonColors(value, '#f97316').background, '#f97316');
  }
  for (const key of ['status', 'statusColors', 'formButtonColor', 'tenantId', 'roleIds'])
    assert.equal(preferenceSchema.safeParse({ ...defaultPreferences, [key]: {} }).success, false);
  assert.equal(preferenceSchema.safeParse({ ...defaultPreferences, colors: { status: '#ff0000' } }).success, false);
  assert.equal(preferenceSchema.safeParse({ ...defaultPreferences, colors: { button: 'url(javascript:alert(1))' } }).success, false);
  assert.equal(JSON.stringify(semanticColors), statuses);
});
