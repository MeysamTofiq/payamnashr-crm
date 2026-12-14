import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, realpath, lstat, open, unlink, access } from 'node:fs/promises';
import path from 'node:path';
import { ApplicationError } from './http';

export interface StoredFile { key: string; bytes: number }
export interface FileStorage {
  put(content: Uint8Array): Promise<StoredFile>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  ready(): Promise<void>;
}

export class LocalFileStorage implements FileStorage {
  private readonly root: string;
  constructor(root: string, private readonly maximumBytes: number) { this.root = path.resolve(root); }

  async ready(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const canonical = await realpath(this.root);
    const equal = process.platform === 'win32' ? canonical.toLowerCase() === this.root.toLowerCase() : canonical === this.root;
    if (!equal || (await lstat(this.root)).isSymbolicLink()) throw new Error('Storage root must not traverse symlinks');
    await access(this.root, constants.R_OK | constants.W_OK);
  }

  private filename(key: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.bin$/.test(key))
      throw new ApplicationError('INVALID_FILE_KEY', 400, 'شناسه‌ی فایل نامعتبر است');
    return path.join(this.root, key);
  }

  async put(content: Uint8Array): Promise<StoredFile> {
    if (content.byteLength > this.maximumBytes) throw new ApplicationError('FILE_TOO_LARGE', 413, 'حجم فایل بیش از حد مجاز است');
    await this.ready();
    const key = `${randomUUID()}.bin`;
    const file = await open(this.filename(key), 'wx', 0o600);
    try { await file.writeFile(content); }
    finally { await file.close(); }
    return { key, bytes: content.byteLength };
  }

  async get(key: string): Promise<Buffer> {
    const filename = this.filename(key);
    await this.ready();
    if ((await lstat(filename)).isSymbolicLink()) throw new Error('Storage file must not be a symlink');
    const file = await open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > this.maximumBytes) throw new Error('Invalid stored file');
      return await file.readFile();
    } finally { await file.close(); }
  }

  async remove(key: string): Promise<void> { await this.ready(); await unlink(this.filename(key)); }
}
