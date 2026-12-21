// Who may record funding and withdrawals. Integration test against a real Postgres. Skipped without DATABASE_URL.
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const enabled = Boolean(process.env.DATABASE_URL);
const realFetch = globalThis.fetch;
const TX = `0x${"ab".repeat(32)}`;
const WALLET = "0x52908400098527886e0f7030069857d2e4169ee7";

test("the launcher or an admin can fund a campaign; nobody else, and payouts stay admin only", { skip: !enabled }, async (t) => {
  process.env.PRIVY_APP_ID = "testapp";
  process.env.PRIVY_APP_SECRET = "testsecret";
  process.env.PRIVY_ADMIN_USER_IDS = "did:privy:admin";
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("auth.privy.io/api/v1/apps/testapp/jwks.json")) return Response.json({ keys: [jwk] });
    return realFetch(url, init);
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const token = (sub) => new SignJWT({ sid: "s1" }).setProtectedHeader({ alg: "ES256", kid: "k1" })
    .setSubject(sub).setIssuer("privy.io").setAudience("testapp").setIssuedAt().setExpirationTime("1h").sign(privateKey);

  const { default: express } = await import("express");
  const { createCeloRewardPoolRouter } = await import("./routes/celo-reward-pool.ts");
  const { selectedCeloChainId } = await import("./celo-reward-verification.ts");
  const { pool, db, campaignsTable, submissionsTable, submissionProofsTable, profilesTable } = await import("@workspace/db");
  const { eq } = await import("drizzle-orm");
  for (const table of [submissionProofsTable, submissionsTable, campaignsTable, profilesTable]) await db.delete(table);

  const calls = [];
  const verifyFunding = async (txHash, onchainCampaignId, notBefore) => {
    calls.push({ txHash, onchainCampaignId, notBefore });
    return {
      chainId: selectedCeloChainId(), contractAddress: `0x${"cc".repeat(20)}`, projectWallet: WALLET, onchainCampaignId,
      amountDepositedRaw: "1000", protocolFeeRaw: "100", celoPoolRaw: "900", requireIdentity: false,
      claimDeadline: new Date(Date.now() + 14 * 86400_000), fundingTxHash: txHash, rewardStatus: "funded",
    };
  };
  const app = express(); app.use(express.json());
  const { requireAuth } = await import("./middlewares/security.ts");
  app.use("/api", createCeloRewardPoolRouter(requireAuth, { verifyFunding }));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(async () => { server.close(); await pool.end(); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, who, body) => {
    const res = await realFetch(base + path, { method, headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${await token(who)}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  const makeCampaign = async (name, ownerUserId) => {
    const [campaign] = await db.insert(campaignsTable).values({
      name, brief: "b", cycle: "1 week", rewardAsset: "CELO", chainId: selectedCeloChainId(), pool: 0, ownerUserId,
      celoTargetAmount: "1", rewardStatus: "draft", requireIdentity: false,
    }).returning();
    await db.insert(submissionsTable).values({ campaignId: campaign.id, handle: "c", platform: "X (Twitter)", link: "https://x.com/c/status/1", walletAddress: WALLET, accountAge: "established", likes: 1, reposts: 0, replies: 0, trust: 1, xp: 1 });
    return campaign;
  };
  const fund = (who, id, onchain = 1) => call("POST", `/campaigns/${id}/celo-reward-pool/funding`, who, { txHash: TX, onchainCampaignId: onchain });

  const mine = await makeCampaign("Owner campaign", "did:privy:owner");
  assert.equal((await call("POST", `/campaigns/${mine.id}/celo-reward-pool/funding`, undefined, { txHash: TX, onchainCampaignId: 1 })).status, 401);
  const stranger = await fund("did:privy:stranger", mine.id);
  assert.equal(stranger.status, 403, JSON.stringify(stranger.body));
  assert.match(stranger.body.error, /launched this campaign/);
  assert.equal(calls.length, 0, "a stranger never reaches the chain check");
  assert.equal((await db.select().from(campaignsTable).where(eq(campaignsTable.id, mine.id)))[0].rewardStatus, "draft");

  // The launcher funds their own campaign, and the chain check is told the campaign's creation time.
  const funded = await fund("did:privy:owner", mine.id);
  assert.equal(funded.status, 200, JSON.stringify(funded.body)); assert.equal(funded.body.rewardStatus, "funded");
  assert.equal(calls.length, 1); assert.ok(calls[0].notBefore instanceof Date);
  assert.equal(calls[0].notBefore.getTime(), mine.createdAt.getTime());
  assert.equal((await fund("did:privy:owner", mine.id)).status, 200, "recording the same transaction again is harmless");
  assert.equal((await fund("did:privy:owner", mine.id, 2)).status, 409, "a funded campaign cannot be rebound");

  // An admin can still fund any campaign, without the creation-time rule.
  const other = await makeCampaign("Admin funded", "did:privy:owner");
  const byAdmin = await fund("did:privy:admin", other.id, 5);
  assert.equal(byAdmin.status, 200, JSON.stringify(byAdmin.body));
  assert.equal(calls.at(-1).notBefore, undefined);
  // A campaign with no recorded owner (older ones) can only be funded by an admin.
  const legacy = await makeCampaign("Legacy", null);
  assert.equal((await fund("did:privy:owner", legacy.id, 9)).status, 403);
  assert.equal((await fund("did:privy:admin", legacy.id, 9)).status, 200);

  // Payouts, the admin list and refunds: the launcher cannot run payouts or list every campaign; a stranger cannot record a withdrawal.
  assert.equal((await call("POST", `/campaigns/${mine.id}/celo-reward-pool/payout`, "did:privy:owner", { txHash: TX })).status, 403);
  assert.equal((await call("GET", "/celo-reward-pool/admin/campaigns", "did:privy:owner")).status, 403);
  assert.equal((await call("POST", `/campaigns/${mine.id}/celo-reward-pool/refund`, "did:privy:stranger", { txHash: TX })).status, 403);
  const refundByOwner = await call("POST", `/campaigns/${mine.id}/celo-reward-pool/refund`, "did:privy:owner", { txHash: TX });
  assert.notEqual(refundByOwner.status, 403, "the launcher passes the access check and reaches the on-chain check");
});
