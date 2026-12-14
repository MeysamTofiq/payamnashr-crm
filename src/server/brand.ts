import { cache } from 'react';
import { loadConfig } from '@/runtime/config';
import { databaseConnection } from '@/runtime/database';
import { readBrand } from '@/runtime/settings';
import { logger } from '@/runtime/logging';

export const installationBrand = cache(async () => {
  const config = loadConfig();
  try { return await readBrand(await databaseConnection().db(), config.PRODUCT_BRAND_NAME); }
  catch { logger().warn({ code: 'BRAND_STORAGE_UNAVAILABLE' }, 'Using configured installation brand'); return config.PRODUCT_BRAND_NAME; }
});
