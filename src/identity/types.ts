import { z } from 'zod';
import { preferenceSchema, type Preferences } from './preferences';
import { ruleSchema, type PermissionRule, type Principal } from './permissions';

export const identifier = z.uuid();
export const label = z.string().trim().min(1).max(120);
export const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,63}$/);
export const rulesSchema = z.array(ruleSchema).max(50);
export const idsSchema = z.array(identifier).max(100).refine((ids) => new Set(ids).size === ids.length);
export interface User {
  _id: string; tenantId: string; username: string; displayName: string; passwordHash: string;
  active: boolean; mustChangePassword: boolean; securityVersion: number; version: number;
  roleIds: string[]; teamIds: string[]; overrides: PermissionRule[]; createdAt: Date; updatedAt: Date;
}
export interface Role {
  _id: string; tenantId: string; key: string; name: string; system: boolean; active: boolean; version: number;
  priority: number; rules: PermissionRule[]; defaultPreferences?: Preferences; createdAt: Date; updatedAt: Date;
}
export interface Team { _id: string; tenantId: string; name: string; active: boolean; version: number; createdAt: Date; updatedAt: Date }
export interface WorkQueue extends Team { memberUserIds: string[]; memberTeamIds: string[] }
export interface Session {
  _id: string; tenantId: string; userId: string; securityVersion: number; createdAt: Date;
  lastSeenAt: Date; expiresAt: Date; idleExpiresAt: Date;
}
export interface IdentityInstallation {
  _id: string; tenantId: string; rootRoleId: string; version: number; createdAt: Date;
  bootstrapHash?: string; bootstrapExpiresAt?: Date; completedAt?: Date;
}
export interface StoredPreferences { _id: string; tenantId: string; userId: string; value: Preferences; version: number; updatedAt: Date }
export interface IdentityContext {
  principal: Principal; user: User; roles: Role[]; token: string; sessionId: string;
}
export const createUserSchema = z.object({ username: usernameSchema, displayName: label,
  password: z.string().max(512), roleIds: idsSchema.max(20), teamIds: idsSchema, overrides: rulesSchema.default([]) }).strict();
export const patchUserSchema = z.object({ version: z.number().int().positive(), displayName: label.optional(),
  active: z.boolean().optional(), roleIds: idsSchema.max(20).optional(), teamIds: idsSchema.optional(),
  overrides: rulesSchema.optional(), password: z.string().max(512).optional() }).strict();
export const roleInputSchema = z.object({ name: label, active: z.boolean().default(true), priority: z.number().int().min(0).max(1000).default(0),
  rules: rulesSchema, defaultPreferences: preferenceSchema.optional() }).strict();
export const rolePatchSchema = roleInputSchema.extend({ version: z.number().int().positive() });
export const teamInputSchema = z.object({ name: label, active: z.boolean().default(true) }).strict();
export const queueInputSchema = teamInputSchema.extend({ memberUserIds: idsSchema, memberTeamIds: idsSchema });
export const bootstrapSchema = z.object({ token: z.string().regex(/^[a-zA-Z0-9_-]{43}$/),
  username: usernameSchema, displayName: label, password: z.string().max(512) }).strict();
export function publicUser(user: User) {
  return { id: user._id, username: user.username, displayName: user.displayName, active: user.active,
    mustChangePassword: user.mustChangePassword, version: user.version, roleIds: user.roleIds, teamIds: user.teamIds,
    overrides: user.overrides, createdAt: user.createdAt.toISOString(), updatedAt: user.updatedAt.toISOString() };
}
