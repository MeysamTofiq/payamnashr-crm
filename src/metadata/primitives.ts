import { z } from 'zod';
export const apiKey = z.string().regex(/^[a-z][a-zA-Z0-9_]{1,63}$/)
  .refine((value) => !['__proto__', 'prototype', 'constructor', 'tenantId', 'ownerId', 'teamIds', 'queueId', 'sharedUserIds', 'sharedTeamIds'].includes(value));
export const label = z.string().trim().min(1).max(120);
export const exactDecimal = z.string().regex(/^-?(?:0|[1-9]\d{0,23})(?:\.\d{1,8})?$/);
