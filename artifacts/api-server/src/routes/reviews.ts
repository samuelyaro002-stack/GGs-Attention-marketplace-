import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { and, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { db, campaignsTable, submissionProofsTable, submissionsTable } from "@workspace/db";
import { cleanObject, isAdminUser, requireAuth } from "../middlewares/security";
import { reviewRight } from "../profiles";
import { MAX_POST_XP, baselineOf, parseMetrics, scorePost, weightedEngagement } from "../xp-formula";

/** XP is worked out by the formula in xp-formula.ts. A reviewer sets the numbers and the 1 to 5 rating, never the XP itself. */
export const MAX_XP = MAX_POST_XP;
const REVIEWABLE_CAMPAIGN_STATES = new Set(["draft", "funded"]);
const userIdOf = (req: Request) => (req as Request & { userId: string }).userId;
const idParam = (value: unknown) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const cleanNote = (value: unknown, max = 500) => (typeof value === "string" ? value.trim().slice(0, max) : "");

type Executor = Pick<typeof db, "select">;

/** The creator's own baseline: median weighted engagement of their last approved proof posts, this one excluded. */
async function baselineFor(executor: Executor, creatorUserId: string | null, excludeSubmissionId: number): Promise<number | null> {
  if (!creatorUserId) return null;
  const rows = await executor
    .select({ likes: submissionsTable.likes, reposts: submissionsTable.reposts, replies: submissionsTable.replies, bookmarks: submissionsTable.bookmarks })
    .from(submissionsTable)
    .where(and(
      eq(submissionsTable.creatorUserId, creatorUserId),
      eq(submissionsTable.reviewStatus, "approved"),
      isNotNull(submissionsTable.impressions),
      ne(submissionsTable.id, excludeSubmissionId),
    ))
    .orderBy(desc(submissionsTable.reviewedAt))
    .limit(5);
  return baselineOf(rows.map((r) => weightedEngagement({ likes: r.likes, reposts: r.reposts, replies: r.replies, bookmarks: r.bookmarks ?? 0 })));
}

type Row = typeof submissionsTable.$inferSelect;
const currentMetrics = (row: Row) => ({
  impressions: row.impressions ?? 0, likes: row.likes, reposts: row.reposts, replies: row.replies, bookmarks: row.bookmarks ?? 0,
});

/**
 * Review of proof submissions.
 *  - Only the person who launched a campaign can approve or reject its proofs.
 *  - A creator can dispute a rejection once. An admin then decides, and that decision is final.
 *  - Reviews stop once the campaign is past its live stage (payouts have started or it is closed).
 */
export function createReviewsRouter(
  authenticate: (req: Request, res: Response, next: NextFunction) => unknown = requireAuth,
): IRouter {
  const router: IRouter = Router();

  /** Campaigns the signed-in user launched, with how many proofs await a decision. Admins also see disputes. */
  router.get("/me/review-queue", authenticate, async (req, res): Promise<void> => {
    const userId = userIdOf(req);
    const owned = await db
      .select({ id: campaignsTable.id, name: campaignsTable.name, rewardStatus: campaignsTable.rewardStatus })
      .from(campaignsTable)
      .where(eq(campaignsTable.ownerUserId, userId))
      .orderBy(desc(campaignsTable.id));
    const counts = owned.length === 0 ? [] : await db
      .select({ campaignId: submissionsTable.campaignId, status: submissionsTable.reviewStatus, n: sql<number>`count(*)::int` })
      .from(submissionsTable)
      .where(and(inArray(submissionsTable.campaignId, owned.map((c) => c.id)), ne(submissionsTable.reviewStatus, "legacy")))
      .groupBy(submissionsTable.campaignId, submissionsTable.reviewStatus);
    const campaigns = owned.map((c) => {
      const mine = counts.filter((row) => row.campaignId === c.id);
      const of = (...statuses: string[]) => mine.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row.n, 0);
      return { ...c, waiting: of("submitted", "checked"), approved: of("approved"), rejected: of("rejected"), disputed: of("disputed") };
    });
    const disputes = isAdminUser(userId)
      ? await db
        .select({ id: campaignsTable.id, name: campaignsTable.name, disputed: sql<number>`count(*)::int` })
        .from(submissionsTable)
        .innerJoin(campaignsTable, eq(campaignsTable.id, submissionsTable.campaignId))
        .where(eq(submissionsTable.reviewStatus, "disputed"))
        .groupBy(campaignsTable.id, campaignsTable.name)
      : [];
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ campaigns, disputes, isAdmin: isAdminUser(userId) });
  });

  /** Everything the reviewer needs for one campaign. The launcher sees all proofs, an admin only disputed ones. */
  router.get("/campaigns/:campaignId/review", authenticate, async (req, res): Promise<void> => {
    const campaignId = idParam(req.params.campaignId);
    if (!campaignId) { res.status(400).json({ error: "Invalid campaign id" }); return; }
    const userId = userIdOf(req);
    const [campaign] = await db.select().from(campaignsTable).where(eq(campaignsTable.id, campaignId)).limit(1);
    if (!campaign) { res.status(404).json({ error: "Campaign not found" }); return; }
    const isOwner = Boolean(campaign.ownerUserId) && campaign.ownerUserId === userId;
    if (!isOwner && !isAdminUser(userId)) {
      res.status(403).json({ error: "Only the person who launched this campaign can review its proofs.", code: "not_reviewer" });
      return;
    }
    const all = await db
      .select()
      .from(submissionsTable)
      .where(and(eq(submissionsTable.campaignId, campaignId), ne(submissionsTable.reviewStatus, "legacy")))
      .orderBy(desc(submissionsTable.createdAt));
    const rows = isOwner ? all : all.filter((row) => row.reviewStatus === "disputed");
    const proofs = rows.length === 0 ? [] : await db
      .select({ id: submissionProofsTable.id, submissionId: submissionProofsTable.submissionId, kind: submissionProofsTable.kind, sha256: submissionProofsTable.sha256 })
      .from(submissionProofsTable)
      .where(inArray(submissionProofsTable.submissionId, rows.map((row) => row.id)));
    const reused = proofs.length === 0 ? new Set<string>() : new Set((await db
      .select({ sha: submissionProofsTable.sha256 })
      .from(submissionProofsTable)
      .where(and(inArray(submissionProofsTable.sha256, proofs.map((p) => p.sha256)), ne(submissionProofsTable.campaignId, campaignId)))).map((r) => r.sha));
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      campaign: { id: campaign.id, name: campaign.name, rewardStatus: campaign.rewardStatus },
      role: isOwner ? "owner" : "admin-dispute",
      canDecide: REVIEWABLE_CAMPAIGN_STATES.has(campaign.rewardStatus),
      maxXp: MAX_XP,
      submissions: rows.map((row) => {
        const mine = proofs.filter((p) => p.submissionId === row.id);
        const flags: string[] = [];
        if (mine.some((p) => reused.has(p.sha256))) flags.push("image_used_elsewhere");
        if (!mine.some((p) => p.kind === "analytics")) flags.push("no_analytics");
        return {
          id: row.id, handle: row.handle, link: row.link, walletAddress: row.walletAddress, reviewStatus: row.reviewStatus, xp: row.xp,
          metrics: currentMetrics(row), quality: row.quality, xpBreakdown: row.xpBreakdown,
          reviewNote: row.reviewNote, disputeNote: row.disputeNote, createdAt: row.createdAt, reviewedAt: row.reviewedAt,
          lockedByAdmin: Boolean(row.reviewedBy) && row.reviewedBy !== campaign.ownerUserId,
          proofs: mine.map((p) => ({ id: p.id, kind: p.kind })), flags,
        };
      }),
    });
  });

  /** Approve (with XP) or reject (with a reason). The launcher decides; an admin only settles a dispute. */
  router.post("/submissions/:submissionId/review", authenticate, async (req, res): Promise<void> => {
    const submissionId = idParam(req.params.submissionId);
    const body = cleanObject(req.body) as { decision?: unknown; metrics?: unknown; quality?: unknown; note?: unknown };
    if (!submissionId || (body?.decision !== "approve" && body?.decision !== "reject")) {
      res.status(400).json({ error: "Choose approve or reject.", code: "invalid_review" });
      return;
    }
    const note = cleanNote(body.note);
    const parsed = body.decision === "approve" ? parseMetrics(body.metrics) : null;
    if (parsed && !parsed.ok) {
      res.status(400).json({ error: parsed.error, code: parsed.code });
      return;
    }
    if (body.decision === "reject" && note.length < 3) {
      res.status(400).json({ error: "Tell the creator why it was not approved, in a few words.", code: "note_required" });
      return;
    }
    const userId = userIdOf(req);
    const result = await db.transaction(async (tx) => {
      const [sub] = await tx.select().from(submissionsTable).where(eq(submissionsTable.id, submissionId)).for("update");
      if (!sub || sub.reviewStatus === "legacy") return { status: 404, body: { error: "Submission not found" } } as const;
      const [campaign] = await tx.select().from(campaignsTable).where(eq(campaignsTable.id, sub.campaignId)).limit(1);
      if (!campaign) return { status: 404, body: { error: "Campaign not found" } } as const;
      const disputed = sub.reviewStatus === "disputed";
      const right = reviewRight(userId, campaign.ownerUserId, isAdminUser(userId), disputed);
      if (!right) return { status: 403, body: { error: "Only the person who launched this campaign can review its proofs.", code: "not_reviewer" } } as const;
      if (!REVIEWABLE_CAMPAIGN_STATES.has(campaign.rewardStatus)) {
        return { status: 409, body: { error: "Reviews are closed for this campaign.", code: "review_closed" } } as const;
      }
      if (right === "owner") {
        if (disputed) return { status: 409, body: { error: "The creator disputed this. An admin will decide.", code: "in_dispute" } } as const;
        if (sub.reviewedBy && sub.reviewedBy !== userId) return { status: 409, body: { error: "An admin already settled this one.", code: "locked_by_admin" } } as const;
      }
      let scoring: Partial<Row> = { xp: 0 };
      if (parsed?.ok) {
        const scored = scorePost(parsed.metrics, body.quality, await baselineFor(tx, sub.creatorUserId, sub.id));
        if (!scored.ok) return { status: 400, body: { error: scored.error, code: scored.code } } as const;
        if (scored.breakdown.xp < 1) {
          return { status: 400, body: { error: "These numbers are too low to earn any XP. Check them against the screenshot, or reject the post.", code: "xp_zero" } } as const;
        }
        const previous = sub.xpBreakdown as { claimed?: unknown } | null;
        const m = parsed.metrics;
        scoring = {
          xp: scored.breakdown.xp, quality: scored.breakdown.quality,
          impressions: m.impressions, likes: m.likes, reposts: m.reposts, replies: m.replies, bookmarks: m.bookmarks,
          xpBreakdown: { ...scored.breakdown, claimed: previous?.claimed ?? currentMetrics(sub) },
        };
      }
      const [saved] = await tx.update(submissionsTable)
        .set({ ...scoring, reviewStatus: body.decision === "approve" ? "approved" : "rejected", reviewNote: note || null, reviewedBy: userId, reviewedAt: new Date() })
        .where(eq(submissionsTable.id, submissionId))
        .returning();
      return { status: 200, body: { id: saved.id, reviewStatus: saved.reviewStatus, xp: saved.xp, reviewNote: saved.reviewNote, xpBreakdown: saved.xpBreakdown } } as const;
    });
    res.status(result.status).json(result.body);
  });

  /** Shows what a set of numbers and a rating would score, without saving anything. Same access rule as a review. */
  router.post("/submissions/:submissionId/score-preview", authenticate, async (req, res): Promise<void> => {
    const submissionId = idParam(req.params.submissionId);
    const body = cleanObject(req.body) as { metrics?: unknown; quality?: unknown };
    if (!submissionId) { res.status(400).json({ error: "Invalid submission" }); return; }
    const parsed = parseMetrics(body?.metrics);
    if (!parsed.ok) { res.status(400).json({ error: parsed.error, code: parsed.code }); return; }
    const userId = userIdOf(req);
    const [sub] = await db.select().from(submissionsTable).where(eq(submissionsTable.id, submissionId)).limit(1);
    if (!sub || sub.reviewStatus === "legacy") { res.status(404).json({ error: "Submission not found" }); return; }
    const [campaign] = await db.select().from(campaignsTable).where(eq(campaignsTable.id, sub.campaignId)).limit(1);
    if (!campaign || !reviewRight(userId, campaign.ownerUserId, isAdminUser(userId), sub.reviewStatus === "disputed")) {
      res.status(403).json({ error: "Only the person who launched this campaign can review its proofs.", code: "not_reviewer" });
      return;
    }
    const scored = scorePost(parsed.metrics, body.quality, await baselineFor(db, sub.creatorUserId, sub.id));
    if (!scored.ok) { res.status(400).json({ error: scored.error, code: scored.code }); return; }
    res.setHeader("Cache-Control", "private, no-store");
    res.json(scored.breakdown);
  });

  /** The creator disputes a rejection. It can be done once; an admin's answer is final. */
  router.post("/submissions/:submissionId/dispute", authenticate, async (req, res): Promise<void> => {
    const submissionId = idParam(req.params.submissionId);
    const note = cleanNote((cleanObject(req.body) as { note?: unknown } | null)?.note);
    if (!submissionId) { res.status(400).json({ error: "Invalid submission" }); return; }
    if (note.length < 5) {
      res.status(400).json({ error: "Explain in a few words why this should be approved.", code: "note_required" });
      return;
    }
    const userId = userIdOf(req);
    const result = await db.transaction(async (tx) => {
      const [sub] = await tx.select().from(submissionsTable).where(eq(submissionsTable.id, submissionId)).for("update");
      if (!sub || sub.creatorUserId !== userId) return { status: 404, body: { error: "Submission not found" } } as const;
      const [campaign] = await tx.select().from(campaignsTable).where(eq(campaignsTable.id, sub.campaignId)).limit(1);
      if (!campaign || !REVIEWABLE_CAMPAIGN_STATES.has(campaign.rewardStatus)) {
        return { status: 409, body: { error: "Reviews are closed for this campaign.", code: "review_closed" } } as const;
      }
      if (sub.reviewStatus !== "rejected" || !campaign.ownerUserId || sub.reviewedBy !== campaign.ownerUserId) {
        return { status: 409, body: { error: "Only a rejection by the campaign owner can be disputed, and only once.", code: "cannot_dispute" } } as const;
      }
      await tx.update(submissionsTable).set({ reviewStatus: "disputed", disputeNote: note }).where(eq(submissionsTable.id, submissionId));
      return { status: 200, body: { id: submissionId, reviewStatus: "disputed" } } as const;
    });
    res.status(result.status).json(result.body);
  });

  return router;
}

export default createReviewsRouter();
