import { createPublicClient, getAddress, http, isHash, parseAbi, parseEventLogs, type Address } from "viem";
import { celo } from "viem/chains";
import { pool } from "@workspace/db";

/** GoodDollar's UBIScheme on Celo mainnet (production), taken from @goodsdks/citizen-sdk. */
export const UBI_SCHEME_CELO = "0x43d72Ff17701B2DA814620735C39C620Ce0ea4A1" as const;
const UBI_ABI = parseAbi(["event UBIClaimed(address indexed account, uint256 amount)"]);
/** A claim older than this is not recorded. It stops anyone bulk-submitting old transactions. */
const MAX_CLAIM_AGE_MS = 7 * 24 * 3600 * 1000;

export class AnalyticsError extends Error {
  constructor(message: string, readonly status = 400, readonly code = "invalid_claim") {
    super(message);
  }
}

const METHODS = new Set(["email", "twitter", "google", "wallet"]);
export const cleanLoginMethod = (value: unknown): string | null =>
  typeof value === "string" && METHODS.has(value) ? value : null;
export const cleanLanguage = (value: unknown): string | null =>
  typeof value === "string" && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(value) ? value.toLowerCase() : null;

/** What a verified Daily G$ claim looks like. */
export type VerifiedClaim = { wallet: string; amountRaw: string; claimedAt: Date };
export type ClaimVerifier = (txHash: string) => Promise<VerifiedClaim>;

function celoMainnetClient() {
  const rpc = process.env.CELO_MAINNET_RPC_URL ?? process.env.CELO_REWARD_POOL_MAINNET_RPC_URL ?? celo.rpcUrls.default.http[0];
  return createPublicClient({ chain: celo, transport: http(rpc, { timeout: 10_000, retryCount: 1 }) });
}

/** Reads the receipt from Celo mainnet and accepts only a successful UBIClaimed event from the real UBIScheme. */
export const verifyDailyClaimOnChain: ClaimVerifier = async (txHash) => {
  if (!isHash(txHash)) throw new AnalyticsError("That is not a transaction hash.");
  const client = celoMainnetClient();
  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: txHash });
  } catch {
    throw new AnalyticsError("The transaction was not found on Celo mainnet yet. Try again in a minute.", 404, "tx_not_found");
  }
  if (receipt.status !== "success") throw new AnalyticsError("That transaction failed on chain.");
  const events = parseEventLogs({ abi: UBI_ABI, eventName: "UBIClaimed", logs: receipt.logs })
    .filter((log) => log.address.toLowerCase() === UBI_SCHEME_CELO.toLowerCase());
  const event = events[0];
  if (!event) throw new AnalyticsError("That transaction is not a Daily G$ claim.");
  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  const claimedAt = new Date(Number(block.timestamp) * 1000);
  if (Date.now() - claimedAt.getTime() > MAX_CLAIM_AGE_MS) throw new AnalyticsError("That claim is too old to record.", 400, "claim_too_old");
  return { wallet: getAddress(event.args.account as Address).toLowerCase(), amountRaw: event.args.amount.toString(), claimedAt };
};

const asInt = (value: unknown) => Number(value ?? 0);

/** Turns a raw 18-decimal amount (text) into a short decimal string, no rounding up. */
export function formatUnits18(raw: unknown, places = 2): string {
  const text = String(raw ?? "0").split(".")[0] || "0";
  let value: bigint;
  try { value = BigInt(text); } catch { return "0"; }
  const base = 10n ** 18n;
  const whole = value / base;
  const frac = (value % base).toString().padStart(18, "0").slice(0, places);
  return places > 0 ? `${whole}.${frac}` : whole.toString();
}

type Point = { day: string };
const q = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []) => (await pool.query<T>(text, params)).rows;

/** Every day in the window, so charts show quiet days as zero instead of skipping them. */
const DAYS = `SELECT to_char(d::date, 'YYYY-MM-DD') AS day FROM generate_series((current_date - ($1::int - 1)), current_date, interval '1 day') d`;

function fill<T extends Point>(days: Array<{ day: string }>, rows: T[], make: (row: T | undefined, day: string) => Record<string, number>) {
  const byDay = new Map(rows.map((row) => [row.day, row]));
  return days.map(({ day }) => ({ day, ...make(byDay.get(day), day) }));
}

/** Everything the admin analytics page shows. All counts come from GG's own database and on-chain-verified claims. */
export async function analyticsStats(rangeDays: number) {
  const days = Math.min(Math.max(Math.trunc(rangeDays) || 30, 7), 90);
  const window = await q<{ day: string }>(DAYS, [days]);

  const [known] = await q<{ n: string }>(`SELECT count(*) AS n FROM (
    SELECT privy_user_id AS id FROM app_users UNION SELECT privy_user_id FROM profiles
    UNION SELECT owner_user_id FROM campaigns WHERE owner_user_id IS NOT NULL
    UNION SELECT creator_user_id FROM submissions WHERE creator_user_id IS NOT NULL) u`);
  const [tracked] = await q<{ n: string; since: string | null }>(`SELECT count(*) AS n, min(first_seen_at) AS since FROM app_users`);
  const [newRange] = await q<{ n: string }>(`SELECT count(*) AS n FROM app_users WHERE first_seen_at >= current_date - ($1::int - 1)`, [days]);
  const [active] = await q<{ dau: string; wau: string; mau: string }>(`SELECT
    count(DISTINCT privy_user_id) FILTER (WHERE day = current_date) AS dau,
    count(DISTINCT privy_user_id) FILTER (WHERE day > current_date - 7) AS wau,
    count(DISTINCT privy_user_id) FILTER (WHERE day > current_date - 30) AS mau FROM user_active_days`);
  const newSeries = await q<{ day: string; n: string }>(`SELECT to_char(first_seen_at::date, 'YYYY-MM-DD') AS day, count(*) AS n FROM app_users GROUP BY 1`);
  const activeSeries = await q<{ day: string; n: string }>(`SELECT to_char(day, 'YYYY-MM-DD') AS day, count(*) AS n FROM user_active_days GROUP BY 1`);
  const byMethod = await q<{ label: string; n: string }>(`SELECT coalesce(login_method, 'unknown') AS label, count(*) AS n FROM app_users GROUP BY 1 ORDER BY 2 DESC`);
  const byLanguage = await q<{ label: string; n: string }>(`SELECT coalesce(language, 'unknown') AS label, count(*) AS n FROM app_users GROUP BY 1 ORDER BY 2 DESC LIMIT 8`);

  const [claims] = await q<{ total: string; wallets: string; d1: string; d7: string; d30: string; amount: string | null; repeaters: string }>(`SELECT
    count(*) AS total, count(DISTINCT wallet) AS wallets,
    count(*) FILTER (WHERE claimed_at > now() - interval '24 hours') AS d1,
    count(*) FILTER (WHERE claimed_at > now() - interval '7 days') AS d7,
    count(*) FILTER (WHERE claimed_at > now() - interval '30 days') AS d30,
    sum(amount_raw::numeric)::text AS amount,
    (SELECT count(*) FROM (SELECT wallet FROM daily_claims GROUP BY wallet HAVING count(DISTINCT claimed_at::date) >= 2) r) AS repeaters
    FROM daily_claims`);
  const claimSeries = await q<{ day: string; claims: string; wallets: string }>(`SELECT to_char(claimed_at::date, 'YYYY-MM-DD') AS day, count(*) AS claims, count(DISTINCT wallet) AS wallets FROM daily_claims GROUP BY 1`);

  const profileRows = await q<{ kind: string; status: string; n: string }>(`SELECT kind, status, count(*) AS n FROM profiles GROUP BY 1, 2`);
  const campaignRows = await q<{ label: string; n: string }>(`SELECT reward_status AS label, count(*) AS n FROM campaigns GROUP BY 1 ORDER BY 2 DESC`);
  const [campaignTotals] = await q<{ launched: string; funded: string; owners: string; funded_owners: string; deposited: string | null }>(`SELECT
    count(*) AS launched, count(*) FILTER (WHERE reward_status <> 'draft') AS funded,
    count(DISTINCT owner_user_id) AS owners, count(DISTINCT owner_user_id) FILTER (WHERE reward_status <> 'draft') AS funded_owners,
    sum(amount_deposited_raw::numeric) FILTER (WHERE reward_status <> 'draft')::text AS deposited FROM campaigns`);
  const campaignSeries = await q<{ day: string; n: string }>(`SELECT to_char(created_at::date, 'YYYY-MM-DD') AS day, count(*) AS n FROM campaigns GROUP BY 1`);

  const proofRows = await q<{ label: string; n: string }>(`SELECT review_status AS label, count(*) AS n FROM submissions WHERE review_status <> 'legacy' GROUP BY 1 ORDER BY 2 DESC`);
  const [proofTotals] = await q<{ total: string; creators: string; approved_creators: string; xp: string | null; hours: string | null }>(`SELECT
    count(*) AS total, count(DISTINCT creator_user_id) AS creators,
    count(DISTINCT creator_user_id) FILTER (WHERE review_status = 'approved') AS approved_creators,
    sum(xp) FILTER (WHERE review_status = 'approved') AS xp,
    avg(extract(epoch FROM (reviewed_at - created_at)) / 3600) FILTER (WHERE reviewed_at IS NOT NULL AND review_status IN ('approved','rejected')) AS hours
    FROM submissions WHERE review_status <> 'legacy'`);
  const proofSeries = await q<{ day: string; n: string }>(`SELECT to_char(created_at::date, 'YYYY-MM-DD') AS day, count(*) AS n FROM submissions WHERE review_status <> 'legacy' GROUP BY 1`);

  const profileCount = (kind: string, status?: string) => profileRows.filter((r) => r.kind === kind && (!status || r.status === status)).reduce((a, r) => a + asInt(r.n), 0);
  const statusCount = (rows: Array<{ label: string; n: string }>, ...labels: string[]) => rows.filter((r) => labels.includes(r.label)).reduce((a, r) => a + asInt(r.n), 0);
  const knownUsers = asInt(known?.n);

  return {
    generatedAt: new Date().toISOString(),
    days,
    network: (process.env.CELO_REWARD_POOL_NETWORK ?? "").trim().toLowerCase() === "mainnet" ? "mainnet" : "sepolia",
    users: {
      known: knownUsers,
      tracked: asInt(tracked?.n),
      trackingStartedAt: tracked?.since ?? null,
      newInRange: asInt(newRange?.n),
      dailyActive: asInt(active?.dau),
      weeklyActive: asInt(active?.wau),
      monthlyActive: asInt(active?.mau),
      byMethod: byMethod.map((r) => ({ label: r.label, count: asInt(r.n) })),
      byLanguage: byLanguage.map((r) => ({ label: r.label, count: asInt(r.n) })),
      series: fill(window, newSeries.map((r) => ({ day: r.day, n: asInt(r.n) })), (r) => ({ newUsers: r?.n ?? 0 }))
        .map((p, i) => ({ ...p, activeUsers: asInt(activeSeries.find((a) => a.day === window[i].day)?.n) })),
    },
    dailyG: {
      total: asInt(claims?.total),
      uniqueWallets: asInt(claims?.wallets),
      repeatWallets: asInt(claims?.repeaters),
      last24h: asInt(claims?.d1),
      last7d: asInt(claims?.d7),
      last30d: asInt(claims?.d30),
      totalAmount: formatUnits18(claims?.amount),
      series: fill(window, claimSeries.map((r) => ({ day: r.day, claims: asInt(r.claims), wallets: asInt(r.wallets) })), (r) => ({ claims: r?.claims ?? 0, wallets: r?.wallets ?? 0 })),
    },
    profiles: {
      creators: profileCount("creator"),
      projects: profileCount("project"),
      projectsPending: profileCount("project", "pending"),
      projectsApproved: profileCount("project", "approved"),
      projectsRejected: profileCount("project", "rejected"),
    },
    campaigns: {
      launched: asInt(campaignTotals?.launched),
      funded: asInt(campaignTotals?.funded),
      owners: asInt(campaignTotals?.owners),
      paidOut: statusCount(campaignRows, "claiming", "closed"),
      totalDeposited: formatUnits18(campaignTotals?.deposited, 4),
      byStatus: campaignRows.map((r) => ({ label: r.label, count: asInt(r.n) })),
      series: fill(window, campaignSeries.map((r) => ({ day: r.day, n: asInt(r.n) })), (r) => ({ launched: r?.n ?? 0 })),
    },
    proofs: {
      total: asInt(proofTotals?.total),
      creators: asInt(proofTotals?.creators),
      approvedCreators: asInt(proofTotals?.approved_creators),
      approvedXp: asInt(proofTotals?.xp),
      avgHoursToReview: proofTotals?.hours === null || proofTotals?.hours === undefined ? null : Math.round(Number(proofTotals.hours) * 10) / 10,
      byStatus: proofRows.map((r) => ({ label: r.label, count: asInt(r.n) })),
      series: fill(window, proofSeries.map((r) => ({ day: r.day, n: asInt(r.n) })), (r) => ({ submissions: r?.n ?? 0 })),
    },
    funnel: {
      creators: [
        { step: "Known users", count: knownUsers },
        { step: "Creator profile", count: profileCount("creator") },
        { step: "Sent a proof", count: asInt(proofTotals?.creators) },
        { step: "Had a proof approved", count: asInt(proofTotals?.approved_creators) },
      ],
      projects: [
        { step: "Project profile", count: profileCount("project") },
        { step: "Approved by you", count: profileCount("project", "approved") },
        { step: "Launched a campaign", count: asInt(campaignTotals?.owners) },
        { step: "Funded a campaign", count: asInt(campaignTotals?.funded_owners) },
      ],
    },
  };
}
