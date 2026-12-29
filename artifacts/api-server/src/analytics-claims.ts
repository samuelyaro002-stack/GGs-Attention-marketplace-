import { createPublicClient, getAddress, http, isHash, parseAbi, parseEventLogs, type Address } from "viem";
import { celo } from "viem/chains";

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

