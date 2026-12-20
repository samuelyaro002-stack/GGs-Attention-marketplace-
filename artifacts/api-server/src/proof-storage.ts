import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

export type StoredProof = { body: Buffer; contentType: string };
export interface ProofStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredProof | null>;
}

/** A random, unguessable key. The campaign id is only there so the bucket is easy to browse. */
export function newProofKey(campaignId: number, extension: string): string {
  return `proofs/${campaignId}/${randomUUID()}.${extension}`;
}

/** Accepts "s3.us-west-004.backblazeb2.com" or the full https address, and returns the https address. */
export function normalizeEndpoint(value: string | undefined): string | null {
  const raw = value?.trim().replace(/\/+$/, "");
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    return url.hostname.includes(".") ? url.origin : null;
  } catch {
    return null;
  }
}

/** Backblaze endpoints look like s3.<region>.backblazeb2.com, so the region can be read from them. */
function regionFromEndpoint(endpoint: string): string | null {
  return new URL(endpoint).hostname.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/)?.[1] ?? null;
}

/**
 * Backblaze signs requests for the region named in its own endpoint, so that always wins.
 * A hand-typed region such as "eu-central" is the usual cause of SignatureDoesNotMatch.
 */
export function resolveRegion(endpoint: string, override: string | undefined): string {
  return regionFromEndpoint(endpoint) || override?.trim() || "auto";
}

function s3Storage(env: NodeJS.ProcessEnv): ProofStorage | null {
  const bucket = env.PROOF_S3_BUCKET?.trim();
  const accessKeyId = env.PROOF_S3_KEY_ID?.trim();
  const secretAccessKey = env.PROOF_S3_SECRET?.trim();
  const endpoint = normalizeEndpoint(env.PROOF_S3_ENDPOINT);
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  const client = new S3Client({
    endpoint,
    region: resolveRegion(endpoint, env.PROOF_S3_REGION),
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
  return {
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    },
    async get(key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!out.Body) return null;
        return { body: Buffer.from(await out.Body.transformToByteArray()), contentType: out.ContentType ?? "application/octet-stream" };
      } catch (error) {
        const name = (error as { name?: string }).name;
        if (name === "NoSuchKey" || name === "NotFound") return null;
        throw error;
      }
    },
  };
}

/** Local folder storage. For development and tests only, never in production. */
function diskStorage(dir: string): ProofStorage {
  const resolve = (key: string) => {
    const full = path.resolve(dir, key);
    if (!full.startsWith(path.resolve(dir) + path.sep)) throw new Error("Invalid storage key");
    return full;
  };
  return {
    async put(key, body, contentType) {
      const file = resolve(key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, body);
      await fs.writeFile(`${file}.type`, contentType);
    },
    async get(key) {
      try {
        const file = resolve(key);
        return { body: await fs.readFile(file), contentType: (await fs.readFile(`${file}.type`, "utf8")) || "application/octet-stream" };
      } catch {
        return null;
      }
    },
  };
}

/** Returns null when storage is not configured, so callers can answer "not set up yet". */
export function createProofStorage(env: NodeJS.ProcessEnv = process.env): ProofStorage | null {
  const s3 = s3Storage(env);
  if (s3) return s3;
  if (env.PROOF_STORAGE_DIR && (env.NODE_ENV !== "production" || env.PROOF_STORAGE_ALLOW_LOCAL === "1")) {
    return diskStorage(env.PROOF_STORAGE_DIR);
  }
  return null;
}
