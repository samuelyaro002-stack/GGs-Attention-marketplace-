import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";
import { inspectImage, parseXPostLink } from "./proof-image.ts";
import { createProofStorage, normalizeEndpoint, resolveRegion } from "./proof-storage.ts";

export function makePng(width, height, shade = 0) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(body)); return Buffer.concat([len, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((width + 1) * height, shade);
  for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("images are judged by their bytes, size and dimensions", () => {
  const ok = inspectImage(makePng(400, 300));
  assert.deepEqual(ok, { ok: true, contentType: "image/png", extension: "png", width: 400, height: 300 });
  assert.equal(inspectImage(Buffer.alloc(0)).ok, false);
  assert.equal(inspectImage(Buffer.from("<script>alert(1)</script>".padEnd(50, " "))).ok, false);
  assert.equal(inspectImage(makePng(100, 100)).ok, false);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);
  assert.equal(inspectImage(jpeg).ok, false);
  assert.equal(inspectImage(Buffer.alloc(2 * 1024 * 1024 + 1, 1)).ok, false);
});

test("X post links are parsed and normalised", () => {
  const good = { handle: "Joey_X", postId: "1234567890123", canonical: "https://x.com/Joey_X/status/1234567890123" };
  assert.deepEqual(parseXPostLink("https://x.com/Joey_X/status/1234567890123"), good);
  assert.deepEqual(parseXPostLink("https://twitter.com/Joey_X/status/1234567890123?s=20&t=abc"), good);
  assert.deepEqual(parseXPostLink("https://www.x.com/Joey_X/status/1234567890123/photo/1"), good);
  for (const bad of ["http://x.com/a/status/12345", "https://x.com.evil.io/a/status/12345", "https://x.com/a", "https://x.com/a/status/abc", "https://u:p@x.com/a/status/12345", "javascript:alert(1)", "", null, 7]) {
    assert.equal(parseXPostLink(bad), null);
  }
});

test("local storage is refused in production and keys cannot escape the folder", async () => {
  assert.equal(createProofStorage({ NODE_ENV: "production", PROOF_STORAGE_DIR: "/tmp/x" }), null);
  assert.equal(createProofStorage({}), null);
  const dir = `/tmp/ggproof-${process.pid}`;
  const storage = createProofStorage({ PROOF_STORAGE_DIR: dir });
  await storage.put("proofs/1/a.png", Buffer.from("hello"), "image/png");
  assert.equal((await storage.get("proofs/1/a.png")).body.toString(), "hello");
  assert.equal(await storage.get("proofs/1/missing.png"), null);
  assert.equal(await storage.get("../../etc/passwd"), null);
  await assert.rejects(storage.put("../escape.png", Buffer.from("x"), "image/png"));
});

test("storage endpoint accepts the address with or without https", () => {
  assert.equal(normalizeEndpoint("s3.us-west-004.backblazeb2.com"), "https://s3.us-west-004.backblazeb2.com");
  assert.equal(normalizeEndpoint(" https://s3.us-west-004.backblazeb2.com/ "), "https://s3.us-west-004.backblazeb2.com");
  // A typed region must never override the one in a Backblaze endpoint.
  assert.equal(resolveRegion("https://s3.eu-central-003.backblazeb2.com", "eu-central"), "eu-central-003");
  assert.equal(resolveRegion("https://s3.eu-central-003.backblazeb2.com", undefined), "eu-central-003");
  assert.equal(resolveRegion("https://example.r2.cloudflarestorage.com", "auto2"), "auto2");
  assert.equal(normalizeEndpoint(""), null);
  assert.equal(normalizeEndpoint(undefined), null);
  assert.equal(normalizeEndpoint("nonsense"), null);
  const storage = createProofStorage({ PROOF_S3_ENDPOINT: "s3.us-west-004.backblazeb2.com", PROOF_S3_BUCKET: "b", PROOF_S3_KEY_ID: "k", PROOF_S3_SECRET: "s" });
  assert.ok(storage);
  assert.equal(createProofStorage({ PROOF_S3_ENDPOINT: "s3.us-west-004.backblazeb2.com", PROOF_S3_BUCKET: "b", PROOF_S3_KEY_ID: "k" }), null);
});
