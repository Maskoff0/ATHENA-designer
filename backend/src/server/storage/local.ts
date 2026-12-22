import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const STORAGE_DIR = process.env.STORAGE_LOCAL_DIR ?? "./data/uploads";

export interface Storage {
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  signedUrl(key: string, ttlSeconds: number): Promise<string>;
}

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

export class LocalStorage implements Storage {
  private root: string;

  constructor(root?: string) {
    this.root = root ?? STORAGE_DIR;
    ensureDir(this.root);
  }

  /** Full filesystem path for a storage key. */
  private fullPath(key: string): string {
    return path.resolve(this.root, key);
  }

  async put(key: string, bytes: Buffer, contentType: string): Promise<void> {
    const full = this.fullPath(key);
    ensureDir(path.dirname(full));
    fs.writeFileSync(full, bytes);
  }

  async get(key: string): Promise<Buffer> {
    const full = this.fullPath(key);
    return fs.promises.readFile(full);
  }

  async delete(key: string): Promise<void> {
    const full = this.fullPath(key);
    try {
      await fs.promises.unlink(full);
    } catch (err: any) {
      if (err.code !== "ENOENT") throw err;
    }
  }

  /** For local storage, returns an HMAC-signed URL that the /api/files route will validate. */
  async signedUrl(key: string, ttlSeconds: number): Promise<string> {
    const expiry = Date.now() + ttlSeconds * 1000;
    const secret = process.env.FILE_SIGNING_SECRET ?? "change-me";
    const sig = crypto
      .createHmac("sha256", secret)
      .update(`${key}:${expiry}`)
      .digest("hex");
    return `/api/files/${encodeURIComponent(key)}?expiry=${expiry}&sig=${sig}`;
  }
}

export const storage = new LocalStorage();
