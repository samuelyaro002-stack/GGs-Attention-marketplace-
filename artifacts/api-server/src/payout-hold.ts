/**
 * The payout hold. After an owner approves a proof, payouts for the campaign stay locked for a few days.
 * That gives time to catch a faked screenshot or a wrong number before CELO moves, because a payout
 * cannot be taken back. Approvals of older demo rows are not held.
 *
 * Length: PAYOUT_HOLD_HOURS (default 72, 0 turns the hold off, at most 720).
 * The clock runs from the most recent approval, so a late approval restarts it.
 */
export const DEFAULT_PAYOUT_HOLD_HOURS = 72;
const MAX_PAYOUT_HOLD_HOURS = 720;

export function payoutHoldHours(raw: string | undefined = process.env.PAYOUT_HOLD_HOURS): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_PAYOUT_HOLD_HOURS;
  const hours = Number(raw);
  if (!Number.isFinite(hours) || hours < 0) return DEFAULT_PAYOUT_HOLD_HOURS;
  return Math.min(hours, MAX_PAYOUT_HOLD_HOURS);
}

export type HoldRow = { reviewStatus?: string | null; reviewedAt?: Date | string | null };

export type PayoutHold = {
  /** When payouts unlock, or null when no approved proof is held. */
  releasesAt: Date | null;
  active: boolean;
  /** Proofs still waiting for the owner. They do not block payout, but paying closes reviews. */
  unreviewed: number;
  /** Proofs a creator disputed. An admin must decide these before any payout. */
  disputed: number;
  hours: number;
};

export function payoutHold(rows: HoldRow[], now: Date = new Date(), hours: number = payoutHoldHours()): PayoutHold {
  let latest = 0;
  let unreviewed = 0;
  let disputed = 0;
  for (const row of rows) {
    if (row.reviewStatus === "approved" && row.reviewedAt) latest = Math.max(latest, new Date(row.reviewedAt).getTime());
    else if (row.reviewStatus === "submitted" || row.reviewStatus === "checked") unreviewed += 1;
    else if (row.reviewStatus === "disputed") disputed += 1;
  }
  const releasesAt = latest > 0 && hours > 0 ? new Date(latest + hours * 3_600_000) : null;
  return { releasesAt, active: releasesAt !== null && releasesAt.getTime() > now.getTime(), unreviewed, disputed, hours };
}

const utc = (date: Date) => `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** Why a payout cannot be sent yet, or null when nothing in the hold blocks it. */
export function payoutHoldReason(hold: PayoutHold): string | null {
  if (hold.disputed > 0) {
    return `${hold.disputed} disputed proof${hold.disputed === 1 ? "" : "s"} need an admin decision on the Review page before any payout.`;
  }
  if (hold.active && hold.releasesAt) {
    return `Payout hold: the latest approval unlocks payouts on ${utc(hold.releasesAt)} (${hold.hours} hour hold).`;
  }
  return null;
}
