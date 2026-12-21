/** Pure rules for creator and project profiles. No database access here, so it is easy to test. */

export type ProjectStatus = "pending" | "approved" | "rejected";

const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

/** Accepts "@name", "name" or an x.com / twitter.com profile link. Returns the bare handle or null. */
export function normalizeXHandle(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let value = input.trim();
  const link = value.match(/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([^/?#\s]+)\/?(?:[?#].*)?$/i);
  if (link) value = link[1];
  value = value.replace(/^@/, "");
  return HANDLE_RE.test(value) ? value : null;
}

/** HTTPS websites only. Returns a clean "https://host/path" string or null. */
export function normalizeWebsite(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 200) return null;
  const raw = input.trim();
  if (!raw) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:" || !url.hostname.includes(".")) return null;
    if (url.username || url.password) return null;
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return `https://${url.hostname.toLowerCase()}${path}`;
  } catch {
    return null;
  }
}

export type ProjectInput = { displayName: string; xHandle: string; website: string };

export function parseProjectInput(body: unknown): ProjectInput | { error: string } {
  const data = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const displayName = typeof data.displayName === "string" ? data.displayName.trim() : "";
  if (displayName.length < 2 || displayName.length > 80) {
    return { error: "Enter the project name (2 to 80 characters)." };
  }
  const xHandle = normalizeXHandle(data.xHandle);
  if (!xHandle) return { error: "Enter the project's X handle, for example @yourproject." };
  const website = normalizeWebsite(data.website);
  if (!website) return { error: "Enter the project website as an https address." };
  return { displayName, xHandle, website };
}

/** Picks the linked X account out of a Privy user object (REST API shape). */
export function extractLinkedTwitter(user: unknown): { subject: string; username: string } | null {
  const accounts = (user as { linked_accounts?: unknown })?.linked_accounts;
  if (!Array.isArray(accounts)) return null;
  for (const account of accounts) {
    const item = account as { type?: unknown; subject?: unknown; username?: unknown };
    if (item?.type === "twitter_oauth" && typeof item.subject === "string" && item.subject) {
      const username = normalizeXHandle(item.username);
      if (username) return { subject: item.subject, username };
    }
  }
  return null;
}

type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Asks Privy (server to server) which X account this user has linked. Never trusts the browser. */
export async function fetchPrivyUser(
  userId: string,
  appId: string,
  appSecret: string,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<unknown> {
  const response = await fetchImpl(`https://api.privy.io/v1/users/${encodeURIComponent(userId)}`, {
    headers: {
      "privy-app-id": appId,
      Authorization: `Basic ${Buffer.from(`${appId}:${appSecret}`).toString("base64")}`,
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Privy user lookup failed (${response.status})`);
  return response.json();
}

/** Admins can launch without a profile so the owner can test. Everyone else needs an approved project profile. */
export function canLaunchCampaign(isAdmin: boolean, project: { status: string } | null | undefined): boolean {
  return isAdmin || project?.status === "approved";
}

export type ReviewRight = "owner" | "admin-dispute" | null;

/**
 * Who may approve or reject proof for a campaign.
 * The launcher of the campaign, and nobody else. An admin gets no routine approval right:
 * they may only act on a submission that has been disputed. Legacy campaigns with no
 * recorded owner can only be handled by an admin, as a dispute.
 */
export function reviewRight(
  userId: string,
  campaignOwnerUserId: string | null | undefined,
  isAdmin: boolean,
  isDisputed: boolean,
): ReviewRight {
  if (campaignOwnerUserId && userId === campaignOwnerUserId) return "owner";
  if (isAdmin && isDisputed) return "admin-dispute";
  return null;
}

/**
 * Who may record funding or a withdrawal for a campaign.
 * The person who launched it, or an admin. Payouts are different: only an admin runs those.
 */
export function fundingRight(
  userId: string,
  campaignOwnerUserId: string | null | undefined,
  isAdmin: boolean,
): "admin" | "owner" | null {
  if (isAdmin) return "admin";
  if (campaignOwnerUserId && userId === campaignOwnerUserId) return "owner";
  return null;
}
