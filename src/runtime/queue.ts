import { createHash, randomUUID } from 'node:crypto';
import { type Db, type Collection, MongoServerError } from 'mongodb';
import { z } from 'zod';
import { ApplicationError } from './http';

type JsonValue = z.infer<ReturnType<typeof z.json>>;

export interface Job {
  _id: string;
  tenantId: string;
  idempotencyKey: string;
  fingerprint: string;
  type: string;
  payload: Record<string, JsonValue>;
  state: 'queued' | 'running' | 'completed' | 'dead';
  attempts: number;
  maxAttempts: number;
  availableAt: Date;
  createdAt: Date;
  updatedAt: Date;
  leaseOwner?: string;
  leaseUntil?: Date;
  lastFailureCode?: string;
}

export interface Lease extends Job { leaseOwner: string; leaseUntil: Date }
const inputSchema = z.object({
  tenantId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  idempotencyKey: z.string().min(1).max(160),
  type: z.string().regex(/^[a-z][a-z0-9_.-]{0,99}$/),
  payload: z.record(z.string(), z.json()),
  maxAttempts: z.number().int().min(1).max(10).default(3),
}).strict();

function canonical(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key]!)}`).join(',')}}`;
  return JSON.stringify(value);
}

export class MongoJobQueue {
  readonly jobs: Collection<Job>;
  constructor(db: Db, private readonly allowedTypes: ReadonlySet<string>,
    private readonly now: () => Date = () => new Date()) { this.jobs = db.collection<Job>('runtime_jobs'); }

  async ensureIndexes(): Promise<void> {
    await this.jobs.createIndex({ tenantId: 1, idempotencyKey: 1 }, { unique: true, name: 'job_dedup' });
    await this.jobs.createIndex({ state: 1, availableAt: 1 }, { name: 'job_available' });
    await this.jobs.createIndex({ state: 1, leaseUntil: 1 }, { name: 'job_expired' });
  }

  async enqueue(input: unknown): Promise<Job> {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) throw new ApplicationError('INVALID_JOB', 400, 'تعریف کار نامعتبر است');
    const data = parsed.data;
    if (!this.allowedTypes.has(data.type)) throw new ApplicationError('UNKNOWN_JOB_TYPE', 400, 'نوع کار مجاز نیست');
    const serialized = canonical(data.payload);
    if (Buffer.byteLength(serialized) > 16 * 1024) throw new ApplicationError('JOB_TOO_LARGE', 413, 'حجم کار بیش از حد مجاز است');
    const fingerprint = createHash('sha256').update(`${data.type}\n${serialized}\n${data.maxAttempts}`).digest('hex');
    const time = this.now();
    try {
      await this.jobs.updateOne({ tenantId: data.tenantId, idempotencyKey: data.idempotencyKey }, { $setOnInsert: {
        _id: randomUUID(), ...data, fingerprint, state: 'queued', attempts: 0, availableAt: time, createdAt: time, updatedAt: time,
      } }, { upsert: true });
    } catch (error) {
      if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
    }
    const job = await this.jobs.findOne({ tenantId: data.tenantId, idempotencyKey: data.idempotencyKey });
    if (!job) throw new Error('Job enqueue invariant failed');
    if (job.fingerprint !== fingerprint) throw new ApplicationError('IDEMPOTENCY_CONFLICT', 409, 'کلید تکراری با محتوای متفاوت');
    return job;
  }

  async claim(leaseMs: number): Promise<Lease | null> {
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300000) throw new Error('Invalid lease duration');
    const time = this.now();
    await this.jobs.updateMany({ state: 'running', leaseUntil: { $lte: time },
      $expr: { $gte: ['$attempts', '$maxAttempts'] } }, {
      $set: { state: 'dead', lastFailureCode: 'LEASE_EXPIRED', updatedAt: time },
      $unset: { leaseOwner: '', leaseUntil: '' },
    });
    const claimed = await this.jobs.findOneAndUpdate({ type: { $in: [...this.allowedTypes] },
      $expr: { $lt: ['$attempts', '$maxAttempts'] }, $or: [
        { state: 'queued', availableAt: { $lte: time } }, { state: 'running', leaseUntil: { $lte: time } },
      ] }, { $set: { state: 'running', leaseOwner: randomUUID(), leaseUntil: new Date(time.getTime() + leaseMs), updatedAt: time },
      $inc: { attempts: 1 } }, { sort: { availableAt: 1, _id: 1 }, returnDocument: 'after' });
    return claimed as Lease | null;
  }

  private ownership(lease: Lease) {
    return { _id: lease._id, tenantId: lease.tenantId, state: 'running' as const,
      leaseOwner: lease.leaseOwner, leaseUntil: { $gt: this.now() } };
  }

  async heartbeat(lease: Lease, leaseMs: number): Promise<boolean> {
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1000 || leaseMs > 300000) throw new Error('Invalid lease duration');
    const time = this.now();
    const result = await this.jobs.updateOne(this.ownership(lease), { $set: { leaseUntil: new Date(time.getTime() + leaseMs), updatedAt: time } });
    return result.matchedCount === 1;
  }

  async complete(lease: Lease): Promise<boolean> {
    const result = await this.jobs.updateOne(this.ownership(lease), {
      $set: { state: 'completed', updatedAt: this.now() }, $unset: { leaseOwner: '', leaseUntil: '', lastFailureCode: '' },
    });
    return result.modifiedCount === 1;
  }

  async fail(lease: Lease): Promise<boolean> {
    const time = this.now();
    const state = lease.attempts >= lease.maxAttempts ? 'dead' as const : 'queued' as const;
    const result = await this.jobs.updateOne(this.ownership(lease), { $set: { state, lastFailureCode: 'HANDLER_FAILED',
      updatedAt: time, availableAt: new Date(time.getTime() + Math.min(60000, 1000 * 2 ** (lease.attempts - 1))) },
      $unset: { leaseOwner: '', leaseUntil: '' } });
    return result.modifiedCount === 1;
  }
}
