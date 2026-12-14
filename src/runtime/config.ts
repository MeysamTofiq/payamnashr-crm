import { z } from 'zod';

export const DEFAULT_PRODUCT_BRAND_NAME = 'پیغامنشر';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1024).max(65535).default(3100),
  MONGODB_URI: z.string().regex(/^mongodb(?:\+srv)?:\/\//).default('mongodb://127.0.0.1:27017/?replicaSet=crmLocal'),
  MONGODB_DATABASE: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).default('payamnashr'),
  MONGODB_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(100).max(30000).default(2000),
  STORAGE_ROOT: z.string().min(1).default('.data/files'),
  MAX_FILE_BYTES: z.coerce.number().int().min(1).max(50 * 1024 * 1024).default(5 * 1024 * 1024),
  PRODUCT_BRAND_NAME: z.string().trim().min(1).max(120).default(DEFAULT_PRODUCT_BRAND_NAME),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  WORKER_POLL_MS: z.coerce.number().int().min(50).max(30000).default(500),
  JOB_LEASE_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
});

export type RuntimeConfig = z.infer<typeof schema>;

export function loadConfig(environment: Readonly<Record<string, string | undefined>> = process.env): RuntimeConfig {
  const parsed = schema.safeParse(environment);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`Invalid runtime configuration: ${fields.join(', ')}`);
  }
  return parsed.data;
}
