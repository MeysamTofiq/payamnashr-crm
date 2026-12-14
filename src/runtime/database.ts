import { MongoClient, type Db } from 'mongodb';
import { loadConfig, type RuntimeConfig } from './config';

export class MongoConnection {
  private pending: Promise<MongoClient> | undefined;
  constructor(private readonly config: RuntimeConfig) {}

  async client(): Promise<MongoClient> {
    if (!this.pending) {
      const client = new MongoClient(this.config.MONGODB_URI, {
        maxPoolSize: 10, minPoolSize: 0,
        serverSelectionTimeoutMS: this.config.MONGODB_SELECTION_TIMEOUT_MS,
        connectTimeoutMS: this.config.MONGODB_SELECTION_TIMEOUT_MS,
        socketTimeoutMS: 10000,
      });
      this.pending = client.connect().catch(async (error: unknown) => {
        this.pending = undefined;
        await client.close();
        throw error;
      });
    }
    return this.pending;
  }

  async db(): Promise<Db> { return (await this.client()).db(this.config.MONGODB_DATABASE); }

  async close(): Promise<void> {
    const pending = this.pending;
    this.pending = undefined;
    if (pending) await (await pending.catch(() => undefined))?.close();
  }
}

const shared = globalThis as typeof globalThis & { crmConnection?: MongoConnection };
export function databaseConnection(): MongoConnection {
  return shared.crmConnection ??= new MongoConnection(loadConfig());
}
