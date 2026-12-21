// Integration test against a real Postgres and a temporary storage folder. Skipped without DATABASE_URL.
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { makePng } from "./proof-image.test.mjs";

const enabled = Boolean(process.env.DATABASE_URL);
const realFetch = globalThis.fetch;

test("proof upload, view and submission rules (real database)", { skip: !enabled }, async (t) => {
  process.env.PRIVY_APP_ID = "testapp";
  process.env.PRIVY_APP_SECRET = "testsecret";
  process.env.PRIVY_ADMIN_USER_IDS = "did:privy:admin";
  process.env.PROOF_STORAGE_DIR = `/tmp/ggproof-db-${process.pid}`;
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "ES256", use: "sig" };
  const linked = {
    "did:privy:creator": [{ type: "twitter_oauth", subject: "901", username: "Creator_One" }],
    "did:privy:owner": [{ type: "twitter_oauth", subject: "902", username: "owner_x" }],
  };
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("auth.privy.io/api/v1/apps/testapp/jwks.json")) return Response.json({ keys: [jwk] });
    if (u.startsWith("https://api.privy.io/v1/users/")) return Response.json({ linked_accounts: linked[decodeURIComponent(u.split("/users/")[1])] ?? [] });
    return realFetch(url, init);
  };
  t.after(() => { globalThis.fetch = realFetch; });
  const token = (sub) => new SignJWT({ sid: "s1" }).setProtectedHeader({ alg: "ES256", kid: "k1" })
    .setSubject(sub).setIssuer("privy.io").setAudience("testapp").setIssuedAt().setExpirationTime("1h").sign(privateKey);

  const { default: express } = await import("express");
  const { default: profilesRouter } = await import("./routes/profiles.ts");
  const { default: proofsRouter } = await import("./routes/proofs.ts");
  const { default: marketplaceRouter } = await import("./routes/marketplace.ts");
  const { default: reviewsRouter } = await import("./routes/reviews.ts");
  const { pool, db, profilesTable, campaignsTable, submissionsTable, submissionProofsTable } = await import("@workspace/db");
  const { eq } = await import("drizzle-orm");
  for (const table of [submissionProofsTable, submissionsTable, campaignsTable, profilesTable]) await db.delete(table);
  const app = express(); app.use(express.json()); app.use("/api", profilesRouter); app.use("/api", proofsRouter); app.use("/api", reviewsRouter); app.use("/api", marketplaceRouter);
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, who, body, contentType = "application/json") => {
    const isBuf = Buffer.isBuffer(body);
    const res = await realFetch(base + path, { method, headers: { "content-type": contentType, ...(who ? { authorization: `Bearer ${await token(who)}` } : {}) }, body: body === undefined ? undefined : isBuf ? body : JSON.stringify(body) });
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, body: type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()), type };
  };

  // Owner is an approved project with a campaign.
  await call("POST", "/me/profiles/project", "did:privy:owner", { displayName: "Acme", xHandle: "@acme", website: "acme.io" });
  const [proj] = await db.select().from(profilesTable);
  await call("POST", `/admin/projects/${proj.id}/decision`, "did:privy:admin", { decision: "approve" });
  const made = await call("POST", "/campaigns", "did:privy:owner", { name: "Launch", brief: "b", cycle: "1 week", rewardAsset: "CELO", pool: 0, celoTargetAmount: "1" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const campaignId = made.body.id;
  const png = (shade, w = 400) => makePng(w, 300, shade);
  const WALLET = "0x52908400098527886e0f7030069857d2e4169ee7";

  // A creator needs a profile first; the launcher cannot upload to their own campaign.
  const up = (who, buf, kind = "post", ct = "image/png") => call("POST", `/campaigns/${campaignId}/proofs?kind=${kind}`, who, buf, ct);
  assert.equal((await up("did:privy:creator", png(1))).body.code, "creator_profile_required");
  assert.equal((await call("POST", "/me/profiles/creator", "did:privy:creator")).status, 200);
  await call("POST", "/me/profiles/creator", "did:privy:owner");
  assert.equal((await up("did:privy:owner", png(1))).body.code, "own_campaign");
  assert.equal((await call("POST", `/campaigns/${campaignId}/proofs?kind=post`, null, png(1), "image/png")).status, 401);

  // Upload checks.
  assert.equal((await up("did:privy:creator", png(1), "video")).status, 400);
  assert.equal((await up("did:privy:creator", Buffer.from("not an image at all, really not one"), "post")).status, 400);
  assert.equal((await up("did:privy:creator", Buffer.from("hi"), "post", "text/plain")).status, 415);
  assert.equal((await up("did:privy:creator", Buffer.alloc(2.2 * 1024 * 1024, 7), "post")).status, 413);
  const post = await up("did:privy:creator", png(1));
  assert.equal(post.status, 201); assert.equal(post.body.width, 400);
  assert.equal((await up("did:privy:creator", png(1))).body.code, "duplicate_image");
  const analytics = await up("did:privy:creator", png(2), "analytics");
  assert.equal(analytics.status, 201);

  // Viewing: uploader and launcher only.
  const own = await call("GET", `/proofs/${post.body.id}`, "did:privy:creator");
  assert.equal(own.status, 200); assert.equal(own.type, "image/png"); assert.deepEqual(own.body, png(1));
  assert.equal((await call("GET", `/proofs/${post.body.id}`, "did:privy:owner")).status, 200);
  assert.equal((await call("GET", `/proofs/${post.body.id}`, "did:privy:stranger")).status, 404);
  assert.equal((await call("GET", `/proofs/${post.body.id}`, "did:privy:admin")).status, 404);
  assert.equal((await call("GET", `/proofs/${post.body.id}`)).status, 401);

  // Submission rules.
  const submit = (who, body) => call("POST", `/campaigns/${campaignId}/proof-submissions`, who, body);
  const link = "https://x.com/Creator_One/status/1700000000001";
  assert.equal((await submit("did:privy:creator", { link: "https://x.com/Creator_One", postProofId: post.body.id, walletAddress: WALLET })).status, 400);
  assert.equal((await submit("did:privy:creator", { link: "https://x.com/someone_else/status/1700000000001", postProofId: post.body.id, walletAddress: WALLET })).body.code, "handle_mismatch");
  assert.equal((await submit("did:privy:creator", { link, postProofId: analytics.body.id, walletAddress: WALLET })).body.code, "proof_not_found");
  assert.equal((await submit("did:privy:other", { link, postProofId: post.body.id, walletAddress: WALLET })).body.code, "creator_profile_required");
  // A payout wallet is required, and it must be a real address.
  assert.equal((await submit("did:privy:creator", { link, postProofId: post.body.id })).body.code, "wallet_required");
  assert.equal((await submit("did:privy:creator", { link, postProofId: post.body.id, walletAddress: "0x0000000000000000000000000000000000000000" })).body.code, "wallet_required");
  assert.equal((await submit("did:privy:creator", { link, postProofId: post.body.id, walletAddress: "not-a-wallet" })).body.code, "wallet_required");
  const sent = await submit("did:privy:creator", { walletAddress: WALLET, link: link.toLowerCase().replace("creator_one", "creator_one") + "?s=20", postProofId: post.body.id, analyticsProofId: analytics.body.id });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  assert.equal(sent.body.reviewStatus, "submitted"); assert.equal(sent.body.xp, 0);
  const [stored] = await db.select().from(submissionsTable).where(eq(submissionsTable.id, sent.body.id));
  assert.equal(stored.creatorUserId, "did:privy:creator"); assert.equal(stored.postId, "1700000000001"); assert.equal(stored.walletAddress.toLowerCase(), WALLET);
  assert.equal((await db.select().from(submissionProofsTable).where(eq(submissionProofsTable.submissionId, sent.body.id))).length, 2);
  // Same post again, with a fresh screenshot, is refused.
  const again = await up("did:privy:creator", png(3));
  assert.equal((await submit("did:privy:creator", { link, postProofId: again.body.id, walletAddress: WALLET })).body.code, "duplicate_post");
  assert.equal((await call("GET", "/me/proof-submissions", "did:privy:creator")).body.length, 1);
  assert.equal((await call("GET", "/me/proof-submissions", "did:privy:owner")).body.length, 0);

  // The proof submission now carries a wallet, so it no longer blocks funding or payout.
  const { rewardEligibilityError } = await import("./reward-eligibility.ts");
  const { payableSubmissions } = await import("./celo-payout.ts");
  const rows = await db.select().from(submissionsTable).where(eq(submissionsTable.campaignId, campaignId));
  assert.equal(rewardEligibilityError(rows), null);
  assert.equal(payableSubmissions(rows).length, 0, "an unreviewed proof is not payable yet");
  assert.equal(payableSubmissions([{ reviewStatus: "approved" }, { reviewStatus: "legacy" }, { reviewStatus: "rejected" }, { reviewStatus: "submitted" }]).length, 2);

  // Demo scoring is for admins only, and cannot re-submit a post already sent through Upload proof.
  const demo = (who, link2) => call("POST", `/campaigns/${campaignId}/submissions`, who, { handle: "creator_one", platform: "X (Twitter)", link: link2, walletAddress: WALLET, accountAge: "established" });
  const blocked = await demo("did:privy:creator", "https://x.com/Creator_One/status/1700000000002");
  assert.equal(blocked.status, 403, JSON.stringify(blocked.body)); assert.equal(blocked.body.code, "demo_disabled");
  const sameViaDemo = await demo("did:privy:admin", "https://twitter.com/creator_one/status/1700000000001?s=20");
  assert.equal(sameViaDemo.status, 409, JSON.stringify(sameViaDemo.body));
  const fresh = await demo("did:privy:admin", "https://x.com/Creator_One/status/1700000000003");
  assert.equal(fresh.status, 201, JSON.stringify(fresh.body));
  // ...and the other way round: a proof for a post already sent through demo scoring is refused.
  const dupShot = await up("did:privy:creator", png(7));
  assert.equal((await submit("did:privy:creator", { link: "https://x.com/Creator_One/status/1700000000003", postProofId: dupShot.body.id, walletAddress: WALLET })).body.code, "duplicate_post");

  // ----- Review: only the launcher decides; a rejection can be disputed once; an admin's word is final. -----
  const subId = sent.body.id;
  const review = (who, id, body) => call("POST", `/submissions/${id}/review`, who, body);
  assert.equal((await call("GET", `/campaigns/${campaignId}/review`, "did:privy:creator")).body.code, "not_reviewer");
  assert.equal((await call("GET", `/campaigns/${campaignId}/review`)).status, 401);
  const asOwner = await call("GET", `/campaigns/${campaignId}/review`, "did:privy:owner");
  assert.equal(asOwner.status, 200); assert.equal(asOwner.body.role, "owner"); assert.equal(asOwner.body.canDecide, true);
  const item = asOwner.body.submissions.find((r) => r.id === subId);
  assert.equal(item.proofs.length, 2); assert.ok(item.flags.includes("no_analytics") === false);
  // Admin gets no routine access: nothing disputed yet.
  assert.equal((await call("GET", `/campaigns/${campaignId}/review`, "did:privy:admin")).body.submissions.length, 0);
  assert.equal((await review("did:privy:admin", subId, { decision: "approve", xp: 100 })).status, 403);
  assert.equal((await review("did:privy:creator", subId, { decision: "approve", xp: 100 })).body.code, "not_reviewer");
  assert.equal((await review("did:privy:owner", subId, { decision: "approve", xp: 0 })).body.code, "xp_invalid");
  assert.equal((await review("did:privy:owner", subId, { decision: "approve", xp: 10001 })).body.code, "xp_invalid");
  assert.equal((await review("did:privy:owner", subId, { decision: "reject" })).body.code, "note_required");
  assert.equal((await review("did:privy:owner", subId, { decision: "maybe" })).status, 400);
  // Reject, then the creator disputes, then the owner is frozen out and the admin settles it.
  assert.equal((await review("did:privy:owner", subId, { decision: "reject", note: "Post is not about the campaign" })).body.reviewStatus, "rejected");
  const mineRejected = (await call("GET", "/me/proof-submissions", "did:privy:creator")).body.find((r) => r.id === subId);
  assert.equal(mineRejected.canDispute, true); assert.equal(mineRejected.reviewNote, "Post is not about the campaign");
  assert.equal((await call("POST", `/submissions/${subId}/dispute`, "did:privy:creator", { note: "no" })).body.code, "note_required");
  assert.equal((await call("POST", `/submissions/${subId}/dispute`, "did:privy:owner", { note: "I am the owner" })).status, 404);
  assert.equal((await call("POST", `/submissions/${subId}/dispute`, "did:privy:creator", { note: "It mentions the campaign by name" })).body.reviewStatus, "disputed");
  assert.equal((await call("POST", `/submissions/${subId}/dispute`, "did:privy:creator", { note: "Trying a second time" })).body.code, "cannot_dispute");
  assert.equal((await review("did:privy:owner", subId, { decision: "approve", xp: 50 })).body.code, "in_dispute");
  const adminView = await call("GET", `/campaigns/${campaignId}/review`, "did:privy:admin");
  assert.equal(adminView.body.role, "admin-dispute"); assert.equal(adminView.body.submissions.length, 1);
  assert.equal((await call("GET", `/proofs/${post.body.id}`, "did:privy:admin")).status, 200, "admin can open a disputed screenshot");
  assert.equal((await call("GET", "/me/review-queue", "did:privy:admin")).body.disputes[0].disputed, 1);
  assert.equal((await review("did:privy:admin", subId, { decision: "approve", xp: 120, note: "Fine on review" })).body.reviewStatus, "approved");
  assert.equal((await review("did:privy:owner", subId, { decision: "reject", note: "Changing my mind" })).body.code, "locked_by_admin");
  assert.equal((await call("POST", `/submissions/${subId}/dispute`, "did:privy:creator", { note: "Again please" })).body.code, "cannot_dispute");
  assert.equal((await call("GET", `/proofs/${post.body.id}`, "did:privy:admin")).status, 404, "admin loses access once settled");
  // An approved proof is payable and counts on the leaderboard; unreviewed ones do not.
  const queue = (await call("GET", "/me/review-queue", "did:privy:owner")).body;
  assert.equal(queue.campaigns[0].approved, 1); assert.equal(queue.campaigns[0].waiting, 0);
  const board = await call("GET", `/campaigns/${campaignId}/leaderboard`, "did:privy:creator");
  assert.equal(board.status, 200); assert.equal(board.body.length, 2, "approved proof plus the admin demo row"); assert.ok(board.body.some((r) => r.xp === 120));
  const approvedRows = await db.select().from(submissionsTable).where(eq(submissionsTable.campaignId, campaignId));
  assert.equal(payableSubmissions(approvedRows).filter((r) => r.xp > 0).length >= 1, true);
  // The owner can still change their own decision while it is live, until an admin settles one.
  const second = await up("did:privy:creator", png(11));
  const sentTwo = await submit("did:privy:creator", { link: "https://x.com/Creator_One/status/1700000000004", postProofId: second.body.id, walletAddress: WALLET });
  assert.equal(sentTwo.status, 201);
  assert.equal((await review("did:privy:owner", sentTwo.body.id, { decision: "approve", xp: 80 })).body.xp, 80);
  assert.equal((await review("did:privy:owner", sentTwo.body.id, { decision: "reject", note: "On second look, off topic" })).body.reviewStatus, "rejected");
  // Reviews stop once the campaign is past its live stage.
  await db.update(campaignsTable).set({ rewardStatus: "swapped" }).where(eq(campaignsTable.id, campaignId));
  assert.equal((await review("did:privy:owner", sentTwo.body.id, { decision: "approve", xp: 10 })).body.code, "review_closed");
  await db.update(campaignsTable).set({ rewardStatus: "draft" }).where(eq(campaignsTable.id, campaignId));

  // A storage failure is reported clearly (not a bare 500) and leaves nothing half-saved.
  const keep = { ...process.env };
  Object.assign(process.env, { PROOF_S3_ENDPOINT: "http://127.0.0.1:1", PROOF_S3_BUCKET: "none", PROOF_S3_KEY_ID: "x", PROOF_S3_SECRET: "y" });
  const before = (await db.select().from(submissionProofsTable)).length;
  const broken = await up("did:privy:creator", png(9));
  for (const k of ["PROOF_S3_ENDPOINT", "PROOF_S3_BUCKET", "PROOF_S3_KEY_ID", "PROOF_S3_SECRET"]) delete process.env[k];
  assert.equal(broken.status, 502, JSON.stringify(broken.body));
  assert.equal(broken.body.code, "proof_storage_failed");
  assert.equal((await db.select().from(submissionProofsTable)).length, before);
  void keep;

  // A funded (live) campaign still accepts proof; a closed one does not.
  await db.update(campaignsTable).set({ rewardStatus: "funded" }).where(eq(campaignsTable.id, campaignId));
  assert.equal((await up("did:privy:creator", png(5))).status, 201);
  // ...but not after the campaign's deadline has passed.
  await db.update(campaignsTable).set({ claimDeadline: new Date(Date.now() - 60_000) }).where(eq(campaignsTable.id, campaignId));
  assert.equal((await up("did:privy:creator", png(6))).status, 409);
  await db.update(campaignsTable).set({ claimDeadline: null, rewardStatus: "closed" }).where(eq(campaignsTable.id, campaignId));
  assert.equal((await up("did:privy:creator", png(4))).status, 409);
  for (const table of [submissionProofsTable, submissionsTable, campaignsTable, profilesTable]) await db.delete(table);
  await pool.end();
});
