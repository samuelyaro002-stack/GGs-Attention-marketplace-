import { imageSize } from "image-size";

export const MAX_PROOF_BYTES = 2 * 1024 * 1024;
const MIN_SIDE = 240;
const MAX_SIDE = 8000;

export type InspectedImage =
  | { ok: true; contentType: "image/png" | "image/jpeg" | "image/webp"; extension: "png" | "jpg" | "webp"; width: number; height: number }
  | { ok: false; error: string };

/**
 * Accepts PNG, JPEG and WebP only, decided from the file's own bytes and not from what the
 * browser claims. Rejects files that are too big, too small or have an impossible size.
 */
export function inspectImage(bytes: Buffer): InspectedImage {
  if (bytes.length === 0) return { ok: false, error: "The image is empty." };
  if (bytes.length > MAX_PROOF_BYTES) return { ok: false, error: "The image is larger than 2 MB." };
  let kind: "image/png" | "image/jpeg" | "image/webp" | null = null;
  if (bytes.length > 12 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) kind = "image/png";
  else if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) kind = "image/jpeg";
  else if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") kind = "image/webp";
  if (!kind) return { ok: false, error: "Upload a PNG, JPEG or WebP screenshot." };
  let size: { width?: number; height?: number };
  try {
    size = imageSize(bytes);
  } catch {
    return { ok: false, error: "That file could not be read as an image." };
  }
  const { width, height } = size;
  if (!width || !height) return { ok: false, error: "That file could not be read as an image." };
  if (width < MIN_SIDE || height < MIN_SIDE) return { ok: false, error: "The screenshot is too small to read." };
  if (width > MAX_SIDE || height > MAX_SIDE) return { ok: false, error: "The screenshot is too large." };
  const extension = kind === "image/png" ? "png" : kind === "image/jpeg" ? "jpg" : "webp";
  return { ok: true, contentType: kind, extension, width, height };
}

/** Accepts links like https://x.com/name/status/123 (also twitter.com, www, mobile). */
export function parseXPostLink(input: unknown): { handle: string; postId: string; canonical: string } | null {
  if (typeof input !== "string" || input.length > 300) return null;
  try {
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname.toLowerCase().replace(/^(www\.|mobile\.)/, "");
    if (host !== "x.com" && host !== "twitter.com") return null;
    const match = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})\/?(?:photo\/\d+|video\/\d+|analytics)?\/?$/);
    if (!match) return null;
    return { handle: match[1], postId: match[2], canonical: `https://x.com/${match[1]}/status/${match[2]}` };
  } catch {
    return null;
  }
}
