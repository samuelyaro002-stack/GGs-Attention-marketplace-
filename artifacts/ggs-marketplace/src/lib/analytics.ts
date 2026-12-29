import { customFetch } from '@workspace/api-client-react';
import { useQuery } from '@tanstack/react-query';

export type Labelled = { label: string; count: number };
export type AdminAnalytics = {
  generatedAt: string;
  days: number;
  network: 'sepolia' | 'mainnet';
  users: {
    known: number; tracked: number; trackingStartedAt: string | null; newInRange: number;
    dailyActive: number; weeklyActive: number; monthlyActive: number;
    byMethod: Labelled[]; byLanguage: Labelled[];
    series: Array<{ day: string; newUsers: number; activeUsers: number }>;
  };
  dailyG: {
    total: number; uniqueWallets: number; repeatWallets: number; last24h: number; last7d: number; last30d: number; totalAmount: string;
    series: Array<{ day: string; claims: number; wallets: number }>;
  };
  profiles: { creators: number; projects: number; projectsPending: number; projectsApproved: number; projectsRejected: number };
  campaigns: {
    launched: number; funded: number; owners: number; paidOut: number; totalDeposited: string; byStatus: Labelled[];
    series: Array<{ day: string; launched: number }>;
  };
  proofs: {
    total: number; creators: number; approvedCreators: number; approvedXp: number; avgHoursToReview: number | null; byStatus: Labelled[];
    series: Array<{ day: string; submissions: number }>;
  };
  funnel: { creators: Array<{ step: string; count: number }>; projects: Array<{ step: string; count: number }> };
};

/** Tells GG a signed-in account was active today. Failures are ignored: analytics must never get in a user's way. */
export async function pingUsage(method: string | null, language: string | null): Promise<void> {
  try {
    await customFetch('/api/me/ping', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, language }) });
  } catch { /* ignore */ }
}

/**
 * Records a Daily G$ claim made through GG. The server re-reads the transaction from Celo, so the number cannot be faked.
 * The node may not have the receipt for a few seconds, so one retry follows.
 */
export async function reportDailyClaim(txHash: string): Promise<void> {
  const send = () => customFetch('/api/me/daily-claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ txHash }) });
  try { await send(); } catch {
    window.setTimeout(() => { void send().catch(() => undefined); }, 8000);
  }
}

export function useAdminAnalytics(days: number, enabled: boolean) {
  return useQuery({
    queryKey: ['gg', 'admin-analytics', days],
    queryFn: () => customFetch<AdminAnalytics>(`/api/admin/analytics?days=${days}`),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
}

const csvCell = (value: string | number) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));

/** The daily numbers as a CSV file, for a spreadsheet or an investor update. */
export function analyticsCsv(data: AdminAnalytics): string {
  const rows: Array<Array<string | number>> = [['day', 'new_users', 'active_users', 'daily_g_claims', 'daily_g_wallets', 'proofs_submitted', 'campaigns_launched']];
  data.users.series.forEach((u, i) => rows.push([u.day, u.newUsers, u.activeUsers, data.dailyG.series[i]?.claims ?? 0, data.dailyG.series[i]?.wallets ?? 0, data.proofs.series[i]?.submissions ?? 0, data.campaigns.series[i]?.launched ?? 0]));
  return rows.map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}
