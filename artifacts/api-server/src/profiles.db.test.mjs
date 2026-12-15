// Integration test against a real Postgres. Skipped unless DATABASE_URL is set.
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const enabled = Boolean(process.env.DATABASE_URL);
const realFetch = globalThis.fetch;

test("profiles, project approval and campaign ownership (real database)", { skip: !enabled }, async (t) => {
  process.env.PRIVY_APP_ID = "testapp";
  process.env.PRIVY_APP_SECRET = "testsecret";
  process.env.PRIVY_ADMIN_USER_IDS = "did:privy:admin";
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  const linked = {
    "did:privy:creatora": [{ type: "twitter_oauth", subject: "111", username: "creator_a" }],
    "did:privy:creatorb": [{ type: "twitter_oauth", subject: "111", username: "creator_a" }],
    "did:privy:nox": [{ type: "email" }],
  };
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("auth.privy.io/api/v1/apps/testapp/jwks.json")) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.privy.io/v1/users/")) {
      const id = decodeURIComponent(u.split("/users/")[1]);
      return Response.json({ linked_accounts: linked[id] ?? [] });
    }
    return realFetch(url, init);
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const token = (sub) => new SignJWT({ sid: "s1" }).setProtectedHeader({ alg: "ES256", kid: "k1" })
    .setSubject(sub).setIssuer("privy.io").setAudience("testapp").setIssuedAt().setExpirationTime("1h").sign(privateKey);

  const { default: express } = await import("express");
  const { default: profilesRouter } = await import("./routes/profiles.ts");
  const { default: marketplaceRouter } = await import("./routes/marketplace.ts");
  const { pool, db, profilesTable, campaignsTable } = await import("@workspace/db");
  await db.delete(campaignsTable); await db.delete(profilesTable);
  const app = express(); app.use(express.json()); app.use("/api", profilesRouter); app.use("/api", marketplaceRouter);
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, who, body) => {
    const res = await realFetch(base + path, { method, headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${await token(who)}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  assert.equal((await call("GET", "/me/profiles")).status, 401);
  assert.deepEqual((await call("GET", "/me/profiles", "did:privy:owner")).body.project, null);

  // Project signs up: pending, cannot launch yet.
  const bad = await call("POST", "/me/profiles/project", "did:privy:owner", { displayName: "Acme", xHandle: "@acme", website: "http://acme.io" });
  assert.equal(bad.status, 400);
  const made = await call("POST", "/me/profiles/project", "did:privy:owner", { displayName: "Acme", xHandle: "@acme", website: "acme.io" });
  assert.equal(made.status, 201); assert.equal(made.body.status, "pending");
  const campaign = { name: "Launch", brief: "b", cycle: "1 week", rewardAsset: "CELO", pool: 0, celoTargetAmount: "1" };
  const blocked = await call("POST", "/campaigns", "did:privy:owner", campaign);
  assert.equal(blocked.status, 403); assert.equal(blocked.body.code, "project_not_approved");
  assert.equal((await call("POST", "/campaigns", "did:privy:stranger", campaign)).body.code, "project_profile_required");

  // Only admins see or decide approvals.
  assert.equal((await call("GET", "/admin/projects", "did:privy:owner")).status, 403);
  const list = await call("GET", "/admin/projects", "did:privy:admin");
  assert.equal(list.body.length, 1);
  assert.equal((await call("POST", `/admin/projects/${made.body.id}/decision`, "did:privy:owner", { decision: "approve" })).status, 403);
  assert.equal((await call("POST", `/admin/projects/${made.body.id}/decision`, "did:privy:admin", { decision: "approve" })).body.status, "approved");

  // Approved project launches; the campaign records its launcher.
  const launched = await call("POST", "/campaigns", "did:privy:owner", campaign);
  assert.equal(launched.status, 201, JSON.stringify(launched.body));
  const [row] = await db.select().from(campaignsTable);
  assert.equal(row.ownerUserId, "did:privy:owner");
  assert.equal("ownerUserId" in launched.body, false);
  assert.equal((await call("GET", "/me/campaigns", "did:privy:owner")).body.length, 1);
  assert.equal((await call("GET", "/me/campaigns", "did:privy:other")).body.length, 0);

  // Changing identity details sends the project back to pending and blocks launching.
  const edited = await call("POST", "/me/profiles/project", "did:privy:owner", { displayName: "Acme", xHandle: "@acme", website: "https://acme.xyz" });
  assert.equal(edited.body.status, "pending");
  assert.equal((await call("POST", "/campaigns", "did:privy:owner", campaign)).status, 403);

  // Admin can launch for testing without a profile.
  assert.equal((await call("POST", "/campaigns", "did:privy:admin", campaign)).status, 201);

  // Creator profiles: the X handle comes from Privy, one X account per creator.
  assert.equal((await call("POST", "/me/profiles/creator", "did:privy:nox")).body.code, "x_not_linked");
  const creator = await call("POST", "/me/profiles/creator", "did:privy:creatora");
  assert.equal(creator.status, 200); assert.equal(creator.body.xHandle, "creator_a");
  assert.equal((await call("POST", "/me/profiles/creator", "did:privy:creatora")).status, 200);
  assert.equal((await call("POST", "/me/profiles/creator", "did:privy:creatorb")).body.code, "x_in_use");
  const both = await call("GET", "/me/profiles", "did:privy:creatora");
  assert.equal(both.body.creator.xHandle, "creator_a"); assert.equal(both.body.project, null);

  delete process.env.PRIVY_APP_SECRET;
  assert.equal((await call("POST", "/me/profiles/creator", "did:privy:creatora")).body.code, "privy_secret_missing");
  await db.delete(campaignsTable); await db.delete(profilesTable);
  await pool.end();
});
