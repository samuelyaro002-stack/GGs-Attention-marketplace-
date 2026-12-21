import { createHash } from "node:crypto";
import express, { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, campaignsTable, profilesTable, submissionProofsTable, submissionsTable } from "@workspace/db";
import { logger } from "../lib/logger";
import { cleanObject, isAdminUser, requireAuth } from "../middlewares/security";
import { inspectImage, MAX_PROOF_BYTES, parseXPostLink } from "../proof-image";
import { createProofStorage, newProofKey, type ProofStorage } from "../proof-storage";
import { normalizeNonzeroWalletAddress } from "../reward-eligibility";
import { proofSubmissionsAreOpen } from "../reward-lifecycle";
import { parseMetrics } from "../xp-formula";

const MAX_PROOFS_PER_USER_PER_CAMPAIGN = 8;
const userIdOf = (req: Request) => (req as Request & { userId: string }).userId;
const idParam = (value: unknown) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

type Failure = { status: number; body: Record<string, unknown> };
type Context =
  | { failure: Failure; campaign?: undefined; creator?: undefined }
  | { failure?: undefined; campaign: typeof campaignsTable.$inferSelect; creator: typeof profilesTable.$inferSelect };

/** Everything a creator must pass before uploading or submitting proof for a campaign. */
async function loadContext(userId: string, campaignId: number): Promise<Context> {
  const [campaign] = await db.select().from(campaignsTable).where(eq(campaignsTable.id, campaignId)).limit(1);
  if (!campaign) return { failure: { status: 404, body: { error: "Campaign not found" } } };
  const [creator] = await db
    .select()
    .from(profilesTable)
    .where(and(eq(profilesTable.privyUserId, userId), eq(profilesTable.kind, "creator")))
    .limit(1);
  if (!creator?.xHandle) {
    return { failure: { status: 403, body: { error: "Create a creator profile and link your X account first.", code: "creator_profile_required" } } };
  }
  if (campaign.ownerUserId && campaign.ownerUserId === userId) {
    return { failure: { status: 403, body: { error: "You launched this campaign, so you cannot submit proof to it.", code: "own_campaign" } } };
  }
  if (!proofSubmissionsAreOpen(campaign.rewardStatus) || (campaign.claimDeadline && campaign.claimDeadline.getTime() < Date.now())) {
    return { failure: { status: 409, body: { error: "Submissions are closed for this campaign." } } };
  }
  return { campaign, creator };
}

export function createProofsRouter(
  authenticate: (req: Request, res: Response, next: NextFunction) => unknown = requireAuth,
  storageFactory: () => ProofStorage | null = () => createProofStorage(),
): IRouter {
  const router: IRouter = Router();

  /** Upload one screenshot. The body is the image itself. Kind is "post" or "analytics". */
  router.post(
    "/campaigns/:campaignId/proofs",
    authenticate,
    express.raw({ type: ["image/png", "image/jpeg", "image/webp"], limit: MAX_PROOF_BYTES + 1024 }),
    async (req, res): Promise<void> => {
      const campaignId = idParam(req.params.campaignId);
      const kind = req.query.kind;
      if (!campaignId || (kind !== "post" && kind !== "analytics")) {
        res.status(400).json({ error: "Invalid upload request" });
        return;
      }
      const storage = storageFactory();
      if (!storage) {
        res.status(503).json({ error: "Screenshot storage is not set up yet.", code: "proof_storage_missing" });
        return;
      }
      if (!Buffer.isBuffer(req.body)) {
        res.status(415).json({ error: "Upload a PNG, JPEG or WebP screenshot." });
        return;
      }
      const userId = userIdOf(req);
      const context = await loadContext(userId, campaignId);
      if (context.failure) {
        res.status(context.failure.status).json(context.failure.body);
        return;
      }
      const image = inspectImage(req.body);
      if (!image.ok) {
        res.status(400).json({ error: image.error });
        return;
      }
      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(submissionProofsTable)
        .where(and(eq(submissionProofsTable.campaignId, campaignId), eq(submissionProofsTable.creatorUserId, userId)));
      if (count >= MAX_PROOFS_PER_USER_PER_CAMPAIGN) {
        res.status(429).json({ error: "You have reached the screenshot limit for this campaign." });
        return;
      }
      const sha256 = createHash("sha256").update(req.body).digest("hex");
      const [duplicate] = await db
        .select({ id: submissionProofsTable.id })
        .from(submissionProofsTable)
        .where(and(eq(submissionProofsTable.campaignId, campaignId), eq(submissionProofsTable.sha256, sha256)))
        .limit(1);
      if (duplicate) {
        res.status(409).json({ error: "This screenshot has already been used for this campaign.", code: "duplicate_image" });
        return;
      }
      const storageKey = newProofKey(campaignId, image.extension);
      try {
        await storage.put(storageKey, req.body, image.contentType);
      } catch (error) {
        const name = (error as { name?: string })?.name ?? "Error";
        logger.error({ err: error, storageErrorName: name, campaignId }, "Proof screenshot could not be saved to storage");
        res.status(502).json({
          error: "The screenshot could not be saved. Please try again in a moment.",
          code: "proof_storage_failed",
          detail: name,
        });
        return;
      }
      try {
        const [saved] = await db
          .insert(submissionProofsTable)
          .values({ campaignId, creatorUserId: userId, kind, storageKey, contentType: image.contentType, bytes: req.body.length, width: image.width, height: image.height, sha256 })
          .returning();
        res.status(201).json({ id: saved.id, kind: saved.kind, width: saved.width, height: saved.height, bytes: saved.bytes });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        res.status(409).json({ error: "This screenshot has already been used for this campaign.", code: "duplicate_image" });
      }
    },
  );

  /** The image bytes. Only the uploader and the campaign's launcher may view it. */
  router.get("/proofs/:proofId", authenticate, async (req, res): Promise<void> => {
    const proofId = idParam(req.params.proofId);
    if (!proofId) {
      res.status(400).json({ error: "Invalid proof id" });
      return;
    }
    const storage = storageFactory();
    if (!storage) {
      res.status(503).json({ error: "Screenshot storage is not set up yet.", code: "proof_storage_missing" });
      return;
    }
    const [row] = await db
      .select({ proof: submissionProofsTable, ownerUserId: campaignsTable.ownerUserId, reviewStatus: submissionsTable.reviewStatus })
      .from(submissionProofsTable)
      .innerJoin(campaignsTable, eq(campaignsTable.id, submissionProofsTable.campaignId))
      .leftJoin(submissionsTable, eq(submissionsTable.id, submissionProofsTable.submissionId))
      .where(eq(submissionProofsTable.id, proofId))
      .limit(1);
    const userId = userIdOf(req);
    // Admins see a screenshot only while its submission is in dispute.
    const adminForDispute = isAdminUser(userId) && row?.reviewStatus === "disputed";
    if (!row || (row.proof.creatorUserId !== userId && row.ownerUserId !== userId && !adminForDispute)) {
      res.status(404).json({ error: "Proof not found" });
      return;
    }
    const stored = await storage.get(row.proof.storageKey);
    if (!stored) {
      res.status(404).json({ error: "Proof not found" });
      return;
    }
    res.setHeader("Content-Type", row.proof.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", "inline");
    res.send(stored.body);
  });

  /** Submit a post with its screenshots. Scoring and review happen later; XP stays 0 until approved. */
  router.post("/campaigns/:campaignId/proof-submissions", authenticate, async (req, res): Promise<void> => {
    const campaignId = idParam(req.params.campaignId);
    const body = cleanObject(req.body) as { link?: unknown; postProofId?: unknown; analyticsProofId?: unknown; walletAddress?: unknown; metrics?: unknown };
    const postProofId = idParam(body?.postProofId);
    const analyticsProofId = body?.analyticsProofId == null ? null : idParam(body.analyticsProofId);
    if (!campaignId || !postProofId || (body?.analyticsProofId != null && !analyticsProofId)) {
      res.status(400).json({ error: "Invalid submission" });
      return;
    }
    const link = parseXPostLink(body?.link);
    if (!link) {
      res.status(400).json({ error: "Paste the link to your post, like https://x.com/yourname/status/123456789." });
      return;
    }
    const walletAddress = normalizeNonzeroWalletAddress(typeof body?.walletAddress === "string" ? body.walletAddress : "");
    if (!walletAddress) {
      res.status(400).json({ error: "Add the wallet address where you want to be paid. It starts with 0x.", code: "wallet_required" });
      return;
    }
    const parsedMetrics = parseMetrics(body?.metrics);
    if (!parsedMetrics.ok) {
      res.status(400).json({ error: parsedMetrics.error, code: parsedMetrics.code });
      return;
    }
    const metrics = parsedMetrics.metrics;
    const userId = userIdOf(req);
    const context = await loadContext(userId, campaignId);
    if (context.failure) {
      res.status(context.failure.status).json(context.failure.body);
      return;
    }
    if (link.handle.toLowerCase() !== context.creator.xHandle!.toLowerCase()) {
      res.status(403).json({ error: `That post is from @${link.handle}, but your linked X account is @${context.creator.xHandle}.`, code: "handle_mismatch" });
      return;
    }
    const wanted = [postProofId, ...(analyticsProofId ? [analyticsProofId] : [])];
    const result = await db.transaction(async (tx) => {
      const proofs = await tx
        .select()
        .from(submissionProofsTable)
        .where(and(inArray(submissionProofsTable.id, wanted), eq(submissionProofsTable.campaignId, campaignId), eq(submissionProofsTable.creatorUserId, userId), isNull(submissionProofsTable.submissionId)))
        .for("update");
      const post = proofs.find((p) => p.id === postProofId && p.kind === "post");
      const analytics = analyticsProofId ? proofs.find((p) => p.id === analyticsProofId && p.kind === "analytics") : null;
      if (!post || (analyticsProofId && !analytics)) return { error: "proof_not_found" } as const;
      const [existing] = await tx
        .select({ id: submissionsTable.id })
        .from(submissionsTable)
        .where(and(eq(submissionsTable.campaignId, campaignId), eq(submissionsTable.postId, link.postId)))
        .limit(1);
      if (existing) return { error: "duplicate_post" } as const;
      const demoRows = await tx
        .select({ link: submissionsTable.link })
        .from(submissionsTable)
        .where(and(eq(submissionsTable.campaignId, campaignId), isNull(submissionsTable.postId)));
      if (demoRows.some((row) => parseXPostLink(row.link)?.postId === link.postId)) return { error: "duplicate_post" } as const;
      const [saved] = await tx
        .insert(submissionsTable)
        .values({
          campaignId, handle: context.creator.xHandle!, platform: "X (Twitter)", link: link.canonical,
          walletAddress, accountAge: "established", likes: metrics.likes, reposts: metrics.reposts, replies: metrics.replies,
          impressions: metrics.impressions, bookmarks: metrics.bookmarks, trust: 1, xp: 0,
          creatorUserId: userId, reviewStatus: "submitted", postId: link.postId,
        })
        .returning();
      await tx.update(submissionProofsTable).set({ submissionId: saved.id }).where(inArray(submissionProofsTable.id, wanted));
      return { saved } as const;
    }).catch((error: unknown) => {
      // Only a unique-index clash means "already submitted". Anything else is a real failure and must be seen.
      if (isUniqueViolation(error)) return { error: "duplicate_post" } as const;
      throw error;
    });
    if ("error" in result) {
      res.status(result.error === "proof_not_found" ? 400 : 409).json({
        error: result.error === "proof_not_found" ? "Upload your screenshot again and retry." : "This post has already been sent to this campaign. Check Your submissions.",
        code: result.error,
      });
      return;
    }
    const s = result.saved;
    res.status(201).json({ id: s.id, campaignId: s.campaignId, link: s.link, handle: s.handle, walletAddress: s.walletAddress, reviewStatus: s.reviewStatus, xp: s.xp, createdAt: s.createdAt });
  });

  /** The signed-in creator's own proof submissions, newest first. */
  router.get("/me/proof-submissions", authenticate, async (req, res): Promise<void> => {
    const rows = await db
      .select({ id: submissionsTable.id, campaignId: submissionsTable.campaignId, link: submissionsTable.link, walletAddress: submissionsTable.walletAddress, reviewStatus: submissionsTable.reviewStatus, xp: submissionsTable.xp, createdAt: submissionsTable.createdAt, reviewNote: submissionsTable.reviewNote, disputeNote: submissionsTable.disputeNote, impressions: submissionsTable.impressions, likes: submissionsTable.likes, reposts: submissionsTable.reposts, replies: submissionsTable.replies, bookmarks: submissionsTable.bookmarks, quality: submissionsTable.quality, xpBreakdown: submissionsTable.xpBreakdown, reviewedBy: submissionsTable.reviewedBy, ownerUserId: campaignsTable.ownerUserId, campaignStatus: campaignsTable.rewardStatus })
      .from(submissionsTable)
      .innerJoin(campaignsTable, eq(campaignsTable.id, submissionsTable.campaignId))
      .where(eq(submissionsTable.creatorUserId, userIdOf(req)))
      .orderBy(desc(submissionsTable.createdAt))
      .limit(100);
    res.setHeader("Cache-Control", "private, no-store");
    res.json(rows.map(({ reviewedBy, ownerUserId, campaignStatus, ...row }) => ({
      ...row,
      // A rejection by the owner can be disputed once, while the campaign is still live.
      canDispute: row.reviewStatus === "rejected" && Boolean(ownerUserId) && reviewedBy === ownerUserId && (campaignStatus === "draft" || campaignStatus === "funded"),
    })));
  });

  router.use((error: { type?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (error?.type === "entity.too.large") {
      res.status(413).json({ error: "The image is larger than 2 MB." });
      return;
    }
    next(error);
  });
  return router;
}

export default createProofsRouter();
