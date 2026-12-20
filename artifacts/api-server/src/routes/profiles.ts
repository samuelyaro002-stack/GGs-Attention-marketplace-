import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, campaignsTable, profilesTable, type Profile } from "@workspace/db";
import { demoSubmissionsAllowed } from "../demo-gate";
import { cleanObject, isAdminUser, requireAdmin, requireAuth } from "../middlewares/security";
import { extractLinkedTwitter, fetchPrivyUser, parseProjectInput } from "../profiles";

const router: IRouter = Router();
const userIdOf = (req: unknown) => (req as { userId: string }).userId;

/** Public-safe view of a profile. Never includes the Privy user id of someone else. */
function view(profile: Profile | undefined) {
  if (!profile) return null;
  return {
    id: profile.id,
    kind: profile.kind,
    displayName: profile.displayName,
    xHandle: profile.xHandle,
    website: profile.website,
    status: profile.status,
    reviewNote: profile.reviewNote,
    createdAt: profile.createdAt,
  };
}

async function profilesFor(userId: string) {
  const rows = await db.select().from(profilesTable).where(eq(profilesTable.privyUserId, userId));
  return {
    creator: rows.find((row) => row.kind === "creator"),
    project: rows.find((row) => row.kind === "project"),
  };
}

router.get("/me/profiles", requireAuth, async (req, res): Promise<void> => {
  const userId = userIdOf(req);
  const { creator, project } = await profilesFor(userId);
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ creator: view(creator), project: view(project), isAdmin: isAdminUser(userId), demoScoring: demoSubmissionsAllowed(userId) });
});

/** Creator profile: the X handle is read from Privy by the server, never taken from the browser. */
router.post("/me/profiles/creator", requireAuth, async (req, res): Promise<void> => {
  const userId = userIdOf(req);
  const appId = process.env.PRIVY_APP_ID;
  const secret = process.env.PRIVY_APP_SECRET;
  if (!appId || !secret) {
    res.status(503).json({ error: "Creator sign-up is not configured yet.", code: "privy_secret_missing" });
    return;
  }
  let linked: { subject: string; username: string } | null;
  try {
    linked = extractLinkedTwitter(await fetchPrivyUser(userId, appId, secret));
  } catch {
    res.status(502).json({ error: "Could not check your linked X account. Try again in a moment." });
    return;
  }
  if (!linked) {
    res.status(409).json({ error: "Link your X account first, then try again.", code: "x_not_linked" });
    return;
  }
  try {
    const [saved] = await db
      .insert(profilesTable)
      .values({ privyUserId: userId, kind: "creator", displayName: `@${linked.username}`, xHandle: linked.username, xSubject: linked.subject, status: "active" })
      .onConflictDoUpdate({
        target: [profilesTable.privyUserId, profilesTable.kind],
        set: { displayName: `@${linked.username}`, xHandle: linked.username, xSubject: linked.subject, updatedAt: new Date() },
      })
      .returning();
    res.json(view(saved));
  } catch {
    res.status(409).json({ error: "That X account is already linked to another GG creator profile.", code: "x_in_use" });
  }
});

/** Project profile: starts as pending. Changing identity details sends an approved profile back to pending. */
router.post("/me/profiles/project", requireAuth, async (req, res): Promise<void> => {
  const userId = userIdOf(req);
  const parsed = parseProjectInput(cleanObject(req.body));
  if ("error" in parsed) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const { project: existing } = await profilesFor(userId);
  const changed = !existing || existing.displayName !== parsed.displayName ||
    existing.xHandle !== parsed.xHandle || existing.website !== parsed.website;
  const status = !existing || changed ? "pending" : existing.status;
  const [saved] = await db
    .insert(profilesTable)
    .values({ privyUserId: userId, kind: "project", displayName: parsed.displayName, xHandle: parsed.xHandle, website: parsed.website, status })
    .onConflictDoUpdate({
      target: [profilesTable.privyUserId, profilesTable.kind],
      set: {
        displayName: parsed.displayName, xHandle: parsed.xHandle, website: parsed.website, status,
        ...(changed ? { reviewNote: null, reviewedBy: null, reviewedAt: null } : {}),
        updatedAt: new Date(),
      },
    })
    .returning();
  res.status(existing ? 200 : 201).json(view(saved));
});

/** Campaigns the signed-in person launched. Used by the review screen. */
router.get("/me/campaigns", requireAuth, async (req, res): Promise<void> => {
  const rows = await db
    .select({ id: campaignsTable.id, name: campaignsTable.name, rewardStatus: campaignsTable.rewardStatus, createdAt: campaignsTable.createdAt })
    .from(campaignsTable)
    .where(eq(campaignsTable.ownerUserId, userIdOf(req)))
    .orderBy(desc(campaignsTable.createdAt));
  res.setHeader("Cache-Control", "private, no-store");
  res.json(rows);
});

router.get("/admin/projects", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const status = typeof req.query.status === "string" ? req.query.status : "pending";
  if (!["pending", "approved", "rejected"].includes(status)) {
    res.status(400).json({ error: "Invalid status" });
    return;
  }
  const rows = await db
    .select()
    .from(profilesTable)
    .where(and(eq(profilesTable.kind, "project"), eq(profilesTable.status, status)))
    .orderBy(desc(profilesTable.updatedAt))
    .limit(200);
  res.setHeader("Cache-Control", "private, no-store");
  res.json(rows.map(view));
});

router.post("/admin/projects/:id/decision", requireAuth, requireAdmin, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const body = cleanObject(req.body) as { decision?: unknown; note?: unknown };
  const decision = body?.decision;
  const note = typeof body?.note === "string" ? body.note.slice(0, 500) : null;
  if (!Number.isSafeInteger(id) || id < 1 || (decision !== "approve" && decision !== "reject")) {
    res.status(400).json({ error: "Invalid decision" });
    return;
  }
  const [saved] = await db
    .update(profilesTable)
    .set({ status: decision === "approve" ? "approved" : "rejected", reviewNote: note, reviewedBy: userIdOf(req), reviewedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(profilesTable.id, id), eq(profilesTable.kind, "project")))
    .returning();
  if (!saved) {
    res.status(404).json({ error: "Project profile not found" });
    return;
  }
  res.json(view(saved));
});

export default router;
