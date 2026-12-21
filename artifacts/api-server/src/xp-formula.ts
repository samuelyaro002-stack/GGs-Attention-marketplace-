/**
 * GG XP formula, version 1. Pure functions only: no database, no clock.
 *
 * One post earns XP from four things:
 *   reach        how many people saw it (impressions)
 *   engagement   what they did (likes, reposts, replies, bookmarks)
 *   growth       how this post compares with the creator's own recent average
 *   quality      the campaign owner's 1 to 5 rating of how well it matched the brief
 *
 *   XP = round((reach + engagement) x growth x quality)
 *
 * Every constant lives in FORMULA so the whole scheme can be read and tuned in one place.
 */

export const FORMULA = {
  version: 1,
  /** Weights for the weighted engagement score E. */
  weights: { likes: 1, reposts: 3, replies: 3, bookmarks: 2 },
  /** reach = min(cap, round(scale x log10(1 + impressions / divisor))) */
  reach: { scale: 100, divisor: 100, cap: 400 },
  /** engagement = min(cap, round(scale x sqrt(E))) */
  engagement: { scale: 25, cap: 400 },
  /** growth = 1 + clamp(E / max(baseline, floor) - 1, min, max) */
  growth: { min: -0.1, max: 0.5, baselineFloor: 10, baselinePosts: 5 },
  /** Owner rating (1 to 5) to multiplier. */
  quality: { 1: 0.4, 2: 0.7, 3: 1.0, 4: 1.25, 5: 1.5 } as Record<number, number>,
  /** Posts whose engagement per view is above this are flagged for a closer look. */
  highEngagementRate: 0.3,
  /** Reject absurd numbers outright. */
  maxMetric: 1_000_000_000,
} as const;

export const METRIC_KEYS = ["impressions", "likes", "reposts", "replies", "bookmarks"] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];
export type Metrics = Record<MetricKey, number>;

/** Largest XP one post can earn under this formula. */
export const MAX_POST_XP = Math.round(
  (FORMULA.reach.cap + FORMULA.engagement.cap) * (1 + FORMULA.growth.max) * FORMULA.quality[5],
);

export type MetricsResult = { ok: true; metrics: Metrics } | { ok: false; error: string; code: string };

/** Validate a set of numbers typed by a person. Every field must be a whole number from 0 up. */
export function parseMetrics(input: unknown): MetricsResult {
  if (!input || typeof input !== "object") {
    return { ok: false, code: "metrics_required", error: "Add the numbers from your post: views, likes, reposts, replies and bookmarks." };
  }
  const raw = input as Record<string, unknown>;
  const metrics = {} as Metrics;
  for (const key of METRIC_KEYS) {
    const value = typeof raw[key] === "string" && (raw[key] as string).trim() !== "" ? Number(raw[key]) : raw[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > FORMULA.maxMetric) {
      return { ok: false, code: "metrics_invalid", error: `${label(key)} must be a whole number from 0 up.` };
    }
    metrics[key] = value;
  }
  if (engagementActions(metrics) > metrics.impressions) {
    return {
      ok: false,
      code: "metrics_inconsistent",
      error: "Likes, reposts, replies and bookmarks add up to more than the views. Check the numbers against your screenshot.",
    };
  }
  return { ok: true, metrics };
}

function label(key: MetricKey): string {
  return key === "impressions" ? "Views" : key[0].toUpperCase() + key.slice(1);
}

/** Plain count of actions on a post. */
export function engagementActions(m: Metrics): number {
  return m.likes + m.reposts + m.replies + m.bookmarks;
}

/** Weighted engagement E. Reposts and replies count more than likes. */
export function weightedEngagement(m: Pick<Metrics, "likes" | "reposts" | "replies" | "bookmarks">): number {
  const w = FORMULA.weights;
  return m.likes * w.likes + m.reposts * w.reposts + m.replies * w.replies + m.bookmarks * w.bookmarks;
}

/** The creator's own baseline: the median weighted engagement of their recent approved posts. Null without history. */
export function baselineOf(previous: number[]): number | null {
  const recent = previous.slice(0, FORMULA.growth.baselinePosts).filter((n) => Number.isFinite(n) && n >= 0);
  if (recent.length === 0) return null;
  const sorted = [...recent].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type XpBreakdown = {
  formula: number;
  inputs: Metrics;
  quality: number;
  weightedEngagement: number;
  baseline: number | null;
  reachPoints: number;
  engagementPoints: number;
  growthMultiplier: number;
  qualityMultiplier: number;
  xp: number;
  flags: string[];
};

export type ScoreResult = { ok: true; breakdown: XpBreakdown } | { ok: false; error: string; code: string };

/** Score one post. `baseline` is null when the creator has no approved posts yet (growth stays neutral). */
export function scorePost(metrics: Metrics, quality: unknown, baseline: number | null): ScoreResult {
  if (typeof quality !== "number" || !Number.isInteger(quality) || !(quality in FORMULA.quality)) {
    return { ok: false, code: "quality_invalid", error: "Rate how well the post matched the brief, from 1 to 5." };
  }
  const e = weightedEngagement(metrics);
  const reachPoints = Math.min(
    FORMULA.reach.cap,
    Math.round(FORMULA.reach.scale * Math.log10(1 + metrics.impressions / FORMULA.reach.divisor)),
  );
  const engagementPoints = Math.min(FORMULA.engagement.cap, Math.round(FORMULA.engagement.scale * Math.sqrt(e)));
  const growthMultiplier = baseline === null
    ? 1
    : 1 + Math.min(FORMULA.growth.max, Math.max(FORMULA.growth.min, e / Math.max(baseline, FORMULA.growth.baselineFloor) - 1));
  const qualityMultiplier = FORMULA.quality[quality];
  const xp = Math.round((reachPoints + engagementPoints) * growthMultiplier * qualityMultiplier);
  const flags: string[] = [];
  if (metrics.impressions >= 1000 && engagementActions(metrics) / metrics.impressions > FORMULA.highEngagementRate) {
    flags.push("high_engagement_rate");
  }
  return {
    ok: true,
    breakdown: {
      formula: FORMULA.version,
      inputs: metrics,
      quality,
      weightedEngagement: e,
      baseline,
      reachPoints,
      engagementPoints,
      growthMultiplier: Math.round(growthMultiplier * 1000) / 1000,
      qualityMultiplier,
      xp,
      flags,
    },
  };
}
