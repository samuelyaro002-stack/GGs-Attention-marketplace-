import { Router, type IRouter, type Request } from "express";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, appUsersTable, dailyClaimsTable, userActiveDaysTable } from "@workspace/db";
import { logger } from "../lib/logger";
import { cleanObject, requireAdmin, requireAuth } from "../middlewares/security";
import { analyticsStats } from "../analytics";
import { AnalyticsError, cleanLanguage, cleanLoginMethod, verifyDailyClaimOnChain, type ClaimVerifier } from "../analytics-claims";

const userIdOf = (req: Request) => (req as Request & { userId: string }).userId;
/** A person can claim Daily G$ once a day. More than this many recorded in 24 hours is not a real person. */
const MAX_CLAIMS_PER_USER_PER_DAY = 3;

export function createAnalyticsRouter(authenticate = requireAuth, deps: { verifyClaim: ClaimVerifier } = { verifyClaim: verifyDailyClaimOnChain }): IRouter {
  const router: IRouter = Router();

  /** Called once when a signed-in person opens GG. Records that the account exists and was active today. */
  router.post("/me/ping", authenticate, async (req, res): Promise<void> => {
    const body = cleanObject(req.body) as { method?: unknown; language?: unknown };
    const userId = userIdOf(req);
    const method = cleanLoginMethod(body?.method);
    const language = cleanLanguage(body?.language);
    try {
      await db.insert(appUsersTable)
        .values({ privyUserId: userId, loginMethod: method, language })
        .onConflictDoUpdate({
          target: appUsersTable.privyUserId,
          set: {
            lastSeenAt: new Date(),
            loginMethod: sql`coalesce(${appUsersTable.loginMethod}, ${method})`,
            language: language ?? sql`${appUsersTable.language}`,
          },
        });
      await db.insert(userActiveDaysTable).values({ privyUserId: userId, day: sql`(now() AT TIME ZONE 'UTC')::date` as unknown as string }).onConflictDoNothing();
      res.status(204).end();
    } catch (error) {
      logger.warn({ err: error }, "Could not record a sign-in");
      res.status(204).end();
    }
  });

  /** Records a Daily G$ claim made through GG, after reading the transaction from Celo mainnet. */
  router.post("/me/daily-claims", authenticate, async (req, res): Promise<void> => {
    const body = cleanObject(req.body) as { txHash?: unknown };
    const txHash = typeof body?.txHash === "string" ? body.txHash.trim() : "";
    const userId = userIdOf(req);
    try {
      const [recent] = await db.select({ n: sql<number>`count(*)::int` }).from(dailyClaimsTable)
        .where(and(eq(dailyClaimsTable.privyUserId, userId), gt(dailyClaimsTable.createdAt, sql`now() - interval '24 hours'`)));
      if ((recent?.n ?? 0) >= MAX_CLAIMS_PER_USER_PER_DAY) { res.status(429).json({ error: "Too many claims recorded today.", code: "claim_limit" }); return; }
      const claim = await deps.verifyClaim(txHash);
      const inserted = await db.insert(dailyClaimsTable)
        .values({ txHash: txHash.toLowerCase(), privyUserId: userId, wallet: claim.wallet, amountRaw: claim.amountRaw, claimedAt: claim.claimedAt })
        .onConflictDoNothing()
        .returning({ id: dailyClaimsTable.id });
      res.status(inserted.length ? 201 : 200).json({ recorded: inserted.length > 0 });
    } catch (error) {
      if (error instanceof AnalyticsError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
      logger.error({ err: error }, "Could not record a Daily G$ claim");
      res.status(502).json({ error: "Could not check that claim right now.", code: "claim_check_failed" });
    }
  });

  /** The numbers behind the admin analytics page. */
  router.get("/admin/analytics", authenticate, requireAdmin, async (req, res): Promise<void> => {
    res.setHeader("Cache-Control", "private, no-store");
    res.json(await analyticsStats(Number(req.query.days)));
  });

  return router;
}

export default createAnalyticsRouter();
