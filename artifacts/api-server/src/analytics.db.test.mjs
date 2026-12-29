// Integration test against a real Postgres. Skipped without DATABASE_URL.
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { encodeAbiParameters, keccak256, pad, toHex } from "viem";

const enabled = Boolean(process.env.DATABASE_URL);
const realFetch = globalThis.fetch;
const UBI = "0x43d72Ff17701B2DA814620735C39C620Ce0ea4A1";
const WALLET = "0x52908400098527886e0f7030069857d2e4169ee7";
const TOPIC = keccak256(toHex("UBIClaimed(address,uint256)"));
const hash = (n) => `0x${n.toString(16).padStart(64, "0")}`;

test("pure helpers", async () => {
  const { cleanLanguage, cleanLoginMethod, formatUnits18 } = await import("./analytics-claims.ts");
  assert.equal(cleanLoginMethod("twitter"), "twitter");
  assert.equal(cleanLoginMethod("<script>"), null);
  assert.equal(cleanLoginMethod(5), null);
  assert.equal(cleanLanguage("en"), "en");
  assert.equal(cleanLanguage("zh-CN"), "zh-cn");
  assert.equal(cleanLanguage("english; drop table"), null);
  assert.equal(formatUnits18("1500000000000000000"), "1.50");
  assert.equal(formatUnits18("999999999999999999", 4), "0.9999");
  assert.equal(formatUnits18(null), "0.00");
  assert.equal(formatUnits18("not a number"), "0");
});

test("daily claim verification reads the receipt from Celo mainnet", async (t) => {
  process.env.CELO_MAINNET_RPC_URL = "http://rpc.test";
  // Only claims in these hashes exist on the pretend chain.
  const receipts = {
    [hash(1)]: { status: "0x1", address: UBI, account: WALLET, amount: 1_250_000_000_000_000_000n, ageMs: 3600_000 },
    [hash(2)]: { status: "0x0", address: UBI, account: WALLET, amount: 1n, ageMs: 3600_000 },
    [hash(3)]: { status: "0x1", address: "0x0000000000000000000000000000000000000abc", account: WALLET, amount: 1n, ageMs: 3600_000 },
    [hash(4)]: { status: "0x1", address: UBI, account: WALLET, amount: 1n, ageMs: 30 * 24 * 3600_000 },
  };
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("http://rpc.test")) return realFetch(url, init);
    const { method, params, id } = JSON.parse(init.body);
    const reply = (result) => Response.json({ jsonrpc: "2.0", id, result });
    if (method === "eth_getTransactionReceipt") {
      const r = receipts[params[0]];
      if (!r) return reply(null);
      const log = {
        address: r.address, blockHash: hash(99), blockNumber: "0x10", data: encodeAbiParameters([{ type: "uint256" }], [r.amount]),
        logIndex: "0x0", removed: false, topics: [TOPIC, pad(r.account)], transactionHash: params[0], transactionIndex: "0x0",
      };
      return reply({ blockHash: hash(99), blockNumber: "0x10", contractAddress: null, cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", from: r.account, gasUsed: "0x1", logs: [log], logsBloom: "0x" + "0".repeat(512), status: r.status, to: r.address, transactionHash: params[0], transactionIndex: "0x0", type: "0x2" });
    }
    if (method === "eth_getBlockByNumber") {
      const which = Object.values(receipts).find(() => true);
      void which;
      const age = Number(process.env.TEST_CLAIM_AGE_MS ?? 3600_000);
      return reply({ number: "0x10", hash: hash(99), parentHash: hash(98), timestamp: toHex(Math.floor((Date.now() - age) / 1000)), transactions: [], uncles: [], gasLimit: "0x1", gasUsed: "0x1", miner: UBI, nonce: "0x0000000000000000", difficulty: "0x0", totalDifficulty: "0x0", extraData: "0x", logsBloom: "0x" + "0".repeat(512), stateRoot: hash(1), receiptsRoot: hash(1), transactionsRoot: hash(1), sha3Uncles: hash(1), size: "0x1" });
    }
    return Response.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "no" } });
  };
  t.after(() => { globalThis.fetch = realFetch; delete process.env.TEST_CLAIM_AGE_MS; });
  const { verifyDailyClaimOnChain, AnalyticsError } = await import("./analytics-claims.ts");
  const ok = await verifyDailyClaimOnChain(hash(1));
  assert.equal(ok.wallet, WALLET);
  assert.equal(ok.amountRaw, "1250000000000000000");
  await assert.rejects(() => verifyDailyClaimOnChain("0x12"), (e) => e instanceof AnalyticsError);
  await assert.rejects(() => verifyDailyClaimOnChain(hash(404)), (e) => e.code === "tx_not_found");
  await assert.rejects(() => verifyDailyClaimOnChain(hash(2)), /failed on chain/);
  await assert.rejects(() => verifyDailyClaimOnChain(hash(3)), /not a Daily G\$ claim/);
  process.env.TEST_CLAIM_AGE_MS = String(30 * 24 * 3600_000);
  await assert.rejects(() => verifyDailyClaimOnChain(hash(4)), (e) => e.code === "claim_too_old");
});

test("tracking and admin analytics (real database)", { skip: !enabled }, async (t) => {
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
  const { createAnalyticsRouter } = await import("./routes/analytics.ts");
  const { requireAuth } = await import("./middlewares/security.ts");
  const { AnalyticsError } = await import("./analytics-claims.ts");
  const { pool, db, profilesTable, campaignsTable, appUsersTable, userActiveDaysTable, dailyClaimsTable } = await import("@workspace/db");
  for (const table of [dailyClaimsTable, userActiveDaysTable, appUsersTable, campaignsTable, profilesTable]) await db.delete(table);

  const known = new Map([[hash(10), { wallet: WALLET, amountRaw: "1000000000000000000", claimedAt: new Date() }]]);
  const verifyClaim = async (tx) => {
    const found = known.get(tx);
    if (!found) throw new AnalyticsError("That transaction is not a Daily G$ claim.");
    return found;
  };
  const app = express(); app.use(express.json()); app.use("/api", createAnalyticsRouter(requireAuth, { verifyClaim }));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, who, body) => {
    const res = await realFetch(base + path, { method, headers: { "content-type": "application/json", ...(who ? { authorization: `Bearer ${await token(who)}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, body: type.includes("json") ? await res.json() : null };
  };

  // Sign-ins: needs a login, is safe to repeat, keeps the first method, counts one active day.
  assert.equal((await call("POST", "/me/ping", null, { method: "email" })).status, 401);
  assert.equal((await call("POST", "/me/ping", "did:privy:a", { method: "twitter", language: "en" })).status, 204);
  assert.equal((await call("POST", "/me/ping", "did:privy:a", { method: "email", language: "fr" })).status, 204);
  assert.equal((await call("POST", "/me/ping", "did:privy:b", { method: "<script>", language: "bad lang!" })).status, 204);
  const users = (await pool.query("select * from app_users order by privy_user_id")).rows;
  assert.equal(users.length, 2);
  assert.equal(users[0].login_method, "twitter");
  assert.equal(users[0].language, "fr");
  assert.equal(users[1].login_method, null);
  assert.equal(users[1].language, null);
  assert.equal((await pool.query("select count(*)::int n from user_active_days")).rows[0].n, 2);

  // Daily G$ claims: login needed, only verified claims count, the same transaction counts once.
  assert.equal((await call("POST", "/me/daily-claims", null, { txHash: hash(10) })).status, 401);
  const first = await call("POST", "/me/daily-claims", "did:privy:a", { txHash: hash(10) });
  assert.equal(first.status, 201);
  assert.equal(first.body.recorded, true);
  const again = await call("POST", "/me/daily-claims", "did:privy:a", { txHash: hash(10) });
  assert.equal(again.status, 200);
  assert.equal(again.body.recorded, false);
  assert.equal((await call("POST", "/me/daily-claims", "did:privy:a", { txHash: hash(11) })).status, 400);
  assert.equal((await call("POST", "/me/daily-claims", "did:privy:a", {})).status, 400);
  assert.equal((await pool.query("select count(*)::int n from daily_claims")).rows[0].n, 1);
  // A person cannot log more than three claims in a day.
  for (const n of [21, 22]) { known.set(hash(n), { wallet: `0x${n}`.padEnd(42, "0"), amountRaw: "1", claimedAt: new Date() }); await call("POST", "/me/daily-claims", "did:privy:a", { txHash: hash(n) }); }
  known.set(hash(23), { wallet: WALLET, amountRaw: "1", claimedAt: new Date() });
  assert.equal((await call("POST", "/me/daily-claims", "did:privy:a", { txHash: hash(23) })).status, 429);

  // Someone with a profile but no sign-in record still counts as a known user.
  await db.insert(profilesTable).values({ privyUserId: "did:privy:old", kind: "creator", displayName: "Old", xHandle: "old_x", xSubject: "77", status: "active" });
  await db.insert(profilesTable).values({ privyUserId: "did:privy:old", kind: "project", displayName: "P", xHandle: "p_x", website: "https://p.io", status: "approved" });

  // The numbers are for admins only.
  assert.equal((await call("GET", "/admin/analytics", null)).status, 401);
  assert.equal((await call("GET", "/admin/analytics", "did:privy:a")).status, 403);
  const stats = await call("GET", "/admin/analytics?days=14", "did:privy:admin");
  assert.equal(stats.status, 200, JSON.stringify(stats.body));
  const s = stats.body;
  assert.equal(s.days, 14);
  assert.equal(s.users.known, 3);
  assert.equal(s.users.tracked, 2);
  assert.equal(s.users.dailyActive, 2);
  assert.equal(s.users.monthlyActive, 2);
  assert.equal(s.users.series.length, 14);
  assert.equal(s.users.series.at(-1).newUsers, 2);
  assert.deepEqual(s.users.byMethod.map((m) => [m.label, m.count]).sort(), [["twitter", 1], ["unknown", 1]]);
  assert.equal(s.dailyG.total, 3);
  assert.equal(s.dailyG.last24h, 3);
  assert.equal(s.dailyG.uniqueWallets, 3);
  assert.equal(s.dailyG.series.length, 14);
  assert.equal(s.dailyG.series.at(-1).claims, 3);
  assert.equal(s.profiles.creators, 1);
  assert.equal(s.profiles.projectsApproved, 1);
  assert.equal(s.funnel.creators[0].count, 3);
  assert.equal(s.funnel.projects[1].count, 1);
  assert.ok(["sepolia", "mainnet"].includes(s.network));
  // Out-of-range windows are limited.
  assert.equal((await call("GET", "/admin/analytics?days=9999", "did:privy:admin")).body.days, 90);
  assert.equal((await call("GET", "/admin/analytics?days=abc", "did:privy:admin")).body.days, 30);
});
