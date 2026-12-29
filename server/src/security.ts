import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { mkdirSync, openSync, readSync, closeSync, writeFileSync, unlinkSync, existsSync } from "node:fs";
import { extname, join, resolve, basename } from "node:path";
import type { NextFunction, Request, Response } from "express";

export type EncryptionStatus = "configured" | "ephemeral_dev";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

export class TokenCipher {
  readonly status: EncryptionStatus;
  readonly #key: Buffer;

  constructor(rawKey?: string) {
    const trimmed = rawKey?.trim();
    if (trimmed) {
      if (/^[a-fA-F0-9]{64}$/.test(trimmed)) {
        this.#key = Buffer.from(trimmed, "hex");
      } else {
        const decoded = Buffer.from(trimmed, "base64");
        this.#key = decoded.length === 32
          ? decoded
          : createHash("sha256").update(trimmed).digest();
      }
      this.status = "configured";
    } else {
      // Ephemeral CSPRNG key for local development/tests when TOKEN_ENCRYPTION_KEY is unset.
      // Never persists across restarts; /api/health explicitly surfaces this status.
      this.#key = randomBytes(32);
      this.status = "ephemeral_dev";
    }
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.#key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
  }

  decrypt(payload: string): string {
    const parts = payload.split(":");
    if (parts.length !== 4 || parts[0] !== "v1") {
      throw new Error("Encrypted token payload format is invalid.");
    }
    const iv = Buffer.from(parts[1]!, "base64url");
    const tag = Buffer.from(parts[2]!, "base64url");
    const ciphertext = Buffer.from(parts[3]!, "base64url");
    const decipher = createDecipheriv(ALGORITHM, this.#key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  }
}

export function createRateLimiter(options: {
  windowMs?: number;
  maxRequests?: number;
  keyPrefix?: string;
} = {}) {
  const windowMs = options.windowMs ?? 60_000;
  const maxRequests = options.maxRequests ?? 180;
  const prefix = options.keyPrefix ?? "api";
  const buckets = new Map<string, { count: number; resetAt: number }>();

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(30_000, windowMs));
  cleanup.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const key = `${prefix}:${ip}`;
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    res.setHeader("X-RateLimit-Limit", String(maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, maxRequests - bucket.count)));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));
    if (bucket.count > maxRequests) {
      res.status(429).json({
        error: "Rate limit exceeded. Please wait before retrying.",
        code: "rate_limit_exceeded",
        retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000),
      });
      return;
    }
    next();
  };
}

export type UploadRule = {
  allowedExtensions: Set<string>;
  allowedMimePrefixes: string[];
  maxBytes: number;
};

export const UPLOAD_RULES: Record<"video" | "image" | "text" | "audio" | "any", UploadRule> = {
  video: {
    allowedExtensions: new Set([".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi"]),
    allowedMimePrefixes: ["video/"],
    maxBytes: 250 * 1024 * 1024,
  },
  image: {
    allowedExtensions: new Set([".png", ".jpg", ".jpeg", ".webp"]),
    allowedMimePrefixes: ["image/"],
    maxBytes: 15 * 1024 * 1024,
  },
  audio: {
    allowedExtensions: new Set([".mp3", ".wav", ".ogg", ".m4a", ".webm"]),
    allowedMimePrefixes: ["audio/", "video/webm"],
    maxBytes: 50 * 1024 * 1024,
  },
  text: {
    allowedExtensions: new Set([".txt", ".md", ".srt", ".vtt", ".json", ".csv"]),
    allowedMimePrefixes: ["text/", "application/json"],
    maxBytes: 5 * 1024 * 1024,
  },
  any: {
    allowedExtensions: new Set([
      ".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi",
      ".png", ".jpg", ".jpeg", ".webp",
      ".mp3", ".wav", ".ogg", ".m4a",
      ".txt", ".md", ".srt", ".vtt", ".json",
    ]),
    allowedMimePrefixes: ["video/", "image/", "audio/", "text/", "application/json"],
    maxBytes: 250 * 1024 * 1024,
  },
};

export function sanitizeFilename(name: string): string {
  const clean = basename(name).replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.{2,}/g, ".");
  return (clean.slice(0, 120) || "upload.bin");
}

export function sniffMagicMime(buffer: Buffer, extension: string): string | null {
  if (buffer.length >= 8) {
    // PNG
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
    // JPEG
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
    // WEBP (RIFF....WEBP)
    if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
      return "image/webp";
    }
    // MP4 / MOV / M4V / M4A (ftyp at offset 4)
    if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
      const brand = buffer.subarray(8, 12).toString("ascii").toLowerCase();
      if (brand.startsWith("qt")) return "video/quicktime";
      if (brand.startsWith("m4a")) return "audio/mp4";
      return "video/mp4";
    }
    // WebM / MKV (EBML header)
    if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
      return extension === ".mkv" ? "video/x-matroska" : "video/webm";
    }
    // AVI (RIFF....AVI )
    if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "AVI ") {
      return "video/x-msvideo";
    }
    // WAV (RIFF....WAVE)
    if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WAVE") {
      return "audio/wav";
    }
    // OGG
    if (buffer.subarray(0, 4).toString("ascii") === "OggS") return "audio/ogg";
    // MP3 (ID3 or frame sync)
    if (buffer.subarray(0, 3).toString("ascii") === "ID3" || (buffer[0] === 0xff && (buffer[1]! & 0xe0) === 0xe0)) {
      return "audio/mpeg";
    }
  }
  if (new Set([".txt", ".md", ".srt", ".vtt", ".json", ".csv"]).has(extension)) {
    const sample = buffer.subarray(0, Math.min(512, buffer.length));
    const hasNull = sample.includes(0);
    if (hasNull) return null;
    if (extension === ".vtt") return "text/vtt";
    if (extension === ".srt") return "text/plain";
    if (extension === ".json") return "application/json";
    if (extension === ".csv") return "text/csv";
    return "text/plain";
  }
  return null;
}

export function validateFileBuffer(options: {
  filename: string;
  buffer: Buffer;
  claimedMime?: string;
  rule: UploadRule;
}): { ok: true; safeName: string; extension: string; mimeType: string; sha256: string } | { ok: false; error: string } {
  const safeName = sanitizeFilename(options.filename);
  const extension = extname(safeName).toLowerCase();
  if (!extension || !options.rule.allowedExtensions.has(extension)) {
    return {
      ok: false,
      error: `File type "${extension || "unknown"}" is not allowed. Permitted: ${[...options.rule.allowedExtensions].join(", ")}.`,
    };
  }
  if (options.buffer.length === 0) {
    return { ok: false, error: "Uploaded file is empty." };
  }
  if (options.buffer.length > options.rule.maxBytes) {
    return {
      ok: false,
      error: `File exceeds the maximum allowed size of ${Math.round(options.rule.maxBytes / (1024 * 1024))} MB.`,
    };
  }
  const detected = sniffMagicMime(options.buffer, extension);
  if (!detected) {
    return { ok: false, error: "File content did not match an allowed media or text signature." };
  }
  const mimeAllowed = options.rule.allowedMimePrefixes.some((prefix) => detected.startsWith(prefix));
  if (!mimeAllowed) {
    return { ok: false, error: `Detected file type "${detected}" is not permitted for this upload.` };
  }
  const sha256 = createHash("sha256").update(options.buffer).digest("hex");
  return { ok: true, safeName, extension, mimeType: detected, sha256 };
}

export class StorageManager {
  readonly rootDir: string;

  constructor(rootDir = resolve(".data/storage")) {
    this.rootDir = resolve(rootDir);
    mkdirSync(this.rootDir, { recursive: true });
  }

  saveBuffer(buffer: Buffer, extension: string, category: string): { relativePath: string; absolutePath: string } {
    const safeCategory = category.replace(/[^a-z0-9_-]/gi, "") || "misc";
    const safeExt = extension.replace(/[^a-z0-9.]/gi, "").toLowerCase();
    const dir = join(this.rootDir, safeCategory);
    mkdirSync(dir, { recursive: true });
    const fileName = `${randomBytes(16).toString("hex")}${safeExt}`;
    const absolutePath = join(dir, fileName);
    writeFileSync(absolutePath, buffer);
    return { relativePath: join(safeCategory, fileName), absolutePath };
  }

  resolvePath(relativePath: string): string {
    const resolved = resolve(this.rootDir, relativePath);
    if (!resolved.startsWith(this.rootDir)) {
      throw new Error("Attempted path traversal outside storage directory.");
    }
    return resolved;
  }

  readHeader(relativePath: string, bytes = 32): Buffer {
    const abs = this.resolvePath(relativePath);
    const fd = openSync(abs, "r");
    try {
      const buf = Buffer.alloc(bytes);
      const read = readSync(fd, buf, 0, bytes, 0);
      return buf.subarray(0, read);
    } finally {
      closeSync(fd);
    }
  }

  remove(relativePath: string) {
    try {
      const abs = this.resolvePath(relativePath);
      if (existsSync(abs)) unlinkSync(abs);
    } catch {
      // ignore missing files
    }
  }
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function generateStateToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

export function generatePkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}
