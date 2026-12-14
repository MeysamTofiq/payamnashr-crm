import { type Db } from 'mongodb';
import { z } from 'zod';

const brandSchema = z.string().trim().min(1).max(120);
interface Settings { _id: string; productBrandName: string; version: number; createdAt: Date }

export async function seedInstallation(db: Db, productBrandName: string): Promise<void> {
  await db.collection<Settings>('runtime_settings').updateOne({ _id: 'installation' }, {
    $setOnInsert: { productBrandName: brandSchema.parse(productBrandName), version: 1, createdAt: new Date() },
  }, { upsert: true });
}

export async function readBrand(db: Db, fallback: string): Promise<string> {
  const saved = await db.collection<Settings>('runtime_settings').findOne({ _id: 'installation' });
  return brandSchema.parse(saved?.productBrandName ?? fallback);
}
